import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'https://localhost:5223',
    ignoreHTTPSErrors: true,
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: [
    { command: 'npx vite --port 5223 --strictPort', url: 'https://localhost:5223', ignoreHTTPSErrors: true, reuseExistingServer: true, timeout: 60_000 },
    { command: 'npx vite build && node tools/serve-dist.mjs', url: 'https://localhost:5225', ignoreHTTPSErrors: true, reuseExistingServer: true, timeout: 120_000 },
  ],
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
});
