require('../src/install-safe-console').installSafeConsole();
const fs = require('fs/promises');
const path = require('path');
const AdmZip = require('adm-zip');
const { parse } = require('csv-parse/sync');
const { config, store, initializeRuntime } = require('../src/runtime');
const { electionRecord, HISTORY_VERSION } = require('../src/asset-history');
const { candidaciesFromRows, HISTORY_YEARS, HISTORY_VERSION: CANDIDACY_HISTORY_VERSION } = require('../src/candidacy-history');

const YEARS = [2018, 2022];

function digits(value) {
  return String(value || '').replace(/\D/g, '');
}

const DOWNLOAD_ATTEMPTS = 4;
const RETRYABLE = /fetch failed|terminated|aborted|socket|ECONNRESET|ETIMEDOUT|UND_ERR|HTTP 5\d\d/i;

// O CDN do TSE derruba downloads grandes no meio; tenta de novo com espera crescente.
async function downloadRecords(url) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await downloadOnce(url);
    } catch (error) {
      const detail = `${error.message} ${error.cause?.code || error.cause?.message || ''}`;
      if (attempt >= DOWNLOAD_ATTEMPTS || !RETRYABLE.test(detail)) throw error;
      const waitMs = 5000 * 2 ** (attempt - 1);
      console.error(`Download interrompido (${attempt}/${DOWNLOAD_ATTEMPTS}), nova tentativa em ${waitMs / 1000}s: ${url}`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

async function readPreviousCandidacies(target) {
  try {
    return JSON.parse(await fs.readFile(target, 'utf8')).candidates || {};
  } catch {
    return {};
  }
}

function decimal(value) {
  const text = String(value || '').trim().replace(/\./g, '').replace(',', '.');
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function downloadOnce(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.requestTimeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/zip, application/octet-stream', 'User-Agent': 'VotoClaro/2.0 (historico-patrimonial-oficial)' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} ao consultar ${url}`);
    const announced = Number(response.headers.get('content-length') || 0);
    if (announced > config.maxDownloadBytes) throw new Error('Arquivo histórico excede o limite de segurança.');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > config.maxDownloadBytes || buffer.subarray(0, 2).toString('ascii') !== 'PK') {
      throw new Error('Pacote histórico inválido ou acima do limite de segurança.');
    }
    const zip = new AdmZip(buffer);
    const rows = [];
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory || !/\.(csv|txt)$/i.test(entry.entryName)) continue;
      const parsed = parse(entry.getData().toString('latin1'), {
        columns: true,
        delimiter: ';',
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
        relax_quotes: true,
        trim: true,
      });
      // Arquivos municipais têm milhões de linhas: push(...parsed) estoura a pilha.
      for (const row of parsed) rows.push(row);
    }
    return rows;
  } finally {
    clearTimeout(timeout);
  }
}

function candidateUrl(year) {
  return `https://cdn.tse.jus.br/estatistica/sead/odsele/consulta_cand/consulta_cand_${year}.zip`;
}

function assetsUrl(year) {
  return `https://cdn.tse.jus.br/estatistica/sead/odsele/bem_candidato/bem_candidato_${year}.zip`;
}

function uniqueAssets(rows) {
  const unique = new Map();
  for (const row of rows) {
    const candidateId = String(row.SQ_CANDIDATO || '').trim();
    if (!candidateId) continue;
    const asset = {
      type: String(row.DS_TIPO_BEM_CANDIDATO || '').trim(),
      description: String(row.DS_BEM_CANDIDATO || '').trim(),
      value: decimal(row.VR_BEM_CANDIDATO),
      order: Number(row.NR_ORDEM_CANDIDATO) || 0,
    };
    unique.set(`${candidateId}|${asset.order}|${asset.type}|${asset.description}|${asset.value}`, { candidateId, ...asset });
  }
  return [...unique.values()];
}

async function synchronizeAssetHistory() {
  const snapshot = store.getSnapshot();
  if (!snapshot?.candidates?.length) throw new Error('A base atual precisa estar sincronizada antes do histórico patrimonial.');

  const currentByTseId = new Map(snapshot.candidates.map((candidate) => [String(candidate.tseId || candidate.id), candidate.id]));
  const currentRows = await downloadRecords(candidateUrl(2026));
  const currentCpfToIds = new Map();
  // Só para anos em que o TSE oculta o CPF (2024). Fica em memória e não é gravado.
  const currentTitleToIds = new Map();
  for (const row of currentRows) {
    const publicId = currentByTseId.get(String(row.SQ_CANDIDATO || '').trim());
    if (!publicId) continue;
    const cpf = digits(row.NR_CPF_CANDIDATO);
    if (cpf.length === 11) {
      if (!currentCpfToIds.has(cpf)) currentCpfToIds.set(cpf, new Set());
      currentCpfToIds.get(cpf).add(publicId);
    }
    const title = digits(row.NR_TITULO_ELEITORAL_CANDIDATO);
    if (title.length === 12) {
      if (!currentTitleToIds.has(title)) currentTitleToIds.set(title, new Set());
      currentTitleToIds.get(title).add(publicId);
    }
  }

  const output = {};
  for (const year of YEARS) {
    console.log(`Cruzando declarações oficiais de ${year}...`);
    const [candidateRows, assetRows] = await Promise.all([
      downloadRecords(candidateUrl(year)),
      downloadRecords(assetsUrl(year)),
    ]);
    const previousToCurrent = new Map();
    for (const row of candidateRows) {
      const cpf = digits(row.NR_CPF_CANDIDATO);
      const currentIds = currentCpfToIds.get(cpf);
      const previousId = String(row.SQ_CANDIDATO || '').trim();
      if (previousId && currentIds) previousToCurrent.set(previousId, currentIds);
    }
    const assetsByPreviousId = new Map();
    for (const asset of uniqueAssets(assetRows)) {
      if (!previousToCurrent.has(asset.candidateId)) continue;
      if (!assetsByPreviousId.has(asset.candidateId)) assetsByPreviousId.set(asset.candidateId, []);
      assetsByPreviousId.get(asset.candidateId).push(asset);
    }
    for (const [previousId, currentIds] of previousToCurrent) {
      const assets = assetsByPreviousId.get(previousId) || [];
      for (const currentId of currentIds) {
        if (!output[currentId]) output[currentId] = [];
        if (output[currentId].some((item) => item.year === year)) continue;
        output[currentId].push(electionRecord(
          year,
          assets,
          `https://dadosabertos.tse.jus.br/dataset/candidatos-${year}`,
          previousId,
        ));
      }
    }
  }

  const payload = {
    version: HISTORY_VERSION,
    generatedAt: new Date().toISOString(),
    matching: 'CPF exato consultado em memória e descartado antes da gravação.',
    candidates: output,
  };
  await fs.mkdir(config.dataDir, { recursive: true });
  const target = path.join(config.dataDir, 'historical-assets.json');
  const temporary = `${target}.${process.pid}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(payload), 'utf8');
  await fs.rename(temporary, target);
  console.log(`Histórico patrimonial salvo para ${Object.keys(output).length} candidaturas atuais.`);

  // Candidaturas e mandatos anteriores (gerais e municipais), mesmo vínculo por CPF exato.
  const candidacyTarget = path.join(config.dataDir, 'historical-candidacies.json');
  const previousCandidacies = await readPreviousCandidacies(candidacyTarget);
  const candidacies = {};
  const failedYears = [];
  for (const year of HISTORY_YEARS) {
    console.log(`Cruzando candidaturas de ${year}...`);
    let rows;
    try {
      rows = await downloadRecords(candidateUrl(year));
    } catch (error) {
      console.error(`Candidaturas de ${year} indisponíveis: ${error.message}. Mantendo os dados anteriores deste ano.`);
      failedYears.push(year);
      for (const [currentId, records] of Object.entries(previousCandidacies)) {
        const kept = records.filter((record) => record.year === year);
        if (kept.length) candidacies[currentId] = [...(candidacies[currentId] || []), ...kept];
      }
      continue;
    }
    const byCurrent = candidaciesFromRows(rows, year, currentCpfToIds, currentTitleToIds);
    for (const [currentId, records] of Object.entries(byCurrent)) {
      candidacies[currentId] = [...(candidacies[currentId] || []), ...records];
    }
  }
  const candidacyTemporary = `${candidacyTarget}.${process.pid}.tmp`;
  await fs.writeFile(candidacyTemporary, JSON.stringify({
    version: CANDIDACY_HISTORY_VERSION,
    generatedAt: new Date().toISOString(),
    matching: 'CPF exato (ou título de eleitor exato quando o TSE oculta o CPF), consultado em memória e descartado antes da gravação.',
    years: HISTORY_YEARS,
    staleYears: failedYears,
    candidates: candidacies,
  }), 'utf8');
  await fs.rename(candidacyTemporary, candidacyTarget);
  console.log(`Histórico de candidaturas salvo para ${Object.keys(candidacies).length} candidaturas atuais.`);
  return { generatedAt: payload.generatedAt, candidates: Object.keys(output).length };
}

async function main() {
  await initializeRuntime();
  await synchronizeAssetHistory();
  await store.close();
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { synchronizeAssetHistory };
