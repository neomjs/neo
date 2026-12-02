import {test, expect}  from '@playwright/test';
import {execFile}      from 'node:child_process';
import path            from 'node:path';
import {promisify}     from 'node:util';
import {fileURLToPath} from 'node:url';

const
    root    = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
    execute = promisify(execFile);

/**
 * @summary Probes `Neo.ai.Client#bufferLog`, `maxLogBufferSize`, `destroy()`, and `Neo.worker.Base#interceptConsole`
 * + `globalThis.onerror` in a fresh Node process so singleton state never leaks across specs.
 * @returns {Promise<Object>}
 */
async function logBufferProbe() {
    const script = `
        import Neo from './src/Neo.mjs';
        import * as core from './src/core/_export.mjs';
        import WorkerBase from './src/worker/Base.mjs';
        import {setup} from './test/playwright/setup.mjs';

        setup({neoConfig: {unitTestMode: true}, appConfig: {name: 'AiClientLogBufferProbe'}});

        globalThis.WebSocket = class {
            static CLOSED = 3; static CLOSING = 2; static CONNECTING = 0; static OPEN = 1;
            readyState = 0;
            constructor() {}
            close() {this.readyState = 3}
            send() {}
        };

        Neo.worker.App = {id: 'probe-worker', isSharedWorker: false};

        const {default: client} = await import('./src/ai/Client.mjs'),
              report            = {};

        report.defaultMaxLogBufferSize = client.maxLogBufferSize;
        report.hasBufferLog            = typeof client.bufferLog === 'function';

        // 1. Pre-connect (registry-only): bufferLog drops entries
        client.bufferLog?.({type: 'log', message: 'pre-connect'});
        report.logsBeforeConnect = client.logs.length;

        // 2. Connect with small cap and verify FIFO eviction keeps newest entries
        client.maxLogBufferSize = 3;
        client.connect();

        for (let i = 1; i <= 5; i++) {
            client.bufferLog?.({type: 'log', message: 'msg-' + i})
        }

        report.cappedLength   = client.logs.length;
        report.cappedMessages = client.logs.map(entry => entry.message);

        // 3. onSocketOpen flushes the newest entries in FIFO order and clears the buffer
        const flushed = [];

        client.socket.sendMessage = () => {};
        client.sendNotification   = (method, params) => {
            if (method === 'console_log') {
                flushed.push(params.message)
            }
        };
        client.onSocketOpen({});

        report.flushedMessages = [...flushed];
        report.logsAfterFlush  = client.logs.length;

        // 4. Positive shrink on a populated disconnected buffer immediately trims and flushes only the newest entries
        client.maxLogBufferSize = 5;

        for (let i = 1; i <= 5; i++) {
            client.bufferLog?.({type: 'log', message: 'shrink-' + i})
        }

        client.maxLogBufferSize = 2;
        report.shrunkBufferedMessages = client.logs.map(entry => entry.message);

        flushed.length = 0;
        client.onSocketOpen({});
        report.shrunkFlushedMessages = [...flushed];

        // 5. Zero cap on a populated disconnected buffer drops retained entries immediately and flushes none
        client.maxLogBufferSize = 5;

        for (let i = 1; i <= 3; i++) {
            client.bufferLog?.({type: 'log', message: 'zero-' + i})
        }

        client.maxLogBufferSize = 0;
        report.logsAfterZeroShrink = client.logs.length;

        flushed.length = 0;
        client.onSocketOpen({});
        report.zeroCapFlushedMessages = [...flushed];

        client.bufferLog?.({type: 'log', message: 'zero-cap-after'});
        report.logsWithZeroCap = client.logs.length;

        // 6. WorkerBase#interceptConsole and globalThis.onerror route through bounded bufferLog
        class ProbeWorker extends WorkerBase {
            static config = {
                className: 'Test.Unit.Ai.ClientLogBuffer.ProbeWorker'
            }

            forwardErrorToMainThread() {}
            onConstructed() {}
        }
        ProbeWorker = Neo.setupClass(ProbeWorker);

        const origLog = console.log;

        // Mute actual stdout noise before WorkerBase#construct() invokes interceptConsole()
        console.log = () => {};
        client.maxLogBufferSize = 4;

        Neo.create(ProbeWorker);

        for (let i = 1; i <= 8; i++) {
            console.log('worker-log-' + i)
        }
        globalThis.onerror('worker-err-1', 'app.mjs', 1, 1, new Error('boom-1'));
        globalThis.onerror('worker-err-2', 'app.mjs', 2, 1, new Error('boom-2'));

        report.workerBufferedLength   = client.logs.length;
        report.workerBufferedMessages = client.logs.map(entry => entry.message);

        // 7. destroy() releases #logs and drops subsequent bufferLog calls
        client.destroy();
        report.logsAfterDestroy = client.logs.length;
        client.bufferLog?.({type: 'log', message: 'after-destroy'});
        report.logsAfterDestroyPush = client.logs.length;

        console.log = origLog;
        console.log(JSON.stringify(report));
    `;

    const {stdout} = await execute(process.execPath, ['--input-type=module', '-e', script], {
        cwd: root, encoding: 'utf8', timeout: 15000
    });

    return JSON.parse(stdout.trim().split('\n').at(-1))
}

test.describe('Neo.ai.Client bounded offline log buffer (#23051)', () => {
    let report;

    test.beforeAll(async () => {
        report = await logBufferProbe()
    });

    test('exposes maxLogBufferSize=500 and bufferLog(), dropping pre-connect entries', () => {
        expect(report.defaultMaxLogBufferSize).toBe(500);
        expect(report.hasBufferLog).toBe(true);
        expect(report.logsBeforeConnect).toBe(0)
    });

    test('evicts oldest entries once maxLogBufferSize is exceeded and flushes newest in FIFO order', () => {
        expect(report.cappedLength).toBe(3);
        expect(report.cappedMessages).toEqual(['msg-3', 'msg-4', 'msg-5']);
        expect(report.flushedMessages).toEqual(['msg-3', 'msg-4', 'msg-5']);
        expect(report.logsAfterFlush).toBe(0)
    });

    test('enforces maxLogBufferSize immediately on already-buffered entries for positive shrinks and zero caps', () => {
        expect(report.shrunkBufferedMessages).toEqual(['shrink-4', 'shrink-5']);
        expect(report.shrunkFlushedMessages).toEqual(['shrink-4', 'shrink-5']);
        expect(report.logsAfterZeroShrink).toBe(0);
        expect(report.zeroCapFlushedMessages).toEqual([]);
        expect(report.logsWithZeroCap).toBe(0)
    });

    test('Neo.worker.Base#interceptConsole and globalThis.onerror stay capped at maxLogBufferSize', () => {
        expect(report.workerBufferedLength).toBe(4);
        expect(report.workerBufferedMessages).toEqual([
            'worker-log-7',
            'worker-log-8',
            'worker-err-1',
            'worker-err-2'
        ])
    });

    test('destroy() releases buffered logs and drops subsequent entries', () => {
        expect(report.logsAfterDestroy).toBe(0);
        expect(report.logsAfterDestroyPush).toBe(0)
    })
});
