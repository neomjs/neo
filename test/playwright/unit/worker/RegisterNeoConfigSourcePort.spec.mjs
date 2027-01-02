/**
 * @file test/playwright/unit/worker/RegisterNeoConfigSourcePort.spec.mjs
 * @summary Verifies that `Neo.worker.Canvas`, `Neo.worker.Data`, and `Neo.worker.Task` forward `sourcePort`
 * from `onRegisterNeoConfig(msg, sourcePort)` to `Neo.worker.Base#onRegisterNeoConfig`, preventing
 * out-of-order SharedWorker port-to-windowId inversion.
 */

import {test, expect}  from '@playwright/test';
import {execFile}      from 'node:child_process';
import path            from 'node:path';
import {promisify}     from 'node:util';
import {fileURLToPath} from 'node:url';

const
    __dirname     = path.dirname(fileURLToPath(import.meta.url)),
    REPO_ROOT     = path.resolve(__dirname, '../../../..'),
    execFileAsync = promisify(execFile);

/**
 * @summary Executes a hermetic SharedWorker `onRegisterNeoConfig` scenario in an isolated Node process.
 * @param {String} workerModulePath Repo-relative module path to the worker singleton.
 * @param {String} body             Scenario body with `worker`, `makePort`, and `report` in scope.
 * @returns {Promise<Object>}
 */
async function runWorkerCase(workerModulePath, body) {
    const script = `
        import Neo       from './src/Neo.mjs';
        import * as core from './src/core/_export.mjs';
        import {setup}   from './test/playwright/setup.mjs';

        setup({mockMain: false, neoConfig: {unitTestMode: true, useSharedWorkers: true}});

        globalThis.postMessage = () => {};
        delete Neo.config.windowId;
        delete Neo.config.remotesApiUrl;
        delete Neo.config.useCanvasWorkerStartingPoint;

        const unhandledRejections = [];
        process.on('unhandledRejection', reason => {
            unhandledRejections.push(String(reason?.stack || reason))
        });

        const {default: worker} = await import(${JSON.stringify(workerModulePath)});

        Object.assign(worker, {
            departedWindowIds: new Set(),
            isSharedWorker   : true,
            ports            : [],
            promises         : {}
        });
        Neo.currentWorker = worker;

        const makePort = id => ({
            appNames: new Set(),
            id,
            port    : {
                closed  : false,
                messages: [],
                close() {
                    this.closed = true
                },
                postMessage(msg) {
                    this.messages.push(msg)
                }
            },
            windowId: null
        });

        const report = {};

        ${body}

        await new Promise(resolve => setImmediate(resolve));
        report.unhandledRejections = unhandledRejections;

        worker.channelPorts?.app?.close?.();
        worker.ports.forEach(({port}) => port?.close?.());
        console.log('PROBE ' + JSON.stringify(report));
        process.exit(0)
    `;

    const {stdout} = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
        cwd     : REPO_ROOT,
        encoding: 'utf8',
        timeout : 15_000
    });

    return JSON.parse(stdout.split('\n').find(line => line.startsWith('PROBE ')).slice(6))
}

test.describe('SharedWorker onRegisterNeoConfig sourcePort forwarding', () => {
    test('Neo.worker.Canvas binds out-of-order sourcePort via direct call and onMessage, and isolates canvas cleanup on disconnect', async () => {
        const direct = await runWorkerCase('./src/worker/Canvas.mjs', `
            const portA = makePort('port-A'),
                  portB = makePort('port-B');

            worker.ports.push(portA, portB);

            worker.onRegisterNeoConfig({data: {windowId: 'win-B'}}, portB);
            worker.onRegisterNeoConfig({data: {windowId: 'win-A'}}, portA);

            report.portAWindowId = portA.windowId;
            report.portBWindowId = portB.windowId;
            report.lookupWinA    = worker.getPort({windowId: 'win-A'})?.id ?? null;
            report.lookupWinB    = worker.getPort({windowId: 'win-B'})?.id ?? null;
        `);

        const viaOnMessage = await runWorkerCase('./src/worker/Canvas.mjs', `
            const portA = makePort('port-A'),
                  portB = makePort('port-B');

            worker.ports.push(portA, portB);

            worker.onMessage({data: {action: 'registerNeoConfig', data: {windowId: 'win-B'}}}, portB);
            worker.onMessage({data: {action: 'registerNeoConfig', data: {windowId: 'win-A'}}}, portA);

            report.afterRegister = {
                portAWindowId: portA.windowId,
                portBWindowId: portB.windowId
            };

            worker.registerCanvas({node: {label: 'surface-A'}, nodeId: 'canvas-A', windowId: 'win-A'});
            worker.registerCanvas({node: {label: 'surface-B'}, nodeId: 'canvas-B', windowId: 'win-B'});
            worker.registerCanvas({node: {label: 'shared-B'},  nodeId: 'canvas-shared', windowId: 'win-B'});
            worker.registerCanvas({node: {label: 'shared-A'},  nodeId: 'canvas-shared', windowId: 'win-A'});

            worker.onMessage({data: {action: 'disconnect', windowId: 'win-B'}}, portB);

            report.afterDisconnect = {
                canvasALabel     : worker.map['canvas-A']?.label ?? null,
                canvasBExists    : 'canvas-B' in worker.map,
                departedWinA     : worker.isWindowDeparted('win-A'),
                departedWinB     : worker.isWindowDeparted('win-B'),
                mapKeys          : Object.keys(worker.map).sort(),
                portAClosed      : portA.port.closed,
                portBClosed      : portB.port.closed,
                remainingPortIds : worker.ports.map(p => p.id),
                sharedActiveLabel: worker.map['canvas-shared']?.label ?? null,
                sharedOwners     : Object.keys(worker.canvasWindowMap['canvas-shared'] || {})
            };
        `);

        expect({direct, viaOnMessage}).toEqual({
            direct: {
                lookupWinA         : 'port-A',
                lookupWinB         : 'port-B',
                portAWindowId      : 'win-A',
                portBWindowId      : 'win-B',
                unhandledRejections: []
            },
            viaOnMessage: {
                afterDisconnect: {
                    canvasALabel     : 'surface-A',
                    canvasBExists    : false,
                    departedWinA     : false,
                    departedWinB     : true,
                    mapKeys          : ['canvas-A', 'canvas-shared'],
                    portAClosed      : false,
                    portBClosed      : true,
                    remainingPortIds : ['port-A'],
                    sharedActiveLabel: 'shared-A',
                    sharedOwners     : ['win-A']
                },
                afterRegister: {
                    portAWindowId: 'win-A',
                    portBWindowId: 'win-B'
                },
                unhandledRejections: []
            }
        })
    });

    test('Neo.worker.Data binds out-of-order sourcePort via direct call and onMessage without swapping routing', async () => {
        const direct = await runWorkerCase('./src/worker/Data.mjs', `
            const portA = makePort('port-A'),
                  portB = makePort('port-B');

            worker.ports.push(portA, portB);

            worker.onRegisterNeoConfig({data: {remotesApiUrl: null, windowId: 'win-B'}}, portB);
            worker.onRegisterNeoConfig({data: {remotesApiUrl: null, windowId: 'win-A'}}, portA);

            report.portAWindowId           = portA.windowId;
            report.portBWindowId           = portB.windowId;
            report.rpcMessageManagerLoaded = worker.rpcMessageManagerLoaded;
        `);

        const viaOnMessage = await runWorkerCase('./src/worker/Data.mjs', `
            const portA = makePort('port-A'),
                  portB = makePort('port-B');

            worker.ports.push(portA, portB);

            worker.onMessage({data: {action: 'registerNeoConfig', data: {remotesApiUrl: null, windowId: 'win-B'}}}, portB);
            worker.onMessage({data: {action: 'registerNeoConfig', data: {remotesApiUrl: null, windowId: 'win-A'}}}, portA);

            worker.sendMessage('win-B', {action: 'ping', data: 'to-B'});
            worker.sendMessage('win-A', {action: 'ping', data: 'to-A'});

            report.portAWindowId           = portA.windowId;
            report.portBWindowId           = portB.windowId;
            report.portADelivered          = portA.port.messages.map(m => m.data);
            report.portBDelivered          = portB.port.messages.map(m => m.data);
            report.rpcMessageManagerLoaded = worker.rpcMessageManagerLoaded;
        `);

        expect({direct, viaOnMessage}).toEqual({
            direct: {
                portAWindowId          : 'win-A',
                portBWindowId          : 'win-B',
                rpcMessageManagerLoaded: false,
                unhandledRejections    : []
            },
            viaOnMessage: {
                portADelivered         : ['to-A'],
                portAWindowId          : 'win-A',
                portBDelivered         : ['to-B'],
                portBWindowId          : 'win-B',
                rpcMessageManagerLoaded: false,
                unhandledRejections    : []
            }
        })
    });

    test('Neo.worker.Task binds out-of-order sourcePort via direct call and onMessage without swapping routing', async () => {
        const direct = await runWorkerCase('./src/worker/Task.mjs', `
            const portA = makePort('port-A'),
                  portB = makePort('port-B');

            worker.ports.push(portA, portB);

            worker.onRegisterNeoConfig({data: {appPath: 'examples/worker/task/app.mjs', windowId: 'win-B'}}, portB);
            worker.onRegisterNeoConfig({data: {appPath: 'examples/worker/task/app.mjs', windowId: 'win-A'}}, portA);

            const deadline = Date.now() + 5000;
            while (!Neo.examples?.worker?.task?.MyTasks && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 5))
            }

            report.portAWindowId = portA.windowId;
            report.portBWindowId = portB.windowId;
        `);

        const viaOnMessage = await runWorkerCase('./src/worker/Task.mjs', `
            const portA = makePort('port-A'),
                  portB = makePort('port-B');

            worker.ports.push(portA, portB);

            worker.onMessage({data: {action: 'registerNeoConfig', data: {appPath: 'examples/worker/task/app.mjs', windowId: 'win-B'}}}, portB);
            worker.onMessage({data: {action: 'registerNeoConfig', data: {appPath: 'examples/worker/task/app.mjs', windowId: 'win-A'}}}, portA);

            worker.sendMessage('win-B', {action: 'ping', data: 'to-B'});
            worker.sendMessage('win-A', {action: 'ping', data: 'to-A'});

            report.portAWindowId  = portA.windowId;
            report.portBWindowId  = portB.windowId;
            report.portADelivered = portA.port.messages.map(m => m.data);
            report.portBDelivered = portB.port.messages.map(m => m.data);
            const deadline = Date.now() + 5000;
            while (!Neo.examples?.worker?.task?.MyTasks && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 5))
            }
            report.myTasksLoaded  = Boolean(Neo.examples?.worker?.task?.MyTasks);
        `);

        expect({direct, viaOnMessage}).toEqual({
            direct: {
                portAWindowId      : 'win-A',
                portBWindowId      : 'win-B',
                unhandledRejections: []
            },
            viaOnMessage: {
                myTasksLoaded      : true,
                portADelivered     : ['to-A'],
                portAWindowId      : 'win-A',
                portBDelivered     : ['to-B'],
                portBWindowId      : 'win-B',
                unhandledRejections: []
            }
        })
    });
});
