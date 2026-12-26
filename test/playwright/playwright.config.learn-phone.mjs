import {defineConfig, devices}    from '@playwright/test';
import {assertInstallMatchesLock} from '../../buildScripts/util/check-installed-dependencies.mjs';
import {resolveFreePortSync}      from './resolveFreePort.mjs';

assertInstallMatchesLock();

// Runs the phone-scroll e2e spec with Playwright's bundled Chromium. The shared e2e config
// (`playwright.config.e2e.mjs`) pins `channel: 'chrome'` — system Google Chrome — which a
// contributor's machine may not have; the spec itself still runs under that config in CI.
// Same webServer discipline as the component config: this suite renders ITS OWN checkout
// (reuseExistingServer:false), so a fixed default would silently adopt a foreign dev-server
// squatting on 8080 and serve the WRONG tree.
const PORT = resolveFreePortSync(process.env.NEO_E2E_PORT);
process.env.NEO_E2E_PORT = String(PORT);

export default defineConfig({
    testDir      : './e2e',
    testMatch    : /LearnPhoneScrollTop\.spec\.mjs$/,
    outputDir    : './test-results/learn-phone',
    fullyParallel: false,
    workers      : 1,
    timeout      : 90000,
    globalSetup  : './e2e/globalSetup.mjs',

    reporter: [['list']],

    use: {
        baseURL: `http://localhost:${PORT}`,
        trace  : 'on-first-retry'
    },

    webServer: {
        command            : `node ./e2e/globalSetup.mjs && npm run server-start -- --port ${PORT} --no-open`,
        url                : `http://localhost:${PORT}`,
        reuseExistingServer: false
    },

    projects: [{
        name: 'chromium',
        // `channel: 'chromium'` pins the full Chromium build: without it Playwright 1.66+
        // launches the headless shell, which a `npx playwright install chromium` that only
        // fetched the full build does not provide.
        use: {...devices['Desktop Chrome'], channel: 'chromium'}
    }]
});
