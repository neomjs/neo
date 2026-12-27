import {test, expect}  from '@playwright/test';
import {execFile}      from 'node:child_process';
import path            from 'node:path';
import {promisify}     from 'node:util';
import {fileURLToPath} from 'node:url';

const root    = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
      execute = promisify(execFile);

test('the App Worker advertises development reload only to opted-in windows', async () => {
    const script = `
        import Neo from './src/Neo.mjs';
        import './src/core/_export.mjs';
        import {setup} from './test/playwright/setup.mjs';

        setup({mockMain: false, neoConfig: {unitTestMode: true, useSharedWorkers: false}});

        delete Neo.worker.App;
        Neo.overwrites = {Neo: {worker: {App: {singleton: false}}}};

        const {default: App} = await import('./src/worker/App.mjs'),
              registrations  = [],
              worker         = {
                  className          : 'Neo.worker.App',
                  departedWindowIds  : new Set(),
                  ports              : [],
                  themeMapRequest    : Promise.resolve(),
                  vdomHelperPromise  : Promise.resolve(),
                  resolveAiClientBoot: () => null,
                  resolveWindowThemes: App.prototype.resolveWindowThemes,
                  sendMessage        : (destination, message) => registrations.push({destination, ...message})
              };

        for (const [windowId, environment, devRefresh] of [
            ['off', 'development', undefined],
            ['first', 'development', true],
            ['compiled', 'dist/production', true],
            ['late', 'dist/development', true],
            ['late-off', 'development', undefined]
        ]) {
            const port = {id: 'port-' + windowId};
            worker.ports.push(port);

            // A config field alone cannot grant the opt-in. The Main registration must carry it.
            App.prototype.onRegisterNeoConfig.call(worker, {
                data: {environment, windowId, devRefresh: true},
                devRefresh
            }, port);
        }

        console.log(JSON.stringify({
            registrations,
            replayed: App.config.remote.main.includes('requestDevReload'),
            enabled: Object.entries(Neo.windowConfigs).filter(([, config]) => config.devRefresh).map(([id]) => id)
        }));
    `;

    const {stdout} = await execute(process.execPath, ['--input-type=module', '-e', script], {
        cwd: root, encoding: 'utf8', timeout: 15000
    });

    expect(JSON.parse(stdout.trim().split('\n').at(-1))).toEqual({
        enabled      : ['first', 'late'],
        registrations: ['first', 'late'].map(windowId => ({
            action     : 'registerRemote',
            className  : 'Neo.worker.App',
            destination: 'main',
            methods    : ['requestDevReload'],
            port       : 'port-' + windowId,
            windowId
        })),
        replayed: false
    })
});
