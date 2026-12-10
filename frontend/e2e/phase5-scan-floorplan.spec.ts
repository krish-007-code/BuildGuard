import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const targetUrl = process.env.BG_URL || 'http://localhost:5173/';

test('Phase 5: Scan & Compare tiles, tolerance presets, 2D floor plan rotation, and rotated exports', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page
    .getByRole('dialog', { name: 'BuildGuard AI Intro Splash' })
    .waitFor({ state: 'hidden', timeout: 15000 });

  await page.getByRole('tab', { name: /Create Account/i }).click();
  await page.fill('#auth-fullname', 'Phase5 Scan Engineer');
  await page.selectOption('#auth-role', 'engineer');
  await page.fill('#auth-email', `phase5_scan_${Date.now()}@buildguard.test`);
  await page.fill('#auth-password', 'StrongPass123!');
  await page.getByRole('button', { name: /Create account & Enter/i }).click();
  await page.getByText('Construction Overview').waitFor({ state: 'visible', timeout: 15000 });

  // Clone starter project so tolerance preset updates & scan run are editable
  await page.getByRole('navigation').getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: /Clone/i }).first().click();
  await page.getByText('Construction Overview').waitFor({ state: 'visible', timeout: 10000 });

  // Open Scan & Compare
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Scan & Compare', exact: true })
    .click();

  await page
    .getByText('Scan comparison & tolerances')
    .waitFor({ state: 'visible', timeout: 10000 });
  expect(await page.getByText('Alignment RMSE:').isVisible()).toBe(true);

  // If no scan/deviations are present on newly cloned project, empty state opens Upload 3D scan dialog
  const emptyPrompt = page.getByText('Run scan comparison to see results');
  if (await emptyPrompt.isVisible()) {
    await page.getByRole('button', { name: 'Run Scan Comparison', exact: true }).click();
    const scanDialog = page.getByRole('dialog', { name: 'Upload 3D scan' });
    if (await scanDialog.isVisible({ timeout: 3000 }).catch(() => false)) {
      const xyzLines: string[] = [];
      for (let f = 0; f < 3; f++) {
        const yBase = f * 3.5;
        for (let i = 0; i < 120; i++) {
          const x = -6 + ((i % 12) * 12) / 11;
          const z = -5 + (Math.floor(i / 12) * 10) / 9;
          xyzLines.push(`${x.toFixed(3)} ${(yBase + 1.85).toFixed(3)} ${z.toFixed(3)}`);
          xyzLines.push(`${x.toFixed(3)} ${(yBase + 0.12).toFixed(3)} ${z.toFixed(3)}`);
        }
      }
      await scanDialog.getByLabel('Point cloud scan file').setInputFiles({
        name: 'site-verify.xyz',
        mimeType: 'text/plain',
        buffer: Buffer.from(xyzLines.join('\n'), 'utf8'),
      });
      await scanDialog.getByRole('button', { name: 'Upload and index scan', exact: true }).click();
      await scanDialog.waitFor({ state: 'hidden', timeout: 15000 });
      await page.getByRole('button', { name: 'Run Scan Comparison', exact: true }).click();
    }
    await page
      .getByRole('img', { name: 'Deviation breakdown stacked bar' })
      .waitFor({ state: 'visible', timeout: 25000 });
  } else {
    await page
      .getByRole('img', { name: 'Deviation breakdown stacked bar' })
      .waitFor({ state: 'visible', timeout: 10000 });
  }

  // Test tolerance preset update
  await page.getByRole('button', { name: 'Strict 3mm', exact: true }).click();
  await expect(page.getByLabel('Match tolerance mm')).toHaveValue('3');

  // Test clickable filter tile toggles & restores list
  const matchTile = page.getByRole('button', { name: /match/i }).first();
  await matchTile.click();
  await expect(matchTile).toHaveAttribute('aria-pressed', 'true');
  const clearBtn = page.getByRole('button', { name: 'Clear status filter', exact: true });
  if (await clearBtn.isVisible()) {
    await clearBtn.click();
    await expect(matchTile).toHaveAttribute('aria-pressed', 'false');
  }

  // Switch to 2D Floor Plan mode
  await page.getByRole('button', { name: /2D \/ 3D Orbit/i }).click();
  await page.getByLabel('Rotate floor plan right 90 degrees').waitFor({
    state: 'visible',
    timeout: 8000,
  });

  // Rotate +90° -> 90°, slider -> 135°, -90° -> 45°, verify North Arrow keeps upright N label
  await page.getByLabel('Rotate floor plan right 90 degrees').click();
  await expect(page.getByTestId('plan-rotation-readout')).toHaveText('90°');

  const slider = page.getByLabel('Floor plan rotation angle');
  await slider.fill('135');
  await slider.dispatchEvent('change');
  await expect(page.getByTestId('plan-rotation-readout')).toHaveText('135°');

  await page.getByLabel('Rotate floor plan left 90 degrees').click();
  await expect(page.getByTestId('plan-rotation-readout')).toHaveText('45°');

  const northIndicator = page.getByRole('img', {
    name: /North direction indicator rotated 45 degrees/i,
  });
  await expect(northIndicator).toBeVisible();
  await expect(northIndicator).toContainText('N');

  // Export rotated PNG & PDF while 2D floor plan is rotated
  const pngPromise = page.waitForEvent('download', { timeout: 15000 });
  await page.getByRole('button', { name: 'Save 3D PNG', exact: true }).click();
  const pngDl = await pngPromise;
  const pngBytes = readFileSync((await pngDl.path())!);
  expect(pngBytes.subarray(0, 4).toString('hex').toLowerCase()).toBe('89504e47');

  const pdfPromise = page.waitForEvent('download', { timeout: 20000 });
  await page.getByRole('button', { name: 'Generate & download audit PDF', exact: true }).click();
  const pdfDl = await pdfPromise;
  const pdfBytes = readFileSync((await pdfDl.path())!);
  expect(pdfBytes.subarray(0, 4).toString('ascii')).toBe('%PDF');

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
