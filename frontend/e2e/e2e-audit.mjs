import { chromium } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(__dirname, '../../test-results/e2e-screenshots');
mkdirSync(outDir, { recursive: true });

const targetUrl = process.env.BG_URL || 'http://localhost:5173/';

const browserCandidates = [
  process.env.PLAYWRIGHT_BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter((p) => Boolean(p) && existsSync(p));

const browser = await chromium.launch({
  ...(browserCandidates[0] ? { executablePath: browserCandidates[0] } : {}),
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'],
});

const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

const consoleErrors = [];
const pageErrors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => pageErrors.push(err.message));

// 0. Mobile Splash Screen: verify zooming canvas, centered video, and auto-fade to Start Page
const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const mobilePage = await mobileCtx.newPage();
await mobilePage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
await mobilePage.getByRole('dialog', { name: 'BuildGuard AI Intro Splash' }).waitFor({ state: 'visible', timeout: 10000 });
await mobilePage.waitForTimeout(750);
await mobilePage.screenshot({ path: resolve(outDir, 'a0_mobile_splash.png') });
await mobilePage.getByRole('dialog', { name: 'BuildGuard AI Intro Splash' }).waitFor({ state: 'hidden', timeout: 12000 });
await mobilePage.getByRole('button', { name: /Sign in to Workstation/i }).waitFor({ state: 'visible', timeout: 5000 });
console.log('MOBILE_SPLASH_AUTO_TRANSITION: true');
await mobileCtx.close();

// 1. Desktop launch: verify Splash auto-completes without Skip button and reveals Sign In / Create Account Page
await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.getByRole('dialog', { name: 'BuildGuard AI Intro Splash' }).waitFor({ state: 'visible', timeout: 10000 });
const splashVideoFull = await page.evaluate(() => {
  const v = document.querySelector('video');
  if (!v) return false;
  const r = v.getBoundingClientRect();
  return r.width >= window.innerWidth - 2 && r.height >= window.innerHeight - 2;
});
console.log('SPLASH_VIDEO_FULLSCREEN:', splashVideoFull);
await page.getByRole('dialog', { name: 'BuildGuard AI Intro Splash' }).waitFor({ state: 'hidden', timeout: 15000 });
await page.getByRole('button', { name: /Sign in to Workstation/i }).waitFor({ state: 'visible', timeout: 5000 });
await page.waitForTimeout(300);
await page.screenshot({ path: resolve(outDir, 'a0_start_page.png') });
const demoTextOnLogin = await page.locator('text=Demo data').count();
console.log('DEMO_BADGE_REMOVED_LOGIN:', demoTextOnLogin === 0);
await page.getByRole('tab', { name: /Create Account/i }).click();
await page.fill('#auth-fullname', 'E2E Lead Engineer');
await page.selectOption('#auth-role', 'engineer');
await page.fill('#auth-email', `e2e_${Date.now()}@buildguard.local`);
await page.fill('#auth-password', 'BuildGuardPass123!');
await page.getByRole('button', { name: /Create account & Enter/i }).click();
await page.waitForSelector('text=Live 3D Structural Twin', { timeout: 15000 });
await page.waitForSelector('text=Construction Overview', { timeout: 10000 });

// Verify email via console OTP banner so AI Inspector & Photo-to-BIM unlock cleanly
await page.getByRole('button', { name: 'Send OTP', exact: true }).click();
await page.waitForSelector('text=/Dev OTP:\\s*\\d{6}/', { timeout: 8000 });
const otpText = await page.locator('text=/Dev OTP:\\s*\\d{6}/').first().innerText();
const devOtpMatch = otpText.match(/(\d{6})/);
if (devOtpMatch) {
  await page.fill('input[aria-label="Email verification OTP code"]', devOtpMatch[1]);
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await page.waitForTimeout(400);
}

// Clone starter project into owned workspace so photo & BIM edits execute against a user-owned project
await page.getByRole('navigation').getByRole('button', { name: 'Projects', exact: true }).click();
await page.getByRole('button', { name: /Clone/i }).first().click();
await page.waitForSelector('text=Construction Overview', { timeout: 10000 });
await page.waitForSelector('text=Site Photo & Summary', { timeout: 10000 });
await page.waitForSelector('text=Building Components', { timeout: 10000 });
// Test Add Photo & Remove Photo on active project on Dashboard
const addPhotoInput = page.locator('label:has-text("Add Photo") input[type="file"], label:has-text("Change Photo") input[type="file"]').first();
const tinyPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);
await addPhotoInput.setInputFiles({ name: 'site_test.png', mimeType: 'image/png', buffer: tinyPng });
await page.getByRole('button', { name: 'Remove Photo' }).waitFor({ state: 'visible', timeout: 8000 });
await page.getByRole('button', { name: 'Remove Photo' }).click();
await page.waitForTimeout(400);
await page.getByRole('button', { name: 'Top', exact: true }).click();
await page.waitForTimeout(200);
await page.getByRole('button', { name: '3D', exact: true }).click();
await page.waitForTimeout(600);
await page.screenshot({ path: resolve(outDir, 'a0_stitch_dashboard.png') });

// 1b. Verify Photo -> 3D BIM + BOQ Cost + Defects reconstruction end-to-end
const photoBimInput = page.locator(
  'input[aria-label="Upload construction photo for 3D BIM cost and defect analysis"]'
);
await photoBimInput.setInputFiles({
  name: 'house_site_elevation.png',
  mimeType: 'image/png',
  buffer: tinyPng,
});
await page.getByRole('region', { name: 'Photo to 3D BIM Reconstruction Summary' }).waitFor({
  state: 'visible',
  timeout: 15000,
});
console.log('PHOTO_TO_BIM_RECONSTRUCTED: true');

// 2. Verify 6 seeded constructed starter buildings + created project exist in Dashboard & Projects tab
const optionCount = await page.locator('select[aria-label="Active Project"] option').count();
console.log('PROJECT_COUNT_DROPDOWN:', optionCount);
if (optionCount < 6) {
  throw new Error(`Expected >= 6 seeded projects, saw ${optionCount}`);
}

await page.getByRole('navigation').getByRole('button', { name: 'Projects', exact: true }).click();
await page.getByRole('heading', { name: 'Veyra Hexagonal Atrium', exact: true }).waitFor({ state: 'visible', timeout: 10000 });
await page.getByRole('heading', { name: 'Nyx Twin-Wing Terminal', exact: true }).waitFor({ state: 'visible', timeout: 10000 });
await page.waitForTimeout(400);
await page.screenshot({ path: resolve(outDir, 'a1_projects_6_seeded.png') });

// 3. Build AI -> Configure Hexagon + Terracotta Warm + Add Floor on active cloned/owned project
await page.getByRole('navigation').getByRole('button', { name: 'Build AI', exact: true }).click();
await page.waitForSelector('text=Build AI — Easy Floor Builder', { timeout: 10000 });

await page.locator('select[aria-label="Building Shape"]').selectOption('hexagon');
await page.getByRole('button', { name: /Terracotta Warm/i }).click();
await page.getByRole('button', { name: /Add Floor/i }).click();
await page.getByRole('button', { name: 'Surroundings Options' }).click();
await page.getByRole('button', { name: 'Trees', exact: true }).click();
await page.getByRole('button', { name: 'Land', exact: true }).click();
await page.getByRole('button', { name: 'Sky', exact: true }).click();
const sectionBtnCount = await page.getByRole('button', { name: 'Section', exact: true }).count();
console.log('VIEWPORT_SECTION_BTN_REMOVED:', sectionBtnCount === 0);
await page.waitForTimeout(700);
await page.screenshot({ path: resolve(outDir, 'a1_build_ai_surroundings.png') });
await page.getByRole('button', { name: 'Surroundings Options' }).click();

await page.getByRole('button', { name: /View Fullscreen/i }).click();
await page.getByRole('button', { name: 'Back', exact: true }).waitFor({ state: 'visible', timeout: 5000 });
const navVisibleInFullscreen = await page.getByRole('navigation').isVisible();
console.log('NAV_HIDDEN_IN_FULLSCREEN:', !navVisibleInFullscreen);
await page.waitForTimeout(700);
await page.screenshot({ path: resolve(outDir, 'a2_fullscreen_building_view.png') });

await page.getByRole('button', { name: 'Back', exact: true }).click();
await page.waitForSelector('text=Build AI — Easy Floor Builder', { timeout: 5000 });

// 3b. Open Analyze Materials & Cost in Build AI, verify tier & currency switching
await page.getByRole('button', { name: /Analyze Materials & Cost/i }).click();
await page.waitForSelector('text=Material Analysis & Construction Cost Prediction', { timeout: 5000 });
await page.getByRole('button', { name: /Premium/i }).click();
await page.getByRole('button', { name: /USD/i }).click();
await page.waitForTimeout(250);
await page.getByRole('button', { name: /INR/i }).click();
await page.waitForTimeout(250);
await page.screenshot({ path: resolve(outDir, 'a7_material_cost_analysis.png') });
await page.getByRole('button', { name: /Close Material Cost Analysis/i }).click();

// 4. Build & Open 3D View -> Verify Overlay, Heatmap, Wireframe, 3D Scan, Split modes
await page.getByRole('button', { name: /Build & Open 3D View/i }).click();
await page.waitForSelector('text=Interactive 3D View', { timeout: 30000 });
await page.waitForTimeout(800);

await page.getByRole('button', { name: 'Overlay', exact: true }).click();
await page.waitForTimeout(600);
await page.screenshot({ path: resolve(outDir, 'a3_scan_overlay.png') });

await page.getByRole('button', { name: 'Heatmap', exact: true }).click();
await page.waitForTimeout(600);
await page.screenshot({ path: resolve(outDir, 'a4_scan_heatmap.png') });

await page.getByRole('button', { name: 'Wireframe', exact: true }).click();
await page.waitForTimeout(600);
await page.screenshot({ path: resolve(outDir, 'a5_scan_wireframe.png') });

await page.getByRole('button', { name: '3D Scan', exact: true }).click();
await page.waitForTimeout(500);
await page.getByRole('button', { name: 'Split', exact: true }).click();
await page.waitForSelector('text=As-Built Scan & Deviation Heatmap', { timeout: 5000 });
await page.getByRole('button', { name: 'BIM', exact: true }).click();

// 4b. Open AI Inspector -> verify auto Decision (Verified/Pending/Flagged) & PDF download
await page.getByRole('button', { name: 'AI Inspector', exact: true }).click();
await page.waitForSelector('text=AI Construction Inspector', { timeout: 5000 });
await page.waitForSelector('text=/Decision:\\s*(Verified|Flagged|Pending)/i', { timeout: 10000 });
const [aiPdfDl] = await Promise.all([
  page.waitForEvent('download', { timeout: 15000 }).catch(() => null),
  page.getByRole('button', { name: /Generate & Download AI Report PDF/i }).click(),
]);
console.log('AI_INSPECTOR_PDF_DOWNLOADED:', Boolean(aiPdfDl));
await page.waitForTimeout(300);
await page.screenshot({ path: resolve(outDir, 'a4b_ai_inspector_verdict.png') });
await page.getByRole('button', { name: 'Close AI Inspector' }).click();

// 5. Switch to CAD Pro -> verify constructed building is synced, then return to Simple UI
await page.getByRole('button', { name: /CAD Pro/i }).click();
await page.waitForSelector('text={3D} Structural Twin', { timeout: 10000 });
await page.waitForTimeout(700);
await page.screenshot({ path: resolve(outDir, 'a6_cad_pro_synced.png') });
await page.getByRole('button', { name: /Simple UI/i }).click();
await page.waitForSelector('text=Interactive 3D View', { timeout: 10000 });

// 6. DefectVision: upload real PNG site photo, run OpenCV, save manual box & download PNG
await page.getByRole('navigation').getByRole('button', { name: 'DefectVision', exact: true }).click();
await page.locator('input[aria-label="Site inspection photo file"]').waitFor({ state: 'visible', timeout: 10000 });
await page.locator('input[aria-label="Site inspection photo file"]').setInputFiles({
  name: 'site_wall_crack.png',
  mimeType: 'image/png',
  buffer: tinyPng,
});
await page.getByRole('button', { name: /^Upload photo$/i }).click();
await page.waitForSelector('text=OpenCV Crack Suggest (Experimental)', { timeout: 15000 });
await page.getByRole('button', { name: /OpenCV Crack Suggest/i }).click();
await page.waitForTimeout(500);

const photoImg = page.locator('img[alt*="Shear Wall Site Photo"]').first();
const box = await photoImg.boundingBox();
if (box) {
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.65);
  await page.mouse.up();
  await page.waitForSelector('button:has-text("Save Box")', { timeout: 5000 });
  await page.getByRole('button', { name: /Save Box/i }).click();
  await page.waitForSelector('text=Candidate areas for human review (1)', { timeout: 8000 });
}

const [dl] = await Promise.all([
  page.waitForEvent('download', { timeout: 10000 }).catch(() => null),
  page.getByRole('button', { name: /Download Annotated PNG/i }).click(),
]);
console.log('ANNOTATED_PNG_DOWNLOADED:', Boolean(dl));

// 7. Reports: verify Material & Cost BOQ panel and generate Multi-Page PDF
await page.getByRole('navigation').getByRole('button', { name: 'Reports', exact: true }).click();
await page.waitForSelector('text=Selected Building Analysis', { timeout: 10000 });
await page.waitForSelector('text=Material Analysis & Construction Cost Prediction', { timeout: 5000 });
await page.getByRole('button', { name: /Generate Multi-Page PDF/i }).click();
await page.waitForSelector('text=Download PDF', { timeout: 15000 });
const scheduleCount = await page.locator('text=Element Deviation & Review Schedule').count();
console.log('REPORTS_SCHEDULE_TABLE_REMOVED:', scheduleCount === 0);
const [repPdfDl] = await Promise.all([
  page.waitForEvent('download', { timeout: 15000 }).catch(() => null),
  page.getByRole('button', { name: 'Download PDF' }).first().click(),
]);
console.log('REPORTS_PDF_DOWNLOADED:', Boolean(repPdfDl));
await page.screenshot({ path: resolve(outDir, 'a8_reports_cost_prediction.png') });

// 7b. Desktop overflow, Tablet (768x1024), Dark Theme, & Mobile (390x844) checks
const desktopOverflow = await page.evaluate(
  () => document.documentElement.scrollWidth > window.innerWidth + 1
);
console.log('DESKTOP_HORIZONTAL_OVERFLOW:', desktopOverflow);

await page.setViewportSize({ width: 768, height: 1024 });
await page.waitForTimeout(300);
await page.getByRole('navigation').getByRole('button', { name: 'Dashboard', exact: true }).click();
await page.waitForSelector('text=Construction Overview', { timeout: 5000 });
await page.waitForTimeout(350);
const tabletOverflow = await page.evaluate(
  () => document.documentElement.scrollWidth > window.innerWidth + 1
);
console.log('TABLET_HORIZONTAL_OVERFLOW:', tabletOverflow);
await page.screenshot({ path: resolve(outDir, 'a9b_tablet_stitch_dashboard.png') });

await page.setViewportSize({ width: 390, height: 844 });
await page.getByRole('button', { name: 'Open Navigation Menu' }).click();
await page.waitForTimeout(250);
await page.getByRole('navigation').getByRole('button', { name: 'Dashboard', exact: true }).click();
await page.waitForSelector('text=Construction Overview', { timeout: 5000 });
await page.waitForTimeout(300);
const mobileOverflow = await page.evaluate(
  () => document.documentElement.scrollWidth > window.innerWidth + 1
);
console.log('MOBILE_HORIZONTAL_OVERFLOW:', mobileOverflow);
await page.getByRole('button', { name: 'Toggle Light/Dark Theme' }).click();
await page.waitForTimeout(200);
const darkActive = await page.evaluate(() => document.documentElement.classList.contains('dark'));
const darkContrastOk = await page.evaluate(() => {
  const relLum = (rgbStr) => {
    const m = rgbStr.match(/\d+/g)?.slice(0, 3).map(Number) || [0, 0, 0];
    const lin = m.map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  };
  const bodyCs = getComputedStyle(document.body);
  const l1 = relLum(bodyCs.color);
  const l2 = relLum(bodyCs.backgroundColor);
  const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  return ratio >= 4.5;
});
console.log('DARK_THEME_TOGGLED:', darkActive, 'DARK_BODY_CONTRAST_AA:', darkContrastOk);
await page.getByRole('button', { name: 'Toggle Light/Dark Theme' }).click();
await page.waitForTimeout(200);
await page.screenshot({ path: resolve(outDir, 'a9_mobile_stitch_dashboard.png') });

if (desktopOverflow || tabletOverflow || mobileOverflow || !splashVideoFull || !darkContrastOk) {
  throw new Error('Responsive overflow, contrast, or fullscreen splash assertion failed');
}

console.log('CONSOLE_ERRORS:', consoleErrors.length, consoleErrors);
console.log('PAGE_ERRORS:', pageErrors.length, pageErrors);

await browser.close();
if (consoleErrors.length > 0 || pageErrors.length > 0) {
  process.exit(1);
}
