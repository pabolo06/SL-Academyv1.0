# Spec Técnica: Impacto Financeiro/Operacional das Trilhas

Status: rascunho para implementação · Autor: Pablo · Data: 2026-07-15

## 1. Objetivo

Medir se a participação em trilhas educacionais está associada a melhoria de resultados
financeiros e operacionais por setor hospitalar.

O resultado é apresentado como **associação observada / impacto estimado**, nunca como
relação causal direta. Todo texto de UI e documentação deve preservar essa distinção
(ex.: "redução observada de X% após a trilha", não "a trilha reduziu X%").

### Contexto de negócio (confirmado via alinhamento com o time de gestão)

O Santa Lúcia opera em **medicina baseada em valor (pacotes)**. Convênio e hospital
combinam um valor fixo por atendimento (pacote de PA, pacote de internação). O convênio
não audita item a item — manda o valor combinado. O resultado financeiro do hospital vem
da diferença entre **o que foi recebido em pacote** e **o custo real do atendimento**
(exames, tempo de internação etc.). Internar corretamente é vantajoso porque captura os
dois pacotes (PA + internação).

**Decisão de produto:** este projeto trabalha **exclusivamente com o modelo de pacote**.
Glosa/conta aberta não fazem parte do escopo — não são lançadas, não são calculadas, e
não aparecem no painel. O indicador financeiro central é a **margem por atendimento**
(pacote recebido − custo do atendimento). Indicadores operacionais (tempo de permanência,
taxa de internação correta, adesão a protocolo) **ficam fora do MVP** — o painel é
financeiro por ora.

## 2. Dados já existentes reaproveitados

Nenhum destes precisa ser recriado — são consumidos via services/models já existentes:

| Dado | Onde já existe hoje |
|---|---|
| Hospital / isolamento multi-tenant | `hospital_id` + RLS em todo o schema (`supabase/migrations`) |
| Setores | `models/teams.py::HospitalSectorResponse`, tabela de setores |
| Equipes | `models/teams.py::HospitalTeamResponse/Create` |
| Profissionais ativos por equipe/setor | vínculo `HospitalTeamMember` (doctor_id, is_primary) |
| Trilhas e lições | `models/tracks.py::Track`, `Lesson` |
| Participantes e conclusão | `test_attempts`, consumido em `services/manager_cockpit_service.py` |
| Notas pré/pós-teste | `models/tests.py::TestAttemptResponse`, `ImprovementScore` (já existe o conceito pre/post) |
| % de adesão por trilha/equipe | `ManagerCockpitService.get_track_indicators` já calcula `completion_rate` (doctors × lessons concluídos, post-test ≥ 70) — **é a mesma lógica do marco de 70% que este spec usa**, só precisa ser generalizada para nível de setor e exposta como gatilho de data, não só como métrica de dashboard |
| Auditoria imutável (quem criou/editou) | `services/audit_logger.py` — HMAC-assinado, grava em `audit_logs_immutable`, já resolve o requisito de governança sem trabalho novo |

Conclusão: a maior parte da infraestrutura de apoio já existe. O trabalho novo real é o
descrito nas seções 3–6.

## 3. Dado novo: indicadores financeiros por setor/período

A tabela genérica `indicators` (`backend/models/indicators.py`) não serve — ela é
`name/category/value/reference_date` (chave-valor genérico), e este domínio precisa de
campos fixos e específicos. **Recomendação: nova tabela dedicada**, não reaproveitar
`indicators`.

Proposta de tabela `sector_financial_indicators`:

| Campo | Tipo | Observação |
|---|---|---|
| `id` | uuid | PK |
| `hospital_id` | uuid | FK, RLS obrigatório |
| `sector_id` | uuid | FK para setor |
| `period_start` | date | início do período (mês ou custom) |
| `period_end` | date | fim do período |
| `volume_procedimentos` | integer | volume de procedimentos/atendimentos |
| `valor_pacote_recebido` | numeric | soma do valor recebido em pacotes (PA + internação) no período — **indicador principal** |
| `custo_estimado_atendimento` | numeric | soma das **despesas variáveis diretas** do atendimento no período (exames, medicamentos, materiais, diárias de internação) — **exclui custo fixo de estrutura** (folha fixa, aluguel, equipe de plantão). Ver método abaixo. |
| `margem` | numeric | `valor_pacote_recebido - custo_estimado_atendimento` (calculado, ver fórmula abaixo) — esta é a **margem de contribuição** do setor |
| `fonte` | text | origem do dado (ex.: "sistema faturamento X", "planilha manual") |
| `observacao` | text opcional | nota livre do gestor |
| `created_by` / `updated_by` | uuid | perfil que lançou/editou |
| `created_at` / `updated_at` | timestamptz | |
| `deleted_at` | timestamptz opcional | soft delete — nunca DELETE físico |

Sem campos de glosa/recuperação — este projeto só cobre o modelo de pacote.

**Decisão confirmada:** o gestor lança `valor_pacote_recebido` no mesmo fluxo manual das
outras métricas (mesma tela de calendário), não em uma tela de configuração separada —
mesmo sabendo que o valor do pacote muda pouco entre períodos.

Constraint recomendada: unique `(hospital_id, sector_id, period_start, period_end)` com
upsert, no mesmo padrão já usado em `indicators` (`007_indicators_unique_constraint.sql`).

Toda escrita/edição passa pelo `AuditLogger.log(...)` já existente, gravando
`old_value`/`new_value` — **decisão confirmada:** o gestor de setor lança e o dado já vale
sem etapa de aprovação adicional; a auditoria imutável é o mecanismo de accountability
(sem aprovação bloqueante no MVP).

### Fórmula e método (decisão confirmada)

```
margem = valor_pacote_recebido - custo_estimado_atendimento
```

**Método confirmado: custeio variável / margem de contribuição.** `custo_estimado_
atendimento` soma apenas as despesas variáveis diretas do atendimento — exames,
medicamentos, materiais, diárias de internação, procedimentos como cateterismo (CAT) —
e **exclui deliberadamente custo fixo de estrutura** (folha fixa, aluguel, equipe de
plantão). `margem` é, portanto, a margem de contribuição do setor no período, não o
lucro contábil completo.

Por que esse método e não custeio por absorção (rateio completo de custo fixo): no
Brasil, absorção é o único método aceito para demonstrações contábeis oficiais, mas essa
spec não é uma peça fiscal — é uma ferramenta gerencial, e margem de contribuição é o
método já padrão na gestão hospitalar brasileira para decisões desse tipo (inclusive
para negociação com convênio). Ele também é mais simples de o gestor lançar mês a mês
sem depender de um sistema de custeio maduro.

Isso reflete diretamente a lógica de pacote descrita no alinhamento com o time de
gestão: o resultado financeiro do setor vem de quanto ele gasta em exames, materiais e
tempo de internação por paciente (despesa variável) frente ao valor fixo do pacote — não
de rateio de estrutura.

**Ainda a confirmar com cada hospital** (não é mais o método em si, e sim o
detalhamento): a lista exata de itens que entram como despesa variável direta, e como
esses valores já são apurados hoje (ou não) por setor/período. Roteiro de validação: ver
`roteiro-validacao-hospitais.md`.

## 4. Alimentação manual (tela de calendário)

MVP: tela manual, sem importação de planilha nem integração automática (evolução futura).

**Decisão confirmada:** periodicidade aceita mês fechado OU período customizado (não é
só mensal fixo) — o gestor escolhe setor, escolhe mês ou intervalo, e registra os
indicadores agregados daquele intervalo.

Funcionalidades da tela:
- Selecionar setor (lista vinda de `HospitalSectorResponse`)
- Escolher mês ou intervalo de datas
- Registrar/editar os indicadores agregados
- Visualizar no calendário: períodos preenchidos, incompletos, pendentes
- Consultar histórico de lançamentos (via `audit_logs_immutable`)

Provável localização no frontend: `frontend/app/manager` (já existe como área de
dashboard do gestor).

**Decisão confirmada — dados faltantes:** setor/período sem lançamento é **excluído da
análise** até que o dado seja completado (não entra no comparativo antes/depois com aviso
de baixa confiança; simplesmente fica fora do cálculo enquanto faltar).

## 5. Marco da análise (gatilho 70% de adesão)

- Marco = primeira data em que o setor atinge ≥ 70% de conclusão da trilha entre
  profissionais ativos daquele setor.
- Reaproveitar a lógica de `completion_rate` de `ManagerCockpitService.get_track_indicators`
  (hoje calculada por trilha × equipe), generalizando para agregação por **setor**
  (soma de equipes do setor) e adicionando a dimensão temporal — hoje o service calcula
  um snapshot pontual; será necessário calcular a data em que o threshold foi cruzado
  (ex.: reprocessar completions ordenadas por data de conclusão do post-test).
- Essa data vira o "tempo zero" (T0) da comparação antes/depois.

## 6. Janelas de comparação e normalização

- Janelas suportadas: 30, 60 e 90 dias antes/depois de T0. Padrão: 90 dias.
- **Decisão confirmada — rateio de borda:** quando um período lançado (mensal ou
  customizado) cruza a borda de uma janela de 30/60/90 dias, o valor é rateado
  proporcionalmente por dias. Ex.: um mês com 20 de 30 dias dentro da janela contribui
  com 20/30 dos valores lançados (`volume_procedimentos`, `valor_pacote_recebido`,
  `custo_estimado_atendimento`) para aquela janela. Implementar como função pura de
  rateio (dias de overlap / dias totais do período lançado) para poder testar
  isoladamente.
- Margem normalizada (indicador central): `margem_por_procedimento = margem /
  volume_procedimentos`, calculada para o período antes e para o período depois,
  permitindo comparar volumes diferentes.

## 7. Resultado / Painel

**Por setor:**
trilha analisada, período selecionado, % de adesão, volume antes/depois, margem
antes/depois, margem por procedimento antes/depois, variação percentual da margem,
impacto financeiro estimado, equipes com melhor/pior resultado, qualidade/completude
dos dados, nível de confiança da análise.

**Resumo executivo:**
setores analisados, setores com melhora / sem alteração relevante / com piora, impacto
estimado total.

### Decisões fechadas

- **"Melhora relevante" é configurável por hospital** (não é um número fixo global).
  Implicação de modelo: precisa de um campo de configuração por hospital, ex.
  `hospital_settings.impacto_trilhas_threshold_percent` (numeric, default sugerido 10%
  até o hospital configurar o próprio valor). Precisa de uma tela simples de config
  do gestor). O gestor, que no contexto atual e o diretor do hospital, define esse limiar
  para o proprio hospital. O valor em uso reclassifica imediatamente os resultados do
  painel, sem alterar valores financeiros, T0 ou historico. Toda alteracao do limiar e
  auditada.

## 8. Decisoes consolidadas apos alinhamento operacional

Esta secao prevalece sobre termos ou exemplos anteriores que conflitem com as decisoes
abaixo.

### Escopo financeiro

- O MVP mede exclusivamente a linha de cuidado iniciada no pronto atendimento (PA):
  atendimentos de PA com alta e atendimentos de PA que evoluem para internacao.
- Internacoes eletivas ficam integralmente fora da analise.
- Entram apenas receitas de pacotes de PA e de internacao. CAT, stent e qualquer outro
  procedimento faturado separadamente ficam fora tanto da receita quanto do custo.
- Entram somente convenios que operam no modelo de pacotes. SUS, particular, conta aberta
  e demais contratos fora desse modelo ficam fora.
- Os valores de pacote sao considerados estaveis dentro de cada periodo analisado.

### Lancamento financeiro manual

- Cada lancamento e identificado por hospital, setor, periodo e convenio. O hospital mantem
  um cadastro controlado de convenios elegiveis; desativar um convenio bloqueia novos
  lancamentos, sem apagar o historico.
- Para cada combinacao, o gestor informa: atendimentos de PA, internacoes originadas no PA,
  receita de pacotes de PA, receita de pacotes de internacao e custo variavel direto total
  da linha de cuidado.
- A margem e calculada como `receita_pacotes_pa + receita_pacotes_internacao -
  custo_variavel_direto_total`.
- A margem por atendimento e calculada pela margem total dividida pelos atendimentos de PA.
  Uma internacao originada no PA gera receita dos dois pacotes, mas representa um unico
  atendimento de PA para essa normalizacao.
- O custo inclui apenas itens variaveis diretamente associados aos atendimentos faturados no
  lancamento. Plantao, folha, aluguel e demais custos fixos de estrutura nao sofrem rateio
  no MVP. O indicador e margem de contribuicao, nao lucro contabil.
- O periodo segue a competencia de faturamento: receita e custo devem corresponder aos
  mesmos atendimentos faturados, mesmo que parte do cuidado tenha ocorrido antes.
- O gestor pode usar mes fechado ou intervalo customizado. Nao podem coexistir periodos
  sobrepostos para a mesma combinacao de hospital, setor e convenio.
- A fonte do dado nao e obrigatoria. Observacao livre e opcional.
- Correcao feita pelo gestor recalcula os resultados afetados e preserva versoes auditaveis.
  Um lancamento integralmente errado pode ser cancelado logicamente, com justificativa,
  ficando fora dos calculos atuais e preservado no historico.

### Trilhas, marco e analise

- Uma trilha pode ser vinculada a varios setores e um setor pode receber varias trilhas.
  Cada vinculo tem propria data de ativacao, adesao, T0 e analise.
- O T0 e a primeira data em que a trilha atinge 70% de conclusao entre os profissionais
  ativos do setor naquela data. A composicao e dinamica ate o atingimento; depois, o T0 e
  fixo e nao muda com admissoes, desligamentos ou quedas posteriores de adesao.
- As janelas de analise sao 30, 60 ou 90 dias, com 90 dias como padrao. Uma analise so fica
  disponivel quando a janela posterior termina e os dados anteriores e posteriores estao
  completos. Antes disso, o status e `em maturacao`.
- Periodos financeiros que cruzam uma borda de janela sao rateados proporcionalmente aos
  dias em sobreposicao. Dados faltantes excluem o setor da analise ate serem completados.
- Quando varias trilhas tiverem janelas sobrepostas no mesmo setor, o resumo executivo conta
  o resultado do setor uma unica vez. As analises individuais por trilha continuam visiveis.

### Painel, permissao e interpretacao

- O painel mostra atendimentos de PA e internacoes originadas no PA como volumes absolutos.
  A taxa de internacao nao e exibida.
- O impacto financeiro estimado e `(margem_por_atendimento_depois -
  margem_por_atendimento_antes) * atendimentos_pa_depois`.
- Variacao percentual so aparece quando a margem anterior e positiva. Com margem anterior
  zero ou negativa, o painel mostra variacao em reais por atendimento e impacto estimado,
  sem percentual.
- O limiar de melhora relevante e configuravel pelo gestor para o hospital. Sugestao inicial:
  10% de variacao positiva da margem por atendimento.
- Apenas o gestor acessa lancamentos, historico e painel financeiro dentro do proprio
  hospital. Nao ha funcao separada de administrador no MVP. Medicos nao acessam esses dados.
- O painel comunica associacao observada ou impacto estimado, nunca causalidade direta da
  trilha. Qualidade, completude e nivel de confianca permanecem informativos, sem nova
  regua numerica automatica no MVP.

## 9. Redefinicao do MVP confirmada com o hospital

Esta secao prevalece sobre as secoes anteriores quando houver conflito. O primeiro MVP
nao apura margem, receita em reais ou custo por paciente. Ele mede resultados
operacionais do pronto atendimento (PA) que representam potencial de resultado
financeiro para o hospital.

### Escopo confirmado

- Entram somente atendimentos cuja linha de cuidado se inicia no PA. Internacoes eletivas
  e solicitacoes originadas fora do PA ficam fora.
- Cada lancamento e obrigatoriamente segmentado por hospital, setor, periodo e convenio.
  O convenio e obrigatorio porque conversao, glosa e autorizacao variam por pagador.
- O gestor informa dados agregados, sem paciente, prontuario, CPF, diagnostico ou outro
  identificador clinico individual.
- O lancamento continua manual por mes fechado ou intervalo customizado, com historico
  auditavel e versoes para correcoes.

### Dados do lancamento

Para cada setor, periodo e convenio, o gestor informa:

| Campo | Definicao |
|---|---|
| `atendimentos_pa` | Total de atendimentos iniciados no PA no periodo |
| `internacoes_origem_pa` | Atendimentos do PA que evoluiram para internacao |
| `solicitacoes_enfermaria_origem_pa` | Pedidos de internacao em enfermaria para pacientes do PA |
| `internacoes_enfermaria_glosadas` | Pedidos de enfermaria do PA nao autorizados ou glosados pelo convenio |
| `solicitacoes_uti_origem_pa` | Pedidos de UTI para pacientes do PA |
| `uti_autorizada_como_enfermaria` | Pedidos de UTI do PA autorizados somente como enfermaria |
| `fonte` e `observacao` | Campos opcionais de rastreabilidade do dado agregado |

### Indicadores apresentados

- **Atendimentos de PA** e **internacoes originadas no PA** em volume absoluto.
- **Taxa de conversao PA para internacao** = `internacoes_origem_pa / atendimentos_pa`.
- **Taxa de glosa de enfermaria** = `internacoes_enfermaria_glosadas /
  solicitacoes_enfermaria_origem_pa`.
- **Taxa de reclassificacao de UTI para enfermaria** =
  `uti_autorizada_como_enfermaria / solicitacoes_uti_origem_pa`.

Os denominadores iguais a zero nao geram percentual: o painel mostra dado indisponivel
para o indicador naquele periodo. Os volumes absolutos continuam visiveis.

### Relacao com trilhas

- Mantem-se o T0: primeira data em que a trilha atinge 70% de conclusao entre os
  profissionais ativos do setor.
- Mantem-se janelas de 30, 60 e 90 dias, com 90 dias como padrao, e rateio proporcional
  quando um periodo cruza a borda da janela.
- O painel compara antes e depois de T0 e comunica apenas variacao observada. Nao afirma
  que uma trilha causou a conversao, a glosa ou a autorizacao.
- Taxa de conversao nao recebe classificacao automatica de boa ou ruim. Sua leitura depende
  do perfil clinico, protocolo e gravidade dos pacientes atendidos.

### Fases posteriores

- Receita de pacotes, margem de contribuicao e impacto financeiro em reais ficam fora deste
  MVP.
- Custo por paciente, por atendimento de PA ou por internacao sera avaliado apenas quando o
  hospital disponibilizar uma fonte confiavel de custeio agregada e validada.
