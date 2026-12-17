# Dados editoriais revisados

Estes arquivos alimentam o card **Mandato** da ficha. Cada alteração passa por revisão no Git, e o histórico de commits é o registro público de correções.

Regras (validadas por `tests/editorial.test.js`):

- Todo item tem link `https` para documento oficial ou para a checagem original.
- Pessoas são identificadas por identificador oficial (`TSE_SQ`, `CAMARA_ID`, `SENADO_CODIGO`), nunca por nome.
- `claim-checks.json`: só agências listadas em `agencies.json`, com o link no domínio da agência e o rótulo original dela. O VotoClaro não emite veredito próprio.
- `legal-cases.json`: só processos públicos, com ato oficial em cada estágio. Arquivamento e absolvição usam o mesmo formato da abertura.
- `propositions.json`: análise de impacto seguindo [IMPACTO.md](IMPACTO.md). Cadeia dispositivo, mecanismo, grupo, efeito, prazo e custo, cada elo com fonte e grau de evidência (A a D); número só com grau A ou B; quem paga é obrigatório; argumento a favor e contra juntos; revisão por duas pessoas com checklist de neutralidade.
- `promises.json`: promessas do plano registrado no TSE, com página citada; o estado muda só com evidência oficial.
- Resposta do político (`reply`) é exibida ao lado do item, com data e canal.
