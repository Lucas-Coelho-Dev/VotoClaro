const test = require('node:test');
const assert = require('node:assert/strict');
const { candidaciesFromRows, resultOf } = require('../src/candidacy-history');
const { buildMandateCard } = require('../src/mandate');

const cpfMap = new Map([['11122233344', new Set(['2026A'])]]);

test('candidaturas anteriores só por CPF exato, com o turno final e o resultado do TSE', () => {
  const rows = [
    { NR_CPF_CANDIDATO: '111.222.333-44', SQ_CANDIDATO: '900', NR_TURNO: '1', DS_CARGO: 'PREFEITO', NM_UE: 'SALVADOR', SG_UF: 'BA', SG_PARTIDO: 'AAA', DS_SIT_TOT_TURNO: '2º TURNO' },
    { NR_CPF_CANDIDATO: '111.222.333-44', SQ_CANDIDATO: '900', NR_TURNO: '2', DS_CARGO: 'PREFEITO', NM_UE: 'SALVADOR', SG_UF: 'BA', SG_PARTIDO: 'AAA', DS_SIT_TOT_TURNO: 'ELEITO' },
    { NR_CPF_CANDIDATO: '99999999999', SQ_CANDIDATO: '901', NR_TURNO: '1', DS_CARGO: 'VEREADOR', NM_UE: 'SALVADOR', SG_UF: 'BA', SG_PARTIDO: 'AAA', DS_SIT_TOT_TURNO: 'ELEITO POR QP' },
  ];
  const output = candidaciesFromRows(rows, 2020, cpfMap);
  assert.deepEqual(Object.keys(output), ['2026A']);
  assert.equal(output['2026A'].length, 1);
  assert.equal(output['2026A'][0].office, 'Prefeito');
  assert.equal(output['2026A'][0].place, 'Salvador (BA)');
  assert.equal(output['2026A'][0].elected, true);
  assert.doesNotMatch(JSON.stringify(output), /11122233344|111\.222/);
});

test('resultados do TSE viram rótulos simples', () => {
  assert.deepEqual(resultOf({ DS_SIT_TOT_TURNO: 'ELEITO POR MÉDIA' }), { result: 'Eleito', elected: true });
  assert.deepEqual(resultOf({ DS_SIT_TOT_TURNO: 'SUPLENTE' }), { result: 'Suplente', elected: false });
  assert.deepEqual(resultOf({ DS_SIT_TOT_TURNO: 'NÃO ELEITO' }), { result: 'Não eleito', elected: false });
  assert.deepEqual(resultOf({ DS_SIT_TOT_TURNO: '#NULO#' }), { result: null, elected: null });
});

test('card mostra o último mandato de quem não está no Congresso hoje', () => {
  const editorial = { propositions: {}, promises: [], cases: [], checks: [] };
  const history = { state: 'AVAILABLE', items: [
    { year: 2022, office: 'Deputado Estadual', place: 'BA', party: 'AAA', result: 'Suplente', elected: false },
    { year: 2020, office: 'Prefeito', place: 'Salvador (BA)', party: 'AAA', result: 'Eleito', elected: true },
  ] };
  const card = buildMandateCard({ id: '2026A', uf: 'BA' }, { editorial, history });
  assert.equal(card.rows.office.state, 'PAST_ONLY');
  assert.equal(card.rows.office.summary, 'Último mandato: prefeito, Salvador (BA), eleição de 2020');
  assert.equal(card.rows.office.mandates.length, 1);
  assert.equal(card.rows.office.otherCandidacies.length, 1);
});
