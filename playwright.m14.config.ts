import { defineConfig } from '@playwright/test';
import { resolve, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { stagingOrigin } from './scripts/m14/safety.mjs';

const mode = process.env.M14_MODE || 'public';
if (!['public', 'synthetic', 'full'].includes(mode)) throw Error('M14_MODO_INVALIDO');
const output = process.env.M14_ARTIFACT_DIR || resolve(tmpdir(), `io-m14-playwright-${process.pid}`);
if (!isAbsolute(output) || output.startsWith(`${process.cwd()}/`)) throw Error('M14_INFORME_FUERA_REPO');
const origin = stagingOrigin(process.env.M14_BASE_URL);

export default defineConfig({
  testDir: './tests/m14',
  testMatch: mode === 'synthetic' ? '**/ui.synthetic.spec.ts' : mode === 'public' ? '**/public.spec.ts' : ['**/public.spec.ts', '**/staging.spec.ts'],
  timeout: 45000,
  expect: { timeout: 12000 },
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: mode === 'full' ? 1 : 2,
  reporter: [
    ['list'],
    ['./scripts/m14/reporter.ts', { output, mode }],
    ['html', { outputFolder: resolve(output, 'html'), open: 'never' }],
  ],
  outputDir: resolve(output, 'test-output'),
  use: {
    baseURL: mode === 'synthetic' ? 'http://127.0.0.1:4174' : origin,
    serviceWorkers: 'block',
    // No session cookie, payroll, client data or full page snapshots in artifacts.
    trace: 'off', screenshot: 'off', video: 'off',
    actionTimeout: 12000, navigationTimeout: 20000,
    browserName: 'chromium',
  },
  projects: [
    { name: 'escritorio-1440', use: { viewport: { width: 1440, height: 1000 } } },
    { name: 'movil-390', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  ...(mode === 'synthetic' ? { webServer: {
    command: 'node node_modules/tsx/dist/cli.mjs scripts/m14/build-ui-fixture.ts',
    url: 'http://127.0.0.1:4174/login',
    reuseExistingServer: false, timeout: 120000,
  } } : {}),
});
