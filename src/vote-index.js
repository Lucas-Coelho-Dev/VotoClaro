const fs = require('node:fs/promises');
const path = require('node:path');
const { fetchJson, mapWithConcurrency, matterLabel, isRelevantMatter } = require('./legislative');

// Índice diário de votações nominais de plenário sobre PEC, MPV, PLP e PL (critério fixo e público).
// Uma única varredura serve todos os parlamentares: o card abre sem consultar a Câmara ou o Senado na hora.

const CAMARA = 'https://dadosabertos.camara.leg.br/api/v2';
const SENADO = 'https://legis.senado.leg.br/dadosabertos';
const INDEX_VERSION = 1;
const WINDOW_DAYS = 89; // a Câmara recusa intervalos maiores que 3 meses
const MAX_ITEMS_PER_MEMBER = 5;
const VOTE_LABELS = {
  SIM: 'Sim', 'NÃO': 'Não', NAO: 'Não', ABSTENÇÃO: 'Abstenção', ABSTENCAO: 'Abstenção', OBSTRUÇÃO: 'Obstrução', OBSTRUCAO: 'Obstrução',
  LIBERADO: 'Liberado', LIVRE: 'Liberado', 'ART. 17': 'Presidente (não vota)',
  Votou: 'Votou (voto secreto)', 'P-NRV': 'Presente, não votou', 'Presidente (art. 51 RISF)': 'Presidente (não vota)',
  AP: 'Em atividade parlamentar', NCom: 'Não compareceu', MIS: 'Em missão oficial', LS: 'Licença saúde', LP: 'Licença particular',
};
const CAST_VOTES = new Set(['Sim', 'Não', 'Abstenção', 'Obstrução', 'Votou (voto secreto)']);
const SIDE_VOTES = new Set(['Sim', 'Não']);
const CAMARA_REPORT_TYPES = new Set(['PRLP', 'PPP', 'PSS', 'PAR', 'PRL', 'PEP', 'PLEN']);
const CAMARA_SEPARATE_VOTE_TYPES = new Set(['VTS']);

function voteLabel(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  return VOTE_LABELS[raw] || VOTE_LABELS[raw.toUpperCase()] || raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
}

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

function tokens(value) {
  return String(value || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Z0-9]+/).filter(Boolean);
}

// Orientação que vale para o partido: a do próprio partido; senão a da federação ou bloco que o contém.
function partyOrientation(orientations, party) {
  const partyTokens = tokens(party).join(' ');
  if (!partyTokens) return null;
  const leaders = orientations.filter((item) => !['GOVERNO', 'OPOSICAO', 'MAIORIA', 'MINORIA'].includes(tokens(item.who).join(' ')));
  const exact = leaders.find((item) => tokens(item.who).join(' ') === partyTokens);
  if (exact) return exact;
  const partyParts = tokens(party);
  return leaders.find((item) => {
    const whoTokens = tokens(item.who);
    if (!['FDR', 'BL', 'BLOCO', 'FEDERACAO'].includes(whoTokens[0])) return false;
    return partyParts.every((part) => whoTokens.includes(part));
  }) || null;
}

function namedOrientation(orientations, name) {
  return orientations.find((item) => tokens(item.who).join(' ') === name) || null;
}

class VoteIndex {
  constructor(config, { fetcher = fetchJson, now = () => new Date() } = {}) {
    this.config = config;
    this.fetcher = (url) => fetcher(url, config);
    this.now = now;
    this.filePath = path.join(config.dataDir, 'vote-index.json');
    this.data = null;
    this.refreshing = null;
    this.refreshHours = Number(config.voteIndexRefreshHours || 24);
  }

  async load() {
    try {
      const stored = JSON.parse(await fs.readFile(this.filePath, 'utf8'));
      if (stored.version === INDEX_VERSION) this.data = stored;
    } catch {
      this.data = null;
    }
    return this.data;
  }

  isStale() {
    if (!this.data?.builtAt) return true;
    return this.now().getTime() - new Date(this.data.builtAt).getTime() > this.refreshHours * 3600000;
  }

  // Dispara a atualização em segundo plano sem bloquear quem pediu o card.
  ensureFresh() {
    if (this.isStale() && !this.refreshing) {
      this.refresh().catch((error) => console.error('Falha ao atualizar o índice de votações:', error.message));
    }
    return this.refreshing;
  }

  async refresh() {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const to = this.now();
      const from = new Date(to.getTime() - WINDOW_DAYS * 86400000);
      const previous = this.data;
      const [camara, senado] = await Promise.allSettled([
        this.buildCamara(isoDay(from), isoDay(to)),
        this.buildSenado(isoDay(from), isoDay(to)),
      ]);
      // Casa que falhou mantém o índice anterior, marcado como não reconfirmado.
      const house = (result, key) => (result.status === 'fulfilled'
        ? { status: 'OK', from: isoDay(from), to: isoDay(to), builtAt: to.toISOString(), votes: result.value }
        : { ...(previous?.houses?.[key] || { votes: [] }), status: previous?.houses?.[key]?.votes?.length ? 'STALE' : 'ERROR', error: result.reason?.message || 'falha' });
      this.data = {
        version: INDEX_VERSION,
        builtAt: to.toISOString(),
        criteria: 'Votações nominais em plenário sobre PEC, MPV, PLP ou PL. Requerimentos e votações simbólicas não entram.',
        houses: { CAMARA: house(camara, 'CAMARA'), SENADO: house(senado, 'SENADO') },
      };
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const temporary = `${this.filePath}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(this.data));
      await fs.rename(temporary, this.filePath);
      return this.data;
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  async buildCamara(from, to) {
    const listed = [];
    // Cerca de 1.600 votações por trimestre, quase todas simbólicas (emendas, requerimentos).
    for (let page = 1; page <= 40; page += 1) {
      const payload = await this.fetcher(`${CAMARA}/votacoes?idOrgao=180&dataInicio=${from}&dataFim=${to}&itens=100&pagina=${page}&ordem=DESC&ordenarPor=dataHoraRegistro`);
      const rows = payload?.dados || [];
      listed.push(...rows);
      if (rows.length < 100 || !(payload.links || []).some((link) => link.rel === 'next')) break;
    }
    const relevant = listed.filter((vote) => isRelevantMatter(vote.descricao) && matterLabel(vote.proposicaoObjeto || vote.descricao));
    const built = await mapWithConcurrency(relevant, 4, async (vote) => {
      const roll = (await this.fetcher(`${CAMARA}/votacoes/${encodeURIComponent(vote.id)}/votos`))?.dados || [];
      if (!roll.length) return null; // votação simbólica: não há voto individual registrado
      const [detail, orientations] = await Promise.all([
        this.fetcher(`${CAMARA}/votacoes/${encodeURIComponent(vote.id)}`).catch(() => null),
        this.fetcher(`${CAMARA}/votacoes/${encodeURIComponent(vote.id)}/orientacoes`).catch(() => null),
      ]);
      const matter = matterLabel(vote.proposicaoObjeto || vote.descricao);
      const [type, numberYear] = matter.split(' ');
      const [number, year] = numberYear.split('/');
      const affected = (detail?.dados?.proposicoesAfetadas || [])
        .find((item) => item.siglaTipo === type && String(item.numero) === number && String(item.ano) === year);
      const votes = {};
      for (const item of roll) {
        const deputy = item.deputado_ || item.deputado || {};
        if (deputy.id) votes[String(deputy.id)] = { vote: voteLabel(item.tipoVoto), party: deputy.siglaPartido || null };
      }
      return {
        house: 'CAMARA',
        id: String(vote.id),
        date: vote.dataHoraRegistro || vote.data || null,
        matter,
        proposalId: affected?.id ? String(affected.id) : null,
        ementa: affected?.ementa ? String(affected.ementa).split(/\n\s*NOVA EMENTA:/i).pop().trim() : null,
        description: vote.descricao || 'Votação nominal',
        approved: vote.aprovacao === 1 ? true : vote.aprovacao === 0 ? false : null,
        orientations: (orientations?.dados || [])
          .filter((item) => item.orientacaoVoto)
          .map((item) => ({ who: item.siglaPartidoBloco, vote: voteLabel(item.orientacaoVoto) })),
        officialUrl: `${CAMARA}/votacoes/${encodeURIComponent(vote.id)}/votos`,
        votes,
      };
    });
    const nominal = built.filter(Boolean);
    const documents = await this.camaraDocuments([...new Set(nominal.map((vote) => vote.proposalId).filter(Boolean))]);
    for (const vote of nominal) {
      const docs = documents.get(vote.proposalId);
      vote.documents = docs?.documents || [];
      vote.proposalUrl = docs?.pageUrl || null;
    }
    return nominal;
  }

  async camaraDocuments(proposalIds) {
    const result = new Map();
    await mapWithConcurrency(proposalIds, 3, async (id) => {
      const [proposal, related] = await Promise.all([
        this.fetcher(`${CAMARA}/proposicoes/${encodeURIComponent(id)}`).catch(() => null),
        this.fetcher(`${CAMARA}/proposicoes/${encodeURIComponent(id)}/relacionadas`).catch(() => null),
      ]);
      const documents = [];
      if (proposal?.dados?.urlInteiroTeor) documents.push({ kind: 'TEXT', label: 'Texto original', url: proposal.dados.urlInteiroTeor });
      const rows = (related?.dados || []).sort((left, right) => Number(right.id) - Number(left.id));
      const reports = rows.filter((item) => CAMARA_REPORT_TYPES.has(item.siglaTipo)).slice(0, 2);
      const separate = rows.filter((item) => CAMARA_SEPARATE_VOTE_TYPES.has(item.siglaTipo)).slice(0, 2);
      const details = await mapWithConcurrency([...reports, ...separate], 2, async (item) => (await this.fetcher(`${CAMARA}/proposicoes/${encodeURIComponent(item.id)}`))?.dados || null);
      details.forEach((item, index) => {
        if (!item?.urlInteiroTeor) return;
        const separateVote = index >= reports.length;
        documents.push({
          kind: separateVote ? 'SEPARATE_VOTE' : 'REPORT',
          label: separateVote ? 'Voto em separado (posição divergente)' : (item.descricaoTipo || 'Parecer do relator'),
          url: item.urlInteiroTeor,
        });
      });
      result.set(id, { documents, pageUrl: `https://www.camara.leg.br/proposicoesWeb/fichadetramitacao?idProposicao=${encodeURIComponent(id)}` });
    });
    return result;
  }

  async buildSenado(from, to) {
    const rows = await this.fetcher(`${SENADO}/votacao?dataInicio=${from}&dataFim=${to}`);
    if (!Array.isArray(rows)) throw new Error('Formato inesperado do Senado');
    const relevant = rows.filter((row) => matterLabel(row.identificacao || `${row.sigla || ''} ${row.numero || ''}/${row.ano || ''}`) && row.votos?.length);
    const days = [...new Set(relevant.map((row) => String(row.dataSessao || '').replace(/-/g, '')).filter(Boolean))];
    const orientationBySequence = new Map();
    await mapWithConcurrency(days, 3, async (day) => {
      const payload = await this.fetcher(`${SENADO}/plenario/votacao/orientacaoBancada/${day}`).catch(() => null);
      for (const vote of payload?.votacoes || []) {
        orientationBySequence.set(String(vote.sequencialVotacao), (vote.orientacoesLideranca || [])
          .filter((item) => item.partido && item.voto)
          .map((item) => ({ who: item.partido, vote: voteLabel(item.voto) })));
      }
    });
    const processes = [...new Set(relevant.map((row) => row.idProcesso).filter(Boolean))];
    const documents = new Map();
    await mapWithConcurrency(processes, 3, async (id) => {
      const payload = await this.fetcher(`${SENADO}/processo/${encodeURIComponent(id)}`).catch(() => null);
      if (payload) documents.set(id, senateDocuments(payload));
    });
    return relevant.map((row) => {
      const votes = {};
      for (const item of row.votos) votes[String(item.codigoParlamentar)] = { vote: voteLabel(item.siglaVotoParlamentar), party: item.siglaPartidoParlamentar || null };
      return {
        house: 'SENADO',
        id: String(row.codigoSessaoVotacao),
        date: row.dataSessao || null,
        matter: matterLabel(row.identificacao || `${row.sigla} ${row.numero}/${row.ano}`),
        proposalId: row.codigoMateria ? String(row.codigoMateria) : null,
        ementa: row.ementa || null,
        description: row.descricaoVotacao || 'Votação nominal',
        approved: row.resultadoVotacao === 'A' ? true : row.resultadoVotacao === 'R' ? false : null,
        secret: row.votacaoSecreta === 'S',
        orientations: orientationBySequence.get(String(row.sequencialVotacao)) || [],
        officialUrl: row.codigoMateria ? `https://www25.senado.leg.br/web/atividade/materias/-/materia/${encodeURIComponent(row.codigoMateria)}` : `${SENADO}/votacao?dataInicio=${row.dataSessao}&dataFim=${row.dataSessao}`,
        proposalUrl: row.codigoMateria ? `https://www25.senado.leg.br/web/atividade/materias/-/materia/${encodeURIComponent(row.codigoMateria)}` : null,
        documents: documents.get(row.idProcesso) || [],
        votes,
      };
    });
  }

  status() {
    if (!this.data) return { status: 'EMPTY', builtAt: null };
    return {
      builtAt: this.data.builtAt,
      houses: Object.fromEntries(Object.entries(this.data.houses).map(([key, value]) => [key, { status: value.status, from: value.from, to: value.to, count: value.votes.length }])),
    };
  }

  // Votos de uma pessoa: os 5 mais recentes em que registrou voto, mais participação e alinhamento.
  forMember(chamber, memberId) {
    const house = this.data?.houses?.[chamber];
    if (!house || (house.status === 'ERROR' && !house.votes.length)) return { state: 'UNAVAILABLE' };
    const id = String(memberId);
    const sessions = [...house.votes].sort((left, right) => String(right.date).localeCompare(String(left.date)) || right.id.localeCompare(left.id, undefined, { numeric: true }));
    const mine = sessions.map((session) => ({ session, own: session.votes[id] || null }));
    const appearsAt = mine.filter((item) => item.own);
    // O Senado lista todos os senadores em exercício, com o motivo de quem não votou (licença, missão).
    // A Câmara lista só quem registrou voto, sem motivo: conta todas as votações do período e avisa isso.
    const eligible = chamber === 'SENADO' ? appearsAt : mine;
    const cast = eligible.filter((item) => CAST_VOTES.has(item.own?.vote));
    let partyComparable = 0;
    let partyFollowed = 0;
    let governmentComparable = 0;
    let governmentSame = 0;
    let oppositionComparable = 0;
    let oppositionSame = 0;
    const items = [];
    for (const { session, own } of appearsAt) {
      const party = partyOrientation(session.orientations, own.party);
      const government = namedOrientation(session.orientations, 'GOVERNO');
      const opposition = namedOrientation(session.orientations, 'OPOSICAO');
      if (SIDE_VOTES.has(own.vote) && SIDE_VOTES.has(party?.vote)) {
        partyComparable += 1;
        if (party.vote === own.vote) partyFollowed += 1;
      }
      if (SIDE_VOTES.has(own.vote) && SIDE_VOTES.has(government?.vote)) {
        governmentComparable += 1;
        if (government.vote === own.vote) governmentSame += 1;
      }
      // Governo e oposição sempre lado a lado: nenhum dos dois vira régua sozinho.
      if (SIDE_VOTES.has(own.vote) && SIDE_VOTES.has(opposition?.vote)) {
        oppositionComparable += 1;
        if (opposition.vote === own.vote) oppositionSame += 1;
      }
      if (items.length < MAX_ITEMS_PER_MEMBER && CAST_VOTES.has(own.vote)) {
        items.push({
          id: session.id,
          matter: session.matter,
          date: session.date,
          vote: own.vote,
          partyAtVote: own.party,
          approved: session.approved,
          description: session.description,
          ementa: session.ementa,
          secret: Boolean(session.secret),
          orientations: {
            party: party ? { who: party.who, vote: party.vote } : null,
            government: government ? government.vote : null,
            opposition: opposition ? opposition.vote : null,
          },
          documents: session.documents || [],
          officialUrl: session.officialUrl,
          proposalUrl: session.proposalUrl || null,
        });
      }
    }
    return {
      state: items.length ? 'AVAILABLE' : 'EMPTY',
      houseStatus: house.status,
      period: { from: house.from, to: house.to },
      builtAt: house.builtAt || this.data.builtAt,
      items,
      participation: eligible.length ? {
        cast: cast.length,
        total: eligible.length,
        note: chamber === 'SENADO'
          ? 'Conta só as votações em que a pessoa estava em exercício. Licença e missão oficial aparecem como não votou.'
          : 'A Câmara não informa o motivo de quem não votou (licença, missão oficial, suplente fora do cargo).',
      } : null,
      alignment: {
        party: partyComparable ? { same: partyFollowed, total: partyComparable } : null,
        government: governmentComparable ? { same: governmentSame, total: governmentComparable } : null,
        opposition: oppositionComparable ? { same: oppositionSame, total: oppositionComparable } : null,
      },
    };
  }
}

function senateDocuments(payload) {
  const all = [];
  for (const autuacao of payload.autuacoes || []) {
    for (const informe of autuacao.informesLegislativos || []) {
      for (const document of informe.documentosAssociados || []) all.push(document);
    }
  }
  const unique = [...new Map(all.filter((item) => item.url).map((item) => [item.id, item])).values()]
    .sort((left, right) => String(right.data).localeCompare(String(left.data)));
  const text = unique.filter((item) => /^(PROPOSTA|PROJETO|MEDIDA)_/.test(item.siglaTipo || '')).at(-1);
  const reports = unique.filter((item) => ['PARECER', 'RELATORIO'].includes(item.siglaTipo)).slice(0, 2);
  const separate = unique.filter((item) => /VOTO_?(EM_)?SEPARADO/.test(item.siglaTipo || '')).slice(0, 2);
  return [
    text ? { kind: 'TEXT', label: 'Texto original', url: text.url } : null,
    ...reports.map((item) => ({ kind: 'REPORT', label: item.siglaTipo === 'RELATORIO' ? 'Relatório do relator' : `Parecer ${item.identificacao || ''}`.trim(), url: item.url })),
    ...separate.map((item) => ({ kind: 'SEPARATE_VOTE', label: 'Voto em separado (posição divergente)', url: item.url })),
  ].filter(Boolean);
}

module.exports = { VoteIndex, partyOrientation, senateDocuments, voteLabel, INDEX_VERSION };
