import { expect, test } from '@playwright/test';

for (const portal of ['/login', '/login-gestor']) {
  test(`validates short passwords in ${portal} without sending credentials`, async ({ page }) => {
    let loginRequests = 0;
    await page.route('**/api/**', async (route) => {
      if (route.request().url().includes('/auth/login/')) loginRequests += 1;
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Unauthenticated' }),
      });
    });

    await page.goto(portal);
    await page.waitForLoadState('networkidle');
    await page.locator('input[type="email"]').fill('doctor@example.invalid');
    await page.locator('input[type="password"]').fill('short');
    await page.locator('button[type="submit"]').click();

    await expect(page.getByText('Senha deve ter no mínimo 8 caracteres')).toBeVisible();
    expect(loginRequests).toBe(0);
  });
}
