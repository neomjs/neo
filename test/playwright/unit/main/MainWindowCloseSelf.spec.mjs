import {test, expect}  from '@playwright/test';
import {execFile}      from 'child_process';
import path            from 'path';
import {promisify}     from 'util';
import {fileURLToPath} from 'url';

const
    __dirname     = path.dirname(fileURLToPath(import.meta.url)),
    REPO_ROOT     = path.resolve(__dirname, '../../../..'),
    execFileAsync = promisify(execFile);

/**
 * @summary Loads `src/Main.mjs` in an isolated main-thread context and runs `Main#windowCloseSelf()` under the given browser close behavior.
 * @param {'immediate'|'delayed'|'refused'|'throws'} mode
 * @returns {Promise<{closed: Boolean, closeCalls: Number, inRemoteManifest: Boolean, timeoutCalls: Number}>}
 */
async function runCloseSelf(mode) {
    const script = `
        import Neo from '${REPO_ROOT}/src/Neo.mjs';
        import * as core from '${REPO_ROOT}/src/core/_export.mjs';
        import {setup} from '${REPO_ROOT}/test/playwright/setup.mjs';

        setup({mockMain: false, neoConfig: {unitTestMode: true}});

        globalThis.document = {
            baseURI            : 'http://localhost:8080/index.html',
            readyState         : 'loading',
            hidden             : false,
            visibilityState    : 'visible',
            addEventListener   : () => {},
            removeEventListener: () => {},
            getElementById     : () => null,
            querySelector      : () => null,
            createElement      : () => ({addEventListener: () => {}, classList: {add: () => {}, remove: () => {}}}),
            body               : {addEventListener: () => {}, classList: {add: () => {}, remove: () => {}}},
            documentElement    : {classList: {add: () => {}, remove: () => {}}}
        };
        globalThis.window              = globalThis;
        globalThis.addEventListener    = () => {};
        globalThis.removeEventListener = () => {};
        globalThis.location            = {href: 'http://localhost:8080/index.html', origin: 'http://localhost:8080'};
        globalThis.screen              = {orientation: {}};
        globalThis.matchMedia          = () => ({matches: false, addEventListener: () => {}, removeEventListener: () => {}});
        globalThis.Worker              = class {};
        globalThis.SharedWorker        = class {};

        Neo.insideWorker = true;
        delete Neo.main.DomAccess;
        delete Neo.main.DomEvents;
        delete Neo.worker.Manager;

        let closeCalls   = 0,
            timeoutCalls = 0;

        globalThis.closed = false;
        globalThis.close  = () => {
            closeCalls++;

            if (${JSON.stringify(mode)} === 'throws') {
                throw new Error('close blocked')
            }

            if (${JSON.stringify(mode)} === 'immediate') {
                globalThis.closed = true
            }
        };

        const {default: Main} = await import('${REPO_ROOT}/src/Main.mjs');

        Main.timeout = async () => {
            timeoutCalls++;

            if (${JSON.stringify(mode)} === 'delayed' && timeoutCalls === 2) {
                globalThis.closed = true
            }
        };

        const closed           = await Main.windowCloseSelf(),
              inRemoteManifest = Main.remote.app.includes('windowCloseSelf');

        console.log('PROBE ' + JSON.stringify({closed, closeCalls, inRemoteManifest, timeoutCalls}));
        process.exit(0)
    `;

    const {stdout} = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {cwd: REPO_ROOT});

    return JSON.parse(stdout.split('\n').find(line => line.startsWith('PROBE ')).substring(6))
}

test.describe('Neo.Main#windowCloseSelf', () => {
    test('returns true immediately without polling when window.close() closes synchronously', async () => {
        const result = await runCloseSelf('immediate');

        expect(result).toEqual({
            closed          : true,
            closeCalls      : 1,
            inRemoteManifest: true,
            timeoutCalls    : 0
        })
    });

    test('returns true when window.closed flips asynchronously during polling', async () => {
        const result = await runCloseSelf('delayed');

        expect(result).toEqual({
            closed          : true,
            closeCalls      : 1,
            inRemoteManifest: true,
            timeoutCalls    : 2
        })
    });

    test('returns false when the browser refuses window.close()', async () => {
        const result = await runCloseSelf('refused');

        expect(result).toEqual({
            closed          : false,
            closeCalls      : 1,
            inRemoteManifest: true,
            timeoutCalls    : 6
        })
    });

    test('returns false without polling when window.close() throws', async () => {
        const result = await runCloseSelf('throws');

        expect(result).toEqual({
            closed          : false,
            closeCalls      : 1,
            inRemoteManifest: true,
            timeoutCalls    : 0
        })
    })
});
