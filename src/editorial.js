const fs = require('fs');
const path = require('path');
const { z } = require('zod');

// Dados editoriais revisados (editorial/*.json). Validados com regras estritas:
// fonte https obrigatória, pessoa por identificador oficial, veredito só de agência listada.

const VERDICTS = ['CONFIRMED', 'IMPRECISE', 'FALSE', 'NO_EVIDENCE'];
const CASE_STAGES = [
  'CITED', 'INVESTIGATED', 'CHARGED', 'DEFENDANT', 'CONVICTED_APPEALABLE', 'CONVICTED_FINAL',
  'DISMISSED', 'ACQUITTED', 'TIME_BARRED', 'AGREEMENT',
];
const PROMISE_STATES = ['NOT_STARTED', 'IN_PROGRESS', 'DONE', 'PARTIAL', 'ABANDONED', 'NO_INFORMATION'];
const PERSON_SCHEMES = ['TSE_SQ', 'CAMARA_ID', 'SENADO_CODIGO'];

const httpsUrl = z.string().url().refine((value) => value.startsWith('https://'), 'link precisa ser https');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
const sourced = z.object({ text: z.string().trim().min(3).max(400), source: z.string().trim().min(3).max(160), url: httpsUrl });
const personKey = z.object({ scheme: z.enum(PERSON_SCHEMES), value: z.string().regex(/^\d{1,20}$/) });
const reply = z.object({ text: z.string().trim().min(3).max(1200), date: isoDate, channel: z.string().trim().min(3).max(120) }).optional();

const agenciesSchema = z.object({
  note: z.string().optional(),
  agencies: z.array(z.object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(2),
    domains: z.array(z.string().min(3)).min(1),
    labels: z.record(z.string(), z.enum(VERDICTS)),
  })).min(1),
});

const checksSchema = z.object({
  checks: z.array(z.object({
    id: z.string().min(1),
    person: personKey,
    claim: z.string().trim().min(5).max(400),
    claimant: z.enum(['SELF', 'THIRD_PARTY']),
    saidAt: isoDate.optional(),
    agency: z.string(),
    originalLabel: z.string().min(2),
    url: httpsUrl,
    checkedAt: isoDate,
    reply,
  })),
});

const casesSchema = z.object({
  cases: z.array(z.object({
    id: z.string().min(1),
    person: personKey,
    court: z.string().trim().min(2).max(120),
    caseNumber: z.string().trim().min(3).max(60),
    caseType: z.string().trim().min(3).max(120),
    isPublic: z.literal(true),
    stages: z.array(z.object({ stage: z.enum(CASE_STAGES), date: isoDate, documentUrl: httpsUrl })).min(1),
    reply,
  })),
});

// Análise de impacto: cadeia dispositivo -> mecanismo -> grupo -> efeito -> prazo -> custo, cada elo com fonte.
// Ver editorial/IMPACTO.md. Números só com evidência medida (A) ou estimativa oficial (B).
const MECHANISMS = ['DINHEIRO_DIRETO', 'TRIBUTO_OU_PRECO', 'SERVICO_PUBLICO', 'REGRA_DE_CONDUTA', 'DIREITO_OU_GARANTIA', 'MERCADO_E_TRABALHO', 'CONTAS_PUBLICAS', 'ORGANIZACAO_DO_ESTADO'];
const DIMENSIONS = ['RENDA_E_CUSTO_DE_VIDA', 'TRABALHO', 'SAUDE', 'EDUCACAO', 'SEGURANCA', 'DIREITOS', 'AMBIENTE_E_CIDADE', 'CONTAS_PUBLICAS'];
const DIRECTIONS = ['AUMENTA', 'REDUZ', 'AMBIGUO', 'SEM_EFEITO_ESPERADO'];
const HORIZONS = ['CURTO', 'MEDIO', 'LONGO'];
const EVIDENCE_GRADES = ['A', 'B', 'C', 'D'];
const DEPENDENCIES = ['REGULAMENTACAO', 'ORCAMENTO', 'ESTADOS_E_MUNICIPIOS', 'OUTRA_LEI'];
const graded = z.object({ grade: z.enum(EVIDENCE_GRADES), source: z.string().trim().min(3).max(160), url: httpsUrl });

const assessmentSchema = z.object({
  textAnalysed: z.object({ label: z.string().trim().min(3).max(160), url: httpsUrl, date: isoDate }),
  plainSummary: z.string().trim().min(10).max(300),
  mechanisms: z.array(z.object({
    type: z.enum(MECHANISMS),
    provision: z.string().trim().min(2).max(60),
    summary: z.string().trim().min(5).max(240),
    selfExecuting: z.boolean(),
    dependsOn: z.array(z.enum(DEPENDENCIES)).default([]),
  }).refine((item) => item.selfExecuting || item.dependsOn.length, 'dispositivo que não vale sozinho precisa dizer do que depende')).min(1),
  groups: z.array(z.object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().trim().min(3).max(80),
    size: z.object({ text: z.string().trim().min(2).max(80), year: z.number().int().min(1990).max(2100), source: z.string().min(3).max(160), url: httpsUrl }).optional(),
  })).min(1),
  effects: z.array(graded.extend({
    group: z.string(),
    dimension: z.enum(DIMENSIONS),
    direction: z.enum(DIRECTIONS),
    horizon: z.enum(HORIZONS),
    text: z.string().trim().min(5).max(240),
    magnitude: z.string().trim().min(2).max(120).optional(),
  }).refine((item) => !item.magnitude || ['A', 'B'].includes(item.grade), 'número só com evidência medida (A) ou estimativa oficial (B)')).min(1),
  costs: z.array(graded.extend({ who: z.string().trim().min(3).max(80), text: z.string().trim().min(5).max(240) })).default([]),
  costsSearched: z.array(z.object({ source: z.string().min(3).max(160), url: httpsUrl })).default([]),
  risks: z.array(graded.extend({ text: z.string().trim().min(5).max(240) })).default([]),
  argumentFor: sourced,
  argumentAgainst: sourced,
  followUp: z.array(z.object({ indicator: z.string().trim().min(5).max(160), source: z.string().min(3).max(160), url: httpsUrl, checkAt: isoDate })).default([]),
  observed: z.array(z.object({ date: isoDate, text: z.string().trim().min(5).max(240), source: z.string().min(3).max(160), url: httpsUrl })).default([]),
  review: z.object({
    analyst: z.string().trim().min(2).max(80),
    reviewer: z.string().trim().min(2).max(80),
    reviewedAt: isoDate,
    checklist: z.object({ swapTest: z.literal(true), neutralLanguage: z.literal(true), symmetry: z.literal(true), noOverallVerdict: z.literal(true), factEstimateOpinionSeparated: z.literal(true) }),
  }).refine((item) => item.analyst.toLowerCase() !== item.reviewer.toLowerCase(), 'análise e revisão precisam de pessoas diferentes'),
}).superRefine((item, context) => {
  const groupIds = new Set(item.groups.map((group) => group.id));
  item.effects.forEach((effect, index) => {
    if (!groupIds.has(effect.group)) context.addIssue({ code: 'custom', path: ['effects', index, 'group'], message: `grupo ${effect.group} não declarado` });
  });
  // Ninguém publica só o lado bom: ou há custo com fonte, ou a lista de fontes consultadas que não acharam custo.
  if (!item.costs.length && !item.costsSearched.length) context.addIssue({ code: 'custom', path: ['costs'], message: 'informe quem paga ou as fontes consultadas que não identificaram custo' });
});

const propositionsSchema = z.object({
  propositions: z.record(z.string().regex(/^(PEC|MPV|PLP|PL) \d{1,5}\/\d{4}$/), assessmentSchema),
});

const promisesSchema = z.object({
  promises: z.array(z.object({
    id: z.string().min(1),
    person: personKey,
    text: z.string().trim().min(5).max(300),
    planUrl: httpsUrl,
    planPage: z.number().int().min(1),
    withinOfficePowers: z.enum(['YES', 'PARTIAL', 'NO']),
    state: z.enum(PROMISE_STATES),
    evidenceUrl: httpsUrl.optional(),
    updatedAt: isoDate,
  }).refine((item) => ['NOT_STARTED', 'NO_INFORMATION'].includes(item.state) || item.evidenceUrl, 'estado diferente de não iniciada exige evidência oficial')),
});

function readJson(dir, name) {
  return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
}

function hostMatches(url, domains) {
  const host = new URL(url).hostname.toLowerCase();
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function loadEditorial(dir) {
  const agencies = agenciesSchema.parse(readJson(dir, 'agencies.json')).agencies;
  const byAgency = new Map(agencies.map((agency) => [agency.id, agency]));
  const checks = checksSchema.parse(readJson(dir, 'claim-checks.json')).checks.map((check) => {
    const agency = byAgency.get(check.agency);
    if (!agency) throw new Error(`Checagem ${check.id}: agência ${check.agency} não está em agencies.json`);
    if (!hostMatches(check.url, agency.domains)) throw new Error(`Checagem ${check.id}: link fora do domínio da agência`);
    const verdict = agency.labels[check.originalLabel];
    if (!verdict) throw new Error(`Checagem ${check.id}: rótulo "${check.originalLabel}" sem correspondência em ${agency.id}`);
    return { ...check, agencyName: agency.name, verdict };
  });
  const cases = casesSchema.parse(readJson(dir, 'legal-cases.json')).cases.map((item) => ({
    ...item,
    stages: [...item.stages].sort((left, right) => left.date.localeCompare(right.date)),
  }));
  const propositions = propositionsSchema.parse(readJson(dir, 'propositions.json')).propositions;
  const promises = promisesSchema.parse(readJson(dir, 'promises.json')).promises;
  return { agencies, checks, cases, propositions, promises };
}

function personMatches(item, keys) {
  return keys.some((key) => key.scheme === item.person.scheme && key.value === item.person.value);
}

module.exports = { loadEditorial, personMatches, VERDICTS, CASE_STAGES, PROMISE_STATES, MECHANISMS, DIMENSIONS, DIRECTIONS, HORIZONS, EVIDENCE_GRADES };
