import { readFileSync } from 'node:fs';
import { expect, test, type Download } from '@playwright/test';

const targetUrl = process.env.BG_URL || 'http://localhost:5173/';

async function readDownloadHeader(dl: Download): Promise<{ bytes: Buffer; hex4: string; text4: string }> {
  const path = await dl.path();
  expect(path).toBeTruthy();
  const bytes = readFileSync(path!);
  expect(bytes.length).toBeGreaterThan(20);
  return {
    bytes,
    hex4: bytes.subarray(0, 4).toString('hex').toLowerCase(),
    text4: bytes.subarray(0, 4).toString('ascii'),
  };
}

test('Phase 4: Every PDF, PNG, and CSV download button sends auth and downloads valid non-empty files', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page
    .getByRole('dialog', { name: 'BuildGuard AI Intro Splash' })
    .waitFor({ state: 'hidden', timeout: 15000 });

  await page.getByRole('tab', { name: /Create Account/i }).click();
  await page.fill('#auth-fullname', 'Phase4 Downloader');
  await page.selectOption('#auth-role', 'engineer');
  await page.fill('#auth-email', `phase4_dl_${Date.now()}@buildguard.test`);
  await page.fill('#auth-password', 'StrongPass123!');
  await page.getByRole('button', { name: /Create account & Enter/i }).click();
  await page.getByText('Construction Overview').waitFor({ state: 'visible', timeout: 15000 });

  // Verify email via console OTP banner so AI Inspector PDF works
  await page.getByRole('button', { name: 'Send OTP', exact: true }).click();
  await page.waitForSelector('text=/Dev OTP:\\s*\\d{6}/', { timeout: 8000 });
  const otpText = await page.locator('text=/Dev OTP:\\s*\\d{6}/').first().innerText();
  const devOtpMatch = otpText.match(/(\d{6})/);
  if (devOtpMatch) {
    await page.fill('input[aria-label="Email verification OTP code"]', devOtpMatch[1]);
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await page.waitForTimeout(300);
  }

  // Clone starter project so DefectVision & Project Reports are editable
  await page.getByRole('navigation').getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: /Clone/i }).first().click();
  await page.getByText('Construction Overview').waitFor({ state: 'visible', timeout: 10000 });

  // 1. Dashboard -> PDF button
  const dashPdfP = page.waitForEvent('download', { timeout: 20000 });
  await page.getByRole('button', { name: 'PDF', exact: true }).click();
  const dashPdf = await readDownloadHeader(await dashPdfP);
  expect(dashPdf.text4).toBe('%PDF');

  // 2. Dashboard -> Save 3D PNG
  const dashPngP = page.waitForEvent('download', { timeout: 15000 });
  await page.getByRole('button', { name: 'Save 3D PNG', exact: true }).click();
  const dashPng = await readDownloadHeader(await dashPngP);
  expect(dashPng.hex4).toBe('89504e47');

  // 3. Cost Modal -> Export Cost PDF & Export BOQ CSV
  await page.getByRole('button', { name: /Cost:/i }).first().click();
  const costCsvP = page.waitForEvent('download', { timeout: 15000 });
  await page.getByRole('button', { name: 'Export BOQ CSV', exact: true }).click();
  const costCsv = await readDownloadHeader(await costCsvP);
  expect(costCsv.bytes.toString('utf8')).toContain('Item,Specification');

  const costPdfP = page.waitForEvent('download', { timeout: 20000 });
  await page.getByRole('button', { name: 'Export Cost PDF', exact: true }).click();
  const costPdf = await readDownloadHeader(await costPdfP);
  expect(costPdf.text4).toBe('%PDF');
  await page.getByRole('button', { name: 'Close Material Cost Analysis' }).click();

  // 4. Build AI -> Download 3D PNG
  await page.getByRole('navigation').getByRole('button', { name: 'Build AI', exact: true }).click();
  const buildPngP = page.waitForEvent('download', { timeout: 15000 });
  await page.getByRole('button', { name: 'Download 3D PNG', exact: true }).click();
  const buildPng = await readDownloadHeader(await buildPngP);
  expect(buildPng.hex4).toBe('89504e47');

  // 5. Scan & Compare -> AI Inspector -> Generate & download AI report PDF
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Scan & Compare', exact: true })
    .click();
  await page.getByRole('button', { name: 'AI Inspector', exact: true }).click();
  const aiDialog = page.getByRole('dialog');
  await aiDialog.getByTestId('ai-verdict-verified-count').waitFor({ state: 'visible', timeout: 15000 });
  const aiPdfP = page.waitForEvent('download', { timeout: 20000 });
  await aiDialog.getByRole('button', { name: /Generate & download AI report PDF/i }).click();
  const aiPdf = await readDownloadHeader(await aiPdfP);
  expect(aiPdf.text4).toBe('%PDF');
  await aiDialog.getByRole('button', { name: 'Close', exact: true }).click();

  // 6. DefectVision -> upload photo -> Download Annotated PNG
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'DefectVision', exact: true })
    .click();
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    'base64'
  );
  await page
    .getByLabel('Site inspection photo file')
    .setInputFiles({ name: 'dv_wall.png', mimeType: 'image/png', buffer: tinyPng });
  await page.getByRole('button', { name: 'Upload photo', exact: true }).click();
  await page
    .getByRole('button', { name: 'Download Annotated PNG', exact: true })
    .waitFor({ state: 'visible', timeout: 10000 });
  const dvPngP = page.waitForEvent('download', { timeout: 15000 });
  await page.getByRole('button', { name: 'Download Annotated PNG', exact: true }).click();
  const dvPng = await readDownloadHeader(await dvPngP);
  expect(dvPng.hex4).toBe('89504e47');

  // 7. Reports Tab -> Generate Multi-Page PDF + Download PDF from list
  await page.getByRole('navigation').getByRole('button', { name: 'Reports', exact: true }).click();
  const repGenPdfP = page.waitForEvent('download', { timeout: 20000 });
  await page.getByRole('button', { name: 'Generate Multi-Page PDF', exact: true }).click();
  const repGenPdf = await readDownloadHeader(await repGenPdfP);
  expect(repGenPdf.text4).toBe('%PDF');

  const repRowDlP = page.waitForEvent('download', { timeout: 20000 });
  await page.getByRole('button', { name: 'Download PDF', exact: true }).first().click();
  const repRowDl = await readDownloadHeader(await repRowDlP);
  expect(repRowDl.text4).toBe('%PDF');
});
