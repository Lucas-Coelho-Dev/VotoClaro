const { SOURCES } = require('./sources');

// Portão mínimo de publicação (VC-02): uma base nova só substitui a anterior
// se passar nestas verificações. Falhou, a versão anterior continua publicada.
const DEFAULT_LIMITS = {
  minRetainedRatio: 0.7,
  minRequiredFieldRatio: 0.99,
  maxUnmappedStatusRatio: 0.01,
};

const REQUIRED_FIELDS = ['id', 'ballotName', 'office', 'uf', 'party'];

class PublicationGateError extends Error {
  constructor(failures) {
    super(`Publicação bloqueada pelo portão de qualidade: ${failures.join(' | ')}`);
    this.name = 'PublicationGateError';
    this.failures = failures;
  }
}

function evaluatePublication(next, previous, limits = DEFAULT_LIMITS) {
  const failures = [];
  const candidates = next?.candidates || [];
  const previousCount = (previous?.candidates || []).length;

  if (!candidates.length) failures.push('a nova base não tem candidaturas');
  if (previousCount && candidates.length < previousCount * limits.minRetainedRatio) {
    failures.push(`queda de ${previousCount} para ${candidates.length} candidaturas`);
  }
  if (candidates.length) {
    for (const field of REQUIRED_FIELDS) {
      const present = candidates.filter((candidate) => candidate[field] !== undefined && candidate[field] !== null && String(candidate[field]).trim() !== '').length;
      if (present / candidates.length < limits.minRequiredFieldRatio) {
        failures.push(`campo ${field} ausente em ${candidates.length - present} candidaturas`);
      }
    }
    const unmapped = candidates.filter((candidate) => candidate.statusGroup === 'UNMAPPED').length;
    if (unmapped / candidates.length > limits.maxUnmappedStatusRatio) {
      failures.push(`${unmapped} situações sem correspondência conhecida`);
    }
  }
  return { ok: failures.length === 0, failures };
}

function assertPublishable(next, previous, limits) {
  const result = evaluatePublication(next, previous, limits);
  if (!result.ok) throw new PublicationGateError(result.failures);
  return result;
}

// Quando Câmara ou Senado falham durante a sincronização, os vínculos anteriores
// são herdados e marcados como não reconfirmados, em vez de desaparecerem.
function inheritLegislativeLinks(candidates, previousCandidates, statuses) {
  const failedChambers = new Set();
  if (statuses?.[SOURCES.camara.id]?.state === 'ERROR') failedChambers.add('CAMARA');
  if (statuses?.[SOURCES.senado.id]?.state === 'ERROR') failedChambers.add('SENADO');
  if (!failedChambers.size) return 0;
  const previousById = new Map((previousCandidates || []).map((candidate) => [candidate.id, candidate]));
  let inherited = 0;
  for (const candidate of candidates) {
    if (candidate.legislative) continue;
    const old = previousById.get(candidate.id)?.legislative;
    if (!old || !failedChambers.has(old.chamber)) continue;
    candidate.legislative = { ...old, reconfirmed: false };
    inherited += 1;
  }
  return inherited;
}

module.exports = { evaluatePublication, assertPublishable, inheritLegislativeLinks, PublicationGateError, DEFAULT_LIMITS };
