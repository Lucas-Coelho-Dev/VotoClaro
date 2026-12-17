const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluatePublication, assertPublishable, inheritLegislativeLinks } = require('../src/publication-gate');
const { SOURCES } = require('../src/sources');

const candidate = (id, extra = {}) => ({ id, ballotName: `C${id}`, office: 'DEPUTADO FEDERAL', uf: 'SP', party: 'ABC', statusGroup: 'PENDING', ...extra });
const base = (n) => ({ candidates: Array.from({ length: n }, (_, i) => candidate(String(i + 1))) });

test('bloqueia base vazia', () => {
  assert.equal(evaluatePublication({ candidates: [] }, null).ok, false);
});

test('bloqueia queda brusca em relação à versão anterior', () => {
  const result = evaluatePublication(base(50), base(100));
  assert.equal(result.ok, false);
  assert.match(result.failures.join(), /queda/);
  assert.equal(evaluatePublication(base(95), base(100)).ok, true);
});

test('bloqueia quando um campo obrigatório some (coluna renomeada)', () => {
  const next = { candidates: base(100).candidates.map((c) => ({ ...c, party: '' })) };
  assert.throws(() => assertPublishable(next, null), /campo party/);
});

test('bloqueia situações não mapeadas acima do limite', () => {
  const next = { candidates: base(100).candidates.map((c, i) => (i < 5 ? { ...c, statusGroup: 'UNMAPPED' } : c)) };
  assert.equal(evaluatePublication(next, null).ok, false);
});

test('herda vínculos legislativos quando a Casa falha na sincronização', () => {
  const previous = [candidate('1', { legislative: { chamber: 'CAMARA', memberId: '10' } })];
  const next = [candidate('1')];
  const inherited = inheritLegislativeLinks(next, previous, { [SOURCES.camara.id]: { state: 'ERROR' } });
  assert.equal(inherited, 1);
  assert.equal(next[0].legislative.reconfirmed, false);
  const untouched = [candidate('1')];
  assert.equal(inheritLegislativeLinks(untouched, previous, { [SOURCES.camara.id]: { state: 'OK' } }), 0);
});
