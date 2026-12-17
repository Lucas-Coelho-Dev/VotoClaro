const fs = require('fs/promises');
const path = require('path');

// Candidaturas e mandatos anteriores, a partir dos arquivos consulta_cand do TSE.
// Vínculo com a candidatura atual só por CPF idêntico, usado em memória durante o cruzamento
// (scripts/sync-asset-history.js) e descartado antes de gravar. Nada é ligado por nome.
// Em anos em que o TSE oculta o CPF (2024 vem como "-4"), usa o título de eleitor idêntico,
// com o mesmo cuidado: lido em memória, nunca gravado.

const HISTORY_VERSION = 1;
const HISTORY_YEARS = [2014, 2016, 2018, 2020, 2022, 2024];

function titleCase(value) {
  const lower = String(value || '').trim().toLocaleLowerCase('pt-BR');
  return lower.replace(/(^|[\s-])(\p{L})/gu, (match, space, letter) => `${space}${letter.toLocaleUpperCase('pt-BR')}`)
    .replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (word) => word.toLowerCase());
}

function resultOf(row) {
  const raw = String(row.DS_SIT_TOT_TURNO || '').trim().toUpperCase();
  if (!raw || raw === '#NULO#' || raw === '#NE#') return { result: null, elected: null };
  if (raw.startsWith('ELEITO')) return { result: 'Eleito', elected: true };
  if (raw === 'SUPLENTE') return { result: 'Suplente', elected: false };
  if (raw.includes('2º TURNO') || raw === '2O TURNO') return { result: 'Foi ao 2º turno', elected: null };
  if (raw.includes('NÃO ELEITO') || raw.includes('NAO ELEITO')) return { result: 'Não eleito', elected: false };
  return { result: titleCase(raw), elected: null };
}

function onlyDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

// Ids atuais da mesma pessoa: CPF exato; se o CPF da linha vier oculto, título de eleitor exato.
function currentIdsFor(row, cpfToCurrentIds, titleToCurrentIds) {
  const cpf = onlyDigits(row.NR_CPF_CANDIDATO);
  if (cpf.length === 11) return cpfToCurrentIds.get(cpf) || null;
  if (!titleToCurrentIds) return null;
  const title = onlyDigits(row.NR_TITULO_ELEITORAL_CANDIDATO);
  if (title.length !== 12) return null;
  return titleToCurrentIds.get(title) || null;
}

// Recebe as linhas de um ano e os mapas CPF/título -> ids atuais; devolve { idAtual: [registro] }.
// Quando há duas linhas da mesma candidatura (1º e 2º turno), vale a do turno maior.
function candidaciesFromRows(rows, year, cpfToCurrentIds, titleToCurrentIds = null) {
  const best = new Map();
  for (const row of rows) {
    const currentIds = currentIdsFor(row, cpfToCurrentIds, titleToCurrentIds);
    if (!currentIds) continue;
    const previousId = String(row.SQ_CANDIDATO || '').trim();
    if (!previousId) continue;
    const turn = Number(row.NR_TURNO) || 1;
    const existing = best.get(previousId);
    if (existing && existing.turn >= turn) continue;
    best.set(previousId, { row, turn, currentIds });
  }
  const output = {};
  for (const [previousId, { row, currentIds }] of best) {
    const { result, elected } = resultOf(row);
    const office = titleCase(row.DS_CARGO);
    const unit = titleCase(row.NM_UE);
    const uf = String(row.SG_UF || '').trim().toUpperCase();
    const record = {
      year: Number(year),
      tseId: previousId,
      office,
      place: ['BR', 'ZZ'].includes(uf) ? 'Brasil' : /prefeito|vereador/i.test(office) && unit ? `${unit} (${uf})` : uf,
      party: String(row.SG_PARTIDO || '').trim() || null,
      result,
      elected,
      source: { name: `TSE, Candidatos ${year}`, url: `https://dadosabertos.tse.jus.br/dataset/candidatos-${year}` },
    };
    for (const currentId of currentIds) {
      if (!output[currentId]) output[currentId] = [];
      output[currentId].push(record);
    }
  }
  return output;
}

class CandidacyHistoryService {
  constructor(config) {
    this.filePath = path.join(config.dataDir, 'historical-candidacies.json');
    this.data = null;
    this.loadedAt = 0;
  }

  async load() {
    if (this.data && Date.now() - this.loadedAt < 10 * 60 * 1000) return this.data;
    try {
      const parsed = JSON.parse(await fs.readFile(this.filePath, 'utf8'));
      this.data = parsed?.version === HISTORY_VERSION ? parsed : { candidates: {} };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      this.data = { candidates: {}, missing: true };
    }
    this.loadedAt = Date.now();
    return this.data;
  }

  async get(candidate) {
    const data = await this.load();
    if (data.missing) return { state: 'NOT_LOADED', items: [] };
    const items = [...(data.candidates[String(candidate.id)] || [])]
      .sort((left, right) => right.year - left.year);
    return { state: 'AVAILABLE', generatedAt: data.generatedAt || null, items };
  }
}

module.exports = {
  CandidacyHistoryService,
  candidaciesFromRows,
  currentIdsFor,
  resultOf,
  HISTORY_YEARS,
  HISTORY_VERSION,
};
