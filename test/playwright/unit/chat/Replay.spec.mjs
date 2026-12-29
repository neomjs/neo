import {setup} from '../../setup.mjs';

const appName = 'ChatAgentReplayTest';

setup({
    appConfig: {
        name: appName
    }
});

import fs              from 'node:fs';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import EventReducer    from '../../../../src/chat/EventReducer.mjs';
import MessagesStore   from '../../../../src/chat/store/Messages.mjs';
import ReplayAgent     from '../../../../src/chat/agent/Replay.mjs';

const __filename     = fileURLToPath(import.meta.url),
      __dirname      = path.dirname(__filename),
      repoRoot       = path.resolve(__dirname, '../../../..'),
      fixturePath    = path.join(__dirname, 'fixtures/recorded-run.jsonl'),
      recordingsDir  = path.join(repoRoot, 'resources/examples/chat'),
      recordingFiles = ['long-answer.jsonl', 'tool-calls.jsonl', 'approval-flow.jsonl'];

function readJsonl(filePath) {
    return fs.readFileSync(filePath, 'utf8')
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => JSON.parse(line));
}

/**
 * Stand-in clock for deterministic ReplayAgent tests.
 * Supports both auto-advancing mode (each timeout immediately jumps time by `ms`)
 * and manual step mode (tests explicitly call `jump(ms)` or `stepNext()`).
 */
function createFakeClock({autoAdvance=false, startTime=0}={}) {
    let currentTime = startTime,
        pending     = [];

    const calls = [];

    function flushDue() {
        const ready = pending.filter(entry => entry.dueAt <= currentTime);
        pending     = pending.filter(entry => entry.dueAt > currentTime);

        for (const entry of ready) {
            entry.cleanup();
            entry.resolve()
        }
    }

    const clock = {
        calls,

        get time() {
            return currentTime
        },

        get pendingCount() {
            return pending.length
        },

        now() {
            return currentTime
        },

        timeout(ms, {signal}={}) {
            calls.push(ms);

            return new Promise((resolve, reject) => {
                if (signal?.aborted) {
                    reject(signal.reason);
                    return
                }

                if (autoAdvance) {
                    currentTime += ms;
                    resolve();
                    return
                }

                const onAbort = () => {
                    pending = pending.filter(item => item !== entry);
                    reject(signal.reason)
                };

                const entry = {
                    cleanup() {
                        signal?.removeEventListener('abort', onAbort)
                    },
                    dueAt: currentTime + ms,
                    resolve
                };

                pending.push(entry);
                signal?.addEventListener('abort', onAbort, {once: true})
            })
        },

        jump(ms) {
            currentTime += ms;
            flushDue()
        },

        advanceToNext() {
            if (pending.length === 0) return false;
            const nextDue = Math.min(...pending.map(entry => entry.dueAt));
            currentTime   = Math.max(currentTime, nextDue);
            flushDue();
            return true
        }
    };

    return clock
}

async function flushMicrotasks(turns=6) {
    for (let i = 0; i < turns; i++) {
        await Promise.resolve()
    }
}

/**
 * @summary Unit tests for Neo.chat.agent.Replay and the three bundled AG-UI example recordings.
 */
test.describe('Neo.chat.agent.Replay', () => {
    const sampleEvents = [
        {type: 'RUN_STARTED',          runId: 'orig-run', threadId: 'orig-thread', timestamp: 10000},
        {type: 'TEXT_MESSAGE_START',   messageId: 'm1',   role: 'assistant',       timestamp: 10200},
        {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1',   delta: 'Hello ',         timestamp: 10600},
        {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1',   delta: 'world.',         timestamp: 10600},
        {type: 'TEXT_MESSAGE_END',     messageId: 'm1',                            timestamp: 11400},
        {type: 'RUN_FINISHED',         runId: 'orig-run', threadId: 'orig-thread', timestamp: 11400}
    ];

    test('delivers batches at exact recorded distances for speed 1 and speed 4 using a stand-in clock', async () => {
        for (const [speed, expectedTimes, expectedWaits] of [
            [1, [0, 200, 600, 1400], [200, 400, 800]],
            [4, [0, 50,  150, 350],  [50,  100, 200]]
        ]) {
            const clock      = createFakeClock({autoAdvance: true}),
                  deliveries = [],
                  agent      = Neo.create(ReplayAgent, {events: sampleEvents, speed});

            agent.now     = () => clock.now();
            agent.timeout = (ms, opts) => clock.timeout(ms, opts);

            try {
                await agent.run({runId: `r-${speed}`, threadId: 't-1'}, {
                    onEvents(batch) {
                        deliveries.push({
                            at   : clock.time,
                            types: batch.map(event => event.type)
                        })
                    }
                });

                expect(deliveries).toEqual([
                    {at: expectedTimes[0], types: ['RUN_STARTED']},
                    {at: expectedTimes[1], types: ['TEXT_MESSAGE_START']},
                    {at: expectedTimes[2], types: ['TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_CONTENT']},
                    {at: expectedTimes[3], types: ['TEXT_MESSAGE_END', 'RUN_FINISHED']}
                ]);
                expect(clock.calls).toEqual(expectedWaits)
            } finally {
                agent.destroy()
            }
        }
    });

    test('speed 0 delivers every event in a single batch without calling timeout() and rejects invalid speeds', async () => {
        const clock      = createFakeClock({autoAdvance: true}),
              deliveries = [],
              errors     = [],
              origError  = console.error,
              agent      = Neo.create(ReplayAgent, {events: sampleEvents, speed: 0});

        agent.now     = () => clock.now();
        agent.timeout = (ms, opts) => clock.timeout(ms, opts);
        console.error = (...args) => errors.push(args.join(' '));

        try {
            // Invalid speeds are rejected and leave speed unchanged
            agent.speed = Infinity;
            agent.speed = -2;
            agent.speed = Number.NaN;
            agent.speed = 'fast';

            expect(agent.speed).toBe(0);
            expect(errors).toHaveLength(4);

            await agent.run({runId: 'r-zero', threadId: 't-zero'}, {
                onEvents(batch) {
                    deliveries.push(batch)
                }
            });

            expect(clock.calls).toEqual([]);
            expect(deliveries).toHaveLength(1);
            expect(deliveries[0]).toHaveLength(sampleEvents.length);
            expect(deliveries[0].map(e => e.type)).toEqual(sampleEvents.map(e => e.type))
        } finally {
            console.error = origError;
            agent.destroy()
        }
    });

    test('changing speed mid-run recalculates the active wait cleanly (1 -> 4 and 1 -> 0)', async () => {
        const events = [
            {type: 'RUN_STARTED',          runId: 'r', timestamp: 1000},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'a', timestamp: 2000},
            {type: 'RUN_FINISHED',         runId: 'r', timestamp: 3000}
        ];

        // Case 1: 1 -> 4 after 400 ms elapsed (600 ms virtual remaining -> 150 ms real wait)
        {
            const clock      = createFakeClock(),
                  deliveries = [],
                  agent      = Neo.create(ReplayAgent, {events, speed: 1});

            agent.now     = () => clock.now();
            agent.timeout = (ms, opts) => clock.timeout(ms, opts);

            try {
                const runPromise = agent.run({runId: 'r-mid-4', threadId: 't-1'}, {
                    onEvents(batch) {
                        deliveries.push({at: clock.time, types: batch.map(e => e.type)})
                    }
                });

                await flushMicrotasks();
                expect(deliveries).toEqual([{at: 0, types: ['RUN_STARTED']}]);
                expect(clock.calls).toEqual([1000]);

                clock.jump(400);
                agent.speed = 4;
                await flushMicrotasks();

                expect(clock.calls).toEqual([1000, 150]);

                clock.jump(150);
                await flushMicrotasks();
                expect(deliveries).toEqual([
                    {at: 0,   types: ['RUN_STARTED']},
                    {at: 550, types: ['TEXT_MESSAGE_CONTENT']}
                ]);
                expect(clock.calls).toEqual([1000, 150, 250]);

                clock.jump(250);
                await runPromise;

                expect(deliveries).toEqual([
                    {at: 0,   types: ['RUN_STARTED']},
                    {at: 550, types: ['TEXT_MESSAGE_CONTENT']},
                    {at: 800, types: ['RUN_FINISHED']}
                ])
            } finally {
                agent.destroy()
            }
        }

        // Case 2: 1 -> 0 mid-wait flushes all remaining events immediately in one batch
        {
            const clock      = createFakeClock(),
                  deliveries = [],
                  agent      = Neo.create(ReplayAgent, {events, speed: 1});

            agent.now     = () => clock.now();
            agent.timeout = (ms, opts) => clock.timeout(ms, opts);

            try {
                const runPromise = agent.run({runId: 'r-mid-0', threadId: 't-1'}, {
                    onEvents(batch) {
                        deliveries.push({at: clock.time, types: batch.map(e => e.type)})
                    }
                });

                await flushMicrotasks();
                expect(clock.calls).toEqual([1000]);

                clock.jump(250);
                agent.speed = 0;
                await runPromise;

                expect(clock.calls).toEqual([1000]);
                expect(deliveries).toEqual([
                    {at: 0,   types: ['RUN_STARTED']},
                    {at: 250, types: ['TEXT_MESSAGE_CONTENT', 'RUN_FINISHED']}
                ])
            } finally {
                agent.destroy()
            }
        }
    });

    test('a 10-second timer throttle delivers every due event in one single ordered batch', async () => {
        const events = [
            {type: 'RUN_STARTED',          runId: 'r', timestamp: 50000},
            {type: 'TEXT_MESSAGE_START',   messageId: 'm1', timestamp: 50100},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'one ', timestamp: 50500},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'two ', timestamp: 53000},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'three', timestamp: 59500},
            {type: 'RUN_FINISHED',         runId: 'r', timestamp: 62000}
        ];

        const clock      = createFakeClock(),
              deliveries = [],
              agent      = Neo.create(ReplayAgent, {events, speed: 1});

        agent.now     = () => clock.now();
        agent.timeout = (ms, opts) => clock.timeout(ms, opts);

        try {
            const runPromise = agent.run({runId: 'r-throttle', threadId: 't-throttle'}, {
                onEvents(batch) {
                    deliveries.push({
                        at    : clock.time,
                        deltas: batch.map(e => e.delta ?? e.type)
                    })
                }
            });

            await flushMicrotasks();
            expect(deliveries).toHaveLength(1);
            expect(clock.calls).toEqual([100]);

            // Simulate a hidden browser tab throttling timers for 10 full seconds
            clock.jump(10000);
            await flushMicrotasks();

            expect(deliveries).toHaveLength(2);
            expect(deliveries[1]).toEqual({
                at    : 10000,
                deltas: ['TEXT_MESSAGE_START', 'one ', 'two ', 'three']
            });
            expect(clock.calls).toEqual([100, 2000]);

            clock.jump(2000);
            await runPromise;

            expect(deliveries).toHaveLength(3);
            expect(deliveries[2]).toEqual({
                at    : 12000,
                deltas: ['RUN_FINISHED']
            })
        } finally {
            agent.destroy()
        }
    });

    test('abort signal stops replay immediately (pre-aborted, mid-wait, and during loadEvents)', async () => {
        // 1. Pre-aborted signal
        {
            const clock      = createFakeClock(),
                  controller = new AbortController(),
                  deliveries = [],
                  agent      = Neo.create(ReplayAgent, {events: sampleEvents, speed: 1});

            agent.now     = () => clock.now();
            agent.timeout = (ms, opts) => clock.timeout(ms, opts);
            controller.abort('cancelled-before-start');

            try {
                await agent.run({runId: 'r-pre', threadId: 't-1'}, {
                    onEvents: batch => deliveries.push(batch),
                    signal  : controller.signal
                });

                expect(deliveries).toEqual([]);
                expect(clock.calls).toEqual([])
            } finally {
                agent.destroy()
            }
        }

        // 2. Mid-run abort during a pending wait
        {
            const clock      = createFakeClock(),
                  controller = new AbortController(),
                  deliveries = [],
                  agent      = Neo.create(ReplayAgent, {events: sampleEvents, speed: 1});

            agent.now     = () => clock.now();
            agent.timeout = (ms, opts) => clock.timeout(ms, opts);

            try {
                const runPromise = agent.run({runId: 'r-mid', threadId: 't-1'}, {
                    onEvents: batch => deliveries.push(batch),
                    signal  : controller.signal
                });

                await flushMicrotasks();
                expect(deliveries).toHaveLength(1);
                expect(clock.pendingCount).toBe(1);

                controller.abort('user-stopped');
                await runPromise;

                expect(clock.pendingCount).toBe(0);
                clock.jump(50000);
                await flushMicrotasks();
                expect(deliveries).toHaveLength(1)
            } finally {
                agent.destroy()
            }
        }

        // 3. Abort while loadEvents(url) is in flight
        {
            let resolveLoad;

            const controller = new AbortController(),
                  deliveries = [],
                  agent      = Neo.create(ReplayAgent, {speed: 0, url: '/mock/run.jsonl'});

            agent.loadEvents = () => new Promise(resolve => {
                resolveLoad = resolve
            });

            try {
                const runPromise = agent.run({runId: 'r-load', threadId: 't-1'}, {
                    onEvents: batch => deliveries.push(batch),
                    signal  : controller.signal
                });

                await flushMicrotasks();
                controller.abort('cancelled-while-loading');
                resolveLoad(sampleEvents);
                await runPromise;

                expect(deliveries).toEqual([])
            } finally {
                agent.destroy()
            }
        }
    });

    test('playing the same recording twice in one conversation produces two distinct answers, tool calls, and interrupts without mutating fixtures', async () => {
        const events       = readJsonl(fixturePath),
              eventsBefore = structuredClone(events),
              store        = Neo.create(MessagesStore),
              reducer      = Neo.create(EventReducer, {store}),
              agent        = Neo.create(ReplayAgent, {events, speed: 0}),
              seenRuns     = [];

        try {
            await agent.run({runId: 'turn-1', threadId: 'conv-42'}, {
                onEvents(batch) {
                    seenRuns.push({
                        runId   : batch[0].runId,
                        threadId: batch[0].threadId
                    });
                    reducer.apply(batch)
                }
            });

            await agent.run({runId: 'turn-2', threadId: 'conv-42'}, {
                onEvents(batch) {
                    seenRuns.push({
                        runId   : batch[0].runId,
                        threadId: batch[0].threadId
                    });
                    reducer.apply(batch)
                }
            });

            // Input fixture is never mutated
            expect(events).toEqual(eventsBefore);

            expect(seenRuns).toEqual([
                {runId: 'turn-1', threadId: 'conv-42'},
                {runId: 'turn-2', threadId: 'conv-42'}
            ]);

            expect(store.count).toBe(4);
            expect(store.items.map(rec => rec.id)).toEqual([
                'turn-1:msg-1',
                'turn-1:msg-2',
                'turn-2:msg-1',
                'turn-2:msg-2'
            ]);

            const [t1m1, t1m2, t2m1, t2m2] = store.items;

            expect(t1m1.parts.filter(p => p.type === 'toolCall').map(p => p.id)).toEqual([
                'turn-1:tc-weather',
                'turn-1:tc-time'
            ]);
            expect(t2m1.parts.filter(p => p.type === 'toolCall').map(p => p.id)).toEqual([
                'turn-2:tc-weather',
                'turn-2:tc-time'
            ]);

            expect(t1m2.parts.find(p => p.type === 'toolCall')).toMatchObject({
                id    : 'turn-1:tc-deploy',
                status: 'waiting'
            });
            expect(t1m2.parts.find(p => p.type === 'interrupt')).toMatchObject({
                id        : 'turn-1:int-1',
                toolCallId: 'turn-1:tc-deploy'
            });

            expect(t2m2.parts.find(p => p.type === 'toolCall')).toMatchObject({
                id    : 'turn-2:tc-deploy',
                status: 'waiting'
            });
            expect(t2m2.parts.find(p => p.type === 'interrupt')).toMatchObject({
                id        : 'turn-2:int-1',
                toolCallId: 'turn-2:tc-deploy'
            })
        } finally {
            agent.destroy();
            reducer.destroy();
            store.destroy()
        }
    });

    test('rewriteEvent also scopes MESSAGES_SNAPSHOT message, part, toolCall, and role:tool IDs', () => {
        const agent    = Neo.create(ReplayAgent),
              snapshot = {
                  type    : 'MESSAGES_SNAPSHOT',
                  messages: [{
                      id   : 'snap-1',
                      role : 'assistant',
                      parts: [
                          {id: 'p-text', type: 'text', text: 'Done'},
                          {id: 'p-int',  type: 'interrupt', toolCallId: 'tc-1', reason: 'confirm'}
                      ],
                      toolCalls: [{id: 'tc-1', type: 'function', function: {name: 'op', arguments: '{}'}}]
                  }, {
                      id        : 'tool-msg',
                      role      : 'tool',
                      toolCallId: 'tc-1',
                      content   : 'ok'
                  }]
              };

        try {
            const rewritten = agent.rewriteEvent(snapshot, {runId: 'run-x', threadId: 'th-1'});

            expect(rewritten.messages[0].id).toBe('run-x:snap-1');
            expect(rewritten.messages[0].parts[0].id).toBe('run-x:p-text');
            expect(rewritten.messages[0].parts[1]).toMatchObject({id: 'run-x:p-int', toolCallId: 'run-x:tc-1'});
            expect(rewritten.messages[0].toolCalls[0].id).toBe('run-x:tc-1');
            expect(rewritten.messages[1]).toMatchObject({id: 'run-x:tool-msg', toolCallId: 'run-x:tc-1'});
            // Original object untouched
            expect(snapshot.messages[0].id).toBe('snap-1')
        } finally {
            agent.destroy()
        }
    });

    test('runs cycles through recordings and wraps back to index 0; loadEvents fetches .jsonl via Neo.data.connection.Fetch', async () => {
        const priorFetch  = globalThis.fetch,
              fetchedUrls = [];

        const runA = [
            {type: 'RUN_STARTED', runId: 'a', timestamp: 1000},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'from-A'},
            {type: 'RUN_FINISHED', runId: 'a', timestamp: 1000}
        ];

        const jsonlB = [
            '',
            JSON.stringify({type: 'RUN_STARTED', runId: 'b', timestamp: 2000}),
            '   ',
            JSON.stringify({type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'from-B', timestamp: 2000}),
            JSON.stringify({type: 'RUN_FINISHED', runId: 'b', timestamp: 2000}),
            ''
        ].join('\n');

        globalThis.fetch = async (url) => {
            fetchedUrls.push(url);

            if (url === 'https://example.test/run-b.jsonl') {
                return new Response(jsonlB, {status: 200})
            }

            if (url === 'https://example.test/bad.jsonl') {
                return new Response('{"type":"RUN_STARTED"}\n{not-json}\n', {status: 200})
            }

            return new Response('Not Found', {status: 404})
        };

        const agent   = Neo.create(ReplayAgent, {runs: [runA, 'https://example.test/run-b.jsonl'], speed: 0}),
              outputs = [];

        try {
            // Three runs: runA -> runB -> wraps back to runA
            for (let i = 0; i < 3; i++) {
                await agent.run({runId: `cycle-${i}`, threadId: 't-cycle'}, {
                    onEvents(batch) {
                        outputs.push(batch.find(e => e.type === 'TEXT_MESSAGE_CONTENT').delta)
                    }
                })
            }

            expect(outputs).toEqual(['from-A', 'from-B', 'from-A']);
            expect(fetchedUrls).toEqual(['https://example.test/run-b.jsonl']);

            // Malformed JSONL fails loudly with line number
            await expect(agent.loadEvents('https://example.test/bad.jsonl'))
                .rejects
                .toThrow(/invalid JSON on line 2/);

            // Non-2xx response rejects with Fetch response record
            await expect(agent.loadEvents('https://example.test/missing.jsonl'))
                .rejects
                .toMatchObject({ok: false, status: 404});

            // Missing source configuration fails loudly
            const unconfigured = Neo.create(ReplayAgent);
            try {
                await expect(unconfigured.run({runId: 'r-none', threadId: 't-none'}))
                    .rejects
                    .toThrow(/configure runs, events, or url/)
            } finally {
                unconfigured.destroy()
            }
        } finally {
            agent.destroy();
            globalThis.fetch = priorFetch
        }
    });

    test('events without finite timestamps fall back gracefully to delta 0', async () => {
        const events = [
            {type: 'RUN_STARTED',          runId: 'r'},
            {type: 'TEXT_MESSAGE_START',   messageId: 'm1', timestamp: 5000},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'hello'},
            {type: 'RUN_FINISHED',         runId: 'r',      timestamp: 5300}
        ];

        const clock      = createFakeClock({autoAdvance: true}),
              deliveries = [],
              agent      = Neo.create(ReplayAgent, {events, speed: 1});

        agent.now     = () => clock.now();
        agent.timeout = (ms, opts) => clock.timeout(ms, opts);

        try {
            await agent.run({runId: 'r-notime', threadId: 't-1'}, {
                onEvents(batch) {
                    deliveries.push({at: clock.time, types: batch.map(e => e.type)})
                }
            });

            expect(deliveries).toEqual([
                {at: 0,   types: ['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT']},
                {at: 300, types: ['RUN_FINISHED']}
            ]);
            expect(clock.calls).toEqual([300])
        } finally {
            agent.destroy()
        }
    });

    test('bundled resources/examples/chat/*.jsonl recordings are valid, clean AG-UI and reduce cleanly through EventReducer', async () => {
        const forbiddenPathRegex = /(\/Users\/|\/home\/|\b[A-Za-z]:\\\\)/;

        for (const filename of recordingFiles) {
            const fullPath = path.join(recordingsDir, filename),
                  rawText  = fs.readFileSync(fullPath, 'utf8'),
                  lines    = rawText.split(/\r?\n/).filter(line => line.trim().length > 0),
                  events   = lines.map(line => JSON.parse(line));

            expect(rawText).not.toMatch(forbiddenPathRegex);
            expect(events.length).toBeGreaterThan(5);

            let prevTs = -Infinity;

            for (const event of events) {
                expect(typeof event.type).toBe('string');
                expect(typeof event.timestamp).toBe('number');
                expect(Number.isFinite(event.timestamp)).toBe(true);
                expect(event.timestamp).toBeGreaterThanOrEqual(prevTs);
                prevTs = event.timestamp
            }
        }

        const warnings = [],
              origWarn = console.warn;

        console.warn = (...args) => warnings.push(args.join(' '));

        try {
            // 1. long-answer.jsonl: multi-burst answer with fenced JS code block and Markdown table
            {
                const events  = readJsonl(path.join(recordingsDir, 'long-answer.jsonl')),
                      store   = Neo.create(MessagesStore),
                      reducer = Neo.create(EventReducer, {store}),
                      agent   = Neo.create(ReplayAgent, {events, speed: 0});

                try {
                    await agent.run({runId: 'long-1', threadId: 't-long'}, {
                        onEvents: batch => reducer.apply(batch)
                    });

                    expect(store.count).toBe(1);
                    const msg      = store.getAt(0),
                          textPart = msg.parts.find(p => p.type === 'text');

                    expect(msg.status).toBe('complete');
                    expect(msg.parts.map(p => p.type)).toEqual(['reasoning', 'text']);
                    expect(textPart.text).toContain('```javascript');
                    expect(textPart.text).toContain('class BatchQueue');
                    expect(textPart.text).toContain('| Strategy |');
                    expect(textPart.text).toContain('| --- |')
                } finally {
                    agent.destroy();
                    reducer.destroy();
                    store.destroy()
                }
            }

            // 2. tool-calls.jsonl: three tool calls where one fails, followed by assistant explanation
            {
                const events  = readJsonl(path.join(recordingsDir, 'tool-calls.jsonl')),
                      store   = Neo.create(MessagesStore),
                      reducer = Neo.create(EventReducer, {store}),
                      agent   = Neo.create(ReplayAgent, {events, speed: 0});

                try {
                    await agent.run({runId: 'tools-1', threadId: 't-tools'}, {
                        onEvents: batch => reducer.apply(batch)
                    });

                    expect(store.count).toBe(2);
                    const [firstMsg, secondMsg] = store.items,
                          toolParts             = firstMsg.parts.filter(p => p.type === 'toolCall'),
                          failedTools           = toolParts.filter(p => p.status === 'failed'),
                          doneTools             = toolParts.filter(p => p.status === 'done');

                    expect(firstMsg.status).toBe('complete');
                    expect(toolParts).toHaveLength(3);
                    expect(failedTools).toHaveLength(1);
                    expect(doneTools).toHaveLength(2);
                    expect(failedTools[0].name).toBe('query_staging_metrics');
                    expect(secondMsg.status).toBe('complete');
                    expect(secondMsg.parts[0].text).toContain('ECONNREFUSED')
                } finally {
                    agent.destroy();
                    reducer.destroy();
                    store.destroy()
                }
            }

            // 3. approval-flow.jsonl: asks for an approval interrupt, then continues after approval
            {
                const events  = readJsonl(path.join(recordingsDir, 'approval-flow.jsonl')),
                      clock   = createFakeClock({autoAdvance: true}),
                      store   = Neo.create(MessagesStore),
                      reducer = Neo.create(EventReducer, {store}),
                      agent   = Neo.create(ReplayAgent, {events, speed: 1});

                let sawWaitingInterrupt = false;

                agent.now     = () => clock.now();
                agent.timeout = (ms, opts) => clock.timeout(ms, opts);

                try {
                    await agent.run({runId: 'appr-1', threadId: 't-appr'}, {
                        onEvents(batch) {
                            reducer.apply(batch);

                            const msg1      = store.get('appr-1:msg-approval-1'),
                                  toolPart  = msg1?.parts.find(p => p.type === 'toolCall'),
                                  interrupt = msg1?.parts.find(p => p.type === 'interrupt');

                            if (toolPart?.status === 'waiting' && interrupt?.toolCallId === 'appr-1:tc-apply-migration') {
                                sawWaitingInterrupt = true
                            }
                        }
                    });

                    expect(sawWaitingInterrupt).toBe(true);
                    expect(store.count).toBe(2);

                    const [msg1, msg2] = store.items,
                          toolPart     = msg1.parts.find(p => p.type === 'toolCall'),
                          interrupt    = msg1.parts.find(p => p.type === 'interrupt');

                    expect(msg1.status).toBe('complete');
                    expect(toolPart).toMatchObject({
                        id    : 'appr-1:tc-apply-migration',
                        name  : 'apply_migration',
                        status: 'done'
                    });
                    expect(JSON.parse(toolPart.result)).toMatchObject({applied: true, version: '2026.05.1'});
                    expect(interrupt).toMatchObject({
                        id        : 'appr-1:int-approve-migration',
                        reason    : 'approval_required',
                        toolCallId: 'appr-1:tc-apply-migration'
                    });
                    expect(msg2.status).toBe('complete');
                    expect(msg2.parts[0].text).toContain('Approval received');

                    // Replaying approval-flow a second time in the same conversation keeps both flows distinct
                    await agent.run({runId: 'appr-2', threadId: 't-appr'}, {
                        onEvents: batch => reducer.apply(batch)
                    });

                    expect(store.count).toBe(4);
                    expect(store.get('appr-2:msg-approval-1').parts.find(p => p.type === 'toolCall').status).toBe('done')
                } finally {
                    agent.destroy();
                    reducer.destroy();
                    store.destroy()
                }
            }

            expect(warnings).toEqual([])
        } finally {
            console.warn = origWarn
        }
    })
});
