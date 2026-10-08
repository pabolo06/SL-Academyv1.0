import { expect, test, type Page } from '@playwright/test';

const manager = {
  id: 'manager-1',
  email: 'manager@test.com',
  role: 'manager',
  hospital_id: 'hospital-1',
  hospital_name: 'Hospital Teste',
};
const exportYear = new Date().getFullYear();

async function prepareManagerSession(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const originalGetItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      if (key.startsWith('sl-academy:release:') || key.startsWith('sl-academy:tutorial:')) return 'dismissed';
      return originalGetItem.call(this, key);
    };
  });
  await page.context().addCookies([{ name: 'sl_session_presence', value: '1', domain: 'localhost', path: '/' }]);
  await page.route('**/api/auth/me', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ user: manager }),
  }));
}

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`exportação permanece utilizável sem overflow em ${viewport.name}`, async ({ page }) => {
    await prepareManagerSession(page);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.route(`**/api/schedule/export/billing?year=${exportYear}&month=2`, (route) => route.fulfill({
      status: 200,
      headers: { 'Content-Disposition': 'attachment; filename="escala.xlsx"' },
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body: 'xlsx-content',
    }));
    await page.goto('/manager/schedule/export');
    await expect(page.getByLabel('Mês', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Ano', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Gerar arquivo XLSX' })).toBeDisabled();

    await page.getByLabel('Mês', { exact: true }).selectOption('2');
    await page.getByLabel('Ano', { exact: true }).selectOption(String(exportYear));
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Gerar arquivo XLSX' }).click();
    await download;
    await expect(page.getByRole('status')).toContainText('Arquivo XLSX gerado e download iniciado.');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('não inicia download quando a competência não possui plantões publicados', async ({ page }) => {
  await prepareManagerSession(page);
  await page.route(`**/api/schedule/export/billing?year=${exportYear}&month=2`, (route) => route.fulfill({ status: 204 }));
  await page.goto('/manager/schedule/export');
  await page.getByLabel('Mês', { exact: true }).selectOption('2');
  await page.getByLabel('Ano', { exact: true }).selectOption(String(exportYear));
  const noDownload = page.waitForEvent('download', { timeout: 1000 }).then(() => false).catch(() => true);
  await page.getByRole('button', { name: 'Gerar arquivo XLSX' }).click();
  await expect(page.getByRole('status')).toContainText('Não há plantões publicados para a competência selecionada.');
  await expect(noDownload).resolves.toBe(true);
});
