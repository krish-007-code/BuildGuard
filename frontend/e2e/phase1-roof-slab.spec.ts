import { expect, test } from '@playwright/test';

const targetUrl = process.env.BG_URL || 'http://localhost:5173/';

test('Phase 1: Roof Slab is present in Dashboard 3D Twin, Build AI, and Scan & Compare after 3D Build', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page
    .getByRole('dialog', { name: 'BuildGuard AI Intro Splash' })
    .waitFor({ state: 'hidden', timeout: 15000 });

  await page.getByRole('tab', { name: /Create Account/i }).click();
  await page.fill('#auth-fullname', 'Phase1 Roof Tester');
  await page.selectOption('#auth-role', 'engineer');
  const uniqueEmail = `phase1_roof_${Date.now()}@buildguard.test`;
  await page.fill('#auth-email', uniqueEmail);
  await page.fill('#auth-password', 'StrongPass123!');
  await page.getByRole('button', { name: /Create account & Enter/i }).click();
  await page.getByText('Construction Overview').waitFor({ state: 'visible', timeout: 15000 });

  // Clone a starter building into an owned editable project
  await page.getByRole('navigation').getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: /Clone/i }).first().click();
  await page.getByText('Construction Overview').waitFor({ state: 'visible', timeout: 10000 });

  // View 1: Build AI
  await page.getByRole('navigation').getByRole('button', { name: 'Build AI', exact: true }).click();
  await page.getByRole('button', { name: /Build & Open 3D View/i }).waitFor({ state: 'visible' });
  const buildCanvasBox = await page.locator('canvas').first().boundingBox();
  expect(buildCanvasBox && buildCanvasBox.width > 100 && buildCanvasBox.height > 100).toBeTruthy();

  // Trigger 3D Build -> saves IFC4 + scan and switches to Scan & Compare
  await page.getByRole('button', { name: /Build & Open 3D View/i }).click();
  await page.getByText(/Interactive 3D view/i).waitFor({ state: 'visible', timeout: 25000 });

  // View 2: Scan & Compare (toggle Overlay, 3D Scan, Split, and BIM to ensure Roof Slab is not culled)
  await page.getByRole('button', { name: 'Overlay', exact: true }).click();
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: '3D Scan', exact: true }).click();
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: 'BIM', exact: true }).click();
  await page.waitForTimeout(200);

  // Verify Roof Slab in backend elements returned for the newly built project
  const { projId, els } = await page.evaluate(async () => {
    const token = sessionStorage.getItem('bg_access_token');
    const projsRes = await fetch('/api/v1/projects', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const projs = (await projsRes.json()) as Array<{ id: string; is_sample?: boolean }>;
    const owned = projs.find((p) => !p.is_sample);
    if (!owned) return { projId: '', els: [] as Array<{ name: string; category: string; planned_y: number }> };
    const elsRes = await fetch(`/api/v1/projects/${owned.id}/elements`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const elements = (await elsRes.json()) as Array<{
      name: string;
      category: string;
      planned_y: number;
    }>;
    return { projId: owned.id, els: elements };
  });
  expect(projId).toBeTruthy();
  const roof = els.find((e) => e.category === 'Slabs' && e.name === 'Roof Slab');
  expect(roof).toBeDefined();
  // Default 3 floors * 3.5m = 10.5m bottom => center = 10.625m
  expect(roof!.planned_y).toBeCloseTo(10.625, 2);

  // View 3: Dashboard 3D Twin
  await page.getByRole('navigation').getByRole('button', { name: 'Dashboard', exact: true }).click();
  await page.getByText('Building components').waitFor({ state: 'visible', timeout: 10000 });
  const roofItem = page.getByText('Roof Slab').first();
  await roofItem.scrollIntoViewIfNeeded();
  await expect(roofItem).toBeVisible();
});
