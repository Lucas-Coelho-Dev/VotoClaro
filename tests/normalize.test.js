const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseBrazilianDecimal,
  statusGroup,
  normalizeCandidate,
  candidateChanges,
  attachCandidateComplement,
  attachRunningMates,
  isVoterFacingOffice,
  parseFlag,
  resolveTicket,
} = require('../src/normalize');

test('converte valores monetários brasileiros sem estimar', () => {
  assert.equal(parseBrazilianDecimal('1.234.567,89'), 1234567.89);
  assert.equal(parseBrazilianDecimal('1000.50'), 1000.5);
  assert.equal(parseBrazilianDecimal('0,00'), 0);
  assert.equal(parseBrazilianDecimal('1.234'), 1234);
  assert.equal(parseBrazilianDecimal('1.234.567'), 1234567);
});

test('ausência ou valor malformado vira null, nunca zero', () => {
  for (const value of ['', '#NULO#', 'abc', 'R$ 1.000,00', '12abc', undefined, null]) {
    assert.equal(parseBrazilianDecimal(value), null, String(value));
  }
});

test('booleano de três estados: ausente é null', () => {
  assert.equal(parseFlag('S'), true);
  assert.equal(parseFlag('N'), false);
  assert.equal(parseFlag(''), null);
  assert.equal(parseFlag(undefined), null);
  assert.equal(parseFlag('#NULO#'), null);
  assert.equal(normalizeCandidate({ SQ_CANDIDATO: '1' }).reelection, null);
});

test('preserva o texto oficial e cria apenas uma categoria visual', () => {
  assert.equal(statusGroup('DEFERIDO'), 'APPROVED');
  assert.equal(statusGroup('INDEFERIDO COM RECURSO'), 'SUB_JUDICE');
  assert.equal(statusGroup('INDEFERIDO EM PRAZO RECURSAL OU COM RECURSO'), 'SUB_JUDICE');
  assert.equal(statusGroup('INDEFERIDO'), 'DENIED');
  assert.equal(statusGroup('PEDIDO NÃO CONHECIDO'), 'NOT_ADMITTED');
  assert.equal(statusGroup('SITUAÇÃO NOVA QUALQUER'), 'UNMAPPED');
  assert.equal(statusGroup('AGUARDANDO JULGAMENTO'), 'PENDING');
  assert.equal(statusGroup('RENÚNCIA'), 'WITHDRAWN');
});

test('normalização não inclui CPF, e-mail ou título eleitoral', () => {
  const candidate = normalizeCandidate({
    SQ_CANDIDATO: '123',
    ANO_ELEICAO: '2026',
    CD_ELEICAO: '999',
    SG_UE: 'BR',
    SG_UF: 'BR',
    NM_CANDIDATO: 'PESSOA TESTE',
    NM_URNA_CANDIDATO: 'TESTE',
    NR_CANDIDATO: '42',
    DS_CARGO: 'PRESIDENTE',
    SG_PARTIDO: 'ABC',
    DS_SITUACAO_CANDIDATURA: 'DEFERIDO',
    NR_CPF_CANDIDATO: '12345678901',
    NM_EMAIL: 'privado@example.com',
    NR_TITULO_ELEITORAL_CANDIDATO: '999999999',
  });
  const serialized = JSON.stringify(candidate);
  assert.equal(serialized.includes('12345678901'), false);
  assert.equal(serialized.includes('privado@example.com'), false);
  assert.equal(serialized.includes('999999999'), false);
  assert.equal(candidate.tseId, '123');
});

test('detecta alterações de situação entre snapshots', () => {
  const previous = [{ id: '1', ballotName: 'A', status: 'AGUARDANDO', statusDetail: '', party: 'ABC', ballotNumber: 10, office: 'CARGO' }];
  const next = [{ ...previous[0], status: 'DEFERIDO' }];
  const changes = candidateChanges(previous, next);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].field, 'status');
  assert.equal(changes[0].currentValue, 'DEFERIDO');
});

test('marcadores técnicos de ausência não viram conteúdo público', () => {
  const candidate = normalizeCandidate({
    SQ_CANDIDATO: '5', NM_CANDIDATO: 'PESSOA', NM_URNA_CANDIDATO: 'PESSOA',
    DS_SITUACAO_CANDIDATURA: '#NE', SG_UE: 'SP', SG_UF: 'SP',
  });
  assert.equal(candidate.status, 'Aguardando publicação');
  assert.equal(candidate.statusGroup, 'PENDING');
});

test('arquivo complementar prevalece para a situação de julgamento', () => {
  const candidate = normalizeCandidate({
    SQ_CANDIDATO: '9', NM_CANDIDATO: 'PESSOA', NM_URNA_CANDIDATO: 'PESSOA',
    DS_SITUACAO_CANDIDATURA: '#NE', SG_UE: 'SP', SG_UF: 'SP',
  });
  attachCandidateComplement([candidate], [{
    SQ_CANDIDATO: '9', DS_SITUACAO_JULGAMENTO: 'AGUARDANDO JULGAMENTO',
    NR_PROCESSO: '06000000020266100000', VR_DESPESA_MAX_CAMPANHA: '1.234,56',
  }]);
  assert.equal(candidate.status, 'AGUARDANDO JULGAMENTO');
  assert.equal(candidate.statusGroup, 'PENDING');
  assert.equal(candidate.registrationProcess, '06000000020266100000');
  assert.equal(candidate.maximumCampaignExpense, 1234.56);
});

test('expõe apenas cargos votados e atrela vice e suplentes pela chave exata da chapa', () => {
  const base = {
    ANO_ELEICAO: '2026', CD_ELEICAO: '6257', SG_UE: 'BR', SG_UF: 'BR',
    NR_CANDIDATO: '13', DS_SITUACAO_CANDIDATURA: 'DEFERIDO',
  };
  const candidates = [
    normalizeCandidate({ ...base, SQ_CANDIDATO: '1', NM_CANDIDATO: 'TITULAR', NM_URNA_CANDIDATO: 'TITULAR', DS_CARGO: 'PRESIDENTE', SG_PARTIDO: 'AAA', NR_PARTIDO: '10' }),
    normalizeCandidate({ ...base, SQ_CANDIDATO: '2', NM_CANDIDATO: 'VICE', NM_URNA_CANDIDATO: 'VICE', DS_CARGO: 'VICE-PRESIDENTE', SG_PARTIDO: 'BBB', NR_PARTIDO: '20' }),
    normalizeCandidate({ ...base, SQ_CANDIDATO: '3', SG_UE: 'SP', SG_UF: 'SP', NM_CANDIDATO: 'OUTRO VICE', NM_URNA_CANDIDATO: 'OUTRO VICE', DS_CARGO: 'VICE-PRESIDENTE', SG_PARTIDO: 'CCC' }),
    normalizeCandidate({ ...base, SQ_CANDIDATO: '4', NR_CANDIDATO: '151', SG_UE: 'AP', SG_UF: 'AP', NM_CANDIDATO: 'SENADOR', NM_URNA_CANDIDATO: 'SENADOR', DS_CARGO: 'SENADOR', SG_PARTIDO: 'DDD' }),
    normalizeCandidate({ ...base, SQ_CANDIDATO: '5', NR_CANDIDATO: '151', SG_UE: 'AP', SG_UF: 'AP', NM_CANDIDATO: 'PRIMEIRA', NM_URNA_CANDIDATO: 'PRIMEIRA', DS_CARGO: '1º SUPLENTE', SG_PARTIDO: 'EEE' }),
    normalizeCandidate({ ...base, SQ_CANDIDATO: '6', NR_CANDIDATO: '151', SG_UE: 'AP', SG_UF: 'AP', NM_CANDIDATO: 'SEGUNDA', NM_URNA_CANDIDATO: 'SEGUNDA', DS_CARGO: '2º SUPLENTE', SG_PARTIDO: 'FFF' }),
    normalizeCandidate({ ...base, SQ_CANDIDATO: '7', NR_CANDIDATO: '1010', SG_UE: 'SP', SG_UF: 'SP', NM_CANDIDATO: 'DEPUTADA', NM_URNA_CANDIDATO: 'DEPUTADA', DS_CARGO: 'DEPUTADO FEDERAL', SG_PARTIDO: 'AAA' }),
  ];

  const visible = attachRunningMates(candidates);
  assert.deepEqual(visible.map((candidate) => candidate.office), ['PRESIDENTE', 'SENADOR', 'DEPUTADO FEDERAL']);
  assert.deepEqual(visible[0].runningMates.map((candidate) => candidate.ballotName), ['VICE']);
  assert.deepEqual(visible[1].runningMates.map((candidate) => candidate.ballotName), ['PRIMEIRA', 'SEGUNDA']);
  assert.equal(visible[0].runningMates[0].party, 'BBB');
  assert.equal(isVoterFacingOffice('VICE-GOVERNADOR'), false);
  assert.equal(isVoterFacingOffice('DEPUTADO DISTRITAL'), true);
});

test('chapa ambígua não é publicada e membros inativos são descartados', () => {
  const vice = (id, status, insertedInBallot = null) => ({ id, office: 'VICE-GOVERNADOR', status, statusDetail: '', insertedInBallot });
  assert.deepEqual(resolveTicket([vice('1', 'RENÚNCIA'), vice('2', 'DEFERIDO')]).members.map((m) => m.id), ['2']);
  assert.equal(resolveTicket([vice('1', 'DEFERIDO'), vice('2', 'DEFERIDO')]).status, 'AMBIGUOUS');
  assert.deepEqual(resolveTicket([vice('1', 'DEFERIDO', false), vice('2', 'DEFERIDO', true)]).members.map((m) => m.id), ['2']);
});
