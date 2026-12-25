/**
 * Playwright end-to-end tests: the real frontend on the Vite dev server, with
 * the Tauri backend replaced by fixtures (e2e/fixtures).
 */
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  // Screenshot baselines are per OS (font rendering) and kept for macOS only;
  // CI still runs the visual specs' steps but skips the image comparison.
  ignoreSnapshots: !!process.env.CI,
  // 10 s: the app takes over 5 to start while something else is compiling.
  // Animations off and the caret hidden, so screenshots are stable.
  expect: { timeout: 10_000, toHaveScreenshot: { animations: 'disabled', caret: 'hide' } },
  use: { baseURL: 'http://localhost:1420', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'bunx vite',
    url: 'http://localhost:1420/e2e/index.html',
    reuseExistingServer: !process.env.CI
  }
})
