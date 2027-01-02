import {test, expect}  from '@playwright/test';
import {execFile}      from 'node:child_process';
import path            from 'node:path';
import {promisify}     from 'node:util';
import {fileURLToPath} from 'node:url';

const root    = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
      execute = promisify(execFile);

/**
 * @summary Runs one case against the real app worker, with a window whose imports the case settles itself.
 *
 * Runs in a child process: the app worker is a singleton that installs its message handlers and console interceptor
 * at module load. The case body sees `worker` and `imports`, and writes its observations into `report`.
 * @param {String} body
 * @returns {Promise<Object>} The case's `report`
 */
async function runCase(body) {
    const script = `
        import Neo       from './src/Neo.mjs';
        import * as core from './src/core/_export.mjs';
        import {setup}   from './test/playwright/setup.mjs';

        setup({mockMain: false, neoConfig: {unitTestMode: true}});

        globalThis.postMessage = () => {};
        delete Neo.worker.App;

        const {default: worker} = await import('./src/worker/App.mjs'), imports = [], report = {};

        Neo.Main = {importAddon: data => new Promise((resolve, reject) => imports.push({...data, reject, resolve}))};
        Neo.main = {addon: {Light: {name: 'the proxy of Light'}}};

        ${body}

        console.log('REPORT' + JSON.stringify(report));
        process.exit(0)
    `;

    const {stdout} = await execute(process.execPath, ['--input-type=module', '-e', script], {cwd: root});

    return JSON.parse(stdout.slice(stdout.indexOf('REPORT') + 6))
}

test.describe('Neo.worker.App#getAddon', () => {
    test('requests that arrive while an addon loads share its import and go on in order', async () => {
        const report = await runCase(`
            report.order = [];

            const asked = ['first', 'second', 'third'].map(who => worker.getAddon('Light', 'window-1').then(({name}) => report.order.push([who, name])));

            report.imports = imports.map(({name, windowId}) => ({name, windowId}));
            imports.forEach(({resolve}) => resolve(true));
            await Promise.all(asked);

            await worker.getAddon('Light', 'window-1');
            report.later = imports.length;

            worker.getAddon('Light', 'window-2');
            report.otherWindow = imports.at(-1).windowId
        `);

        expect(report.imports, 'one import for three requests').toEqual([{name: 'Light', windowId: 'window-1'}]);
        expect(report.order).toEqual([['first', 'the proxy of Light'], ['second', 'the proxy of Light'], ['third', 'the proxy of Light']]);
        expect(report.later, 'a loaded addon is not imported again').toBe(1);
        expect(report.otherWindow, 'each window has its own').toBe('window-2')
    });

    test('an import that failed is tried again by the next request', async () => {
        const report = await runCase(`
            const asked = worker.getAddon('Light', 'window-1').catch(e => e.message);

            imports[0].reject(new Error('offline'));
            report.first = await asked;

            const again = worker.getAddon('Light', 'window-1');

            imports[1].resolve(true);
            report.second = (await again).name
        `);

        expect(report).toEqual({first: 'offline', second: 'the proxy of Light'})
    });

    test('a window that closes while an addon loads leaves nothing to trip over', async () => {
        const report = await runCase(`
            const asked = worker.getAddon('Light', 'window-1').then(({name}) => name, e => e.message);

            delete worker.windowAddons['window-1'];
            imports[0].resolve(true);
            report.answer = await asked
        `);

        expect(report.answer).toBe('the proxy of Light')
    })
});
