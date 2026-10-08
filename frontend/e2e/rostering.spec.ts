import { test, expect, type Page, type Route } from '@playwright/test';

/**
 * Painel de Escala IA (/manager/rostering) — manager flow.
 *
 * The page used to be a doctor-facing tabbed swap screen; it is now the
 * manager's weekly grid + operational alerts + AI assistant. Every backend call
 * is intercepted with page.route(), so no live backend or database is needed.
 */

const MANAGER = {
  id: 'mgr-1',
  email: 'manager@test.com',
  role: 'manager',
  hospital_id: 'h-1',
  hospital_name: 'Test Hospital',
};

function isoDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function currentMonday() {
  const today = new Date();
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  return monday;
}

const WEEK_START = isoDate(currentMonday());

function scheduleWith(slots: Array<{ shift: string; doctor: string }>) {
  return {
    id: 'sch-1',
    hospital_id: 'h-1',
    week_start: WEEK_START,
    status: 'published',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    schedule_slots: slots.map(({ shift, doctor }, index) => ({
      id: `slot-${index}`,
      schedule_id: 'sch-1',
      doctor_id: `doc-${index}`,
      doctor_email: doctor,
      team_id: 'team-1',
      slot_date: WEEK_START,
      shift,
      created_at: '2026-01-01T00:00:00Z',
    })),
  };
}

const PENDING_SWAP = {
  id: 'req-1',
  hospital_id: 'h-1',
  requester_id: 'doc-1',
  target_id: 'doc-2',
  slot_id: 'slot-0',
  status: 'PENDING_MANAGER',
  created_at: '2026-01-01T00:00:00Z',
};

interface Mocks {
  schedule?: object | 'error';
  pending?: object[];
  onChat?: (body: { messages: Array<{ role: string; content: string }> }) => object;
}

async function openPanel(page: Page, mocks: Mocks = {}) {
  const requestedWeeks: string[] = [];
  await page.addInitScript(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      if (key.startsWith('sl-academy:release:') || key.startsWith('sl-academy:tutorial:')) return 'dismissed';
      return original.call(this, key);
    };
  });
  await page.context().addCookies([{ name: 'sl_session_presence', value: '1', domain: 'localhost', path: '/' }]);
  await page.route('**/api/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (url.pathname === '/api/auth/me') return json({ user: MANAGER });
    if (url.pathname === '/api/auth/csrf-token') return json({ csrf_token: 'e2e-csrf-token-0123456789' });
    if (url.pathname === '/api/schedule') {
      requestedWeeks.push(url.searchParams.get('week_start') ?? '');
      if (mocks.schedule === 'error') return json({ detail: 'boom' }, 500);
      return json(mocks.schedule ?? scheduleWith([]));
    }
    if (url.pathname === '/api/shift-swap/pending') return json(mocks.pending ?? []);
    if (url.pathname === '/api/rostering/chat') {
      return json(mocks.onChat ? mocks.onChat(route.request().postDataJSON()) : { reply: 'ok' });
    }
    return json([]);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/manager/rostering');
  return requestedWeeks;
}

test.describe('Painel de Escala IA', () => {
  test('mostra os três blocos do painel', async ({ page }) => {
    await openPanel(page);

    // The shell header repeats the page title, so look inside the page content.
    await expect(page.locator('main').getByRole('heading', { name: 'Painel de Escala IA' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Grade semanal' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pendências operacionais' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Assistente de escala' })).toBeVisible();
  });

  test('a grade mostra quem cobre o turno e marca turnos sem cobertura', async ({ page }) => {
    await openPanel(page, { schedule: scheduleWith([{ shift: 'morning', doctor: 'Dr. Silva' }]) });

    await expect(page.getByText('Dr. Silva').filter({ visible: true })).toBeVisible();
    await expect(page.getByText('Sem cobertura').filter({ visible: true }).first()).toBeVisible();
  });

  test('semana vazia vira pendência operacional', async ({ page }) => {
    await openPanel(page, { schedule: scheduleWith([]) });

    await expect(page.getByText('Esta semana ainda não possui plantões cadastrados.')).toBeVisible();
  });

  test('troca pendente vira alerta com atalho para a fila de trocas', async ({ page }) => {
    await openPanel(page, {
      schedule: scheduleWith([{ shift: 'morning', doctor: 'Dr. Silva' }]),
      pending: [PENDING_SWAP],
    });

    await expect(page.getByText('1 troca de plantão pendente aguardando revisão.')).toBeVisible();
    const alerts = page.locator('section').filter({ hasText: 'Pendências operacionais' });
    await expect(alerts.getByRole('link', { name: /Revisar Trocas de Plantão/i })).toHaveAttribute(
      'href',
      '/manager/shift-swaps'
    );
  });

  test('falha ao carregar a escala aparece como erro, sem derrubar o painel', async ({ page }) => {
    await openPanel(page, { schedule: 'error' });

    await expect(
      page.getByText('Não foi possível carregar a escala desta semana. Tente novamente.').first()
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Assistente de escala' })).toBeVisible();
  });

  test('navegar para a próxima semana carrega a semana seguinte', async ({ page }) => {
    const requestedWeeks = await openPanel(page);
    await expect(page.getByRole('heading', { name: 'Grade semanal' })).toBeVisible();

    await page.getByRole('button', { name: 'Próxima semana' }).click();

    const next = currentMonday();
    next.setDate(next.getDate() + 7);
    await expect.poll(() => requestedWeeks).toContain(isoDate(next));
  });

  test('o assistente responde e recebe o contexto da semana na pergunta', async ({ page }) => {
    let sent: Array<{ role: string; content: string }> = [];
    await openPanel(page, {
      schedule: scheduleWith([{ shift: 'morning', doctor: 'Dr. Silva' }]),
      onChat: (body) => {
        sent = body.messages;
        return { reply: 'A manhã de segunda está coberta.' };
      },
    });
    await expect(page.getByText('IA pronta com contexto da semana selecionada.')).toBeVisible();

    await page.getByPlaceholder('Pergunte sobre a escala desta semana').fill('Quem cobre segunda?');
    await page.getByRole('button', { name: 'Enviar' }).click();

    await expect(page.getByText('A manhã de segunda está coberta.')).toBeVisible();
    expect(sent.at(-1)?.content).toBe('Quem cobre segunda?');
    expect(sent.length).toBeGreaterThan(1);
  });
});
