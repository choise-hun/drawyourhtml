// Playwright E2E 및 레이아웃 테스트 기본 설정
'use strict';
const os = require('os');
const { defineConfig } = require('@playwright/test');

function resolveWorkers() {
  if (process.env.CI) return 1;
  const override = Number(process.env.PW_WORKERS);
  if (Number.isInteger(override) && override > 0) return override;
  if (process.platform === 'darwin') {
    return Math.min(16, Math.max(12, os.cpus().length));
  }
  if (process.platform === 'win32') return 8;
  return 4;
}

module.exports = defineConfig({
  testDir: './test/e2e',
  outputDir: './test-results/playwright',
  timeout: 30000,
  retries: 0,
  workers: resolveWorkers(),
  use: {
    baseURL: 'http://127.0.0.1:3000',
    headless: true,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
  webServer: {
    command: 'npx vite preview frontend --host 127.0.0.1 --port 3000 --strictPort',
    url: 'http://127.0.0.1:3000/',
    reuseExistingServer: false,
    timeout: 15000,
  },
});
