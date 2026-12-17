# Como o VotoClaro analisa o impacto de uma proposta na vida das pessoas

Este é o procedimento que toda análise publicada em `propositions.json` segue. O validador (`src/editorial.js`) recusa a análise que pular uma regra marcada com **[validado]**.

## A ideia central: impacto é uma cadeia, e cada elo precisa de fonte

Uma lei só muda a vida de alguém se percorrer este caminho:

1. **Dispositivo**: o artigo do texto votado que manda fazer algo.
2. **Mecanismo**: como isso chega às pessoas (dinheiro, preço, serviço, regra, direito...).
3. **Quem**: o grupo afetado, com tamanho medido por estatística oficial.
4. **Efeito**: o que muda no dia a dia, em qual dimensão e em qual direção.
5. **Quando**: até 1 ano, de 1 a 5 anos, mais de 5 anos.
6. **Quanto**: só quando há número medido ou estimado por órgão oficial.
7. **Quem paga**: todo benefício tem custo para alguém (imposto, orçamento, preço, perda de outra política).

A análise vale o que vale o seu elo mais fraco. Por isso o card mostra o **grau de certeza pelo elo mais fraco** [validado].

## Passo 0. O que entra na fila (sem escolher por partido)

- Toda proposta que aparece em algum card (votação nominal de PEC, MPV, PLP ou PL) ganha automaticamente a ficha básica: ementa, orientações e documentos oficiais (texto, parecer, voto em separado).
- A análise completa segue uma fila pública por prioridade fixa: (1) virou lei ou foi aprovada em uma Casa; (2) maior número de pessoas afetadas segundo o próprio texto ou a estimativa oficial; (3) maior valor fiscal estimado. Dentro da mesma prioridade, ordem de chegada.
- Ninguém escolhe analisar ou deixar de analisar uma proposta por causa de autor, partido ou tema.

## Passo 1. Ler o texto que foi votado, não a ementa

- Fonte: o texto final votado (redação final, substitutivo aprovado ou autógrafo). A ementa resume e às vezes engana. [validado: `textAnalysed` com link e data]
- Listar cada dispositivo que muda algo para as pessoas, com o artigo.
- Classificar o mecanismo numa lista fixa [validado]: dinheiro direto; tributo ou preço; serviço público; regra de conduta; direito ou garantia; mercado e trabalho; contas públicas; organização do Estado.
- Marcar se o dispositivo vale sozinho ou depende de algo: regulamentação, dinheiro no orçamento, estados e municípios, outra lei [validado]. Muita lei aprovada nunca chega às pessoas por falta disso, e o card avisa.

## Passo 2. Quem é afetado, e quantos

- Grupos definidos por critério observável: renda, idade, ocupação, região, uso de um serviço. Nunca por identidade política.
- Tamanho só com estatística oficial e ano: IBGE (PNAD, Censo), CadÚnico, RAIS/CAGED, INEP, DataSUS, Receita Federal.
- Listar também quem arca com o custo, e não só quem recebe o benefício.

## Passo 3. O efeito no dia a dia, sempre nas mesmas dimensões

Toda proposta é olhada nas mesmas oito dimensões, para que nenhuma análise escolha só o ângulo que favorece um lado [validado]: renda e custo de vida; trabalho; saúde; educação; segurança; direitos; ambiente e cidade; contas públicas.

Para cada grupo e dimensão relevante: direção (aumenta, reduz, efeito incerto, sem efeito esperado) e prazo (até 1 ano, 1 a 5 anos, mais de 5 anos). O longo prazo é onde aparecem dívida, previdência e efeitos que se acumulam, e entra sempre que houver fonte.

## Passo 4. Quanto vale cada evidência

| Grau | O que é | Exemplo | Pode trazer número? |
|---|---|---|---|
| A | Medido em política já aplicada | avaliação do IPEA, CMAP/CGU, TCU, estudo revisado por pares sobre política igual ou parecida no Brasil | Sim |
| B | Estimativa oficial antes de aplicar | estimativa de impacto do art. 113 do ADCT, nota da Consultoria de Orçamento da Câmara ou do Senado, IFI, nota técnica de ministério | Sim |
| C | Argumento de parte interessada | parecer do relator, voto em separado, exposição de motivos, entidade do setor | Não |
| D | Não há estimativa pública | (diz isso com todas as letras) | Não |

- Número só com grau A ou B [validado]. Estimativas oficiais que discordam aparecem lado a lado, como faixa.
- Grau C aparece como argumento, nunca como fato.

## Passo 5. Custos e riscos são obrigatórios

- Toda análise diz **quem paga** e quanto, com fonte. Se nenhuma fonte oficial identificou custo, a análise lista as fontes que foram consultadas [validado]. Isso impede a análise que só mostra o lado bom.
- Riscos e efeitos colaterais apontados por fontes entram com o grau da fonte.
- Um argumento a favor e um contra, cada um com fonte e com o mesmo nível de detalhe [validado].

## Passo 6. Revisão de neutralidade, por duas pessoas

Quem analisa não revisa [validado]. Antes de publicar, a revisão confirma os cinco itens [validado]:

1. **Teste da troca**: o texto seria escrito igual se o autor fosse do partido oposto?
2. **Linguagem neutra**: sem adjetivo de valor (histórico, absurdo, ataque, conquista) e com verbos descritivos (prevê, estabelece, retira).
3. **Simetria**: a favor e contra com o mesmo espaço e fontes de força parecida, quando existirem.
4. **Sem veredito geral**: nada de "bom" ou "ruim" para a proposta inteira. O card mostra a balança por grupo e por prazo, porque a mesma lei pode ajudar um grupo e custar para outro, e pesar um contra o outro é escolha de valor de quem vota.
5. **Fato, estimativa e opinião separados** visualmente.

A análise nunca liga o efeito ao voto da pessoa ("votou contra os pobres"). O card mostra o voto e, ao lado, a análise da proposta. Quem lê faz a ligação.

## Passo 7. O que aparece no card

Dentro de cada voto, no máximo isto: na prática (uma frase); do que depende; quem sente e como (grupo, dimensão, direção, prazo, número quando houver, grau e fonte); quem paga; riscos; argumento a favor e contra; o que vamos conferir depois; grau de certeza; data da revisão.

## Passo 8. Conferir depois: previsto contra observado

- Na hora da análise, a equipe registra **antes** quais indicadores oficiais vão mostrar se a lei funcionou e quando conferir (`followUp`). Isso evita escolher depois só o número que confirma uma tese.
- Marcos sugeridos: 6 meses (foi regulamentada?), 1 ano (o dinheiro foi gasto? Portal da Transparência, SIOP), 3 e 5 anos (o indicador escolhido mudou?).
- O resultado entra em `observed`, com data e fonte, ao lado do que tinha sido previsto.

## Passo 9. Correções e direito de resposta

- Qualquer pessoa, inclusive o autor da proposta, pode mandar fonte oficial que contradiga a análise.
- Toda mudança fica no histórico público do Git, com data e motivo.
