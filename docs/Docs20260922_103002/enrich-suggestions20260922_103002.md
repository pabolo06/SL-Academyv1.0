# Sugestões de enriquecimento — Importação de planilha de sobreaviso

## Entrada, parse e prévia

- **E1** [APLICADO] [Validação de cabeçalhos] A SPEC exige oito colunas, mas não define se a correspondência é por posição ou nome, nem o tratamento de cabeçalho ausente, duplicado, desconhecido, com caixa/espaços diferentes ou de coluna extra.
  Opções: a) aceitar as oito colunas em qualquer ordem, comparando cabeçalho após `trim` e sem diferenciar maiúsculas/minúsculas; rejeitar ausente, duplicado e desconhecido b) exigir nomes e ordem exatamente iguais ao modelo c) aceitar colunas extras e ignorá-las.
  Sugestão: opção a) - tolera exportações legítimas sem silenciar dados não mapeados.

- **E2** [APLICADO] [Linhas vazias e arquivo sem dados] Não está definido se linhas integralmente vazias entram em `total_rows`/limite de 5.000, nem o resultado de uma planilha só com cabeçalho. Há ainda conflito: o contrato admite `created_count` não negativo e exemplifica `0`, mas a idempotência atual só aceita contagens a partir de 1.
  Opções: a) ignorar linhas integralmente vazias, preservar a numeração física das demais e rejeitar arquivo sem linha de dados com 422 b) transformar cada linha vazia em erro de prévia c) aceitar confirmação sem linhas e padronizar `created_count: 0` também na migration/RPC.
  Sugestão: opção a) - evita uma importação vazia e mantém a compatibilidade da idempotência existente.

- **E3** [APLICADO] [Delimitador CSV ambíguo] A SPEC pede detecção de vírgula ou ponto e vírgula, mas não informa o comportamento quando ambos ou nenhum produzem cabeçalho válido; notas entre aspas podem conter os dois caracteres.
  Opções: a) escolher o delimitador apenas quando ele gerar unicamente os oito cabeçalhos válidos; caso contrário, rejeitar com orientação para reexportar o CSV b) usar uma heurística determinística de maior número de campos c) escolher sempre vírgula em empate.
  Sugestão: opção a) - não interpreta silenciosamente um arquivo diferente daquele revisado pelo gestor.

- **E4** [APLICADO] [CSV com quebra de linha entre aspas] O formato CSV permite `observacoes` com quebra de linha em campo entre aspas, mas falta definir se isso é aceito e qual é o `source_line` exibido, além de como o limite de linhas é contado.
  Opções: a) aceitar CSV RFC 4180; contar registros lógicos e informar como `source_line` a primeira linha física do registro b) rejeitar campos entre aspas com quebra de linha c) aceitar e informar a posição lógica 2, 3, 4... em vez da linha física.
  Sugestão: opção a) - preserva CSV válido e mantém a referência rastreável no arquivo original.

- **E5** [APLICADO] [Células XLSX com fórmula] Com `openpyxl(data_only=True)`, uma célula com fórmula pode retornar valor em cache ou `None`; a SPEC não decide se fórmulas são aceitas como valor importável, rejeitadas ou tratadas como vazias.
  Opções: a) rejeitar qualquer célula com fórmula na aba importada, com erro por linha/campo b) aceitar somente o valor em cache de fórmulas e tornar `None` um valor vazio c) aceitar o texto da fórmula como conteúdo literal.
  Sugestão: opção a) - torna o resultado independente de cache ou cálculo de Excel no servidor.

- **E6** [APLICADO] [Horário de verão no fuso do hospital] Para fusos com DST, uma data/hora local pode não existir ou ocorrer duas vezes. A SPEC define o fuso, mas não a política para esses dois casos.
  Opções: a) rejeitar a linha e solicitar horário inequívoco b) deslocar horário inexistente para o próximo válido e escolher a primeira ocorrência do ambíguo c) escolher automaticamente a segunda ocorrência.
  Sugestão: opção a) - impede registrar cobertura em instante diferente do que o gestor conferiu.

## Contratos de API, recuperação e operação

- **E7** [APLICADO] [Estados de erro discrimináveis] `409` cobre tanto divergência da prévia quanto resultado ambíguo, mas somente o segundo pode oferecer `Conferi a escala, importar mesmo assim`; `retry-preview` também cita `not_found` sem formato JSON definido. Falta um contrato estável para a interface diferenciar os casos.
  Opções: a) padronizar `detail.code`/payload discriminado para `PREVIEW_DIVERGED`, `IMPORT_OPERATION_PENDING`, `IMPORT_OPERATION_COMPLETED` e `IMPORT_OPERATION_NOT_FOUND` b) distinguir apenas por texto da mensagem c) usar status HTTP diferentes para cada caso.
  Sugestão: opção a) - segue o padrão de códigos já usado no backend e evita que a UI libere recuperação após uma divergência comum.

- **E8** [APLICADO] [Rate limits e timeouts] A SPEC exige limites próprios e falha fechada, mas não fixa janela/quantidade por endpoint nem timeout de preview, confirmação e recuperação. O cliente atual aborta `fetchApi` após 15 s, o que pode conflitar com a operação de até 5.000 linhas.
  Opções: a) definir valores versionados por ambiente para os três endpoints e um timeout de cliente/servidor compatível b) reutilizar o limite atual de lote, 10 requisições por 60 s, e 15 s para todos c) deixar valores como decisão de implementação.
  Sugestão: opção a) - torna capacidade, UX de 429/408 e o teste de desempenho verificáveis.

- **E9** [APLICADO] [Download autenticado do modelo] A SPEC manda `downloadImportTemplate()` usar `fetchApi`, porém esse helper atual sempre executa `response.json()`; logo não consegue retornar o XLSX `Blob`. Falta decidir a integração compatível.
  Opções: a) reutilizar no `onCallApi` o padrão de exportação XLSX já existente em `scheduleApi`, com `fetch` autenticado, timeout, `Blob` e leitura de `Content-Disposition` b) ampliar `fetchApi` com resposta binária opcional e manter o padrão JSON como default c) mudar o endpoint para URL pública de arquivo.
  Sugestão: opção a) - reaproveita o precedente local sem ampliar um helper transversal e preserva autenticação.

## Interface

- **E10** [APLICADO] [Paginação da prévia válida] A SPEC pede paginação local simples para até 5.000 linhas, mas não define tamanho de página, navegação, retorno à primeira página após nova prévia e rótulo de acessibilidade.
  Opções: a) 50 linhas por página, controles anterior/próxima e indicador `Página X de Y`; reiniciar na página 1 a cada nova prévia b) 100 linhas por página c) carregamento incremental sem páginas.
  Sugestão: opção a) - limita a renderização e favorece revisão em tela pequena sem introduzir dependência.

- **E11** [APLICADO] [Responsividade da importação] A SPEC define a árvore visual e os estados, mas não define comportamento em mobile para seletor de aba, ações, cards de totais, tabela de linhas válidas e tabela/grupos de erro.
  Opções: a) até 640 px empilhar ações e totais, manter tabela em contêiner com rolagem horizontal e cabeçalho visível; acima disso, layout atual b) converter cada linha em card no mobile c) declarar a importação disponível apenas em desktop.
  Sugestão: opção a) - mantém paridade funcional com menor mudança estrutural.
