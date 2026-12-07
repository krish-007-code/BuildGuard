import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const browserCandidates = [
  process.env.PLAYWRIGHT_BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter((p): p is string => Boolean(p) && existsSync(p));

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  timeout: 90_000,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.BG_URL || 'http://localhost:5173',
    headless: true,
    acceptDownloads: true,
    launchOptions: {
      ...(browserCandidates[0] ? { executablePath: browserCandidates[0] } : {}),
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'],
    },
  },
});
