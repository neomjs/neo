import {defineConfig}             from '@playwright/test';
import path                       from 'path';
import {fileURLToPath}            from 'url';
import {assertInstallMatchesLock} from '../../buildScripts/util/check-installed-dependencies.mjs';

assertInstallMatchesLock();

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

process.env.UNIT_TEST_MODE = 'true';

/**
 * @summary Builds the Engine unit-run policy for local and CI execution.
 * @description In CI three reporters compose, each for a different reader: `github` writes the inline
 * annotations a reviewer reads on a red run, `dot` renders compact progress dots to stdout without
 * per-test log bloat, and `json` writes the structured report consumed by both failure artifacts and
 * the green-run pass-manifest artifact. Locally the report alone is kept; the runner's own terminal
 * output is the developer's reader. `fullyParallel` stays `false` so `workers` parallelize across
 * `.spec.mjs` files while keeping each file's tests contiguous with its module-level `setup()` overrides.
 * @param {Object} options
 * @param {Boolean} options.isCI
 * @returns {Object}
 */
export function buildUnitRunPolicy({isCI}) {
    const reporter = [['json', {outputFile: path.join(__dirname, 'test-results/unit/test-results.json')}]];

    isCI && reporter.unshift(['github'], ['dot']);

    return {
        failOnFlakyTests: isCI,
        forbidOnly      : isCI,
        fullyParallel   : false,
        reporter,
        retries         : isCI ? 2 : 0,
        workers         : isCI ? 4 : undefined
    }
}

const isCI = !!process.env.CI;

export default defineConfig({
    testDir  : path.join(__dirname, 'unit'),
    outputDir: path.join(__dirname, 'test-results/unit'),
    // Owned by `playwright.config.unit-tz.mjs`, which pins a non-UTC zone before the clock is first
    // read. This spec asserts that its runner is NOT on UTC, because a local<->UTC conversion cannot
    // be distinguished from a missing one at a zero offset - so on the UTC runner this tier uses, it
    // would fail by design rather than pass emptily. The partition is stated in both configs.
    testIgnore   : ['**/form/field/DateSubmitValue.spec.mjs'],
    ...buildUnitRunPolicy({isCI}),
    use     : {trace: 'on-first-retry'},
    projects: [{
        name: 'unit-engine'
    }]
});
