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
import Session         from '../../../../src/chat/Session.mjs';
import ReplayAgent     from '../../../../src/chat/agent/Replay.mjs';

const __filename     = fileURLToPath(import.meta.url),
      __dirname      = path.dirname(__filename),
      repoRoot       = path.resolve(__dirname, '../../../..'),
      fixturePath    = path.join(__dirname, 'fixtures/recorded-run.jsonl'),
      recordingsDir  = path.join(repoRoot, 'resources/examples/chat'),
      recordingFiles = [
          'long-answer.jsonl',
          'tool-calls.jsonl',
          'approval-flow-request.jsonl',
          'approval-flow-resume.jsonl'
      ],
      isNonEmptyStr  = value => typeof value === 'string' && value.length > 0,
      isPlainObject  = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value),
      isJsonPointer  = value => typeof value === 'string' && /^(\/([^/~]|~[01])*)*$/.test(value),
      textRoles      = new Set(['developer', 'system', 'assistant', 'user']),
      patchOps       = new Set(['add', 'remove', 'replace', 'move', 'copy', 'test']);

/**
 * Required fields and structural checks per AG-UI 1.0 event type (from @ag-ui/core generated schemas).
 */
const agUiEventSchemas = {
    ACTIVITY_DELTA           : {required: {activityType: isNonEmptyStr, messageId: isNonEmptyStr, patch: Array.isArray}},
    ACTIVITY_SNAPSHOT        : {required: {activityType: isNonEmptyStr, content: isPlainObject, messageId: isNonEmptyStr}},
    CUSTOM                   : {required: {name: isNonEmptyStr, value: value => value !== undefined}},
    MESSAGES_SNAPSHOT        : {required: {messages: Array.isArray}},
    RAW                      : {required: {event: value => value !== undefined}},
    REASONING_ENCRYPTED_VALUE: {required: {encryptedValue: isNonEmptyStr, entityId: isNonEmptyStr, subtype: value => value === 'tool-call' || value === 'message'}},
    REASONING_END            : {required: {messageId: isNonEmptyStr}},
    REASONING_MESSAGE_CHUNK  : {required: {}},
    REASONING_MESSAGE_CONTENT: {required: {delta: value => typeof value === 'string', messageId: isNonEmptyStr}},
    REASONING_MESSAGE_END    : {required: {messageId: isNonEmptyStr}},
    REASONING_MESSAGE_START  : {required: {messageId: isNonEmptyStr, role: value => value === 'reasoning'}},
    REASONING_START          : {required: {messageId: isNonEmptyStr}},
    RUN_ERROR                : {required: {message: isNonEmptyStr}},
    RUN_FINISHED             : {
        required: {runId: isNonEmptyStr, threadId: isNonEmptyStr},
        validate(event) {
            if (event.outcome === undefined) return [];
            const errors = [];

            if (!isPlainObject(event.outcome)) {
                return ['RUN_FINISHED.outcome must be an object']
            }

            if (event.outcome.type === 'interrupt') {
                if (!Array.isArray(event.outcome.interrupts) || event.outcome.interrupts.length === 0) {
                    errors.push('RUN_FINISHED interrupt outcome requires a non-empty interrupts array')
                } else {
                    for (const [idx, item] of event.outcome.interrupts.entries()) {
                        if (!isPlainObject(item) || !isNonEmptyStr(item.id) || !isNonEmptyStr(item.reason)) {
                            errors.push(`RUN_FINISHED.outcome.interrupts[${idx}] requires string id and reason`)
                        }
                    }
                }
            } else if (event.outcome.type !== 'success' && event.outcome.type !== 'cancelled') {
                errors.push(`RUN_FINISHED.outcome.type "${event.outcome.type}" is not valid AG-UI`)
            }

            return errors
        }
    },
    RUN_STARTED: {required: {runId: isNonEmptyStr, threadId: isNonEmptyStr}},
    STATE_DELTA: {
        required: {delta: Array.isArray},
        validate(event) {
            const errors = [];

            for (const [idx, op] of event.delta.entries()) {
                if (!isPlainObject(op) || !patchOps.has(op.op) || !isJsonPointer(op.path)) {
                    errors.push(`STATE_DELTA.delta[${idx}] must be a valid RFC 6902 operation`);
                    continue
                }
                if ((op.op === 'add' || op.op === 'replace' || op.op === 'test') && op.value === undefined) {
                    errors.push(`STATE_DELTA.delta[${idx}] (${op.op}) requires value`)
                }
                if ((op.op === 'move' || op.op === 'copy') && !isJsonPointer(op.from)) {
                    errors.push(`STATE_DELTA.delta[${idx}] (${op.op}) requires JSON Pointer from`)
                }
            }

            return errors
        }
    },
    STATE_SNAPSHOT      : {required: {snapshot: value => value !== undefined}},
    STEP_FINISHED       : {required: {stepName: isNonEmptyStr}},
    STEP_STARTED        : {required: {stepName: isNonEmptyStr}},
    TEXT_MESSAGE_CHUNK  : {required: {}},
    TEXT_MESSAGE_CONTENT: {required: {delta: value => typeof value === 'string', messageId: isNonEmptyStr}},
    TEXT_MESSAGE_END    : {required: {messageId: isNonEmptyStr}},
    TEXT_MESSAGE_START  : {
        required: {messageId: isNonEmptyStr},
        validate(event) {
            return event.role !== undefined && !textRoles.has(event.role)
                ? [`TEXT_MESSAGE_START.role "${event.role}" is not a valid AG-UI text role`]
                : []
        }
    },
    TOOL_CALL_ARGS  : {required: {delta: value => typeof value === 'string', toolCallId: isNonEmptyStr}},
    TOOL_CALL_CHUNK : {required: {}},
    TOOL_CALL_END   : {required: {toolCallId: isNonEmptyStr}},
    TOOL_CALL_RESULT: {
        required: {
            content   : value => typeof value === 'string' || Array.isArray(value),
            messageId : isNonEmptyStr,
            toolCallId: isNonEmptyStr
        }
    },
    TOOL_CALL_START     : {required: {toolCallId: isNonEmptyStr, toolCallName: isNonEmptyStr}}
};

function validateAgUiEvent(event) {
    const errors = [];

    if (!isPlainObject(event) || !isNonEmptyStr(event.type)) {
        return ['Event must be an object with a non-empty string type']
    }

    const schema = agUiEventSchemas[event.type];

    if (!schema) {
        return [`Unknown AG-UI event type "${event.type}"`]
    }

    for (const [field, check] of Object.entries(schema.required)) {
        if (!Object.hasOwn(event, field) || !check(event[field])) {
            errors.push(`${event.type} missing or invalid required field "${field}"`)
        }
    }

    if (event.metadata !== undefined && !isPlainObject(event.metadata)) {
        errors.push(`${event.type}.metadata must be a plain object`)
    }

    if (schema.validate) {
        errors.push(...schema.validate(event))
    }

    return errors
}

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

        // 3. Abort while loadEvents(url) is in flight resolves immediately without waiting for load to finish
        {
            const controller = new AbortController(),
                  deliveries = [],
                  slowLoadMs = 1500,
                  abortAtMs  = 50,
                  agent      = Neo.create(ReplayAgent, {speed: 0, url: '/mock/run.jsonl'});

            let loadTimer, abortTimer;

            agent.loadEvents = () => new Promise(resolve => {
                loadTimer = setTimeout(() => resolve(sampleEvents), slowLoadMs)
            });

            try {
                const startedAt  = Date.now(),
                      runPromise = agent.run({runId: 'r-load', threadId: 't-1'}, {
                          onEvents: batch => deliveries.push(batch),
                          signal  : controller.signal
                      });

                abortTimer = setTimeout(() => controller.abort('cancelled-while-loading'), abortAtMs);
                await runPromise;

                const elapsedMs = Date.now() - startedAt;

                expect(deliveries).toEqual([]);
                expect(elapsedMs).toBeLessThan(400)
            } finally {
                clearTimeout(abortTimer);
                clearTimeout(loadTimer);
                agent.destroy()
            }
        }

        // 4. Late rejection from loadEvents(url) after signal abort does not throw or leak unhandled rejections
        {
            let rejectLoad;

            const controller = new AbortController(),
                  deliveries = [],
                  agent      = Neo.create(ReplayAgent, {speed: 0, url: '/mock/failing-run.jsonl'});

            agent.loadEvents = () => new Promise((_, reject) => {
                rejectLoad = reject
            });

            try {
                const runPromise = agent.run({runId: 'r-load-reject', threadId: 't-1'}, {
                    onEvents: batch => deliveries.push(batch),
                    signal  : controller.signal
                });

                await flushMicrotasks();
                controller.abort('cancelled-before-failure');
                await runPromise;

                rejectLoad(new Error('late network error'));
                await flushMicrotasks();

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

    for (const speed of [0, 1, 4]) {
        for (const delay of [0, 5000]) {
            for (const source of ['inline', 'file']) {
                test(`a resumed tool call keeps its recorded 2520 ms: speed ${speed}, resumed after ${delay} ms, ${source} input`, async () => {
                    const startTime   = Date.UTC(2027, 0, 1),
                          clock       = createFakeClock({autoAdvance: true, startTime}),
                          files       = ['approval-flow-request.jsonl', 'approval-flow-resume.jsonl'],
                          recordings  = files.map(file => readJsonl(path.join(recordingsDir, file))),
                          before      = structuredClone(recordings),
                          startOffset = speed === 0 ? 1040 - 1420 : 1040 / speed,
                          store       = Neo.create(MessagesStore),
                          reducer     = Neo.create(EventReducer, {store}),
                          agent       = Neo.create(ReplayAgent, {runs: source === 'inline' ? recordings : files, speed}),
                          onEvents    = batch => reducer.apply(batch),
                          getTool     = runId => store.get(`${runId}:msg-approval-1`).parts.find(part => part.type === 'toolCall'),
                          approve     = (interrupted, runId, threadId) => agent.run({
                              resume: [{interruptId: `${interrupted}:int-approve-migration`, payload: {approved: true}, status: 'resolved'}],
                              runId,
                              threadId
                          }, {onEvents});

                    agent.loadEvents = async file => recordings[files.indexOf(file)];
                    agent.now        = () => clock.now();
                    agent.timeout    = (ms, opts) => clock.timeout(ms, opts);

                    try {
                        await agent.run({runId: 'first', threadId: 'one'}, {onEvents});

                        const {startedAt} = getTool('first');

                        expect(getTool('first').status).toBe('waiting');
                        // The call starts 1040 ms into a run of 1420 ms, which an instant playback has behind it.
                        expect(Date.parse(startedAt) - startTime).toBe(startOffset);

                        clock.jump(delay);
                        await approve('first', 'second', 'one');

                        expect(getTool('first')).toMatchObject({startedAt, status: 'done'});
                        expect(Date.parse(getTool('first').endedAt) - Date.parse(startedAt)).toBe(2520);

                        // A new conversation starts at its own time.
                        clock.jump(60000);
                        const nextStart = clock.time;

                        await agent.run({runId: 'third', threadId: 'two'}, {onEvents});
                        expect(Date.parse(getTool('third').startedAt) - nextStart).toBe(startOffset);

                        await approve('third', 'fourth', 'two');
                        expect(Date.parse(getTool('third').endedAt) - Date.parse(getTool('third').startedAt)).toBe(2520);

                        expect(recordings).toEqual(before)
                    } finally {
                        agent.destroy();
                        reducer.destroy();
                        store.destroy()
                    }
                })
            }
        }
    }

    test('what starts in a resumed run counts from that run and not from the question before it', async () => {
        const clock = createFakeClock({autoAdvance: true, startTime: 9000000}),
              seen  = [],
              agent = Neo.create(ReplayAgent, {
                  runs: [[
                      {type: 'TOOL_CALL_START', toolCallId: 'asked', timestamp: 1000},
                      {type: 'RUN_FINISHED', outcome: {type: 'interrupt', interrupts: [{id: 'question', toolCallId: 'asked'}]}, timestamp: 1100}
                  ], [
                      {type: 'TOOL_CALL_RESULT', toolCallId: 'asked', timestamp: 2000},
                      {type: 'REASONING_START', messageId: 'next', timestamp: 2000}
                  ]]
              }),
              options = {onEvents: batch => seen.push(...batch)};

        agent.now     = () => clock.now();
        agent.timeout = (ms, opts) => clock.timeout(ms, opts);

        try {
            await agent.run({runId: 'r1', threadId: 't'}, options);
            clock.jump(600000);
            await agent.run({resume: [{interruptId: 'r1:question'}], runId: 'r2', threadId: 't'}, options);

            expect(seen.map(event => event.timestamp)).toEqual([9000000, 9000100, 9001000, 9600100])
        } finally {
            agent.destroy()
        }
    });

    for (const [name, speed, nextSpeed] of [['0', 0], ['1', 1], ['4', 4], ['1, then 0', 1, 0]]) {
        test(`a missing end timestamp keeps the recorded span, speed ${name}`, async () => {
            const clock   = createFakeClock({startTime: Date.now()}),
                  store   = Neo.create(MessagesStore),
                  reducer = Neo.create(EventReducer, {store}),
                  agent   = Neo.create(ReplayAgent, {
                      events: [
                          {type: 'RUN_STARTED',               timestamp: 1000},
                          {type: 'REASONING_MESSAGE_START',   messageId: 'thought', timestamp: 3000},
                          {type: 'REASONING_MESSAGE_CONTENT', messageId: 'thought', delta: 'Hm.', timestamp: 4500},
                          {type: 'REASONING_END',             messageId: 'thought'},
                          {type: 'RUN_FINISHED'}
                      ],
                      speed
                  });

            agent.now     = () => clock.now();
            agent.timeout = (ms, opts) => clock.timeout(ms, opts);

            try {
                const runPromise = agent.run({runId: 'r', threadId: 't'}, {onEvents: batch => reducer.apply(batch)});

                await flushMicrotasks();
                if (nextSpeed !== undefined) agent.speed = nextSpeed;
                while (clock.advanceToNext()) await flushMicrotasks();
                await runPromise;

                const {endedAt, startedAt} = store.first().parts.find(part => part.type === 'reasoning');

                expect(Date.parse(endedAt) - Date.parse(startedAt)).toBe(1500)
            } finally {
                agent.destroy();
                reducer.destroy();
                store.destroy()
            }
        })
    }

    for (const [name, speed, nextSpeed] of [['1', 1], ['4', 4], ['4, then 1', 4, 1], ['1, then 4', 1, 4]]) {
        for (const opens of ['before', 'after']) {
            if (nextSpeed === undefined && opens === 'after') continue;

            test(`Stop never ends a part before its start: speed ${name}${nextSpeed === undefined ? '' : `, part opens ${opens} the change`}`, async () => {
                // Session#stop() uses the real time, so this playback does too.
                const recording = [
                          {type: 'RUN_STARTED',             timestamp: 1000},
                          {type: 'TOOL_CALL_START',         toolCallId: 'tool', toolCallName: 'check', timestamp: 1400},
                          {type: 'TOOL_CALL_END',           toolCallId: 'tool', timestamp: 1400},
                          {type: 'REASONING_START',         messageId: 'thought', timestamp: 1400},
                          {type: 'REASONING_MESSAGE_START', messageId: 'thought', timestamp: 1400},
                          {type: 'TOOL_CALL_RESULT',        toolCallId: 'tool', messageId: 'result', content: 'ok', timestamp: 61000},
                          {type: 'RUN_FINISHED',            timestamp: 61000}
                      ],
                      before  = structuredClone(recording),
                      agent   = Neo.create(ReplayAgent, {events: recording, speed}),
                      session = Neo.create(Session, {agent}),
                      getPart = type => session.store.items.flatMap(record => record.parts || []).find(part => part.type === type),
                      wait    = ms => new Promise(resolve => setTimeout(resolve, ms));

                try {
                    const sent = session.send('Check it');

                    if (opens === 'after') {
                        await wait(50);
                        expect(getPart('toolCall')).toBeUndefined();
                        agent.speed = nextSpeed
                    }

                    await expect.poll(() => getPart('reasoning')?.startedAt, {intervals: [5]}).toBeTruthy();
                    if (opens === 'before' && nextSpeed !== undefined) agent.speed = nextSpeed;
                    await wait(35);

                    expect(getPart('toolCall').status).toBe('running');
                    session.stop();
                    await sent;

                    expect(getPart('toolCall').status).toBe('stopped');

                    for (const {endedAt, startedAt} of [getPart('toolCall'), getPart('reasoning')]) {
                        const duration = Date.parse(endedAt) - Date.parse(startedAt);

                        expect(duration).toBeGreaterThanOrEqual(0);
                        expect(duration).toBeLessThan(5000)
                    }

                    expect(recording).toEqual(before)
                } finally {
                    session.destroy();
                    !agent.isDestroyed && agent.destroy()
                }
            })
        }
    }

    test('fast playback starts nothing in the future and keeps each recorded duration', async () => {
        const clock = createFakeClock({autoAdvance: true, startTime: 9000000}),
              late  = [],
              seen  = [],
              agent = Neo.create(ReplayAgent, {
                  events: [
                      {type: 'RUN_STARTED',             timestamp: 1000},
                      {type: 'REASONING_MESSAGE_START', messageId: 'thought', timestamp: 2000},
                      {type: 'TOOL_CALL_START',         toolCallId: 'tool', timestamp: 3000},
                      {type: 'REASONING_MESSAGE_END',   messageId: 'thought', timestamp: 4000},
                      {type: 'TOOL_CALL_RESULT',        toolCallId: 'tool', timestamp: 7000},
                      {type: 'RUN_FINISHED',            timestamp: 7000}
                  ],
                  speed : 4
              });

        agent.now     = () => clock.now();
        agent.timeout = (ms, opts) => clock.timeout(ms, opts);

        try {
            await agent.run({runId: 'r', threadId: 't'}, {onEvents: batch => {
                seen.push(...batch.map(event => event.timestamp - 9000000));
                late.push(...batch.filter(event => event.type.endsWith('_START') && event.timestamp > clock.time))
            }});

            expect(late).toEqual([]);
            // Starts at 250 and 500 real milliseconds, then 2000 and 4000 ms as recorded.
            expect(seen).toEqual([0, 250, 500, 2250, 4500, 4500])
        } finally {
            agent.destroy()
        }
    });

    test('instant playback does not put an open thought after the current time', async () => {
        const startTime = Date.UTC(2027, 0, 1),
              seen      = [],
              agent     = Neo.create(ReplayAgent, {
                  events: [{type: 'RUN_STARTED', timestamp: 1000}, {type: 'REASONING_START', messageId: 'thought', timestamp: 3000}],
                  speed : 0
              });

        agent.now = () => startTime;

        try {
            await agent.run({runId: 'r', threadId: 't'}, {onEvents: batch => seen.push(...batch)});
            expect(seen.map(event => event.timestamp - startTime)).toEqual([-2000, 0])
        } finally {
            agent.destroy()
        }
    });

    test('a recording without finite timestamps stays without them', async () => {
        const events = [
            {type: 'RUN_STARTED'},
            {type: 'TOOL_CALL_START', toolCallId: 'tool', timestamp: null},
            {type: 'RUN_FINISHED', timestamp: Number.NaN}
        ];

        for (const speed of [0, 1]) {
            const agent = Neo.create(ReplayAgent, {events, speed}),
                  seen  = [];

            try {
                await agent.run({runId: 'r', threadId: 't'}, {onEvents: batch => seen.push(...batch)});

                expect(agent.getTimeOffset({events, now: 5000, offsets: agent.computeOffsets(events)})).toBe(null);
                expect(seen.map(event => event.timestamp)).toEqual([undefined, null, Number.NaN])
            } finally {
                agent.destroy()
            }
        }
    });

    test('destroy() forgets the time offsets of waiting tool calls', () => {
        const agent = Neo.create(ReplayAgent),
              start = {toolCallId: 'r:tool', timestamp: 100},
              time  = (isResumed, timeOffset) => ({isResumed, itemOffsets: new Map(), latest: null, timeOffset}),
              shift = () => {
                  const result = {toolCallId: 'r:tool', timestamp: 200};

                  // Called on the prototype, because destroy() removes the own members of the instance.
                  ReplayAgent.prototype.shiftTimestamps.call(agent, {events: [result], now: 5000, timeline: time(true, 7)});
                  return result.timestamp
              };

        agent.shiftTimestamps({events: [start], now: 5000, timeline: time(false, 1000)});
        expect(shift()).toBe(1200);

        agent.destroy();
        expect(shift()).toBe(207)
    });

    test('resolveSource() gets the input of the run', async () => {
        const agent  = Neo.create(ReplayAgent, {events: sampleEvents, speed: 0}),
              input  = {messages: [{content: 'Which one?', id: 'u1', role: 'user'}], runId: 'r', threadId: 't'},
              inputs = [],
              origin = agent.resolveSource;

        agent.resolveSource = function(...args) {
            inputs.push(args);
            return origin.apply(this, args)
        };

        try {
            await agent.run(input);
            expect(inputs).toEqual([[input]])
        } finally {
            agent.destroy()
        }
    });

    test('bundled resources/examples/chat/*.jsonl recordings are valid, clean AG-UI and reduce cleanly through EventReducer', async () => {
        const forbiddenPathRegex = /(\/Users\/|\/home\/|\b[A-Za-z]:\\\\)/;

        // Sanity-check the AG-UI schema validator itself against missing required fields
        expect(validateAgUiEvent({
            type      : 'TOOL_CALL_RESULT',
            toolCallId: 'tc-1',
            content   : '{}'
        })).toEqual(['TOOL_CALL_RESULT missing or invalid required field "messageId"']);

        for (const filename of recordingFiles) {
            const fullPath = path.join(recordingsDir, filename),
                  rawText  = fs.readFileSync(fullPath, 'utf8'),
                  lines    = rawText.split(/\r?\n/).filter(line => line.trim().length > 0),
                  events   = lines.map(line => JSON.parse(line));

            expect(rawText).not.toMatch(forbiddenPathRegex);
            expect(events.length).toBeGreaterThan(5);
            expect(events[0].type).toBe('RUN_STARTED');
            expect(events.at(-1).type).toBe('RUN_FINISHED');
            expect(events.filter(e => e.type === 'RUN_STARTED')).toHaveLength(1);
            expect(events.filter(e => e.type === 'RUN_FINISHED')).toHaveLength(1);

            let prevTs = -Infinity;

            for (const [idx, event] of events.entries()) {
                expect(validateAgUiEvent(event), `${filename}:${idx + 1}`).toEqual([]);
                expect(Number.isInteger(event.timestamp), `${filename}:${idx + 1} integer timestamp`).toBe(true);
                expect(event.timestamp).toBeGreaterThanOrEqual(prevTs);
                prevTs = event.timestamp;

                if (event.outcome?.type === 'interrupt') {
                    for (const item of event.outcome.interrupts) {
                        expect(item.expiresAt, `${filename}:${idx + 1} should not carry a fixed expiresAt`).toBeUndefined()
                    }
                }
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

            // 3. approval-flow-request.jsonl + approval-flow-resume.jsonl: asks, waits, then resumes on input.resume
            {
                const requestEvents = readJsonl(path.join(recordingsDir, 'approval-flow-request.jsonl')),
                      resumeEvents  = readJsonl(path.join(recordingsDir, 'approval-flow-resume.jsonl')),
                      clock         = createFakeClock({autoAdvance: true}),
                      store         = Neo.create(MessagesStore),
                      reducer       = Neo.create(EventReducer, {store}),
                      agent         = Neo.create(ReplayAgent, {runs: [requestEvents, resumeEvents], speed: 1}),
                      resumeBatches = [];

                agent.now     = () => clock.now();
                agent.timeout = (ms, opts) => clock.timeout(ms, opts);

                try {
                    // Run 1 (Ask): ends cleanly at the approval interrupt without applying the migration
                    await agent.run({runId: 'appr-1', threadId: 't-appr'}, {
                        onEvents: batch => reducer.apply(batch)
                    });

                    // Wait: advance clock and verify the approval answer has NOT arrived yet
                    clock.jump(10000);
                    expect(store.count).toBe(1);

                    let msg1      = store.get('appr-1:msg-approval-1'),
                        toolPart  = msg1.parts.find(p => p.type === 'toolCall'),
                        interrupt = msg1.parts.find(p => p.type === 'interrupt');

                    expect(msg1.status).toBe('complete');
                    expect(msg1.parts.find(p => p.type === 'text').text).not.toContain('Approval received');
                    expect(toolPart).toMatchObject({
                        id    : 'appr-1:tc-apply-migration',
                        name  : 'apply_migration',
                        result: null,
                        status: 'waiting'
                    });
                    expect(interrupt).toMatchObject({
                        expiresAt : null,
                        id        : 'appr-1:int-approve-migration',
                        reason    : 'approval_required',
                        resolution: null,
                        toolCallId: 'appr-1:tc-apply-migration'
                    });

                    // Run 2 (Answer): Session#resolveInterrupt() calls run() with a new runId and input.resume
                    await agent.run({
                        resume  : [{interruptId: interrupt.id, payload: {approved: true}, status: 'resolved'}],
                        runId   : 'appr-2',
                        threadId: 't-appr'
                    }, {
                        onEvents(batch) {
                            resumeBatches.push(...batch);
                            reducer.apply(batch)
                        }
                    });

                    // Resumed run carries its own runId while keeping the paused run's id prefix
                    expect(resumeBatches[0]).toMatchObject({runId: 'appr-2', threadId: 't-appr', type: 'RUN_STARTED'});
                    expect(resumeBatches.at(-1)).toMatchObject({runId: 'appr-2', threadId: 't-appr', type: 'RUN_FINISHED'});
                    expect(resumeBatches.find(e => e.type === 'TOOL_CALL_RESULT')).toMatchObject({
                        messageId : 'appr-1:msg-tool-apply-migration',
                        toolCallId: 'appr-1:tc-apply-migration'
                    });

                    expect(store.count).toBe(2);
                    msg1     = store.get('appr-1:msg-approval-1');
                    toolPart = msg1.parts.find(p => p.type === 'toolCall');

                    const msg2 = store.get('appr-1:msg-approval-2');

                    expect(toolPart).toMatchObject({
                        id    : 'appr-1:tc-apply-migration',
                        name  : 'apply_migration',
                        status: 'done'
                    });
                    expect(JSON.parse(toolPart.result)).toMatchObject({applied: true, version: '2026.05.1'});
                    expect(msg2.status).toBe('complete');
                    expect(msg2.parts[0].text).toContain('Approval received');

                    // Replaying the two-run approval flow a second time stays distinct from the first flow
                    await agent.run({runId: 'appr-3', threadId: 't-appr'}, {
                        onEvents: batch => reducer.apply(batch)
                    });

                    expect(store.count).toBe(3);
                    expect(store.get('appr-3:msg-approval-1').parts.find(p => p.type === 'toolCall').status).toBe('waiting');

                    await agent.run({
                        resume  : [{interruptId: 'appr-3:int-approve-migration', payload: {approved: true}, status: 'resolved'}],
                        runId   : 'appr-4',
                        threadId: 't-appr'
                    }, {
                        onEvents: batch => reducer.apply(batch)
                    });

                    expect(store.count).toBe(4);
                    expect(store.get('appr-3:msg-approval-1').parts.find(p => p.type === 'toolCall').status).toBe('done')
                } finally {
                    agent.destroy();
                    reducer.destroy();
                    store.destroy()
                }
            }

            // 4. Interleaved threads: resuming an earlier interrupt still matches its original run prefix
            {
                const requestEvents = readJsonl(path.join(recordingsDir, 'approval-flow-request.jsonl')),
                      resumeEvents  = readJsonl(path.join(recordingsDir, 'approval-flow-resume.jsonl')),
                      longEvents    = readJsonl(path.join(recordingsDir, 'long-answer.jsonl')),
                      storeA        = Neo.create(MessagesStore),
                      reducerA      = Neo.create(EventReducer, {store: storeA}),
                      storeB        = Neo.create(MessagesStore),
                      reducerB      = Neo.create(EventReducer, {store: storeB}),
                      agent         = Neo.create(ReplayAgent, {runs: [requestEvents, longEvents, resumeEvents], speed: 0});

                try {
                    await agent.run({runId: 'thread-a-1', threadId: 'thread-a'}, {
                        onEvents: batch => reducerA.apply(batch)
                    });
                    await agent.run({runId: 'thread-b-1', threadId: 'thread-b'}, {
                        onEvents: batch => reducerB.apply(batch)
                    });
                    await agent.run({
                        resume  : [{interruptId: 'thread-a-1:int-approve-migration', payload: {approved: true}, status: 'resolved'}],
                        runId   : 'thread-a-2',
                        threadId: 'thread-a'
                    }, {
                        onEvents: batch => reducerA.apply(batch)
                    });

                    const toolPart = storeA.get('thread-a-1:msg-approval-1').parts.find(p => p.type === 'toolCall');

                    expect(toolPart).toMatchObject({id: 'thread-a-1:tc-apply-migration', status: 'done'});
                    expect(JSON.parse(toolPart.result)).toMatchObject({applied: true, version: '2026.05.1'})
                } finally {
                    agent.destroy();
                    reducerA.destroy();
                    storeA.destroy();
                    reducerB.destroy();
                    storeB.destroy()
                }
            }

            expect(warnings).toEqual([])
        } finally {
            console.warn = origWarn
        }
    })
});
