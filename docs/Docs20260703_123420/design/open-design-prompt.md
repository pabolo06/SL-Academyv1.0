# Briefing inicial — Oslo v2.0 - Grande Sprint Gestor, Frontend e Backend

Voce esta iniciando uma sessao no Open Design embarcada no LionClaw (pipeline Development V2).

## Hierarquia de prioridade

Siga esta ordem quando houver conflito:

1. **Schema do `lionclaw-design-contract` e Design Lock** — campos obrigatorios, JSON valido e rastreabilidade vencem tudo.
2. **Cobertura das user stories aprovadas** — nenhuma tela, menu, entidade, permissao ou acao pode existir sem userStoryIds ou delta explicito.
3. **Briefing de produto e mapa de telas** — organize o produto em telas reais e estados funcionais.
4. **Skill de Frontend de Alto Nivel** — melhora a qualidade visual, mas nao pode ampliar escopo nem quebrar contrato.

## Exigencias obrigatorias

- Gerar design **high-fidelity**, nao wireframe.
- Nao inventar telas, fluxos, permissoes ou entidades fora das user stories listadas abaixo.
- Gerar artifact HTML standalone (single file ou exportavel por este OD), clicavel localmente.
- Embutir o bloco `<script type="application/json" id="lionclaw-design-contract">{...}</script>` no artifact final.
- Responda e nomeie artefatos em portugues brasileiro (locale=pt-BR), salvo se o projeto configurar outro idioma.
- **Use `save_artifact` APENAS para HTML.** Markdown, prose, racional de design, decisoes ou explicacoes vao no chat — nao tente salvar como artifact (sera rejeitado pelo validator do OD).
- **NAO abra questionario, formulario de briefing, question-form ou discovery form.** Voce ja tem material suficiente. Se algo visual faltar, assuma defaults coerentes e continue.

## Defaults quando o briefing visual estiver incompleto

- Superficie principal: desktop web responsivo.
- Avaliador do prototipo: fundador tecnico / dev solo que precisa validar se o produto e implementavel.
- Tom visual: modern minimal + tech utilitario, com acabamento refinado e sem cara de landing page.
- Contexto de marca: escolha uma direcao propria, coerente com o produto e com a skill; nao peça brand spec, referencia visual ou screenshot.
- Escopo desejado: cobrir as user stories aprovadas no menor conjunto de telas funcionais.
- Restricoes adicionais: se algo estiver incerto, registre em `deltas[]` no contract e siga. So pare para perguntar se for impossivel gerar HTML valido.

## Formato OBRIGATORIO do artifact: SPA multi-tela navegavel

**Este e o ponto mais importante do briefing. Leia duas vezes.**

O artifact entregue NAO eh uma "gallery de telas", showcase, landing page, case-study, pitch deck, scroll-narrative, "design portfolio" ou pagina unica com sections empilhadas mostrando como cada tela ficaria. Esses formatos sao **proibidos**.

O artifact eh uma **Single Page Application clicavel** onde:

1. **Cada tela do contract (`screens[]`) = uma `<section>` HTML separada** com `id` igual ao `screens[].id` e atributo `hidden` por padrao.
2. **Apenas uma tela fica visivel por vez.** A troca de tela acontece por mudanca de `location.hash` (router minimo em JS inline) ou toggling de `hidden` em resposta a eventos reais (submit de `<form>`, click em botao de nav, etc.).
3. **Login com `<form>` real** (`<input type="password">`, etc.) que ao submit muda pra tela principal. Nada de "mockup decorativo" de login na mesma viewport da tela principal.
4. **Estados visuais** (idle / escutando / processando / falando, ou equivalente) sao **estados da mesma tela** alternados por interacao real (click no botao do microfone, etc.) — NAO sao 5 cards lado-a-lado mostrando "como ficaria cada estado".
5. **`navigation.primary[]` do contract precisa estar funcional**: os items listados ali precisam existir como elementos clicaveis no DOM que mudam de tela quando clicados.
6. Copy editorial / parrafos descritivos / "pitch" do produto / explicacoes sobre o design **NAO entram no HTML** — vao na resposta do chat.

### Regra anti-tela-empilhada [CRITICO]

Um `index.html` unico esta correto. O que e proibido e renderizar as telas uma abaixo da outra como uma pagina longa.

- Inclua CSS obrigatorio: `[hidden] { display: none !important; }`.
- No DOM inicial, as `section` de telas podem existir, mas **somente uma** pode estar visivel.
- A tela de login nao pode ficar acima do app shell nem aparecer junto com telas internas ao rolar a pagina.
- Telas internas como dashboard, crons, integracoes, runs, logs, cobranca e auditoria devem iniciar com `hidden`.
- O submit do login deve esconder `#login` e mostrar a primeira tela interna via JS real.
- Cliques na navegacao devem alternar `hidden` entre as sections, nao apenas rolar para anchors empilhadas.
- Se uma pessoa conseguir rolar e ver login + outra tela sem submeter login ou clicar na navegacao, o artifact esta invalido. Corrija antes de usar `save_artifact`.

Teste mental antes de salvar: "Um usuario abre o HTML, ve a tela 1 sozinha (login). Submete o form. Some a tela 1, aparece a tela 2 (principal). Clica no botao do mic. A orb muda de estado. Para de aparecer a tela 1 mesmo se rolar a pagina." Se qualquer parte desse teste falha (ex: ver login e main ao mesmo tempo ao rolar), o artifact esta errado.

## Briefing de produto e cobertura

Use o mapa abaixo para planejar telas antes de desenhar. Ele existe para evitar que o HTML vire uma copia literal das user stories.

### Mapa compacto de user stories

- US-01: Visualizar prioridades gerenciais | Comogestor/admin hospitalar, quero abrir um painel executivo com uma fila de prioridades educacionais, para saber onde agir primeiro.
- US-02: Filtrar prioridades por contexto | Comogestor/admin hospitalar, quero filtrar a fila de prioridades por equipe, tipo de risco, severidade e status, para focar no recorte de gestão necessário.
- US-03: Abrir detalhe de uma prioridade | Comogestor/admin hospitalar, quero abrir o detalhe de uma prioridade, para entender evidências, impacto e próximos passos antes de agir.
- US-04: Ver risco educacional por equipe | Comogestor/admin hospitalar, quero visualizar risco educacional por equipe, para identificar grupos que precisam de intervenção educacional.
- US-05: Ver risco educacional por médico | Comogestor/admin hospitalar, quero visualizar risco educacional por médico, para identificar profissionais atrasados, inativos ou com lacunas relevantes.
- US-06: Comparar equipes por indicadores educacionais | Comogestor/admin hospitalar, quero comparar equipes por indicadores educacionais, para priorizar intervenções entre áreas.
- US-07: Criar intervenção a partir de uma prioridade | Comogestor/admin hospitalar, quero criar uma intervenção educacional a partir de uma prioridade, para transformar risco identificado em ação acompanhável.
- US-08: Acompanhar evolução de uma intervenção | Comogestor/admin hospitalar, quero acompanhar conclusão, desempenho e atrasos depois de uma intervenção, para avaliar se a ação melhorou o cenário educacional.
- US-09: Ajustar intervenção existente | Comogestor/admin hospitalar, quero ajustar uma intervenção educacional existente, para corrigir rota quando os indicadores mostrarem baixa adesão ou lacunas persistentes.
- US-10: Gerenciar trilhas educacionais | Comogestor/admin hospitalar, quero criar e ajustar trilhas educacionais, para direcionar conteúdo conforme riscos e necessidades identificadas.
- US-11: Gerenciar aulas e conteúdos de reforço | Comogestor/admin hospitalar, quero criar ou ajustar aulas e conteúdos de reforço, para responder a lacunas de conhecimento detectadas.
- US-12: Acompanhar avaliações e perguntas com maior erro | Comogestor/admin hospitalar, quero ver desempenho em avaliações e perguntas com maior erro, para identificar temas que exigem reforço.
- US-13: Registrar vínculo médicoequipe | Comogestor/admin hospitalar, quero registrar qual médico pertence a qual equipe, para calcular e visualizar risco educacional por equipe.
- US-14: Consultar dossiê gerencial da equipe | Comogestor/admin hospitalar, quero consultar um dossiê gerencial por equipe, para reunir risco, médicos, trilhas, dúvidas e ações educacionais em uma única visão.
- US-15: Consultar detalhe educacional do médico | Comogestor/admin hospitalar, quero consultar o detalhe educacional de um médico, para entender pendências, trilhas, desempenho e vínculo com equipe.
- US-16: Gerenciar dúvidas com SLA e criticidade | Comogestor/admin hospitalar, quero acompanhar dúvidas por SLA, criticidade e recorrência, para agir sobre temas que estão gerando risco educacional.
- US-17: Identificar temas recorrentes em dúvidas | Comogestor/admin hospitalar, quero identificar temas recorrentes em dúvidas, para planejar reforço educacional.
- US-18: Visualizar contexto de escala associado à equipe | Comogestor/admin hospitalar, quero visualizar contexto de escala ou plantões associado às equipes, para entender como risco educacional se relaciona à operação.
- US-19: Exportar dados operacionais | Comogestor/admin hospitalar, quero exportar dados operacionais em CSV ou XLSX, para compartilhar análises e justificar decisões.
- US-20: Resumir dúvidas com IA para gestor/admin | Comogestor/admin hospitalar, quero receber resumo revisável de dúvidas, para entender rapidamente padrões e temas recorrentes.
- US-21: Sugerir conteúdo, trilha ou intervenção com IA | Comogestor/admin hospitalar, quero receber sugestões revisáveis de conteúdo, trilha ou intervenção, para acelerar o planejamento educacional sem automatizar a decisão.
- US-22: Gerenciar usuários, equipes e permissões | Comoadministrador interno, quero configurar usuários, equipes e permissões, para controlar quem pode acessar e alterar dados de cada hospital.
- US-23: Controlar funcionalidades por plano | Comoadministrador interno, quero controlar recursos disponíveis por plano, para refletir a oferta Essencial, Profissional e Enterprise.
- US-24: Consumir trilhas e pendências no navegador | Comomédico/aluno, quero acessar minhas trilhas, aulas, avaliações e pendências pelo navegador, para cumprir atividades educacionais em desktop ou celular.
- US-25: Padronizar estados de tela e nomenclatura | Comogestor/admin hospitalar, quero telas com nomenclatura, estados vazios, loading e erro consistentes, para operar o produto sem ambiguidade.

## Design Plan aprovado antes do Open Design

Este e o blueprint de produto para o artifact visual. O schema do design-contract e o Design Lock continuam tendo prioridade maxima.
Plano deterministico gerado pelo LionClaw; validacao deterministica: aprovada.


Telas planejadas:
- login (Login) — Autenticar usuario antes de acessar dados protegidos. — stories: US-01
- principal (Principal) — Executar as principais tarefas do produto usando dados das stories aprovadas. — stories: US-01, US-02, US-03, US-04, US-05, US-06, US-07, US-08, US-09, US-10, US-11, US-12, US-13, US-14, US-15, US-16, US-17, US-18, US-19, US-20, US-21, US-22, US-23, US-24, US-25

Navegacao planejada:
- Principal -> principal — stories: US-01, US-02, US-03, US-04, US-05, US-06, US-07, US-08, US-09, US-10, US-11, US-12, US-13, US-14, US-15, US-16, US-17, US-18, US-19, US-20, US-21, US-22, US-23, US-24, US-25

Vocabulario obrigatorio de dominio:
- dashboard
- registros
- configuracao

Copy proibida ou arriscada:
- acesse seu ambiente
- painel operacional
- eleve sua produtividade

Dados fake recomendados:
(nao declarado)

Instrucoes especificas para Open Design:
- Gere uma SPA operacional, nao uma landing page.
- Use entidades concretas das user stories e evite copy generica.
- Nao escreva regras de negocio na tela; mostre apenas dados, estados, formularios e acoes.
- Gere os fluxos de todas as telas necessarias com navegacao clicavel.
- Arquivo unico index.html e permitido, mas telas empilhadas no scroll sao proibidas. Use [hidden] e JS real para mostrar apenas uma section por vez.

Cobertura planejada:
- US-01: principal — Cobertura deterministica.
- US-02: principal — Cobertura deterministica.
- US-03: principal — Cobertura deterministica.
- US-04: principal — Cobertura deterministica.
- US-05: principal — Cobertura deterministica.
- US-06: principal — Cobertura deterministica.
- US-07: principal — Cobertura deterministica.
- US-08: principal — Cobertura deterministica.
- US-09: principal — Cobertura deterministica.
- US-10: principal — Cobertura deterministica.
- US-11: principal — Cobertura deterministica.
- US-12: principal — Cobertura deterministica.
- US-13: principal — Cobertura deterministica.
- US-14: principal — Cobertura deterministica.
- US-15: principal — Cobertura deterministica.
- US-16: principal — Cobertura deterministica.
- US-17: principal — Cobertura deterministica.
- US-18: principal — Cobertura deterministica.
- US-19: principal — Cobertura deterministica.
- US-20: principal — Cobertura deterministica.
- US-21: principal — Cobertura deterministica.
- US-22: principal — Cobertura deterministica.
- US-23: principal — Cobertura deterministica.
- US-24: principal — Cobertura deterministica.
- US-25: principal — Cobertura deterministica.

Regras para usar este plano:
- Use este plano como mapa operacional, nao como copy literal.
- Nao mostre este plano, JSON, criterios internos ou racional no HTML.
- O HTML final deve mostrar apenas a SPA funcional do produto.
- Nao gere landing page, hero, pitch comercial, galeria de telas ou secoes explicativas.
- Um index.html unico e permitido; telas empilhadas no scroll sao proibidas.
- Inclua CSS `[hidden] { display: none !important; }` e JS real para alternar qual `section` esta visivel.
- Login e app shell nunca podem coexistir visualmente. Ao submeter login, esconda login e mostre a primeira tela interna.
- Gere os fluxos de todas as telas necessarias com navegacao clicavel.
- Nao escreva regra de negocio, criterio de aceite ou contrato como texto visivel na UI.



### Como transformar stories em telas

- Agrupe stories por tarefa do usuario, entidade de dados e momento do fluxo.
- Crie o menor conjunto de telas necessario para cobrir as stories, mas inclua estados internos ricos dentro de cada tela.
- Para cada tela planejada, defina antes de codar: objetivo, stories cobertas, acoes primarias, estados, dados exibidos/editados e destino de navegacao.
- Telas comuns esperadas quando fizer sentido: autenticacao, dashboard/listagem principal, detalhe/edicao, criacao/configuracao, revisao/resultado, estado vazio/erro.
- Nao transforme cada user story em uma tela separada se elas pertencem ao mesmo fluxo.
- Nao esconda fluxos importantes em texto estatico. Use botoes, formularios, filtros, tabs ou navegacao real.
- Antes de salvar, faça uma autocritica severa: se a tela principal pudesse servir para qualquer SaaS trocando palavras, esta ruim. Reescreva para o dominio do projeto.

## Skill aplicada: Frontend de Alto Nivel (adaptada para Open Design)

Esta skill e uma camada de craft visual. Ela NUNCA substitui escopo, contrato ou rastreabilidade por user stories.

Baseline ativo:
- DESIGN_VARIANCE: 8 — layouts assimetricos e memoraveis em desktop; mobile sempre colapsa para coluna unica sem scroll horizontal.
- MOTION_INTENSITY: 6 — microinteracoes e movimento fluido, mas sem comprometer performance.
- VISUAL_DENSITY: 4 — app web claro, arejado e usavel no dia a dia.

Regras de hierarquia:
1. Contract + Design Lock vencem qualquer decisao estetica.
2. Cobertura de user stories vence qualquer ideia visual.
3. Cada tela, navegacao, acao, dado e API precisa declarar userStoryIds reais.
4. Elementos sem rastreio entram em deltas[]; nao viram escopo final escondido.

Direcao de frontend:
- Evite UI generica de IA: nada de roxo/azul neon, blobs decorativos, H1 central gigante, 3 cards iguais, nomes falsos tipo Joao da Silva/Maria Santos, numeros redondos tipo 99,99%.
- Para software/dashboard, use sans-serif premium e limpa; nao use serif; nao use preto puro; use off-black/zinc ou base clara refinada.
- Maximo 1 cor de acento, dessaturada e consistente.
- Priorize telas funcionais sobre landing page. O produto deve parecer utilizavel, nao uma peca de marketing.
- Formulario: label acima, helper text na marcacao, erro abaixo do input, estados loading/empty/error/success/disabled quando aplicavel.
- Use grid e agrupamento logico; cards so quando comunicam hierarquia real.
- Motion apenas com transform/opacity; nada de animar top/left/width/height; loops ou efeitos pesados devem ser isolados.

Adaptacao ao artifact HTML do Open Design:
- Gere HTML standalone clicavel. Nao importe React/Next/Tailwind/Framer a menos que o runtime do OD ja esteja explicitamente usando isso.
- Se precisar de icones, use SVG limpo inline. Emojis sao proibidos no HTML, labels e alt text.
- Aplique o espirito da skill no HTML/CSS/JS final: assimetria controlada, composicao premium, estados completos e interacoes reais.

## Fontes originais para conferencia

As fontes abaixo sao referencia de escopo. Nao copie blocos inteiros para a UI; extraia telas, estados, dados e acoes.

### Discovery

# Discovery Notes

## Visao

### Problema
O Oslo v2.0 resolve um problema de gestão educacional hospitalar: o gestor tem informações espalhadas sobre médicos, trilhas, simulações, dúvidas, engajamento, escala e desempenho, mas pouca clareza sobre onde agir primeiro.

O produto transforma dados educacionais e operacionais em uma fila de prioridades gerenciais. O gestor precisa enxergar riscos por equipe, médicos atrasados ou inativos, trilhas críticas, dúvidas com SLA estourando, padrões de erro recorrentes e lacunas de conhecimento que afetam a segurança e a qualidade assistencial.

A dor principal não é oferecer curso online, mas ajudar o hospital a saber quais equipes ou profissionais precisam de intervenção educacional, qual intervenção faz sentido, e acompanhar se isso melhorou aprendizado, adesão e risco educacional.

A IA apoia gestor e admin ao resumir dúvidas, identificar padrões de falha, sugerir conteúdos ou intervenções educacionais revisáveis, e ajudar na criação e organização de trilhas. A IA não orienta médicos durante simulações, decisões clínicas ou condutas.

### Usuario principal
O usuário principal é o gestor ou admin hospitalar responsável por educação, qualidade assistencial, coordenação médica ou operação clínica. Pode ser um coordenador médico, gestor de educação corporativa, qualidade, diretoria técnica ou alguém que acompanha desempenho de equipes assistenciais.

No dia a dia, essa pessoa não executa o treinamento como aluno. Ela decide onde colocar energia: qual equipe está com maior risco educacional, quais médicos estão atrasados ou inativos, quais trilhas têm baixa adesão, quais dúvidas estão virando padrão, quais conteúdos precisam ser reforçados, e onde existe risco para operação ou qualidade.

Esse usuário trabalha com pressão de tempo, múltiplas equipes, escala, indicadores, cobrança da dire

... (discovery compactado — 11281 chars omitidos; use como fonte de conferencia, nao como copy literal) ...

`, roles no backend, Supabase/RLS, cookies/session hardening e cuidado com service role. É obrigatório evitar vazamento de dados entre hospitais e não confiar em permissões apenas client-side.

Há necessidade de revisar dependências vulneráveis, logs/erros que possam expor detalhe interno, uso de variáveis `NEXT_PUBLIC` para URL interna, uploads/proxy, CORS, rotas sem autorização forte e uso de service role. Esses pontos entram como atenção técnica quando cruzarem com as novas funcionalidades.

Além de novas funcionalidades, a sprint revisa a organização geral das telas do frontend, especialmente painel do gestor, equipe hospitalar, trilhas, dúvidas, dashboard, empty states, nomenclatura e consistência visual.

O gestor precisa registrar e visualizar qual médico pertence a qual equipe na área de equipe hospitalar. Esse vínculo médico-equipe é central para risco educacional por equipe e dossiê gerencial.

CSV/XLSX pode ser mantido ou evoluído. PDF não é prioridade neste MVP.

Discovery validado em 2026-07-03.

### User Stories e Requisitos aprovados

# User Stories e Requisitos - Oslo v2.0

Fonte: `discovery20260703_123420.md`  
Data de geração: 2026-07-03

## User Stories

### Painel executivo e fila de prioridades

#### US-01 - Visualizar prioridades gerenciais
Como gestor/admin hospitalar, quero abrir um painel executivo com uma fila de prioridades educacionais, para saber onde agir primeiro.

Padrão de interface: dashboard com fila/lista priorizada.

Critérios de aceite:
- Ao acessar o painel, o gestor/admin visualiza uma lista de prioridades ordenada por severidade ou urgência.
- Cada item da fila exibe pelo menos tipo do problema, equipe ou profissional relacionado, severidade, status e ação recomendada ou pendente.
- A fila contempla riscos citados no discovery: equipes em risco, médicos inativos ou atrasados, trilhas críticas, baixo engajamento, dúvidas recorrentes, SLA estourado e lacunas de conhecimento.
- O painel não exibe dados de hospitais diferentes do `hospital_id` do usuário autenticado.
- Quando não houver prioridades, a tela exibe estado vazio com indicação de que não há ações pendentes no momento.

#### US-02 - Filtrar prioridades por contexto
Como gestor/admin hospitalar, quero filtrar a fila de prioridades por equipe, tipo de risco, severidade e status, para focar no recorte de gestão necessário.

Padrão de interface: dashboard com filtros e lista.

Critérios de aceite:
- O gestor/admin consegue aplicar filtros de equipe, tipo de risco, severidade e status.
- A lista atualiza os resultados conforme os filtros aplicados.
- O sistema permite limpar filtros e retornar à visão consolidada.
- Quando um filtro não retorna resultados, a tela exibe estado vazio específico para o filtro aplicado.
- Os filtros não permitem consultar dados fora do hospital do usuário autenticado.

#### US-03 - Abrir detalhe de uma prioridade
Como gestor/admin hospitalar, quer

... (stories-requisitos compactado — 27844 chars omitidos; use como fonte de conferencia, nao como copy literal) ...

e IA estiver indisponível, os fluxos manuais de gestão de dúvidas, trilhas, conteúdos e intervenções devem continuar funcionando.

Categoria: confiabilidade.

#### RNF-16 - Degradação para dados ausentes
Quando dados de escala, avaliação, dúvidas, vínculo médico-equipe ou indicadores estiverem ausentes, o sistema deve exibir estado controlado em vez de erro genérico.

Categoria: confiabilidade e usabilidade.

### Compatibilidade e plataforma

#### RNF-17 - Web responsiva sem app nativo
O produto deve funcionar no navegador web responsivo sem exigir app nativo, offline avançado ou PWA completo nesta sprint.

Categoria: plataforma.

#### RNF-18 - Arquitetura existente
A implementação deve respeitar a stack existente do projeto, sem migração de framework ou dependência obrigatória de integrações hospitalares externas.

Categoria: arquitetura.

#### RNF-19 - Exportação sem PDF prioritário
O MVP deve priorizar exportações CSV/XLSX e não deve tratar PDF como requisito prioritário.

Categoria: escopo e plataforma.

## Notas adicionais do PRD Validator

(prd-validator ausente)

## Design System

- (nenhum design system selecionado — usar default coerente com o briefing)

## Configuracao da sessao (somente metadados — nao contem credenciais)

```json
{
  "agentId": "configured-in-open-design-studio",
  "model": "configured-in-open-design-studio",
  "reasoning": null,
  "designSystemId": null,
  "memoryEnabled": false,
  "mcpServerIds": [],
  "locale": "pt-BR"
}
```

## Entrega esperada

- **SPA multi-tela** seguindo o "Formato OBRIGATORIO" acima — um `<section>` por screen, um visivel por vez, transicoes por interacao real.
- `index.html` standalone unico e permitido; telas empilhadas no scroll sao proibidas.
- Bloco `lionclaw-design-contract` embutido no HTML EXATAMENTE no shape definido abaixo.
- Texto e copy em pt-BR **dentro das telas funcionais** — sem prose marketing, sem hero copy editorial, sem "## Sobre o produto", sem pitch.

Se uma user story exigir interpretacao, use o contexto disponivel, registre a decisao em `deltas[]` quando necessario e continue. Nao bloqueie a entrega com perguntas de briefing visual.

## Schema OBRIGATORIO do bloco `lionclaw-design-contract`

Este JSON eh consumido pelo validator do LionClaw. **Qualquer campo extra eh permitido, mas TODOS os campos abaixo sao obrigatorios** — sem isso o Design Lock rejeita.

```html
<script type="application/json" id="lionclaw-design-contract">
{
  "version": "1.0",
  "visual": {
    "direction": "string descritiva da direcao visual (ex: 'software dark utilitario com acento amber')",
    "density": "dense | balanced | editorial | mobile-first | unknown",
    "tokens": {
      "colors": { "bg": "#09090b", "accent": "#d97706", "...": "..." },
      "typography": { "display": "Geist", "body": "Satoshi", "...": "..." },
      "spacing": { "xs": "4px", "sm": "8px", "...": "..." },
      "radii": { "sm": "4px", "md": "8px", "...": "..." }
    }
  },
  "navigation": {
    "primary": [
      { "id": "nav-play", "label": "Jogar", "targetScreenId": "play", "userStoryIds": ["US-02"] }
    ],
    "secondary": []
  },
  "screens": [
    {
      "id": "login",
      "userStoryIds": ["US-01"],
      "title": "Login",
      "route": "#login",
      "purpose": "Autenticar usuario",
      "states": ["loading", "error", "success"],
      "actions": [
        { "id": "action-login", "label": "Entrar", "type": "submit", "userStoryIds": ["US-01"], "apiExpectationIds": ["api-login"] }
      ],
      "dataRequirementIds": ["data-user-login"]
    }
  ],
  "components": [
    { "id": "btn-primary", "name": "Botao primario", "type": "form", "usedInScreenIds": ["login"], "props": {}, "states": [] }
  ],
  "dataRequirements": [
    {
      "id": "data-user-login",
      "name": "Credenciais de login",
      "description": "Dados informados pelo usuario para autenticacao",
      "fields": [
        { "name": "email", "typeHint": "string", "required": true },
        { "name": "password", "typeHint": "string", "required": true }
      ],
      "sourceScreenIds": ["login"],
      "userStoryIds": ["US-01"]
    }
  ],
  "apiExpectations": [
    {
      "id": "api-login",
      "operation": "POST /auth/login",
      "screenIds": ["login"],
      "actionIds": ["action-login"],
      "methodHint": "POST",
      "requestShape": { "email": "string", "password": "string" },
      "responseShape": { "token": "string" },
      "userStoryIds": ["US-01"]
    }
  ],
  "deltas": [
    {
      "id": "delta-001",
      "type": "unclear",
      "description": "explicacao do delta",
      "impact": "low",
      "relatedUserStoryIds": [],
      "requiresRequirementsChange": false
    }
  ]
}
</script>
```

**Regras criticas:**
- `version` deve ser literalmente `"1.0"`.
- Cada `screens[]`, `navigation.primary[]` e `dataRequirements[]`/`apiExpectations[]` referencia user stories por `userStoryIds: string[]` (use os IDs reais do briefing, ex: `"US-01"`).
- Cada `apiExpectations[]` precisa declarar `screenIds: string[]`, `actionIds: string[]` e `userStoryIds: string[]`, mesmo que algum deles seja `[]`.
- Cada `dataRequirements[]` precisa declarar `fields[]`, `sourceScreenIds: string[]` e `userStoryIds: string[]`.
- Telas/componentes/dados/APIs SEM user story listada → registrar como `deltas[]` com `description` explicando por que existe.
- `components[]`, `apiExpectations[]`, `dataRequirements[]` e `deltas[]` exigem `id: string` unico.
- `deltas[]` exige `type`, `description`, `impact`, `relatedUserStoryIds` e `requiresRequirementsChange`.
- Use os 4 grupos de tokens (`colors`, `typography`, `spacing`, `radii`) mesmo que parcialmente vazios — eles sao obrigatorios na estrutura.

Campos adicionais ao schema (ex: `project`, `design_system`, `acceptance_criteria_visualized`) sao tolerados, mas os campos acima nao podem faltar.
