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

function historyView(history) {
  const items = history?.items || [];
  const mandates = items.filter((item) => item.elected === true);
  const others = items.filter((item) => item.elected !== true);
  return {
    loaded: history?.state === 'AVAILABLE',
    mandates: mandates.map(({ year, office, place, party, result, source }) => ({ year, office, place, party, result, source })),
    otherCandidacies: others.map(({ year, office, place, party, result, source }) => ({ year, office, place, party, result, source })),
  };
}

function officeRow(candidate, history) {
  const link = candidate.legislative;
  const past = historyView(history);
  const last = past.mandates[0];
  if (!link) {
    return {
      state: last ? 'PAST_ONLY' : 'NONE',
      summary: last
        ? `Último mandato: ${last.office.toLowerCase()}, ${last.place}, eleição de ${last.year}`
        : past.loaded && past.otherCandidacies.length
          ? 'Sem mandato anterior encontrado; já se candidatou antes'
          : 'Sem mandato encontrado nas fontes consultadas',
      ...past,
      coverage: past.loaded
        ? 'Eleições de 2014 a 2024 no TSE, ligadas pelo CPF exato. O cargo em exercício hoje é confirmado na Câmara e no Senado; Assembleias, governos e prefeituras entram por etapas.'
        : 'O histórico de eleições anteriores ainda não foi carregado neste servidor.',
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
    ...past,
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

const DIMENSION_LABELS = {
  RENDA_E_CUSTO_DE_VIDA: 'Renda e custo de vida',
  TRABALHO: 'Trabalho',
  SAUDE: 'Saúde',
  EDUCACAO: 'Educação',
  SEGURANCA: 'Segurança',
  DIREITOS: 'Direitos',
  AMBIENTE_E_CIDADE: 'Ambiente e cidade',
  CONTAS_PUBLICAS: 'Contas públicas',
};
const DIRECTION_LABELS = { AUMENTA: 'aumenta', REDUZ: 'reduz', AMBIGUO: 'efeito incerto', SEM_EFEITO_ESPERADO: 'sem efeito esperado' };
const HORIZON_LABELS = { CURTO: 'até 1 ano', MEDIO: '1 a 5 anos', LONGO: 'mais de 5 anos' };
const GRADE_LABELS = {
  A: 'medido em política já aplicada',
  B: 'estimativa oficial',
  C: 'argumento de parte interessada',
  D: 'sem estimativa pública',
};
const DEPENDENCY_LABELS = { REGULAMENTACAO: 'regulamentação', ORCAMENTO: 'dinheiro no orçamento', ESTADOS_E_MUNICIPIOS: 'estados e municípios', OUTRA_LEI: 'outra lei' };

// Grau de certeza do conjunto = o do elo mais fraco entre os efeitos publicados.
function certainty(effects) {
  const worst = effects.map((effect) => effect.grade).sort().at(-1);
  return { A: 'alta', B: 'média', C: 'baixa', D: 'baixa' }[worst] || 'baixa';
}

function impactView(assessment) {
  if (!assessment) return null;
  const groups = new Map(assessment.groups.map((group) => [group.id, group]));
  const dependsOn = [...new Set(assessment.mechanisms.flatMap((item) => item.dependsOn))];
  return {
    plainSummary: assessment.plainSummary,
    textAnalysed: assessment.textAnalysed,
    dependsOn: dependsOn.map((item) => DEPENDENCY_LABELS[item]),
    groups: assessment.groups.map((group) => ({ name: group.name, size: group.size || null })),
    effects: assessment.effects.map((effect) => ({
      group: groups.get(effect.group).name,
      dimension: DIMENSION_LABELS[effect.dimension],
      direction: effect.direction,
      directionLabel: DIRECTION_LABELS[effect.direction],
      horizon: effect.horizon,
      horizonLabel: HORIZON_LABELS[effect.horizon],
      text: effect.text,
      magnitude: effect.magnitude || null,
      grade: effect.grade,
      gradeLabel: GRADE_LABELS[effect.grade],
      source: effect.source,
      url: effect.url,
    })),
    costs: assessment.costs.map((cost) => ({ ...cost, gradeLabel: GRADE_LABELS[cost.grade] })),
    costsSearched: assessment.costs.length ? [] : assessment.costsSearched,
    risks: assessment.risks.map((risk) => ({ ...risk, gradeLabel: GRADE_LABELS[risk.grade] })),
    argumentFor: assessment.argumentFor,
    argumentAgainst: assessment.argumentAgainst,
    followUp: assessment.followUp,
    observed: assessment.observed,
    certainty: certainty(assessment.effects),
    reviewedAt: assessment.review.reviewedAt,
  };
}

function votesRow(candidate, memberVotes, propositions) {
  if (!candidate.legislative) {
    return { state: 'NOT_APPLICABLE', summary: 'Sem votações: não exerce mandato no Congresso', items: [] };
  }
  if (!memberVotes || memberVotes.state === 'UNAVAILABLE') {
    return { state: 'UNAVAILABLE', summary: 'Índice de votações ainda não montado ou fonte fora do ar; tente mais tarde', items: [] };
  }
  const criteria = 'Votações nominais em plenário sobre PEC, MP, PLP ou PL, mais recentes primeiro. Ninguém escolhe à mão quais aparecem.';
  const brDate = (value) => String(value).slice(0, 10).split('-').reverse().join('/');
  const period = memberVotes.period?.from ? `de ${brDate(memberVotes.period.from)} a ${brDate(memberVotes.period.to)}` : null;
  if (!memberVotes.items.length) {
    return {
      state: 'EMPTY',
      criteria,
      period,
      summary: 'Nenhum voto registrado em votação nominal de PEC, MP, PLP ou PL no período',
      participation: memberVotes.participation,
      items: [],
    };
  }
  const { participation, alignment } = memberVotes;
  return {
    state: memberVotes.houseStatus === 'STALE' ? 'NOT_RECONFIRMED' : 'AVAILABLE',
    criteria,
    period,
    builtAt: memberVotes.builtAt,
    summary: participation
      ? `Votou em ${participation.cast} de ${participation.total} votações nominais do período`
      : `${memberVotes.items.length} votações recentes`,
    participation,
    alignment,
    items: memberVotes.items.map((vote) => ({
      ...vote,
      impact: impactView(propositions[vote.matter]),
    })),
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

function buildMandateCard(candidate, { editorial, memberVotes = null, history = null, now = new Date() }) {
  const keys = personKeys(candidate);
  const mine = (items) => items.filter((item) => personMatches(item, keys));
  const rows = {
    office: officeRow(candidate, history),
    promises: promisesRow(mine(editorial.promises)),
    votes: votesRow(candidate, memberVotes, editorial.propositions),
    cases: casesRow(mine(editorial.cases)),
    checks: checksRow(mine(editorial.checks)),
    updated: {
      state: 'AVAILABLE',
      generatedAt: now.toISOString(),
      votesIndexedAt: memberVotes?.builtAt || null,
      sources: [
        candidate.legislative?.chamber === 'CAMARA' ? { name: 'Câmara dos Deputados: dados abertos de votações', url: 'https://dadosabertos.camara.leg.br/swagger/api.html' } : null,
        candidate.legislative?.chamber === 'SENADO' ? { name: 'Senado Federal: dados abertos de votações', url: 'https://legis.senado.leg.br/dadosabertos/docs/' } : null,
        { name: 'Revisão editorial do VotoClaro (histórico público no Git)', url: 'https://github.com/Lucas-Coelho-Dev/VotoClaro/commits/main/editorial' },
      ].filter(Boolean),
    },
  };
  return { order: ROW_ORDER, rows };
}

module.exports = { buildMandateCard, impactView, personKeys, ROW_ORDER, STAGE_LABELS, VERDICT_LABELS };
