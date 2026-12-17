const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { VoteIndex, partyOrientation, senateDocuments } = require('../src/vote-index');

const CAMARA = 'https://dadosabertos.camara.leg.br/api/v2';
const SENADO = 'https://legis.senado.leg.br/dadosabertos';

function fakeFetcher(routes) {
  return async (url) => {
    for (const [pattern, body] of routes) if (pattern.test(url)) return typeof body === 'function' ? body(url) : body;
    throw new Error(`sem rota: ${url}`);
  };
}

const camaraRoutes = [
  [/\/votacoes\?idOrgao=180/, { dados: [
    { id: '10-1', dataHoraRegistro: '2027-05-02T10:00:00', descricao: 'Aprovado o Projeto de Lei nº 1.000, de 2027.', aprovacao: 1 },
    { id: '10-2', dataHoraRegistro: '2027-05-02T09:00:00', descricao: 'Aprovado o Requerimento de urgência para o Projeto de Lei nº 1.000, de 2027.', aprovacao: 1 },
    { id: '11-1', dataHoraRegistro: '2027-05-01T10:00:00', descricao: 'Aprovada a Proposta de Emenda à Constituição nº 3, de 2027.', aprovacao: 1 },
    { id: '12-1', dataHoraRegistro: '2027-04-30T10:00:00', descricao: 'Aprovado o Projeto de Lei Complementar nº 7, de 2027.', aprovacao: 0 },
  ], links: [] }],
  [/\/votacoes\/10-1\/votos/, { dados: [{ tipoVoto: 'Sim', deputado_: { id: 1, siglaPartido: 'AAA' } }, { tipoVoto: 'Não', deputado_: { id: 2, siglaPartido: 'BBB' } }] }],
  [/\/votacoes\/11-1\/votos/, { dados: [] }], // simbólica
  [/\/votacoes\/12-1\/votos/, { dados: [{ tipoVoto: 'Não', deputado_: { id: 2, siglaPartido: 'BBB' } }] }],
  [/\/votacoes\/10-1\/orientacoes/, { dados: [{ siglaPartidoBloco: 'AAA', orientacaoVoto: 'Sim' }, { siglaPartidoBloco: 'Fdr BBB-CCC', orientacaoVoto: 'Sim' }, { siglaPartidoBloco: 'Governo', orientacaoVoto: 'Sim' }, { siglaPartidoBloco: 'Oposição', orientacaoVoto: 'Não' }] }],
  [/\/votacoes\/12-1\/orientacoes/, { dados: [{ siglaPartidoBloco: 'Governo', orientacaoVoto: 'Sim' }] }],
  [/\/votacoes\/10-1$/, { dados: { proposicoesAfetadas: [{ id: 500, siglaTipo: 'PL', numero: 1000, ano: 2027, ementa: 'Ementa antiga.\n\n NOVA EMENTA: Ementa nova.' }] } }],
  [/\/votacoes\/12-1$/, { dados: { proposicoesAfetadas: [] } }],
  [/\/proposicoes\/500\/relacionadas/, { dados: [{ id: 601, siglaTipo: 'PRLP' }, { id: 602, siglaTipo: 'VTS' }, { id: 603, siglaTipo: 'DTQ' }] }],
  [/\/proposicoes\/500$/, { dados: { urlInteiroTeor: 'https://www.camara.leg.br/texto-500' } }],
  [/\/proposicoes\/601$/, { dados: { urlInteiroTeor: 'https://www.camara.leg.br/parecer-601', descricaoTipo: 'Parecer de Plenário' } }],
  [/\/proposicoes\/602$/, { dados: { urlInteiroTeor: 'https://www.camara.leg.br/vts-602' } }],
];

const senadoRoutes = [
  [/\/votacao\?dataInicio/, [
    { codigoSessaoVotacao: 7, sequencialVotacao: 44, dataSessao: '2027-05-03', identificacao: 'PEC 9/2027', resultadoVotacao: 'A', codigoMateria: 900, idProcesso: 77, votacaoSecreta: 'N', votos: [
      { codigoParlamentar: 5000, siglaPartidoParlamentar: 'AAA', siglaVotoParlamentar: 'Sim' },
      { codigoParlamentar: 5001, siglaPartidoParlamentar: 'BBB', siglaVotoParlamentar: 'LS' },
    ] },
    { codigoSessaoVotacao: 8, sequencialVotacao: 45, dataSessao: '2027-05-03', identificacao: 'REQ 1/2027', resultadoVotacao: 'A', votos: [{ codigoParlamentar: 5000, siglaVotoParlamentar: 'Sim' }] },
  ]],
  [/orientacaoBancada\/20270503/, { votacoes: [{ sequencialVotacao: 44, orientacoesLideranca: [{ partido: 'AAA', voto: 'NÃO' }, { partido: 'Governo', voto: 'SIM' }, { partido: 'BBB', voto: '' }] }] }],
  [/\/processo\/77/, { autuacoes: [{ informesLegislativos: [{ documentosAssociados: [
    { id: 1, siglaTipo: 'PROPOSTA_EMENDA_CONSTITUICAO', data: '2027-01-01', url: 'https://legis.senado.leg.br/texto' },
    { id: 2, siglaTipo: 'PARECER', identificacao: 'P.S 1/2027 - CCJ', data: '2027-03-01', url: 'https://legis.senado.leg.br/parecer' },
    { id: 3, siglaTipo: 'REQUERIMENTO', data: '2027-02-01', url: 'https://legis.senado.leg.br/req' },
  ] }] }] }],
];

function tempConfig() {
  return { dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'vote-index-')), requestTimeoutMs: 1000 };
}

test('índice: só votações nominais de PEC/MPV/PLP/PL, sem requerimentos nem simbólicas', async () => {
  const index = new VoteIndex(tempConfig(), { fetcher: fakeFetcher([...camaraRoutes, ...senadoRoutes]), now: () => new Date('2027-05-10T00:00:00Z') });
  await index.refresh();
  const status = index.status();
  assert.equal(status.houses.CAMARA.count, 2); // 10-1 e 12-1; 10-2 é requerimento, 11-1 é simbólica
  assert.equal(status.houses.SENADO.count, 1);
  const deputy = index.forMember('CAMARA', '2');
  assert.equal(deputy.items.length, 2);
  assert.equal(deputy.items[0].matter, 'PL 1000/2027');
  assert.equal(deputy.items[0].ementa, 'Ementa nova.');
  assert.deepEqual(deputy.items[0].orientations, { party: { who: 'Fdr BBB-CCC', vote: 'Sim' }, government: 'Sim', opposition: 'Não' });
  assert.deepEqual(deputy.items[0].documents.map((doc) => doc.kind), ['TEXT', 'REPORT', 'SEPARATE_VOTE']);
  assert.deepEqual(deputy.alignment.party, { same: 0, total: 1 });
  assert.deepEqual(deputy.alignment.government, { same: 0, total: 2 });
  assert.deepEqual(deputy.alignment.opposition, { same: 1, total: 1 });
  const absent = index.forMember('CAMARA', '1');
  assert.deepEqual({ cast: absent.participation.cast, total: absent.participation.total }, { cast: 1, total: 2 });
  assert.match(absent.participation.note, /não informa o motivo/);
});

test('índice do Senado: orientação por votação, licença conta como não votou, documentos oficiais', async () => {
  const index = new VoteIndex(tempConfig(), { fetcher: fakeFetcher([...camaraRoutes, ...senadoRoutes]), now: () => new Date('2027-05-10T00:00:00Z') });
  await index.refresh();
  const senator = index.forMember('SENADO', '5000');
  assert.equal(senator.items[0].matter, 'PEC 9/2027');
  assert.deepEqual(senator.items[0].orientations, { party: { who: 'AAA', vote: 'Não' }, government: 'Sim', opposition: null });
  assert.deepEqual(senator.alignment.party, { same: 0, total: 1 });
  assert.deepEqual(senator.items[0].documents.map((doc) => doc.kind), ['TEXT', 'REPORT']);
  const onLeave = index.forMember('SENADO', '5001');
  assert.equal(onLeave.items.length, 0);
  assert.deepEqual({ cast: onLeave.participation.cast, total: onLeave.participation.total }, { cast: 0, total: 1 });
});

test('casa que falha mantém o índice anterior marcado como não reconfirmado', async () => {
  const config = tempConfig();
  const first = new VoteIndex(config, { fetcher: fakeFetcher([...camaraRoutes, ...senadoRoutes]), now: () => new Date('2027-05-10T00:00:00Z') });
  await first.refresh();
  const second = new VoteIndex(config, { fetcher: fakeFetcher(senadoRoutes), now: () => new Date('2027-05-12T00:00:00Z') });
  await second.load();
  await second.refresh();
  assert.equal(second.status().houses.CAMARA.status, 'STALE');
  assert.equal(second.forMember('CAMARA', '2').houseStatus, 'STALE');
  assert.equal(second.status().houses.SENADO.status, 'OK');
});

test('sem índice, ninguém aparece como "sem votos"', () => {
  const index = new VoteIndex(tempConfig());
  assert.equal(index.forMember('CAMARA', '1').state, 'UNAVAILABLE');
});

test('orientação de bloco com nome cortado não é atribuída ao partido por aproximação', () => {
  const orientations = [{ who: 'Bl UniPpPsd...', vote: 'Sim' }, { who: 'Governo', vote: 'Sim' }];
  assert.equal(partyOrientation(orientations, 'MDB'), null);
  assert.equal(partyOrientation([{ who: 'Fdr PT-PCdoB-PV', vote: 'Não' }], 'PT').vote, 'Não');
  assert.equal(partyOrientation([{ who: 'PT', vote: 'Não' }], 'PTB'), null);
  assert.equal(senateDocuments({ autuacoes: [] }).length, 0);
});
