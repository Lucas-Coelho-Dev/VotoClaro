const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadEditorial } = require('../src/editorial');
const { buildMandateCard, ROW_ORDER } = require('../src/mandate');

const fixtures = path.join(__dirname, 'fixtures', 'editorial');

function withFile(name, content, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'editorial-'));
  for (const file of fs.readdirSync(fixtures)) fs.copyFileSync(path.join(fixtures, file), path.join(dir, file));
  fs.writeFileSync(path.join(dir, name), JSON.stringify(content));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('os dados editoriais versionados do projeto são válidos', () => {
  assert.doesNotThrow(() => loadEditorial(path.join(__dirname, '..', 'editorial')));
});

test('checagem só vale com agência listada, link no domínio dela e rótulo conhecido', () => {
  const base = { id: 'x', person: { scheme: 'CAMARA_ID', value: '1' }, claim: 'Frase de teste', claimant: 'SELF', agency: 'aos-fatos', originalLabel: 'Falso', url: 'https://www.aosfatos.org/x', checkedAt: '2027-01-01' };
  withFile('claim-checks.json', { checks: [{ ...base, agency: 'votoclaro' }] }, (dir) => assert.throws(() => loadEditorial(dir), /não está em agencies/));
  withFile('claim-checks.json', { checks: [{ ...base, url: 'https://blog-qualquer.com/x' }] }, (dir) => assert.throws(() => loadEditorial(dir), /domínio/));
  withFile('claim-checks.json', { checks: [{ ...base, originalLabel: 'Mentira descarada' }] }, (dir) => assert.throws(() => loadEditorial(dir), /rótulo/));
  withFile('claim-checks.json', { checks: [{ ...base, url: 'http://www.aosfatos.org/x' }] }, (dir) => assert.throws(() => loadEditorial(dir)));
});

test('pessoa nunca é identificada por nome', () => {
  withFile('legal-cases.json', { cases: [{ id: 'c', person: { scheme: 'NOME', value: 'Fulano' }, court: 'STF', caseNumber: 'AP 1', caseType: 'Ação penal', isPublic: true, stages: [{ stage: 'DEFENDANT', date: '2027-01-01', documentUrl: 'https://portal.stf.jus.br/x' }] }] }, (dir) => assert.throws(() => loadEditorial(dir)));
});

test('processo sigiloso não pode ser cadastrado', () => {
  withFile('legal-cases.json', { cases: [{ id: 'c', person: { scheme: 'CAMARA_ID', value: '1' }, court: 'STF', caseNumber: 'Inq 1', caseType: 'Inquérito', isPublic: false, stages: [{ stage: 'INVESTIGATED', date: '2027-01-01', documentUrl: 'https://portal.stf.jus.br/x' }] }] }, (dir) => assert.throws(() => loadEditorial(dir)));
});

test('proposição exige argumento a favor e contra juntos', () => {
  const data = JSON.parse(fs.readFileSync(path.join(fixtures, 'propositions.json'), 'utf8'));
  delete data.propositions['PEC 1/2027'].argumentAgainst;
  withFile('propositions.json', data, (dir) => assert.throws(() => loadEditorial(dir)));
});

test('promessa só muda de estado com evidência oficial', () => {
  const data = JSON.parse(fs.readFileSync(path.join(fixtures, 'promises.json'), 'utf8'));
  delete data.promises[0].evidenceUrl;
  withFile('promises.json', data, (dir) => assert.throws(() => loadEditorial(dir), /evidência/));
});

const deputy = { id: '123', uf: 'SP', legislative: { chamber: 'CAMARA', memberId: '999001', uf: 'SP', profileUrl: 'https://www.camara.leg.br/deputados/999001' } };
const nobody = { id: '456', uf: 'RJ' };

test('o card tem as mesmas seis linhas, na mesma ordem, para qualquer candidatura', () => {
  const editorial = loadEditorial(fixtures);
  for (const candidate of [deputy, nobody]) {
    const card = buildMandateCard(candidate, { editorial, legislative: null, legislativeState: candidate.legislative ? 'UNAVAILABLE' : 'NO_VERIFIED_MANDATE' });
    assert.deepEqual(card.order, ROW_ORDER);
    assert.deepEqual(Object.keys(card.rows), ROW_ORDER);
    for (const key of ROW_ORDER) assert.ok(card.rows[key].state, key);
  }
  const empty = buildMandateCard(nobody, { editorial });
  assert.equal(empty.rows.office.state, 'NONE');
  assert.equal(empty.rows.cases.state, 'EMPTY');
  assert.equal(empty.rows.checks.state, 'EMPTY');
});

test('card junta votos, processo, checagens e promessas por identificador oficial', () => {
  const editorial = loadEditorial(fixtures);
  const legislative = { source: { name: 'Câmara', url: 'https://x', fetchedAt: '2027-06-01T00:00:00Z' }, activity: { recentVotes: [
    { matter: 'PEC 1/2027', date: '2027-05-01', vote: 'Sim', approved: true, description: 'Votação', officialUrl: 'https://dadosabertos.camara.leg.br/x' },
    { matter: 'PL 9/2027', date: '2027-04-01', vote: 'Não', approved: false, description: 'Votação', officialUrl: 'https://dadosabertos.camara.leg.br/y' },
  ] } };
  const card = buildMandateCard(deputy, { editorial, legislative, legislativeState: 'AVAILABLE' });
  assert.equal(card.rows.votes.items.length, 2);
  assert.ok(card.rows.votes.items[0].details.argumentFor && card.rows.votes.items[0].details.argumentAgainst);
  assert.equal(card.rows.votes.items[1].details, null);
  assert.equal(card.rows.cases.items[0].currentStage, 'DEFENDANT');
  assert.match(card.rows.cases.notice, /trânsito em julgado/);
  assert.equal(card.rows.checks.items.length, 2);
  assert.equal(card.rows.checks.items[0].agencyName, 'Agência Lupa');
  assert.equal(card.rows.checks.items[1].originalLabel, 'Falso');
  assert.equal(card.rows.promises.total, 1);
  assert.doesNotMatch(JSON.stringify(card), /FAKE|escândalo/i);
});

test('sem resposta da fonte, o card não afirma que não houve votação', () => {
  const editorial = loadEditorial(fixtures);
  const silent = buildMandateCard(deputy, { editorial, legislative: { activity: { recentVotes: [] } }, legislativeState: 'AVAILABLE' });
  assert.equal(silent.rows.votes.state, 'UNAVAILABLE');
  const answered = buildMandateCard(deputy, { editorial, legislative: { activity: { recentVotes: [], votesAvailable: true } }, legislativeState: 'AVAILABLE' });
  assert.equal(answered.rows.votes.state, 'EMPTY');
});
