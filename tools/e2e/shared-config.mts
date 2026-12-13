import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { getReadyUrl, workspaceRoot } from '@nx/devkit';

type WebAppName = 'web-admin' | 'web-customer' | 'web-driver' | 'web-merchant';

export function createE2EConfig(projectRoot: string, appName: WebAppName) {
  const isCI = Boolean(process.env['CI']);
  const webServerAddress = getReadyUrl(isCI ? 'http://localhost:3000' : 'http://127.0.0.1:3000');
  const target = isCI ? 'start' : 'dev';

  return defineConfig({
    ...nxE2EPreset(projectRoot, { testDir: './src' }),
    use: {
      baseURL: process.env['BASE_URL'] || webServerAddress,
      trace: 'on-first-retry',
    },
    webServer: {
      command: `pnpm exec nx run ${appName}:${target}`,
      url: webServerAddress,
      reuseExistingServer: true,
      cwd: workspaceRoot,
    },
    projects: [
      { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
      { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
      { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    ],
  });
}
