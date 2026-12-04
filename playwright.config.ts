import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

// Cloud sessions ship a pre-installed Chromium; CI installs the one matching @playwright/test.
const preinstalled = '/opt/pw-browsers/chromium';
const executablePath = process.env.PW_CHROMIUM ?? (existsSync(preinstalled) ? preinstalled : undefined);

export const SERVER_PORT = 8080;
export const CLIENT_PORT = 4173;

export default defineConfig({
  testDir: 'packages/client/e2e',
  testMatch: '**/*.spec.ts',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  outputDir: 'test-results',
  use: {
    baseURL: `http://localhost:${CLIENT_PORT}`,
    viewport: { width: 1280, height: 720 },
    trace: 'off',
    // Full Chromium in its new headless mode, not the cut-down headless shell: the shell grants a pointer
    // lock but reports no mouse movement under it.
    channel: executablePath ? undefined : 'chromium',
    launchOptions: {
      executablePath,
      // Software WebGL so the game renders in containers without a GPU.
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--mute-audio', '--autoplay-policy=no-user-gesture-required'],
    },
  },
  webServer: [
    {
      command: 'npm run start -w @game/server',
      url: `http://localhost:${SERVER_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      env: { PORT: String(SERVER_PORT) },
    },
    {
      command: 'npm run preview -w @game/client',
      url: `http://localhost:${CLIENT_PORT}`,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
