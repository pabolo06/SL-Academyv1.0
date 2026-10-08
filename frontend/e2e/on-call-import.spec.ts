import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Importação de sobreaviso por planilha na tela do gestor.
 *
 * Rode com `npx playwright test e2e/on-call-import.spec.ts --workers=1`.
 * Toda chamada /api/** é atendida por mock: um handler genérico responde 404
 * ao que não foi mockado, então nenhuma requisição chega a um backend real.
 */

const manager = {
  id: 'manager-1',
  email: 'manager@test.com',
  role: 'manager',
  hospital_id: 'hospital-1',
  hospital_name: 'Hospital Teste',
};

const validLine = {
  source_line: 2,
  specialty: 'Cardiologia',
  contact: 'Dra. Ana',
  phone: null,
  date_short: '01/10/2026',
  date_long: 'quinta-feira, 1 de outubro de 2026',
  shift: null,
  starts_at: '2026-10-01T16:00:00-03:00',
  ends_at: '2026-10-02T08:00:00-03:00',
  notes: null,
};

function preview(overrides: Record<string, unknown> = {}) {
  return {
    status: 'preview_ready',
    file_type: 'csv',
    interpretation: { sheet_name: null, encoding: 'utf-8', delimiter: ';' },
    total_rows: 1,
    valid_rows: 1,
    error_rows: 0,
    valid_lines: [validLine],
    line_errors: [],
    error_groups: [],
    missing_specialties: [],
    missing_contacts: [],
    preview_receipt: 'receipt-1',
    ...overrides,
  };
}

const errorPreview = preview({
  total_rows: 2,
  error_rows: 1,
  line_errors: [{
    source_line: 3,
    field: 'contato',
    code: 'CONTACT_NOT_FOUND',
    message: 'Contato não encontrado',
    received_value: 'Dr. Ninguém',
  }],
  error_groups: [{
    code: 'CONTACT_NOT_FOUND',
    message: 'Contato não encontrado',
    source_lines: [3],
    received_values: ['Dr. Ninguém'],
  }],
  missing_contacts: [{ specialty: 'Cardiologia', contact: 'Dr. Ninguém' }],
});

const csvUpload = {
  name: 'escala.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from('especialidade;contato;telefone;data;turno;inicio;fim;observacoes\n'),
};

const xlsxUpload = {
  name: 'escala.xlsx',
  mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  buffer: Buffer.from('xlsx-de-teste'),
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function prepareManagerPage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const originalGetItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      if (key.startsWith('sl-academy:release:') || key.startsWith('sl-academy:tutorial:')) return 'dismissed';
      return originalGetItem.call(this, key);
    };
  });
  await page.context().addCookies([{ name: 'sl_session_presence', value: '1', domain: 'localhost', path: '/' }]);

  // Registrado primeiro: o Playwright consulta os handlers do último para o
  // primeiro, então este só atende o que nenhum mock específico cobriu.
  await page.route('**/api/**', (route) => json(route, { detail: { code: 'RESOURCE_NOT_FOUND' } }, 404));
  await page.route('**/api/auth/me', (route) => json(route, { user: manager }));
  await page.route('**/api/auth/csrf-token', (route) => json(route, { csrf_token: 'csrf-token-de-teste-123' }));
  await page.route('**/api/on-call/specialties', (route) => json(route, {
    specialties: [{ id: 'cardio', name: 'Cardiologia', position: 1, is_active: true }],
  }));
  await page.route('**/api/on-call/contacts', (route) => json(route, {
    contacts: [{ id: 'c1', specialty_id: 'cardio', full_name: 'Dra. Ana', phone: '+5511999998888', is_active: true }],
  }));
  await page.route('**/api/on-call/roster**', (route) => json(route, {
    timezone: 'America/Sao_Paulo', start: '', end: '', assignments: [],
  }));
  await page.route('**/api/schedule/shifts', (route) => json(route, { shifts: [] }));
}

async function openImportPanel(page: Page) {
  await page.goto('/manager/on-call');
  const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Importar planilha' }) });
  await expect(panel).toBeVisible();
  return panel;
}

test('baixa o modelo autenticado como arquivo XLSX', async ({ page }) => {
  await prepareManagerPage(page);
  await page.route('**/api/on-call/import/template', (route) => route.fulfill({
    status: 200,
    headers: { 'Content-Disposition': 'attachment; filename="modelo-sobreaviso.xlsx"' },
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    body: 'xlsx-content',
  }));
  const panel = await openImportPanel(page);

  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Baixar modelo' }).click();
  expect((await download).suggestedFilename()).toBe('modelo-sobreaviso.xlsx');
});

test('confere um CSV e confirma a importação', async ({ page }) => {
  await prepareManagerPage(page);
  const previewForms: string[] = [];
  await page.route('**/api/on-call/import/preview', (route) => {
    previewForms.push(route.request().postData() ?? '');
    return json(route, preview());
  });
  let confirmBody = '';
  await page.route('**/api/on-call/import/confirm', (route) => {
    confirmBody = route.request().postData() ?? '';
    return json(route, { created_count: 1 });
  });
  const panel = await openImportPanel(page);

  await panel.getByLabel('Arquivo da escala de sobreaviso').setInputFiles(csvUpload);
  await panel.getByRole('button', { name: 'Conferir arquivo' }).click();
  await expect(panel.getByText('Codificação: utf-8 · Separador: ponto e vírgula')).toBeVisible();
  await expect(panel.getByRole('table', { name: 'Linhas válidas' })).toContainText('Dra. Ana');

  await panel.getByRole('button', { name: 'Confirmar importação' }).click();
  await expect(page.getByText('1 atribuição(ões) de sobreaviso criada(s)')).toBeVisible();
  expect(previewForms[0]).toContain('name="file"; filename="escala.csv"');
  expect(confirmBody).toContain('name="preview_receipt"');
  expect(confirmBody).toContain('receipt-1');
  expect(confirmBody).not.toContain('hospital');
});

test('XLSX com várias abas exige a escolha explícita da aba', async ({ page }) => {
  await prepareManagerPage(page);
  await page.route('**/api/on-call/import/preview', (route) => {
    const body = route.request().postData() ?? '';
    if (!body.includes('name="sheet_name"')) {
      return json(route, { status: 'sheet_selection_required', sheet_names: ['Vazia', 'Escala'], file_type: 'xlsx' });
    }
    return json(route, preview({
      file_type: 'xlsx',
      interpretation: { sheet_name: 'Escala', encoding: null, delimiter: null },
    }));
  });
  const panel = await openImportPanel(page);

  await panel.getByLabel('Arquivo da escala de sobreaviso').setInputFiles(xlsxUpload);
  await panel.getByRole('button', { name: 'Conferir arquivo' }).click();
  const sheet = panel.getByLabel('Aba da planilha');
  await expect(sheet).toHaveValue('');
  await expect(panel.getByRole('button', { name: 'Conferir arquivo' })).toBeDisabled();

  await sheet.selectOption('Escala');
  await panel.getByRole('button', { name: 'Conferir arquivo' }).click();
  await expect(panel.getByText('Aba importada: Escala')).toBeVisible();
});

test('prévia com erro informa que nada foi gravado e bloqueia a confirmação', async ({ page }) => {
  await prepareManagerPage(page);
  await page.route('**/api/on-call/import/preview', (route) => json(route, errorPreview));
  let confirmCalls = 0;
  await page.route('**/api/on-call/import/confirm', (route) => {
    confirmCalls += 1;
    return json(route, { created_count: 1 });
  });
  const panel = await openImportPanel(page);

  await panel.getByLabel('Arquivo da escala de sobreaviso').setInputFiles(csvUpload);
  await panel.getByRole('button', { name: 'Conferir arquivo' }).click();
  await expect(panel.getByText(/Nada foi gravado/)).toBeVisible();
  await expect(panel.getByRole('table', { name: 'Erros por linha' })).toContainText('Dr. Ninguém');
  await expect(panel.getByRole('button', { name: 'Confirmar importação' })).toBeDisabled();
  expect(confirmCalls).toBe(0);
});

test('comprovante expirado oferece somente refazer a conferência', async ({ page }) => {
  await prepareManagerPage(page);
  let previewCalls = 0;
  await page.route('**/api/on-call/import/preview', (route) => {
    previewCalls += 1;
    return json(route, preview({ preview_receipt: `receipt-${previewCalls}` }));
  });
  await page.route('**/api/on-call/import/confirm', (route) => json(route, {
    detail: { code: 'PREVIEW_RECEIPT_EXPIRED', message: 'Comprovante expirado' },
  }, 410));
  const panel = await openImportPanel(page);

  await panel.getByLabel('Arquivo da escala de sobreaviso').setInputFiles(csvUpload);
  await panel.getByRole('button', { name: 'Conferir arquivo' }).click();
  await panel.getByRole('button', { name: 'Confirmar importação' }).click();
  await expect(panel.getByText(/A conferência expirou e nada foi gravado/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Confirmar importação' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: /importar mesmo assim/ })).toHaveCount(0);

  await panel.getByRole('button', { name: 'Refazer conferência' }).click();
  await expect(panel.getByRole('button', { name: 'Confirmar importação' })).toBeEnabled();
  expect(previewCalls).toBe(2);
});

test('operação pendente exige a recuperação explícita e nunca confirma sozinha', async ({ page }) => {
  await prepareManagerPage(page);
  await page.route('**/api/on-call/import/preview', (route) => json(route, preview()));
  let confirmCalls = 0;
  await page.route('**/api/on-call/import/confirm', (route) => {
    confirmCalls += 1;
    return json(route, {
      detail: { code: 'IMPORT_OPERATION_PENDING', message: 'Operação pendente' },
    }, 409);
  });
  let retryBody = '';
  await page.route('**/api/on-call/import/retry-preview', (route) => {
    retryBody = route.request().postData() ?? '';
    return json(route, preview({ preview_receipt: 'receipt-2' }));
  });
  const panel = await openImportPanel(page);

  await panel.getByLabel('Arquivo da escala de sobreaviso').setInputFiles(csvUpload);
  await panel.getByRole('button', { name: 'Conferir arquivo' }).click();
  await panel.getByRole('button', { name: 'Confirmar importação' }).click();
  await expect(panel.getByText(/pode já ter sido gravada/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Refazer conferência' })).toHaveCount(0);

  await panel.getByRole('button', { name: 'Conferi a escala, importar mesmo assim' }).click();
  await expect(panel.getByRole('button', { name: 'Confirmar importação' })).toBeEnabled();
  expect(retryBody).toContain('receipt-1');
  expect(confirmCalls).toBe(1);
});
