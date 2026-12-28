import { defineConfig, devices } from '@playwright/test';

// Claude Code cloud sessions come with their own Chrome, and cannot download the one Playwright expects.
const executablePath = process.env.CHROME_PATH;

export default defineConfig({
  testDir: 'specs',
  forbidOnly: !!process.env.CI,
  // A pending test must fail on a clear assertion, before its own time runs out.
  timeout: 20_000,
  expect: { timeout: 4_000 },
  use: {
    baseURL: 'http://localhost:4173',
    actionTimeout: 4_000,
    navigationTimeout: 10_000,
    trace: 'retain-on-failure',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    { name: 'ordinateur', use: devices['Desktop Chrome'] },
    { name: 'téléphone', use: devices['Pixel 7'] },
  ],
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
});
