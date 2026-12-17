const { personMatches } = require('./editorial');

// Card "Mandato": seis linhas fixas, iguais para todas as candidaturas e na mesma ordem.
// Linha sem dado mostra o estado (não encontrado, fonte não cobre, indisponível); nunca some.

const ROW_ORDER = ['office', 'promises', 'votes', 'cases', 'checks', 'updated'];
const STAGE_LABELS = {
  CITED: 'Citado em ato oficial',
  INVESTIGATED: 'Investigado formalmente',
  CHARGED: 'Denunciado',
  DEFENDANT: 'Réu',
  CONVICTED_APPEALABLE: 'Condenado, cabe recurso',
  CONVICTED_FINAL: 'Condenado, sem recurso (trânsito em julgado)',
  DISMISSED: 'Arquivado',
  ACQUITTED: 'Absolvido',
  TIME_BARRED: 'Prescrito',
  AGREEMENT: 'Acordo homologado',
};
const VERDICT_LABELS = {
  CONFIRMED: 'confirmada',
  IMPRECISE: 'imprecisa ou sem contexto',
  FALSE: 'falsa',
  NO_EVIDENCE: 'sem evidência suficiente',
};
const PROMISE_LABELS = {
  DONE: 'cumpridas',
  PARTIAL: 'cumpridas em parte',
  IN_PROGRESS: 'em andamento',
  NOT_STARTED: 'não iniciadas',
  ABANDONED: 'abandonadas',
  NO_INFORMATION: 'sem informação',
};

function personKeys(candidate) {
  const keys = [{ scheme: 'TSE_SQ', value: String(candidate.id) }];
  const link = candidate.legislative;
  if (link?.chamber === 'CAMARA') keys.push({ scheme: 'CAMARA_ID', value: String(link.memberId) });
  if (link?.chamber === 'SENADO') keys.push({ scheme: 'SENADO_CODIGO', value: String(link.memberId) });
  return keys;
}

function countBy(items, field, labels) {
  const counts = new Map();
  for (const item of items) counts.set(item[field], (counts.get(item[field]) || 0) + 1);
  return Object.keys(labels)
    .filter((key) => counts.has(key))
    .map((key) => ({ key, label: labels[key], count: counts.get(key) }));
}

function officeRow(candidate) {
  const link = candidate.legislative;
  if (!link) {
    return {
      state: 'NONE',
      summary: 'Sem mandato federal em exercício encontrado nas fontes consultadas',
      coverage: 'Câmara e Senado são acompanhados hoje. Assembleias, governos estaduais e prefeituras entram por etapas, com o mesmo critério para todos.',
    };
  }
  const isSenate = link.chamber === 'SENADO';
  return {
    state: link.reconfirmed === false ? 'NOT_RECONFIRMED' : 'VERIFIED',
    summary: `${isSenate ? 'Senado Federal' : 'Câmara dos Deputados'}, em exercício (${link.uf || candidate.uf})`,
    party: link.party || null,
    linkMethod: link.matchMethod || null,
    note: link.reconfirmed === false ? 'Vínculo herdado da última consulta: a Casa não respondeu na atualização mais recente.' : null,
    officialUrl: link.profileUrl || null,
  };
}

function promisesRow(promises) {
  if (!promises.length) {
    return {
      state: 'NOT_TRACKED',
      summary: 'Promessas ainda não acompanhadas',
      coverage: 'O acompanhamento começa pelos mandatos de 2027, usando o plano registrado no TSE e só mudando de estado com evidência oficial.',
      items: [],
    };
  }
  const counts = countBy(promises, 'state', PROMISE_LABELS);
  return {
    state: 'AVAILABLE',
    total: promises.length,
    counts,
    summary: `${promises.length} ${promises.length === 1 ? 'promessa' : 'promessas'}: ${counts.map((item) => `${item.count} ${item.label}`).join(', ')}`,
    items: promises.map((item) => ({
      text: item.text,
      state: item.state,
      stateLabel: PROMISE_LABELS[item.state],
      withinOfficePowers: item.withinOfficePowers,
      planUrl: item.planUrl,
      planPage: item.planPage,
      evidenceUrl: item.evidenceUrl || null,
      updatedAt: item.updatedAt,
    })),
  };
}

function votesRow(candidate, legislative, legislativeState, propositions) {
  if (!candidate.legislative) {
    return { state: 'NOT_APPLICABLE', summary: 'Sem votações: não exerce mandato no Congresso', items: [] };
  }
  if (legislativeState === 'UNAVAILABLE' || !legislative) {
    return { state: 'UNAVAILABLE', summary: 'Fonte oficial fora do ar agora; tente mais tarde', items: [] };
  }
  const votes = (legislative.activity?.recentVotes || []).filter((vote) => vote.matter).slice(0, 5);
  if (!votes.length) {
    // Só afirma "nenhuma votação" quando a fonte respondeu; sem resposta, diz que está indisponível.
    const sourceAnswered = legislative.activity?.votesAvailable === true;
    return {
      state: sourceAnswered ? 'EMPTY' : 'UNAVAILABLE',
      summary: sourceAnswered ? 'Nenhuma votação nominal de PEC, MP, PLP ou PL no período consultado' : 'Fonte oficial de votações não respondeu agora; tente mais tarde',
      items: [],
    };
  }
  return {
    state: 'AVAILABLE',
    criteria: 'Votações nominais em plenário sobre PEC, MP, PLP ou PL, mais recentes primeiro. Ninguém escolhe à mão quais aparecem.',
    summary: `${votes.length} ${votes.length === 1 ? 'votação recente' : 'votações recentes'}`,
    items: votes.map((vote) => {
      const reviewed = propositions[vote.matter] || null;
      return {
        matter: vote.matter,
        date: vote.date,
        vote: vote.vote,
        approved: vote.approved ?? null,
        description: vote.description,
        officialUrl: vote.officialUrl,
        details: reviewed ? {
          whatChanges: reviewed.whatChanges,
          affected: reviewed.affected,
          impact: reviewed.impact,
          argumentFor: reviewed.argumentFor,
          argumentAgainst: reviewed.argumentAgainst,
          reviewedAt: reviewed.reviewedAt,
        } : null,
      };
    }),
  };
}

function casesRow(cases) {
  if (!cases.length) {
    return { state: 'EMPTY', summary: 'Nenhum processo com ato oficial nas fontes revisadas', items: [] };
  }
  const items = cases.map((item) => {
    const current = item.stages.at(-1);
    return {
      court: item.court,
      caseNumber: item.caseNumber,
      caseType: item.caseType,
      currentStage: current.stage,
      currentStageLabel: STAGE_LABELS[current.stage],
      stages: item.stages.map((stage) => ({ ...stage, label: STAGE_LABELS[stage.stage] })),
      reply: item.reply || null,
    };
  });
  return {
    state: 'AVAILABLE',
    summary: `${items.length} ${items.length === 1 ? 'processo' : 'processos'}: ${items.map((item) => `${item.currentStageLabel.toLowerCase()} (${item.court})`).join('; ')}`,
    notice: 'Ninguém é considerado culpado até o trânsito em julgado (Constituição, art. 5º, LVII).',
    items,
  };
}

function checksRow(checks) {
  if (!checks.length) {
    return { state: 'EMPTY', summary: 'Nenhuma frase checada por agências independentes', items: [] };
  }
  const counts = countBy(checks, 'verdict', VERDICT_LABELS);
  const sorted = [...checks].sort((left, right) => right.checkedAt.localeCompare(left.checkedAt));
  return {
    state: 'AVAILABLE',
    summary: `${checks.length} ${checks.length === 1 ? 'frase checada' : 'frases checadas'}: ${counts.map((item) => `${item.count} ${item.label}`).join(', ')}`,
    counts,
    items: sorted.map((check) => ({
      claim: check.claim,
      claimant: check.claimant,
      saidAt: check.saidAt || null,
      verdict: check.verdict,
      verdictLabel: VERDICT_LABELS[check.verdict],
      originalLabel: check.originalLabel,
      agencyName: check.agencyName,
      url: check.url,
      checkedAt: check.checkedAt,
      reply: check.reply || null,
    })),
  };
}

function buildMandateCard(candidate, { editorial, legislative = null, legislativeState = 'NO_VERIFIED_MANDATE', now = new Date() }) {
  const keys = personKeys(candidate);
  const mine = (items) => items.filter((item) => personMatches(item, keys));
  const rows = {
    office: officeRow(candidate),
    promises: promisesRow(mine(editorial.promises)),
    votes: votesRow(candidate, legislative, legislativeState, editorial.propositions),
    cases: casesRow(mine(editorial.cases)),
    checks: checksRow(mine(editorial.checks)),
    updated: {
      state: 'AVAILABLE',
      generatedAt: now.toISOString(),
      legislativeFetchedAt: legislative?.source?.fetchedAt || null,
      sources: [
        legislative?.source ? { name: legislative.source.name, url: legislative.source.url } : null,
        { name: 'Revisão editorial do VotoClaro (histórico público no Git)', url: 'https://github.com/Lucas-Coelho-Dev/VotoClaro/commits/main/editorial' },
      ].filter(Boolean),
    },
  };
  return { order: ROW_ORDER, rows };
}

module.exports = { buildMandateCard, personKeys, ROW_ORDER, STAGE_LABELS, VERDICT_LABELS };
