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

const propositionsSchema = z.object({
  propositions: z.record(z.string().regex(/^(PEC|MPV|PLP|PL) \d{1,5}\/\d{4}$/), z.object({
    whatChanges: sourced,
    affected: z.array(z.string().trim().min(3).max(80)).max(6).default([]),
    impact: z.array(sourced.extend({ horizon: z.enum(['CURTO', 'MEDIO', 'LONGO']), date: isoDate })).default([]),
    argumentFor: sourced,
    argumentAgainst: sourced,
    reviewedAt: isoDate,
  })),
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

module.exports = { loadEditorial, personMatches, VERDICTS, CASE_STAGES, PROMISE_STATES };
