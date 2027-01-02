import {test, expect}            from '@playwright/test';
import {execFileSync, spawnSync} from 'node:child_process';
import {
    existsSync,
    mkdtempSync,
    mkdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync
} from 'node:fs';
import {tmpdir}        from 'node:os';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import FlakyWarningReporter, {
    escapeCommandData,
    escapeCommandProperty,
    formatFlakySummary,
    formatFlakyWarning
} from '../../flakyWarningReporter.mjs';

const repoRoot      = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
      playwrightBin = path.join(repoRoot, 'node_modules', '@playwright', 'test', 'cli.js'),
      reporterPath  = path.join(repoRoot, 'test', 'playwright', 'flakyWarningReporter.mjs');

/**
 * @summary Evaluates a Playwright config module in a clean child process with an explicit `CI` env value.
 * @param {String} configRelPath Repo-relative path to the Playwright config file.
 * @param {String|null} ciValue  Value for `process.env.CI`, or `null` to delete `CI`.
 * @returns {{reporterNames: String[], retries: Number}}
 */
function inspectConfig(configRelPath, ciValue) {
    const env = {...process.env};

    if (ciValue === null) {
        delete env.CI
    } else {
        env.CI = ciValue
    }

    delete env.NEO_E2E_PORT;
    delete env.NEO_E2E_EXCLUSION_NOTICE;
    delete env.NEO_E2E_LIFECYCLE_RUN_ID;

    const script = [
        `import cfg from './${configRelPath}';`,
        'const names = (cfg.reporter || []).map(entry => Array.isArray(entry) ? entry[0] : entry);',
        'process.stdout.write(JSON.stringify({reporterNames: names, retries: cfg.retries ?? 0}));'
    ].join('\n');

    const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd     : repoRoot,
        encoding: 'utf8',
        env
    });

    return JSON.parse(stdout)
}

/**
 * @summary Creates a disposable Playwright directory wired to the real `FlakyWarningReporter`.
 * @param {Object} options
 * @param {Number} options.retries
 * @param {String} options.specSource
 * @returns {{root: String, run: Function, summaryFile: String}}
 */
function createPlaywrightFixture({retries, specSource}) {
    const root        = mkdtempSync(path.join(tmpdir(), 'neo-flaky-reporter-')),
          summaryFile = path.join(root, 'step-summary.md'),
          specFile    = path.join(root, 'tests', 'sample.spec.mjs'),
          configFile  = path.join(root, 'playwright.config.mjs');

    mkdirSync(path.dirname(specFile), {recursive: true});
    writeFileSync(path.join(root, 'package.json'), '{"type":"module"}\n');
    symlinkSync(path.join(repoRoot, 'node_modules'), path.join(root, 'node_modules'), 'junction');
    writeFileSync(specFile, specSource);
    writeFileSync(configFile, `export default {
        testDir: './tests',
        retries: ${retries},
        workers: 1,
        reporter: [
            ['list'],
            [${JSON.stringify(reporterPath)}, {rootDir: ${JSON.stringify(root)}, suiteLabel: 'sample'}]
        ]
    };\n`);

    const run = () => {
        const env = {...process.env, GITHUB_STEP_SUMMARY: summaryFile};

        delete env.TEST_WORKER_INDEX;

        return spawnSync(process.execPath, [playwrightBin, 'test', '-c', configFile], {
            cwd     : root,
            encoding: 'utf8',
            env
        })
    };

    return {root, run, summaryFile}
}

test.describe('FlakyWarningReporter and browser retry policy', () => {
    test('AC-3 & AC-4: component and e2e configs set retries: 1 with FlakyWarningReporter under CI and retries: 0 locally', () => {
        for (const configPath of [
            'test/playwright/playwright.config.component.mjs',
            'test/playwright/playwright.config.e2e.mjs'
        ]) {
            const local = inspectConfig(configPath, null),
                  ci    = inspectConfig(configPath, 'true');

            expect(local.retries, `${configPath} locally must not repeat failed tests`).toBe(0);
            expect(local.reporterNames, `${configPath} locally omits FlakyWarningReporter`).not.toContain('./flakyWarningReporter.mjs');

            expect(ci.retries, `${configPath} on CI repeats a failed test once`).toBe(1);
            expect(ci.reporterNames, `${configPath} on CI attaches FlakyWarningReporter`).toContain('./flakyWarningReporter.mjs')
        }
    });

    test('escapes GitHub workflow command characters and formats summary tables safely', () => {
        expect(escapeCommandData('50%\nline2\r')).toBe('50%25%0Aline2%0D');
        expect(escapeCommandProperty('a:b,c%d')).toBe('a%3Ab%2Cc%25d');

        const warning = formatFlakyWarning({
            file      : 'test/playwright/e2e/sample.spec.mjs',
            firstError: 'Expected: 0\nReceived: 120',
            line      : 42,
            retries   : 1,
            title     : 'suite › flaky arm'
        });

        expect(warning).toBe(
            '::warning file=test/playwright/e2e/sample.spec.mjs,line=42,title=Flaky test passed on retry::' +
            'suite › flaky arm (test/playwright/e2e/sample.spec.mjs:42) failed on attempt 1 and passed on retry 1' +
            ' — first attempt: Expected: 0%0AReceived: 120'
        );

        const summary = formatFlakySummary([{
            file      : 'test/playwright/e2e/sample.spec.mjs',
            firstError: 'a | b <tag>',
            line      : 42,
            retries   : 1,
            title     : 'suite › flaky arm'
        }], {suiteLabel: 'e2e'});

        expect(summary).toContain('### Flaky tests passed on retry (e2e)');
        expect(summary).toContain('| suite › flaky arm | `test/playwright/e2e/sample.spec.mjs:42` | 1 | a &#124; b &lt;tag&gt; |');
        expect(formatFlakySummary([])).toBe('')
    });

    test('AC-3: a test that fails once and passes on retry leaves Playwright green with a PR warning and step summary entry', () => {
        const fixture = createPlaywrightFixture({
            retries   : 1,
            specSource: `import {test, expect} from '@playwright/test';
test.describe('retry suite', () => {
    test('flaky once then green', async ({}, testInfo) => {
        expect(testInfo.retry).toBe(1);
    });
});
`
        });

        try {
            const result = fixture.run();

            expect(result.status, result.stderr).toBe(0);
            expect(result.stdout).toContain('::warning file=tests/sample.spec.mjs,line=3,title=Flaky test passed on retry::');
            expect(result.stdout).toContain('retry suite › flaky once then green (tests/sample.spec.mjs:3) failed on attempt 1 and passed on retry 1');

            expect(existsSync(fixture.summaryFile)).toBe(true);
            const summary = readFileSync(fixture.summaryFile, 'utf8');
            expect(summary).toContain('### Flaky tests passed on retry (sample)');
            expect(summary).toContain('retry suite › flaky once then green');
            expect(summary).toContain('`tests/sample.spec.mjs:3`')
        } finally {
            rmSync(fixture.root, {force: true, recursive: true})
        }
    });

    test('AC-3: a test that fails twice leaves Playwright red and emits no flaky warning', () => {
        const fixture = createPlaywrightFixture({
            retries   : 1,
            specSource: `import {test, expect} from '@playwright/test';
test('always red', () => {
    expect(1).toBe(2);
});
`
        });

        try {
            const result = fixture.run();

            expect(result.status).not.toBe(0);
            expect(result.stdout).not.toContain('::warning ');
            expect(existsSync(fixture.summaryFile)).toBe(false)
        } finally {
            rmSync(fixture.root, {force: true, recursive: true})
        }
    });

    test('clean passing run emits zero warnings and writes no step summary', () => {
        const fixture = createPlaywrightFixture({
            retries   : 1,
            specSource: `import {test, expect} from '@playwright/test';
test('clean green', () => {
    expect(1).toBe(1);
});
`
        });

        try {
            const result = fixture.run();

            expect(result.status, result.stderr).toBe(0);
            expect(result.stdout).not.toContain('::warning ');
            expect(existsSync(fixture.summaryFile)).toBe(false)
        } finally {
            rmSync(fixture.root, {force: true, recursive: true})
        }
    });

    test('direct reporter unit check ignores non-flaky outcomes and deduplicates by test id', () => {
        const emitted  = [],
              reporter = new FlakyWarningReporter({
                  rootDir    : '/repo',
                  suiteLabel : 'unit',
                  summaryFile: '',
                  writeLine  : line => emitted.push(line)
              });

        const baseTest = {
            id       : 'test-1',
            location : {file: '/repo/test/playwright/e2e/demo.spec.mjs', line: 12},
            outcome  : () => 'flaky',
            results  : [{error: {message: '\u001B[31mBoom\u001B[0m\nsecond line'}, status: 'failed'}, {status: 'passed'}],
            title    : 'recovers on retry',
            titlePath: () => ['', 'chromium', 'demo.spec.mjs', 'suite', 'recovers on retry']
        };

        reporter.onTestEnd({...baseTest, outcome: () => 'unexpected'}, {retry: 0, status: 'failed'});
        reporter.onTestEnd(baseTest, {retry: 1, status: 'passed'});
        reporter.onTestEnd(baseTest, {retry: 1, status: 'passed'});
        reporter.onEnd();

        expect(emitted).toHaveLength(1);
        expect(emitted[0]).toContain('::warning file=test/playwright/e2e/demo.spec.mjs,line=12,title=Flaky test passed on retry::');
        expect(emitted[0]).toContain('suite › recovers on retry');
        expect(emitted[0]).toContain('first attempt: Boom')
    })
});
