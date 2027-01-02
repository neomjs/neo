import {test, expect}  from '@playwright/test';
import {execFile}      from 'node:child_process';
import path            from 'node:path';
import {promisify}     from 'node:util';
import {fileURLToPath} from 'node:url';

const root    = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
      execute = promisify(execFile);

test('a reported pixel ratio lands in the config of its own window, and its app alone hears of it', async () => {
    const script = `
        import Neo from './src/Neo.mjs';
        import './src/core/_export.mjs';
        import {setup} from './test/playwright/setup.mjs';

        setup({mockMain: false, neoConfig: {devicePixelRatio: 2, unitTestMode: true, useSharedWorkers: false, windowId: 'first'}});

        delete Neo.worker.App;
        Neo.overwrites = {Neo: {worker: {App: {singleton: false}}}};

        const {default: App} = await import('./src/worker/App.mjs'), heard = [], states = [];

        Neo.windowConfigs = {first: {devicePixelRatio: 2}, second: {devicePixelRatio: 1}};
        Neo.apps          = Object.fromEntries(['first', 'second'].map(id => [id, {fire: (name, data) => heard.push([id, name, data])}]));

        for (const [windowId, devicePixelRatio] of [['second', 1.5], ['first', 3]]) {
            App.prototype.onPixelRatioChange.call({}, {data: {devicePixelRatio}, windowId});
            states.push([Neo.config.devicePixelRatio, Neo.windowConfigs.first.devicePixelRatio, Neo.windowConfigs.second.devicePixelRatio])
        }

        console.log(JSON.stringify({heard, states}));
    `;

    const {stdout} = await execute(process.execPath, ['--input-type=module', '-e', script], {
        cwd: root, encoding: 'utf8', timeout: 15000
    });

    expect(JSON.parse(stdout)).toEqual({
        heard : [
            ['second', 'pixelratiochange', {devicePixelRatio: 1.5}],
            ['first',  'pixelratiochange', {devicePixelRatio: 3}]
        ],
        // Neo.config, the first window, the second window
        states: [[2, 2, 1.5], [3, 3, 1.5]]
    })
});
