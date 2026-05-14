import { test, expect } from '@playwright/test';

/**
 * Rostering E2E tests — Doctor flow
 *
 * All backend API calls are intercepted with page.route() so these tests
 * run against a real Next.js dev server (localhost:3000) without needing
 * a live backend or database.
 *
 * Run with:
 *   npx playwright test e2e/rostering.spec.ts
 * (requires `npm run dev` to be running in a separate terminal)
 */

const BASE_URL = 'http://localhost:3000';

const MOCK_USER = {
  id: 'doc-1',
  email: 'doc@test.com',
  role: 'manager',
  hospital_id: 'h-1',
  hospital_name: 'Test Hospital',
};

const MOCK_SLOTS = [
  { slot_id: 's-1', slot_date: '2026-05-10', shift: 'morning', notes: null, week_start: null },
];

const MOCK_DOCTORS = [
  { doctor_id: 'd-2', full_name: 'Dr. Silva', email: 'silva@test.com' },
];

test.describe('Rostering — Doctor flow', () => {
  test.beforeEach(async ({ page }) => {
    // ── Auth / session mocks ─────────────────────────────────────────────
    await page.route('**/api/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: MOCK_USER }),
      });
    });

    // ── Rostering API mocks ──────────────────────────────────────────────
    await page.route('**/api/rostering/schedule**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(MOCK_SLOTS),
      });
    });

    await page.route('**/api/rostering/available-doctors**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(MOCK_DOCTORS),
      });
    });

    await page.route('**/api/rostering/swaps', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([]),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            swap_request_id: 'sw-1',
            status: 'pending',
            message: 'Enviado',
          }),
        });
      }
    });

    // Inject sl_session_presence so Next.js middleware lets the request through
    await page.context().addCookies([
      { name: 'sl_session_presence', value: '1', domain: 'localhost', path: '/' },
    ]);
  });

  test('rostering page renders all three tabs', async ({ page }) => {
    await page.goto(`${BASE_URL}/manager/rostering`);

    await expect(page.getByText('Meus Plantões')).toBeVisible();
    await expect(page.getByText('Solicitar Troca')).toBeVisible();
    await expect(page.getByText('Histórico')).toBeVisible();
  });

  test('swap tab shows placeholder when no slot is selected', async ({ page }) => {
    await page.goto(`${BASE_URL}/manager/rostering`);

    // Click the "Solicitar Troca" tab button
    await page.getByRole('button', { name: 'Solicitar Troca' }).click();

    await expect(page.getByText(/Selecione um plantão/i)).toBeVisible();
  });

  test('swap tab shows placeholder when no slot selected', async ({ page }) => {
    await page.goto(`${BASE_URL}/manager/rostering`);
    // Click the Solicitar Troca tab
    await page.getByRole('button', { name: 'Solicitar Troca' }).click();
    // Should show the "select a shift" placeholder, not a form
    await expect(page.getByText(/Selecione um plantão/i)).toBeVisible();
    // The swap form submit button should NOT be visible (form only renders when a slot is selected)
    // The submit button is labelled "Enviar para Aprovação" in SwapRequestForm
    await expect(page.getByRole('button', { name: /Enviar para Aprovação/i })).not.toBeVisible();
  });

  test('history tab shows empty state when no swaps', async ({ page }) => {
    await page.goto(`${BASE_URL}/manager/rostering`);
    await page.getByRole('button', { name: 'Histórico' }).click();
    // Should show the filter buttons
    await expect(page.getByRole('button', { name: 'Todos' })).toBeVisible();
    // Empty state message (since mock returns [])
    await expect(page.getByText(/Nenhuma solicitação/i)).toBeVisible();
  });

  test('schedule table renders shift data from API', async ({ page }) => {
    await page.goto(`${BASE_URL}/manager/rostering`);
    // Wait for the schedule tab to be active and data to load
    // The mock returns one slot with shift: 'morning' → displayed as 'Manhã'
    await expect(page.getByText('Manhã')).toBeVisible({ timeout: 5000 });
    // The swap button for that slot should exist
    await expect(page.getByRole('button', { name: /Solicitar Troca/i }).first()).toBeVisible();
  });
});
