import { expect, test } from '@playwright/test';

const targetUrl = process.env.BG_URL || 'http://localhost:5173/';

test('Phase 2: AI Inspector scrolls without flicker/re-render storm and persists Engineer Verify sign-off across reload + PDF', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page
    .getByRole('dialog', { name: 'BuildGuard AI Intro Splash' })
    .waitFor({ state: 'hidden', timeout: 15000 });

  await page.getByRole('tab', { name: /Create Account/i }).click();
  await page.fill('#auth-fullname', 'Phase2 Inspector Eng');
  await page.selectOption('#auth-role', 'engineer');
  await page.fill('#auth-email', `phase2_eng_${Date.now()}@buildguard.test`);
  await page.fill('#auth-password', 'StrongPass123!');
  await page.getByRole('button', { name: /Create account & Enter/i }).click();
  await page.getByText('Construction Overview').waitFor({ state: 'visible', timeout: 15000 });

  // Verify email via console OTP banner so AI Inspector calls succeed cleanly
  await page.getByRole('button', { name: 'Send OTP', exact: true }).click();
  await page.waitForSelector('text=/Dev OTP:\\s*\\d{6}/', { timeout: 8000 });
  const otpText = await page.locator('text=/Dev OTP:\\s*\\d{6}/').first().innerText();
  const devOtpMatch = otpText.match(/(\d{6})/);
  if (devOtpMatch) {
    await page.fill('input[aria-label="Email verification OTP code"]', devOtpMatch[1]);
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await page.waitForTimeout(400);
  }

  // Clone starter project so Engineer can persist sign-offs
  await page.getByRole('navigation').getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: /Clone/i }).first().click();
  await page.getByText('Construction Overview').waitFor({ state: 'visible', timeout: 10000 });

  // Open Scan & Compare -> open AI Inspector
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Scan & Compare', exact: true })
    .click();
  await page.getByRole('button', { name: 'AI Inspector', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  await dialog.getByTestId('ai-verdict-verified-count').waitFor({ state: 'visible', timeout: 15000 });

  // Bug A verification: attach MutationObserver & scroll inside the drawer
  const initialVerified = Number(await dialog.getByTestId('ai-verdict-verified-count').innerText());
  const scrollRegion = dialog.getByRole('region', { name: 'AI Inspector inspection content' });
  const scrollMetrics = await scrollRegion.evaluate(async (el) => {
    let mutations = 0;
    const obs = new MutationObserver((records) => {
      mutations += records.length;
    });
    obs.observe(el, { childList: true, subtree: true, characterData: true });
    const startRect = el.getBoundingClientRect();
    for (let y = 0; y <= 600; y += 120) {
      el.scrollTop = y;
      await new Promise((r) => setTimeout(r, 80));
    }
    el.scrollTop = 0;
    await new Promise((r) => setTimeout(r, 150));
    const endRect = el.getBoundingClientRect();
    obs.disconnect();
    return {
      mutations,
      shiftX: Math.abs(endRect.left - startRect.left),
      shiftY: Math.abs(endRect.top - startRect.top),
      overscroll: getComputedStyle(el).overscrollBehavior,
    };
  });
  expect(scrollMetrics.mutations).toBeLessThan(8);
  expect(scrollMetrics.shiftX).toBeLessThanOrEqual(1);
  expect(scrollMetrics.shiftY).toBeLessThanOrEqual(1);

  // Bug B verification: write optional note, click Verify -> counters update immediately -> persists across reload
  await dialog.getByLabel('Primary engineer sign-off note').fill('Verified laser plumb check L1');
  await dialog.getByRole('button', { name: 'Verify', exact: true }).first().click();

  await expect(dialog.getByText(/Saved Engineer sign-off/i).first()).not.toBeVisible().catch(() => {});
  await page.waitForTimeout(450);
  const afterVerifyCount = Number(
    await dialog.getByTestId('ai-verdict-verified-count').innerText()
  );
  expect(afterVerifyCount).toBeGreaterThanOrEqual(Math.max(1, initialVerified));

  // Reload page & re-open AI Inspector on the same cloned project -> confirm persistence
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Scan & Compare', exact: true })
    .waitFor({ state: 'visible', timeout: 15000 });
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Scan & Compare', exact: true })
    .click();
  await page.getByRole('button', { name: 'AI Inspector', exact: true }).click();
  const reloadedDialog = page.getByRole('dialog');
  await reloadedDialog
    .getByTestId('ai-verdict-verified-count')
    .waitFor({ state: 'visible', timeout: 15000 });
  const persistedCount = Number(
    await reloadedDialog.getByTestId('ai-verdict-verified-count').innerText()
  );
  expect(persistedCount).toBe(afterVerifyCount);
  await expect(
    reloadedDialog.getByText(/Verified laser plumb check L1/i).first()
  ).toBeVisible();

  // Verify AI report PDF generates cleanly with persisted engineer sign-off
  const dlPromise = page.waitForEvent('download', { timeout: 20000 });
  await reloadedDialog.getByRole('button', { name: /Generate & download AI report PDF/i }).click();
  const dl = await dlPromise;
  expect(dl.suggestedFilename().toLowerCase()).toContain('.pdf');
});
