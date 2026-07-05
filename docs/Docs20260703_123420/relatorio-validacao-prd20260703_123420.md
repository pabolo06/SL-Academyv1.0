# Relatório de Validação PRD - Oslo v2.0

Fonte discovery: `discovery20260703_123420.md`  
Fonte stories/requisitos: `stories-requisitos20260703_123420.md`  
Data: 2026-07-03

## Problemas identificados

- **P1** [PENDENTE] [Lacunas] A experiência do médico/aluno no discovery inclui consumo de simulações, mas US-24/RF-42 mencionam apenas trilhas, aulas, avaliações e pendências; isso pode deixar o fluxo de simulações sem tela, estado ou regra de escopo.
- **P2** [PENDENTE] [Lacunas] A direção visual do discovery pede revisão geral do frontend para reduzir visual industrial/brutalista, melhorar hierarquia executiva, navegação, densidade e organização das telas; US-25 cobre estados e nomenclatura, mas não transforma essa diretriz visual/organizacional em requisito verificável para Open Design.
- **P3** [PENDENTE] [Ambiguidades] US-01/RF-02/RF-06/RF-07 usam "severidade ou urgência", "indicador de risco" e "dados internos disponíveis" sem explicitar quais sinais mínimos compõem a priorização; devs e designers podem interpretar a fila de prioridades e os badges de risco de formas diferentes.
- **P4** [PENDENTE] [Ambiguidades] US-17/RF-27 usam "temas recorrentes" e "dados suficientes" sem critério mínimo de recorrência, janela temporal ou tratamento manual/automático; isso enfraquece a tela de padrões de dúvidas e a aceitação do recurso.
- **P5** [PENDENTE] [Ambiguidades] US-22 define o ator como "administrador interno", mas os critérios falam em gerenciar usuários do hospital e impedir dados de outros hospitais; não está claro se é admin do hospital, admin da plataforma Oslo ou ambos.
- **P6** [PENDENTE] [Lacunas] O discovery descreve planos com mapeamento inicial: Essencial, Profissional e Enterprise, incluindo multiunidade avançado, permissões granulares, auditoria/relatórios avançados, configurações customizadas e suporte/implantação assistida; US-23/RF-41 citam os planos, mas não registram o mapeamento mínimo de recursos por plano.
- **P7** [PENDENTE] [Criterios fracos] US-08 fala em avaliar se a intervenção "melhorou o cenário educacional", mas os critérios não definem quais comparações pré/pós devem aparecer quando houver dados, nem como apresentar melhora, piora ou ausência de base comparável.
- **P8** [PENDENTE] [Organizacao] Há requisitos transversais de segurança multi-tenant repetidos em várias stories e também em RF-48/RF-49/RNF-05; a repetição é compreensível pela criticidade, mas pode gerar critérios redundantes demais nas stories e dificultar leitura do escopo funcional.

