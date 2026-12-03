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

const port = Number(process.env.PW_PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PW_PORT');
const baseURL = 'http://127.0.0.1:' + port;

module.exports = defineConfig({
  testDir: './test/e2e',
  outputDir: './test-results/playwright',
  timeout: 30000,
  retries: 0,
  workers: resolveWorkers(),
  use: {
    baseURL,
    headless: true,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium', channel: process.env.PW_CHANNEL || undefined },
    },
  ],
  webServer: {
    command: 'npx vite build frontend --mode test --outDir ../test-results/vite-preview && npx vite preview frontend --outDir ../test-results/vite-preview --host 127.0.0.1 --port ' + port + ' --strictPort',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 15000,
  },
});
