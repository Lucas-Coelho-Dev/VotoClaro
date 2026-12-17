const test = require('node:test');
const assert = require('node:assert/strict');
const {
  effectEvidence,
  isEnactedStatus,
  authorshipFromDeputyAuthors,
  authorshipFromSenate,
  generatedNorm,
  selectLatestLegislativeItems,
  legislativeItemKey,
  LegislativeService,
} = require('../src/legislative');

test('não transforma uma proposição em impacto real sem norma', () => {
  const evidence = effectEvidence('Aguardando parecer do relator');
  assert.equal(evidence.stage, 'PROPOSAL');
  assert.match(evidence.explanation, /não produz, por si só, efeito real/i);
});

test('reconhece conversão em norma sem inventar resultado social', () => {
  const evidence = effectEvidence('Transformado em Norma Jurídica');
  assert.equal(evidence.stage, 'ENACTED');
  assert.equal(evidence.impactStatus, 'NOT_MEASURED');
  assert.match(evidence.impactExplanation, /não transforma expectativa/i);
});

test('exige confirmação detalhada da conversão em norma', () => {
  assert.equal(isEnactedStatus({ codSituacao: 1140, descricaoSituacao: 'Transformado em Norma Jurídica' }), true);
  assert.equal(isEnactedStatus({ codSituacao: 1201, descricaoSituacao: 'Aguardando despacho' }), false);
});

test('diferencia primeira assinatura, coautoria e autoria principal', () => {
  const authors = [
    { uri: 'https://dadosabertos.camara.leg.br/api/v2/deputados/10', ordemAssinatura: 1 },
    { uri: 'https://dadosabertos.camara.leg.br/api/v2/deputados/20', ordemAssinatura: 7 },
  ];
  assert.equal(authorshipFromDeputyAuthors(authors, '10').role, 'FIRST_SIGNATORY');
  assert.equal(authorshipFromDeputyAuthors(authors, '20').role, 'COAUTHOR');
  assert.equal(authorshipFromSenate({ IndicadorAutorPrincipal: 'Sim' }).role, 'PRIMARY_AUTHOR');
});

test('só aceita processo do Senado quando há norma gerada', () => {
  assert.equal(generatedNorm({ normaGerada: {} }), null);
  assert.deepEqual(generatedNorm({ normaGerada: { id: 123, identificacao: 'Lei 1/2026' } }), { id: 123, identificacao: 'Lei 1/2026' });
});

test('seleciona projetos e exclui requerimentos procedimentais', () => {
  const selected = selectLatestLegislativeItems([
    { Sigla: 'RQS', Data: '2026-08-16', Codigo: '3' },
    { Sigla: 'PL', Data: '2026-08-15', Codigo: '2' },
    { Sigla: 'PEC', Data: '2026-08-17', Codigo: '4' },
  ]);
  assert.deepEqual(selected.map((item) => item.Sigla), ['PEC', 'PL']);
});

test('gera chave estável por parlamentar, norma e conteúdo oficial', () => {
  const candidate = { legislative: { chamber: 'CAMARA', memberId: '99' } };
  const item = { id: '10', title: 'PL 10/2026', lawTitle: 'Lei 20/2026', summary: 'Ementa oficial', status: 'Norma gerada' };
  assert.equal(legislativeItemKey(candidate, item), legislativeItemKey(candidate, { ...item }));
  assert.notEqual(legislativeItemKey(candidate, item), legislativeItemKey(candidate, { ...item, summary: 'Ementa atualizada' }));
});

test('site separado da IA lê explicações prontas sem iniciar processamento', async () => {
  const payload = { status: 'READY', summary: 'Explicação já validada.' };
  const service = new LegislativeService(
    { aiWorkerAvailable: true },
    { getLegislativeItemAnalysis: async () => ({ status: 'READY', payload }) },
    { isEnabled: () => false },
  );
  const result = await service.attachExplanations(
    { legislative: { chamber: 'CAMARA', memberId: '99' } },
    { laws: [{ id: '10', title: 'PL 10/2026' }] },
    'interactive',
  );
  assert.deepEqual(result.laws[0].plainLanguage, payload);
  assert.equal(service.getStatus().mode, 'DEDICATED_WORKER');
  assert.equal(service.analysisQueue.length, 0);
});

test('perfil legislativo enviado ao navegador não contém CPF nem contato', () => {
  const { publicDeputyProfile, publicSenatorProfile } = require('../src/legislative');
  const deputy = publicDeputyProfile({ id: 1, cpf: '12345678901', nomeCivil: 'X', ultimoStatus: { nome: 'Y', siglaPartido: 'P', siglaUf: 'SP', gabinete: { email: 'a@b.c', telefone: '1' } } });
  assert.doesNotMatch(JSON.stringify(deputy), /12345678901|a@b\.c|telefone/);
  const senator = publicSenatorProfile({ DetalheParlamentar: { Parlamentar: { IdentificacaoParlamentar: { CodigoParlamentar: '9', NomeParlamentar: 'Z', EmailParlamentar: 'z@senado' } } } });
  assert.doesNotMatch(JSON.stringify(senator), /z@senado/);
});

test('critério fixo de votos relevantes: PEC, MP, PLP e PL', () => {
  const { matterLabel, senateVotes } = require('../src/legislative');
  assert.equal(matterLabel('PEC 45/2019'), 'PEC 45/2019');
  assert.equal(matterLabel('MP 1.234/2027'), null);
  assert.equal(matterLabel('MPV 1234/2027'), 'MPV 1234/2027');
  assert.equal(matterLabel('PL nº 12/2027'), 'PL 12/2027');
  assert.equal(matterLabel('REQ 10/2027'), null);
  assert.equal(matterLabel('Aprovado o Substitutivo ao Projeto de Lei nº 3.024, de 2026, adotado pelo relator'), 'PL 3024/2026');
  assert.equal(matterLabel('Aprovada a Proposta de Emenda à Constituição nº 66, de 2023, em 1º turno'), 'PEC 66/2023');
  assert.equal(matterLabel('Projeto de Lei Complementar nº 12, de 2027'), 'PLP 12/2027');
  const { isRelevantMatter } = require('../src/legislative');
  assert.equal(isRelevantMatter('Aprovado o Requerimento de urgência para o Projeto de Lei nº 10, de 2027'), false);
  const votes = senateVotes({ VotacaoParlamentar: { Parlamentar: { Votacoes: { Votacao: [
    { CodigoSessaoVotacao: '1', SessaoPlenaria: { DataSessao: '2027-03-01' }, Materia: { Sigla: 'PEC', Numero: '3', Ano: '2027' }, SiglaDescricaoVoto: 'Sim', DescricaoResultado: 'Aprovada' },
    { CodigoSessaoVotacao: '2', SessaoPlenaria: { DataSessao: '2027-03-02' }, Materia: { Sigla: 'REQ', Numero: '9', Ano: '2027' }, SiglaDescricaoVoto: 'Não' },
  ] } } } }, '5012');
  assert.equal(votes.length, 1);
  assert.equal(votes[0].matter, 'PEC 3/2027');
  assert.equal(votes[0].approved, true);
  const current = senateVotes([
    { codigoSessaoVotacao: 7, dataSessao: '2027-04-01', identificacao: 'PLP 14/2027', resultadoVotacao: 'R', codigoMateria: 1, votos: [{ codigoParlamentar: 5012, siglaVotoParlamentar: 'Votou' }] },
    { codigoSessaoVotacao: 8, dataSessao: '2027-04-02', identificacao: 'PL 5/2027', resultadoVotacao: 'A', votos: [{ codigoParlamentar: 1, siglaVotoParlamentar: 'Sim' }] },
  ], '5012');
  assert.equal(current.length, 1);
  assert.equal(current[0].matter, 'PLP 14/2027');
  assert.equal(current[0].approved, false);
  assert.equal(current[0].vote, 'Votou (voto secreto)');
  assert.match(current[0].officialUrl, /^https:\/\/www25\.senado\.leg\.br\//);
});
