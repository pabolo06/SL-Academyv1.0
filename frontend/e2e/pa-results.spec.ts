import { expect, test, type Page } from '@playwright/test';

type LayoutBox = { x: number; y: number; width: number; height: number };

function boxesOverlap(first: LayoutBox, second: LayoutBox): boolean {
  return first.x < second.x + second.width
    && first.x + first.width > second.x
    && first.y < second.y + second.height
    && first.y + first.height > second.y;
}

async function readBox(page: Page, testId: string): Promise<LayoutBox> {
  const box = await page.getByTestId(testId).boundingBox();
  expect(box).not.toBeNull();
  return box as LayoutBox;
}

async function readSelectorBox(page: Page, selector: string): Promise<LayoutBox> {
  const box = await page.locator(selector).boundingBox();
  expect(box).not.toBeNull();
  return box as LayoutBox;
}

const manager = { id: 'manager-1', email: 'manager@test.com', role: 'manager', hospital_id: 'hospital-1', hospital_name: 'Hospital Teste' };
const analysis = {
  context: { campaign_id: 'campaign-1', sector_id: 'sector-1', insurance_plan_id: 'plan-1', window_days: 90, campaign_active: true, sector_active: true, insurance_plan_active: true },
  t0: { status: 'pending', pending_reason: 'completion_below_threshold', effective_at: null, fixed_at: null, eligible_count: 10, completed_count: 6, adherence_state: 'available', adherence_percentage: 60 },
  monthly: [],
  comparison: { state: 't0_pending', before: { months: [], consolidated: null }, after: { months: [], consolidated: null }, absolute_differences: null, percentage_point_differences: null, label: 'variação observada' },
  pending_competences: [], void_competences: [],
};

const fixedAnalysis = {
  context: { campaign_id: 'campaign-1', sector_id: 'sector-1', insurance_plan_id: 'plan-1', window_days: 60, campaign_active: true, sector_active: true, insurance_plan_active: true },
  t0: { status: 'fixed', pending_reason: null, effective_at: '2026-03-15T12:00:00Z', fixed_at: '2026-03-16T12:00:00Z', eligible_count: 10, completed_count: 8, adherence_state: 'available', adherence_percentage: 80 },
  monthly: [
    { competence_month: '2026-02-01', availability: 'available', pa_visits: 12, pa_originated_admissions: 3, ward_originated_requests: 6, ward_denials: 1, icu_originated_requests: 4, icu_as_ward_cases: 0, rates: { pa_conversion: { numerator: 3, denominator: 12, percentage: 25, state: 'available' }, ward_denial: { numerator: 1, denominator: 6, percentage: 16.67, state: 'available' }, icu_reclassification: { numerator: 0, denominator: 4, percentage: 0, state: 'available' } } },
    { competence_month: '2026-03-01', availability: 'excluded', pa_visits: null, pa_originated_admissions: null, ward_originated_requests: null, ward_denials: null, icu_originated_requests: null, icu_as_ward_cases: null, rates: { pa_conversion: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' }, ward_denial: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' }, icu_reclassification: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' } } },
    { competence_month: '2026-04-01', availability: 'available', pa_visits: 20, pa_originated_admissions: 4, ward_originated_requests: 8, ward_denials: 0, icu_originated_requests: 5, icu_as_ward_cases: 1, rates: { pa_conversion: { numerator: 4, denominator: 20, percentage: 20, state: 'available' }, ward_denial: { numerator: 0, denominator: 8, percentage: 0, state: 'available' }, icu_reclassification: { numerator: 1, denominator: 5, percentage: 20, state: 'available' } } },
    { competence_month: '2026-05-01', availability: 'missing', pa_visits: null, pa_originated_admissions: null, ward_originated_requests: null, ward_denials: null, icu_originated_requests: null, icu_as_ward_cases: null, rates: { pa_conversion: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' }, ward_denial: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' }, icu_reclassification: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' } } },
    { competence_month: '2026-06-01', availability: 'available', pa_visits: 18, pa_originated_admissions: 3, ward_originated_requests: 7, ward_denials: 1, icu_originated_requests: 6, icu_as_ward_cases: 2, rates: { pa_conversion: { numerator: 3, denominator: 18, percentage: 16.67, state: 'available' }, ward_denial: { numerator: 1, denominator: 7, percentage: 14.29, state: 'available' }, icu_reclassification: { numerator: 2, denominator: 6, percentage: 33.33, state: 'available' } } },
  ],
  comparison: {
    state: 'available',
    before: { months: ['2026-02-01'], consolidated: { pa_visits: 12, pa_originated_admissions: 3, ward_originated_requests: 6, ward_denials: 1, icu_originated_requests: 4, icu_as_ward_cases: 0, rates: { pa_conversion: { numerator: 3, denominator: 12, percentage: 25, state: 'available' }, ward_denial: { numerator: 1, denominator: 6, percentage: 16.67, state: 'available' }, icu_reclassification: { numerator: 0, denominator: 4, percentage: 0, state: 'available' } } } },
    after: { months: ['2026-04-01'], consolidated: { pa_visits: 20, pa_originated_admissions: 4, ward_originated_requests: 8, ward_denials: 0, icu_originated_requests: 5, icu_as_ward_cases: 1, rates: { pa_conversion: { numerator: 4, denominator: 20, percentage: 20, state: 'available' }, ward_denial: { numerator: 0, denominator: 8, percentage: 0, state: 'available' }, icu_reclassification: { numerator: 1, denominator: 5, percentage: 20, state: 'available' } } } },
    absolute_differences: { pa_visits: 8, pa_originated_admissions: 1, ward_originated_requests: 2, ward_denials: -1, icu_originated_requests: 1, icu_as_ward_cases: 1 },
    percentage_point_differences: { pa_conversion: -5, ward_denial: -16.67, icu_reclassification: 20 },
    label: 'variação observada',
  },
  pending_competences: ['2026-05-01'], void_competences: [],
};

const entry = {
  entry_id: 'entry-1', sector_id: 'sector-1', insurance_plan_id: 'plan-1', competence_month: '2026-06-01',
  current_version_id: 'version-1', status: 'active', version_type: 'initial',
  pa_visits: 12, pa_originated_admissions: 3, ward_originated_requests: 6, ward_denials: 1,
  icu_originated_requests: 4, icu_as_ward_cases: 0, reason: null, created_by: 'author-1',
  created_by_name: 'Gestor Operacional', created_at: '2026-06-03T12:00:00Z',
};

const version = {
  entry_id: 'entry-1', version_id: 'version-1', previous_version_id: null, sector_id: 'sector-1',
  insurance_plan_id: 'plan-1', competence_month: '2026-06-01', status: 'active', version_type: 'initial',
  pa_visits: 12, pa_originated_admissions: 3, ward_originated_requests: 6, ward_denials: 1,
  icu_originated_requests: 4, icu_as_ward_cases: 0, reason: null, created_by: 'author-1',
  created_by_name: 'Gestor Operacional', created_at: '2026-06-03T12:00:00Z', changed_fields: [],
};

test.beforeEach(async ({ page }) => {
  // O modal de release notes (SystemGuidance) abre por cima das rotas internas e intercepta cliques.
  // Marca release e tutorial como já vistos, independente de versão/usuário.
  await page.addInitScript(() => {
    const originalGetItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      if (typeof key === 'string' && (key.startsWith('sl-academy:release:') || key.startsWith('sl-academy:tutorial:'))) {
        return 'dismissed';
      }
      return originalGetItem.call(this, key);
    };
  });
  await page.context().addCookies([{ name: 'sl_session_presence', value: '1', domain: 'localhost', path: '/' }]);
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: manager }) }));
  // Mutations fetch a CSRF token first; without it they fail before reaching the mocked route.
  await page.route('**/api/auth/csrf-token', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ csrf_token: 'e2e-csrf-token-0123456789' }) }));
  await page.route('**/api/manager/pa-results/campaigns**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [{ id: 'campaign-1', track_title: 'Trilha PA', status: 'active', is_active: true, has_history: false, has_t0: false }], next_cursor: null }) }));
  await page.route('**/api/manager/pa-results/sectors**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [{ id: 'sector-1', name: 'UTI', is_active: true, selection_sources: ['effective_scope'], has_history: false, has_t0: false }], next_cursor: null }) }));
  await page.route('**/api/manager/pa-results/insurance-plans**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [{ id: 'plan-1', display_name: 'SUS', is_active: true, created_at: '2026-01-01', updated_at: '2026-01-01' }] }) }));
  await page.route('**/api/manager/pa-results/analysis**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(analysis) }));
  await page.route('**/api/manager/pa-results/entries*', (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [entry], next_cursor: null }) });
    }
    return route.continue();
  });
  await page.route('**/api/manager/pa-results/history**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [version], next_cursor: null }) }));
});

test('mantém o contexto analítico utilizável em desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/manager/pa-results?campaign_id=campaign-1&sector_id=sector-1&insurance_plan_id=plan-1&window_days=90');
  await expect(page.getByRole('heading', { name: 'Resultados do PA' })).toBeVisible();
  await expect(page.getByText('T0 pendente')).toBeVisible();
  await expect(page.getByLabel('Trilha')).toHaveValue('campaign-1');
  await expect(page.getByLabel('Janela')).toHaveValue('90');
});

test('empilha seletores e não cria overflow horizontal no mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/manager/pa-results?campaign_id=campaign-1&sector_id=sector-1&insurance_plan_id=plan-1&window_days=90');
  await expect(page.getByLabel('Contexto analítico')).toBeVisible();
  await expect(page.getByLabel('Trilha')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`mantém volume, taxas e tabela analítica visíveis em ${viewport.name}`, async ({ page }) => {
    await page.route('**/api/manager/pa-results/analysis**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixedAnalysis) }));
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/manager/pa-results?campaign_id=campaign-1&sector_id=sector-1&insurance_plan_id=plan-1&window_days=60');

    await expect(page.getByTestId('volume-chart')).toBeVisible();
    await expect(page.getByTestId('rate-charts')).toBeVisible();
    await expect(page.getByTestId('rate-chart-paConversion')).toBeVisible();
    await expect(page.getByTestId('rate-chart-wardDenial')).toBeVisible();
    await expect(page.getByTestId('rate-chart-icuReclassification')).toBeVisible();
    await expect(page.getByTestId('analytical-table')).toBeVisible();
    await expect(page.getByText('Excluída: mês do T0')).toBeVisible();
    await expect(page.getByText('Não aplicável').first()).toBeVisible();

    const layoutBoxes = new Map<string, LayoutBox>();
    for (const testId of [
      'volume-chart',
      'rate-charts',
      'rate-chart-paConversion',
      'rate-chart-wardDenial',
      'rate-chart-icuReclassification',
      'analytical-table-scroll',
    ]) {
      const bounds = await readBox(page, testId);
      layoutBoxes.set(testId, bounds);
      expect(bounds.width).toBeGreaterThan(0);
      expect(bounds.height).toBeGreaterThan(0);
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
    }

    const contextBox = await readSelectorBox(page, 'section[aria-label="Contexto analítico"]');
    const t0Box = await readSelectorBox(page, '[aria-labelledby="t0-status-title"]');
    const tableBox = await readBox(page, 'analytical-table');
    const protectedBoxes = [contextBox, t0Box, tableBox];
    for (const chartId of ['volume-chart', 'rate-charts'] as const) {
      const chartBox = layoutBoxes.get(chartId) as LayoutBox;
      for (const protectedBox of protectedBoxes) {
        expect(boxesOverlap(chartBox, protectedBox)).toBe(false);
      }
    }
    expect(boxesOverlap(layoutBoxes.get('volume-chart') as LayoutBox, layoutBoxes.get('rate-charts') as LayoutBox)).toBe(false);
    for (const rateChartId of ['rate-chart-paConversion', 'rate-chart-wardDenial', 'rate-chart-icuReclassification'] as const) {
      const rateChartBox = layoutBoxes.get(rateChartId) as LayoutBox;
      expect(boxesOverlap(rateChartBox, contextBox)).toBe(false);
      expect(boxesOverlap(rateChartBox, t0Box)).toBe(false);
      expect(boxesOverlap(rateChartBox, tableBox)).toBe(false);
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (viewport.width < 500) {
      await expect.poll(() => page.evaluate(() => {
        const container = document.querySelector<HTMLElement>('[data-testid="analytical-table-scroll"]');
        return Boolean(container && container.scrollWidth > container.clientWidth);
      })).toBe(true);
    }
  });
}

test('exibe skeleton enquanto a análise está carregando', async ({ page }) => {
  await page.route('**/api/manager/pa-results/analysis**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(analysis) });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/manager/pa-results?campaign_id=campaign-1&sector_id=sector-1&insurance_plan_id=plan-1&window_days=90');

  await expect(page.getByLabel('Carregando análise')).toBeVisible();
  await expect(page.getByText('T0 pendente')).toBeVisible();
});

test('exibe erro recuperável da análise sem perder o contexto da URL', async ({ page }) => {
  await page.route('**/api/manager/pa-results/analysis**', (route) => route.fulfill({
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({ detail: 'Falha temporária' }),
  }));
  await page.goto('/manager/pa-results?campaign_id=campaign-1&sector_id=sector-1&insurance_plan_id=plan-1&window_days=90');

  await expect(page.getByRole('alert').filter({ hasText: 'Não foi possível carregar a análise' })).toBeVisible();
  await expect(page.getByLabel('Trilha')).toHaveValue('campaign-1');
  await expect(page).toHaveURL(/campaign_id=campaign-1/);
});

test('redireciona acesso negado para a entrada de gestor', async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({
    status: 403,
    contentType: 'application/json',
    body: JSON.stringify({ detail: 'Acesso negado' }),
  }));
  await page.goto('/manager/pa-results');

  await expect(page).toHaveURL(/\/login-gestor/, { timeout: 15_000 });
});

test('exibe contexto inativo e janela incompleta sem esconder a análise', async ({ page }) => {
  const incompleteAnalysis = {
    ...fixedAnalysis,
    context: { ...fixedAnalysis.context, campaign_active: false, insurance_plan_active: false },
    comparison: { ...fixedAnalysis.comparison, state: 'window_incomplete', label: 'janela incompleta' },
    pending_competences: ['2026-05-01'],
  };
  await page.route('**/api/manager/pa-results/analysis**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(incompleteAnalysis),
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/manager/pa-results?campaign_id=campaign-1&sector_id=sector-1&insurance_plan_id=plan-1&window_days=60');

  await expect(page.getByRole('status').filter({ hasText: 'Contexto inativo' })).toContainText('Contexto inativo');
  await expect(page.getByText('Janela incompleta')).toBeVisible();
  await expect(page.getByText(/competências pendentes/)).toBeVisible();
  await expect(page.getByTestId('volume-chart')).toBeVisible();
  await expect(page.getByTestId('analytical-table')).toBeVisible();
});

test('exibe contexto, contadores e autoria sanitizada nos lançamentos', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/manager/pa-results/entries?campaign_id=campaign-1&sector_id=sector-1&insurance_plan_id=plan-1&window_days=90');
  const table = page.getByRole('table');
  await expect(table.getByRole('columnheader', { name: 'Contexto' })).toBeVisible();
  await expect(table.getByText('Trilha PA')).toBeVisible();
  await expect(table.getByText('UTI · SUS')).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'created_by', exact: true })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'created_by_name' })).toBeVisible();
  await expect(table.getByText('author-1')).toBeVisible();
  await expect(table.getByText('Gestor Operacional')).toBeVisible();
  await expect(table.getByText('12')).toBeVisible();
});

test('restaura filtros da URL e mantém o histórico somente leitura em desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/manager/pa-results/history?campaign_id=campaign-1&sector_id=sector-1&insurance_plan_id=plan-1&window_days=90&competence_month=2026-06-01&version_type=initial&status=active');

  await expect(page.getByRole('heading', { name: 'Histórico de versões' })).toBeVisible();
  await expect(page.getByLabel('Competência')).toHaveValue('2026-06');
  await expect(page.getByLabel('Tipo de versão')).toHaveValue('initial');
  await expect(page.getByLabel('Status')).toHaveValue('active');
  await expect(page.getByTestId('version-chain-table')).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'version_id', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'previous_version_id' })).toBeVisible();
  await expect(page.getByText('Gestor Operacional')).toHaveCount(2);
  await expect(page.getByRole('button', { name: /Corrigir|Anular|Reabrir/ })).toHaveCount(0);
  await expect(page.getByText('Consulta somente leitura')).toBeVisible();
});

test('mantém a cadeia rolável sem overflow geral no mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/manager/pa-results/history?campaign_id=campaign-1&sector_id=sector-1&insurance_plan_id=plan-1&window_days=90');

  await expect(page.getByTestId('version-chain-scroll')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const container = document.querySelector<HTMLElement>('[data-testid="version-chain-scroll"]');
    return Boolean(container && container.scrollWidth > container.clientWidth);
  })).toBe(true);
  await expect(page.getByText('Consulta somente leitura')).toBeVisible();
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`mantém MutationConfirmationDialog utilizável durante erro em ${viewport.name}`, async ({ page }) => {
    let requestCount = 0;
    await page.route('**/api/manager/pa-results/entries/entry-1/correction', async (route) => {
      requestCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 350));
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'stale version' }),
      });
    });
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/manager/pa-results/entries?campaign_id=campaign-1&sector_id=sector-1&insurance_plan_id=plan-1&window_days=90');
    await page.getByRole('button', { name: 'Corrigir' }).click();

    const dialog = page.getByRole('dialog');
    const panel = dialog.locator(':scope > div');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Confirmar correção')).toBeVisible();
    await expect(dialog.getByLabel('Justificativa obrigatória')).toBeVisible();
    const bounds = await panel.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);

    await dialog.getByLabel('Justificativa obrigatória').fill('Ajuste operacional');
    const confirm = dialog.getByRole('button', { name: 'Confirmar' });
    await confirm.click();
    await expect(confirm).toBeDisabled();
    await expect.poll(() => requestCount).toBe(1);
    await expect(dialog.getByRole('alert')).toContainText('A versão deixou de ser vigente');
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect.poll(() => requestCount).toBe(2);
    await expect(confirm).toBeDisabled();
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(dialog).not.toBeVisible();
  });
}
