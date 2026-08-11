# Roteiro de Validação com Hospitais — Indicadores Financeiros (Impacto das Trilhas)

Objetivo desta conversa: confirmar, com quem realmente lança/apura contas e custos no
hospital (time de faturamento/controladoria), se a definição e a fórmula que o Oslo vai
usar batem com a realidade contábil deles — antes de fechar o modelo de dados como
definitivo.

O Santa Lúcia opera em **medicina baseada em valor (pacotes)**. Este projeto cobre
exclusivamente esse modelo — não há glosa nem conta aberta no escopo. O indicador
central é **margem de contribuição** (`valor_pacote_recebido - custo_estimado_
atendimento`), calculada por **custeio variável**: `custo_estimado_atendimento` é a soma
das despesas variáveis diretas do atendimento (exames, medicamentos, materiais, diárias,
procedimentos como cateterismo/CAT), **excluindo deliberadamente custo fixo de estrutura**
(folha fixa, aluguel, equipe de plantão). Esse método já está decidido — não é mais uma
pergunta em aberto. O que falta confirmar com o hospital é o detalhamento: quais itens
exatamente entram nessa conta e se o hospital já tem esse dado apurado por setor/período.

Levar a hipótese atual documentada em `spec-impacto-trilhas.md` (seção 3) como ponto de
partida, não como pergunta em aberto genérica — mostrar as fórmulas propostas e pedir para
apontarem onde elas quebram.

## Quem entrevistar

- Responsável pelo faturamento / contas médicas do setor
- Alguém da controladoria/custos que saiba (ou não saiba) apurar custo por
  atendimento/internação hoje — **essencial**, é o maior risco da spec
- Gestor do setor (quem vai efetivamente lançar o dado no Oslo)
- Se existir, alguém da controladoria/BI que já consolida esses números hoje

## 0. Pacote e custo do atendimento (indicador central)

Fórmula e método já decididos — **custeio variável / margem de contribuição**:
```
margem (de contribuição) = valor_pacote_recebido - custo_estimado_atendimento
```
`custo_estimado_atendimento` = despesas variáveis diretas do atendimento (exames,
medicamentos, materiais, diárias, procedimentos como CAT). Custo fixo de estrutura
(folha fixa, aluguel, equipe de plantão) fica **fora** da conta deliberadamente — não é
uma omissão, é a escolha metodológica (é assim que hospitais já usam margem de
contribuição para negociação com convênio, e não exige sistema de custeio por absorção
maduro para o MVP).

1. Vocês já apuram, hoje, o custo variável direto (exames, medicamentos, materiais,
   diárias) por paciente de PA e por paciente internado nesse setor? De onde vem esse
   número (sistema de custeio, planilha, estimativa manual)?
2. Existe uma lista já usada internamente do que entra como "despesa variável direta"
   nesse setor, ou precisamos definir isso junto nesta conversa?
3. O valor do pacote (`valor_pacote_recebido`) já é conhecido e estável por convênio, ou
   varia dentro do próprio período (ex.: reajustes, pacotes diferentes por procedimento
   dentro do mesmo setor)? Se variar, lançar um único valor agregado por setor/período
   pode distorcer a análise.
4. Existe caso de um mesmo setor atender vários convênios com valores de pacote
   diferentes? Se sim, um valor agregado por setor esconde parte da variação — vale
   considerar quebrar por convênio numa versão futura.

## 1. Definição dos indicadores

1. "Volume de procedimentos/atendimentos" — vocês contam por procedimento faturado, por
   atendimento/paciente, ou por guia/AIH? Isso muda a base de comparação da margem por
   procedimento.
2. Esses números (volume, valor de pacote, custo) já existem consolidados por setor
   hoje (planilha, sistema de faturamento/custeio), ou seriam calculados pela primeira
   vez para a