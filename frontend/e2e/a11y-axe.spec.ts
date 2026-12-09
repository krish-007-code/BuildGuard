import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');

interface AxeReportEntry {
  view: string;
  theme: 'light' | 'dark';
  violationCount: number;
  violations: Array<{ id: string; impact: string | null | undefined; nodes: number; help: string }>;
}

test('Real-browser WCAG AA & color-contrast audit across views in Light & Dark themes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('dialog', { name: 'BuildGuard AI intro splash' }).waitFor({ state: 'hidden', timeout: 15000 });
  await page.getByRole('button', { name: /Sign in to Workstation/i }).waitFor({ state: 'visible', timeout: 8000 });

  const results: AxeReportEntry[] = [];

  const scanCurrentView = async (view: string, theme: 'light' | 'dark') => {
    await page.evaluate((t) => {
      document.documentElement.classList.remove('dark', 'light');
      document.documentElement.classList.add(t);
    }, theme);
    await page.waitForTimeout(450);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          document.getAnimations().forEach((anim) => anim.finish());
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        })
    );

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();

    const seriousOrCritical = axe.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical' || v.id === 'color-contrast'
    );
    results.push({
      view,
      theme,
      violationCount: seriousOrCritical.length,
      violations: seriousOrCritical.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.length,
        help: v.help,
        samples: v.nodes.slice(0, 6).map((n) => ({
          target: n.target.join(' '),
          html: n.html.slice(0, 140),
          summary: (n.failureSummary || '').slice(0, 220),
        })),
      })),
    });
  };

  // Scan LoginGate in both themes
  await scanCurrentView('LoginGate', 'light');
  await scanCurrentView('LoginGate', 'dark');

  // Enter workspace via real account registration
  await page.getByRole('tab', { name: /Create Account/i }).click();
  await page.fill('#auth-fullname', 'Axe WCAG Engineer');
  await page.selectOption('#auth-role', 'engineer');
  await page.fill('#auth-email', `axe_${Date.now()}@buildguard.local`);
  await page.fill('#auth-password', 'BuildGuardPass123!');
  await page.getByRole('button', { name: /Create account & Enter/i }).click();
  await page.waitForSelector('text=Live 3D Structural Twin', { timeout: 15000 });

  const tabs = [
    { name: 'Dashboard', nav: 'Dashboard' },
    { name: 'Projects', nav: 'Projects' },
    { name: 'Build AI', nav: 'Build AI' },
    { name: 'Scan & Compare', nav: 'Scan & Compare' },
    { name: 'DefectVision', nav: 'DefectVision' },
    { name: 'Reports', nav: 'Reports' },
  ];

  for (const tab of tabs) {
    await page.getByRole('navigation').getByRole('button', { name: tab.nav, exact: true }).click();
    await page.waitForTimeout(300);
    await scanCurrentView(tab.name, 'light');
    await scanCurrentView(tab.name, 'dark');
  }

  // Also scan AI Inspector Drawer in Dark & Light
  await page.getByRole('navigation').getByRole('button', { name: 'Scan & Compare', exact: true }).click();
  await page.getByRole('button', { name: 'AI Inspector', exact: true }).click();
  await page.waitForSelector('text=AI Construction Inspector', { timeout: 5000 });
  await scanCurrentView('AiInspectorDrawer', 'light');
  await scanCurrentView('AiInspectorDrawer', 'dark');

  const docsDir = resolve(repoRoot, 'docs');
  mkdirSync(docsDir, { recursive: true });
  writeFileSync(resolve(docsDir, 'axe-audit.json'), JSON.stringify(results, null, 2), 'utf-8');

  const failures = results.filter((r) => r.violationCount > 0);
  expect(
    failures,
    `Axe WCAG AA / color-contrast failures:\n${JSON.stringify(failures, null, 2)}`
  ).toEqual([]);
});
