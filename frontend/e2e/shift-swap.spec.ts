import { test, expect, Page } from '@playwright/test';

/**
 * Shift Swap E2E tests — Doctor "lixeira" (history delete) flow
 *
 * All backend API calls are intercepted with page.route() so these tests
 * run against a real Next.js dev server (localhost:3000) without needing
 * a live backend or database.
 *
 * Scenarios covered:
 *   1. Delete button ("Remover") renders on completed requests, NOT on pending
 *   2. Clicking "Remover" on a completed request removes it from the list
 *   3. "Limpar" button is visible only when completed requests exist
 *   4. "Limpar" button removes all completed requests in one click
 *   5. After page reload, deleted items do NOT reappear (mock returns empty)
 *   6. "Cancelar" button renders on pending requests, NOT on completed ones
 *   7. Partial failure in "Limpar" shows an error toast
 *
 * Run with:
 *   cd frontend && npx playwright test e2e/shift-swap.spec.ts
 */

const BASE_URL = 'http://localhost:3000';

// ── Shared mock data ───────────────────────────────────────────────────────────

const MOCK_USER = {
  id: 'doc-1',
  email: 'doc@test.com',
  role: 'doctor',
  hospital_id: 'h-1',
  hospital_name: 'Test Hospital',
};

const TOMORROW = (() => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
})();

/** A completed (APPROVED_MANUAL) request — shows "Remover" button */
const COMPLETED_REQUEST = {
  id: 'req-approved-1',
  hospital_id: 'h-1',
  requester_id: 'doc-1',
  target_id: 'doc-2',
  slot_id: 'slot-abc12345',
  reason: 'Family event',
  status: 'APPROVED_MANUAL',
  reviewed_by: 'mgr-1',
  reviewed_at: '2026-05-01T10:00:00+00:00',
  auto_approved_reason: null,
  created_at: '2026-04-30T08:00:00+00:00',
  requester_name: null,
  target_name: null,
};

/** A pending request — shows "Cancelar" button, NOT "Remover" */
const PENDING_REQUEST = {
  id: 'req-pending-1',
  hospital_id: 'h-1',
  requester_id: 'doc-1',
  target_id: 'doc-2',
  slot_id: 'slot-def67890',
  reason: 'Conference',
  status: 'PENDING_MANAGER',
  reviewed_by: null,
  reviewed_at: null,
  auto_approved_reason: null,
  created_at: '2026-05-01T09:00:00+00:00',
  requester_name: null,
  target_name: null,
};

/** An APPROVED_AUTO completed request (also deletable) */
const AUTO_APPROVED_REQUEST = {
  id: 'req-auto-1',
  hospital_id: 'h-1',
  requester_id: 'doc-1',
  target_id: 'doc-3',
  slot_id: 'slot-ghi11111',
  reason: null,
  status: 'APPROVED_AUTO',
  reviewed_by: null,
  reviewed_at: null,
  auto_approved_reason: { avg_score: 85 },
  created_at: '2026-04-29T07:00:00+00:00',
  requester_name: null,
  target_name: null,
};

/** A REJECTED completed request */
const REJECTED_REQUEST = {
  id: 'req-rejected-1',
  hospital_id: 'h-1',
  requester_id: 'doc-1',
  target_id: 'doc-4',
  slot_id: 'slot-jkl22222',
  reason: null,
  status: 'REJECTED',
  reviewed_by: 'mgr-1',
  reviewed_at: '2026-05-02T11:00:00+00:00',
  auto_approved_reason: null,
  created_at: '2026-05-01T11:00:00+00:00',
  requester_name: null,
  target_name: null,
};

// ── Helper: register auth + schedule mocks that every test needs ──────────────

async function setupBaseMocks(page: Page): Promise<void> {
  // The release-notes modal (SystemGuidance) opens over every internal route and
  // intercepts clicks; mark release and tutorial as already seen.
  await page.addInitScript(() => {
    const originalGetItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      if (key.startsWith('sl-academy:release:') || key.startsWith('sl-academy:tutorial:')) return 'dismissed';
      return originalGetItem.call(this, key);
    };
  });

  // Mutations fetch a CSRF token first; without it they fail before reaching the mocks.
  await page.route('**/api/auth/csrf-token', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ csrf_token: 'e2e-csrf-token-0123456789' }),
    }),
  );

  // Auth: /api/auth/me
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ user: MOCK_USER }),
    }),
  );

  // Schedules: /api/schedule/my-shifts (future slots for the form)
  await page.route('**/api/schedule/my-shifts**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'slot-future-1',
          slot_date: TOMORROW,
          shift: 'morning',
          schedule_id: 'sched-1',
        },
      ]),
    }),
  );

  // Presence cookie required by the Next.js middleware
  await page.context().addCookies([
    { name: 'sl_session_presence', value: '1', domain: 'localhost', path: '/' },
  ]);
}

// ═════════════════════════════════════════════════════════════════════════════
// Suite 1: Button visibility
// ═════════════════════════════════════════════════════════════════════════════

test.describe('Shift Swap — button visibility per status', () => {
  test('completed request shows "Remover" button, not "Cancelar"', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([COMPLETED_REQUEST]),
      }),
    );

    await page.goto(`${BASE_URL}/shifts/swap`);

    // "Remover" must be visible (lixeira for completed)
    await expect(page.getByRole('button', { name: /remover/i })).toBeVisible({ timeout: 8000 });

    // "Cancelar" must NOT be visible (only for pending)
    await expect(page.getByRole('button', { name: /cancelar/i })).not.toBeVisible();
  });

  test('pending request shows "Cancelar" button, not "Remover"', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([PENDING_REQUEST]),
      }),
    );

    await page.goto(`${BASE_URL}/shifts/swap`);

    // "Cancelar" must be visible
    await expect(page.getByRole('button', { name: /cancelar/i })).toBeVisible({ timeout: 8000 });

    // "Remover" must NOT be visible
    await expect(page.getByRole('button', { name: /remover/i })).not.toBeVisible();
  });

  test('mixed list: pending shows Cancelar, completed shows Remover', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([PENDING_REQUEST, COMPLETED_REQUEST]),
      }),
    );

    await page.goto(`${BASE_URL}/shifts/swap`);

    await expect(page.getByRole('button', { name: /cancelar/i })).toBeVisible({ timeout: 8000 });
    await expect(page.getByRole('button', { name: /remover/i })).toBeVisible();
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Suite 2: Single delete (lixeira)
// ═════════════════════════════════════════════════════════════════════════════

test.describe('Shift Swap — single history delete (lixeira)', () => {
  test('clicking Remover calls DELETE /api/shift-swap/history/{id} and removes item', async ({
    page,
  }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([COMPLETED_REQUEST]),
      }),
    );

    // Track whether the DELETE was called
    let deleteCalled = false;
    await page.route(
      `**/api/shift-swap/history/${COMPLETED_REQUEST.id}`,
      (route) => {
        if (route.request().method() === 'DELETE') {
          deleteCalled = true;
          route.fulfill({ status: 204 });
        } else {
          route.continue();
        }
      },
    );

    await page.goto(`${BASE_URL}/shifts/swap`);

    // Wait for the history list to render
    await expect(page.getByRole('button', { name: /remover/i })).toBeVisible({ timeout: 8000 });

    // Wait for the RESPONSE: waitForRequest resolves before the route handler
    // runs, so deleteCalled could still be false when asserted.
    const deleteRequestPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/shift-swap/history/${COMPLETED_REQUEST.id}`) &&
        res.request().method() === 'DELETE',
      { timeout: 5000 },
    );
    await page.getByRole('button', { name: /remover/i }).click();
    await deleteRequestPromise;

    // The DELETE endpoint must have been called
    expect(deleteCalled).toBe(true);

    // Item must disappear from the list (optimistic removal)
    await expect(page.getByRole('button', { name: /remover/i })).not.toBeVisible({ timeout: 5000 });

    // Empty state should appear
    await expect(page.getByText('Você ainda não possui solicitações de troca.')).toBeVisible({ timeout: 5000 });
  });

  test('deleting APPROVED_AUTO request removes it from the list', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([AUTO_APPROVED_REQUEST]),
      }),
    );

    await page.route(`**/api/shift-swap/history/${AUTO_APPROVED_REQUEST.id}`, (route) => {
      if (route.request().method() === 'DELETE') {
        route.fulfill({ status: 204 });
      } else {
        route.continue();
      }
    });

    await page.goto(`${BASE_URL}/shifts/swap`);
    await expect(page.getByRole('button', { name: /remover/i })).toBeVisible({ timeout: 8000 });

    await page.getByRole('button', { name: /remover/i }).click();

    await expect(page.getByRole('button', { name: /remover/i })).not.toBeVisible({ timeout: 5000 });
  });

  test('deleting REJECTED request removes it from the list', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([REJECTED_REQUEST]),
      }),
    );

    await page.route(`**/api/shift-swap/history/${REJECTED_REQUEST.id}`, (route) => {
      if (route.request().method() === 'DELETE') {
        route.fulfill({ status: 204 });
      } else {
        route.continue();
      }
    });

    await page.goto(`${BASE_URL}/shifts/swap`);
    await expect(page.getByRole('button', { name: /remover/i })).toBeVisible({ timeout: 8000 });

    await page.getByRole('button', { name: /remover/i }).click();

    await expect(page.getByRole('button', { name: /remover/i })).not.toBeVisible({ timeout: 5000 });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Suite 3: "Limpar" bulk clear
// ═════════════════════════════════════════════════════════════════════════════

test.describe('Shift Swap — Limpar (bulk clear) button', () => {
  test('Limpar button is visible only when completed requests exist', async ({ page }) => {
    await setupBaseMocks(page);

    // Only pending — Limpar must NOT appear
    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([PENDING_REQUEST]),
      }),
    );

    await page.goto(`${BASE_URL}/shifts/swap`);
    await expect(page.getByRole('button', { name: /cancelar/i })).toBeVisible({ timeout: 8000 });
    await expect(page.getByRole('button', { name: /limpar/i })).not.toBeVisible();
  });

  test('Limpar button is visible when at least one completed request exists', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([COMPLETED_REQUEST]),
      }),
    );

    await page.goto(`${BASE_URL}/shifts/swap`);
    await expect(page.getByRole('button', { name: /limpar/i })).toBeVisible({ timeout: 8000 });
  });

  test('clicking Limpar removes all completed requests', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([COMPLETED_REQUEST, AUTO_APPROVED_REQUEST, REJECTED_REQUEST]),
      }),
    );

    // All three DELETE calls return 204
    const deletedIds: string[] = [];
    for (const req of [COMPLETED_REQUEST, AUTO_APPROVED_REQUEST, REJECTED_REQUEST]) {
      await page.route(`**/api/shift-swap/history/${req.id}`, (route) => {
        if (route.request().method() === 'DELETE') {
          deletedIds.push(req.id);
          route.fulfill({ status: 204 });
        } else {
          route.continue();
        }
      });
    }

    await page.goto(`${BASE_URL}/shifts/swap`);
    await expect(page.getByRole('button', { name: /limpar/i })).toBeVisible({ timeout: 8000 });

    await page.getByRole('button', { name: /limpar/i }).click();

    // All three DELETEs must have fired
    await expect
      .poll(() => deletedIds.length, { timeout: 6000 })
      .toBe(3);

    // All "Remover" buttons gone — wait for count to reach 0 to avoid strict mode issues
    await expect
      .poll(() => page.getByRole('button', { name: /remover/i }).count(), { timeout: 5000 })
      .toBe(0);

    // Empty state should appear
    await expect(page.getByText('Você ainda não possui solicitações de troca.')).toBeVisible({ timeout: 5000 });
  });

  test('Limpar with mixed list leaves pending requests intact', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([PENDING_REQUEST, COMPLETED_REQUEST]),
      }),
    );

    await page.route(`**/api/shift-swap/history/${COMPLETED_REQUEST.id}`, (route) => {
      if (route.request().method() === 'DELETE') {
        route.fulfill({ status: 204 });
      } else {
        route.continue();
      }
    });

    await page.goto(`${BASE_URL}/shifts/swap`);
    await expect(page.getByRole('button', { name: /limpar/i })).toBeVisible({ timeout: 8000 });

    await page.getByRole('button', { name: /limpar/i }).click();

    // Completed item removed — "Remover" gone
    await expect(page.getByRole('button', { name: /remover/i })).not.toBeVisible({ timeout: 5000 });

    // Pending item remains — "Cancelar" still visible
    await expect(page.getByRole('button', { name: /cancelar/i })).toBeVisible({ timeout: 5000 });

    // "Limpar" itself should disappear (no more completed)
    await expect(page.getByRole('button', { name: /limpar/i })).not.toBeVisible({ timeout: 5000 });
  });

  test('Limpar partial failure shows error toast', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([COMPLETED_REQUEST, REJECTED_REQUEST]),
      }),
    );

    // First DELETE succeeds, second fails
    await page.route(`**/api/shift-swap/history/${COMPLETED_REQUEST.id}`, (route) => {
      if (route.request().method() === 'DELETE') {
        route.fulfill({ status: 204 });
      } else {
        route.continue();
      }
    });

    await page.route(`**/api/shift-swap/history/${REJECTED_REQUEST.id}`, (route) => {
      if (route.request().method() === 'DELETE') {
        route.fulfill({ status: 500, body: JSON.stringify({ detail: 'Internal error' }) });
      } else {
        route.continue();
      }
    });

    await page.goto(`${BASE_URL}/shifts/swap`);
    await expect(page.getByRole('button', { name: /limpar/i })).toBeVisible({ timeout: 8000 });

    await page.getByRole('button', { name: /limpar/i }).click();

    // An error notification should appear about partial failure.
    // The component shows: "X registro(s) não puderam ser removidos."
    // Use .first() to avoid strict-mode violations when both the toast body and
    // its aria-live wrapper match the same regex.
    await expect(page.getByText(/não puderam ser removidos/i).first()).toBeVisible({ timeout: 6000 });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Suite 4: Reload persistence
// ═════════════════════════════════════════════════════════════════════════════

test.describe('Shift Swap — reload persistence', () => {
  test('deleted item does not come back after page reload', async ({ page }) => {
    await setupBaseMocks(page);

    // Initial load: always return the completed request.
    // We do NOT use a request counter here because React StrictMode (development)
    // double-invokes effects, causing the counter to reach 2 before the first
    // user-visible render — which would prematurely return an empty list.
    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([COMPLETED_REQUEST]),
      }),
    );

    await page.route(`**/api/shift-swap/history/${COMPLETED_REQUEST.id}`, (route) => {
      if (route.request().method() === 'DELETE') {
        route.fulfill({ status: 204 });
      } else {
        route.continue();
      }
    });

    await page.goto(`${BASE_URL}/shifts/swap`);
    await expect(page.getByRole('button', { name: /remover/i })).toBeVisible({ timeout: 8000 });

    // Delete it
    await page.getByRole('button', { name: /remover/i }).click();
    await expect(page.getByRole('button', { name: /remover/i })).not.toBeVisible({ timeout: 5000 });

    // Swap the mock before reload: server now returns empty (item was deleted on backend).
    // Unroute first so the new handler takes precedence.
    await page.unroute('**/api/shift-swap/my-requests');
    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      }),
    );

    // Reload the page
    await page.reload();

    // After reload, the item must NOT reappear
    await expect(page.getByText('Você ainda não possui solicitações de troca.')).toBeVisible({ timeout: 8000 });
    await expect(page.getByRole('button', { name: /remover/i })).not.toBeVisible();
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Suite 5: Cancel flow (pending requests)
// ═════════════════════════════════════════════════════════════════════════════

const CANCELLED_REQUEST = { ...PENDING_REQUEST, status: 'CANCELLED' };

test.describe('Shift Swap — cancel flow', () => {
  test('clicking Cancelar calls POST /api/shift-swap/cancel/{id} and keeps it as Cancelada', async ({
    page,
  }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([PENDING_REQUEST]),
      }),
    );

    let idempotencyKey: string | null = null;
    await page.route(`**/api/shift-swap/cancel/${PENDING_REQUEST.id}`, (route) => {
      idempotencyKey = route.request().headers()['idempotency-key'] ?? null;
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(CANCELLED_REQUEST),
      });
    });

    await page.goto(`${BASE_URL}/shifts/swap`);
    await expect(page.getByRole('button', { name: /cancelar/i })).toBeVisible({ timeout: 8000 });

    const cancelResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/shift-swap/cancel/${PENDING_REQUEST.id}`) &&
        res.request().method() === 'POST',
      { timeout: 5000 },
    );
    await page.getByRole('button', { name: /cancelar/i }).click();
    await cancelResponse;

    // Retries must reuse the key, so the cancellation carries one.
    expect(idempotencyKey).toBeTruthy();
    // The request stays in the history as cancelled and can now be removed.
    await expect(page.getByRole('button', { name: /cancelar/i })).not.toBeVisible({ timeout: 5000 });
    await expect(page.getByText('Cancelada', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /remover/i })).toBeVisible();
  });

  test('cancelling an already cancelled request shows no error', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([PENDING_REQUEST]),
      }),
    );

    // Backend already cancelled it (e.g. a retried click) and answers with the final state.
    await page.route(`**/api/shift-swap/cancel/${PENDING_REQUEST.id}`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(CANCELLED_REQUEST),
      }),
    );

    await page.goto(`${BASE_URL}/shifts/swap`);
    await page.getByRole('button', { name: /cancelar/i }).click({ timeout: 8000 });
    await expect(page.getByText('Cancelada', { exact: true })).toBeVisible({ timeout: 5000 });

    await expect(page.getByText(/erro ao cancelar/i)).not.toBeVisible({ timeout: 2000 });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Suite 6: Empty state
// ═════════════════════════════════════════════════════════════════════════════

test.describe('Shift Swap — empty states', () => {
  test('empty history shows placeholder, no Limpar or Remover buttons', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      }),
    );

    await page.goto(`${BASE_URL}/shifts/swap`);

    // Empty state placeholder — use exact match to avoid matching the subtitle text
    await expect(page.getByText('Você ainda não possui solicitações de troca.')).toBeVisible({ timeout: 8000 });

    // No action buttons
    await expect(page.getByRole('button', { name: /remover/i })).not.toBeVisible();
    await expect(page.getByRole('button', { name: /limpar/i })).not.toBeVisible();
    await expect(page.getByRole('button', { name: /cancelar/i })).not.toBeVisible();
  });

  test('history error state shows retry button', async ({ page }) => {
    await setupBaseMocks(page);

    await page.route('**/api/shift-swap/my-requests', (route) =>
      route.fulfill({ status: 500, body: JSON.stringify({ detail: 'Server error' }) }),
    );

    await page.goto(`${BASE_URL}/shifts/swap`);

    // Retry button should appear inside the error banner
    await expect(page.getByRole('button', { name: /tentar novamente/i })).toBeVisible({
      timeout: 8000,
    });
  });
});
