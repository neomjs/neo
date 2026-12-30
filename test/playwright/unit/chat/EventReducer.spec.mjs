import {setup} from '../../setup.mjs';

const appName = 'ChatEventReducerTest';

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
import AgentBase       from '../../../../src/chat/agent/Base.mjs';
import EventReducer    from '../../../../src/chat/EventReducer.mjs';
import MessageModel    from '../../../../src/chat/model/Message.mjs';
import MessagesStore   from '../../../../src/chat/store/Messages.mjs';

const __filename  = fileURLToPath(import.meta.url),
      __dirname   = path.dirname(__filename),
      fixturePath = path.join(__dirname, 'fixtures/recorded-run.jsonl');

function loadRecordedRun() {
    return fs.readFileSync(fixturePath, 'utf8')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => JSON.parse(line));
}

function snapshotStore(store) {
    return store.items.map(record => ({
        createdAt: record.createdAt,
        id       : record.id,
        metadata : record.metadata,
        parentId : record.parentId,
        parts    : record.parts,
        role     : record.role,
        status   : record.status
    }));
}

/**
 * @summary Unit tests for Neo.chat.model.Message, Neo.chat.store.Messages, Neo.chat.EventReducer, and Neo.chat.agent.Base.
 */
test.describe('Neo.chat.EventReducer', () => {
    let reducer, store;

    test.beforeEach(() => {
        store   = Neo.create(MessagesStore);
        reducer = Neo.create(EventReducer, {store});
    });

    test.afterEach(() => {
        reducer?.destroy();
        store?.destroy();
    });

    test('AC-1: replaying recorded-run.jsonl event-by-event, in batches of 10, and all at once yields identical messages and parts', () => {
        const events = loadRecordedRun();

        const runWithBatchSize = (batchSize) => {
            const localStore   = Neo.create(MessagesStore),
                  localReducer = Neo.create(EventReducer, {store: localStore}),
                  stateEvents  = [];

            localReducer.on('stateChange', ({event}) => stateEvents.push(event));

            for (let i = 0; i < events.length; i += batchSize) {
                localReducer.apply(events.slice(i, i + batchSize));
            }

            const result = snapshotStore(localStore);
            localReducer.destroy();
            localStore.destroy();
            return {result, stateEvents};
        };

        const byOne = runWithBatchSize(1),
              byTen = runWithBatchSize(10),
              byAll = runWithBatchSize(events.length);

        expect(byOne.result).toEqual(byAll.result);
        expect(byTen.result).toEqual(byAll.result);
        expect(byOne.stateEvents).toHaveLength(2);
        expect(byTen.stateEvents).toHaveLength(2);
        expect(byAll.stateEvents).toHaveLength(2);

        // Verify structural content of the recorded run
        expect(byAll.result).toHaveLength(2);

        const [msg1, msg2] = byAll.result;

        expect(msg1.id).toBe('msg-1');
        expect(msg1.status).toBe('complete');
        expect(msg1.parts.map(p => p.type)).toEqual(['reasoning', 'text', 'toolCall', 'toolCall']);
        expect(msg1.parts[0].text).toBe('Check weather and local time in parallel. Then prepare the staging deployment confirmation.');
        expect(msg1.parts[0].startedAt).toBe(new Date(1770000000100).toISOString());
        expect(msg1.parts[0].endedAt).toBe(new Date(1770000000400).toISOString());
        expect(msg1.parts[1].text).toBe('Checking Berlin weather and current time now.');
        expect(msg1.parts[2]).toMatchObject({
            args      : '{"city":"Berlin","units":"metric"}',
            id        : 'tc-weather',
            name      : 'get_weather',
            parsedArgs: {city: 'Berlin', units: 'metric'},
            result    : '{"tempC":14,"condition":"clear"}',
            status    : 'done',
            type      : 'toolCall'
        });
        expect(msg1.parts[3]).toMatchObject({
            args      : '{"tz":"Europe/Berlin"}',
            id        : 'tc-time',
            name      : 'get_time',
            parsedArgs: {tz: 'Europe/Berlin'},
            result    : '{"iso":"2026-05-01T10:00:00+02:00"}',
            status    : 'done',
            type      : 'toolCall'
        });

        expect(msg2.id).toBe('msg-2');
        expect(msg2.status).toBe('complete');
        expect(msg2.metadata).toEqual({
            model : 'demo-agent',
            tokens: {completion: 48, prompt: 120, total: 168}
        });
        expect(msg2.parts.map(p => p.type)).toEqual(['text', 'toolCall', 'interrupt']);
        expect(msg2.parts[1]).toMatchObject({
            args      : '{"env":"staging","dryRun":false}',
            id        : 'tc-deploy',
            name      : 'deploy_staging',
            parsedArgs: {dryRun: false, env: 'staging'},
            status    : 'waiting',
            type      : 'toolCall'
        });
        expect(msg2.parts[2]).toMatchObject({
            expiresAt : '2026-06-01T12:00:00.000Z',
            id        : 'int-1',
            message   : 'Approve deployment to staging?',
            metadata  : {risk: 'medium'},
            reason    : 'approval_required',
            resolution: null,
            toolCallId: 'tc-deploy',
            type      : 'interrupt'
        });
    });

    test('AC-2: tool call args stay raw with parsedArgs === null while streaming, then parse on TOOL_CALL_END (or stay null on invalid JSON)', () => {
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-tc'},
            {type: 'TOOL_CALL_START', toolCallId: 'tc-valid', toolCallName: 'search', parentMessageId: 'm-tc'},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-valid', delta: '{"query":'},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-valid', delta: '"neo'}
        ]);

        let rec = store.get('m-tc');
        expect(rec.parts).toHaveLength(1);
        expect(rec.parts[0].args).toBe('{"query":"neo');
        expect(rec.parts[0].parsedArgs).toBeNull();
        expect(rec.parts[0].status).toBe('streaming');

        // Even when intermediate args happen to be valid JSON, parsedArgs stays null until TOOL_CALL_END
        reducer.apply([
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-valid', delta: '"}'}
        ]);

        expect(rec.parts[0].args).toBe('{"query":"neo"}');
        expect(rec.parts[0].parsedArgs).toBeNull();
        expect(rec.parts[0].status).toBe('streaming');

        reducer.apply([
            {type: 'TOOL_CALL_END', toolCallId: 'tc-valid', timestamp: 1770000005000}
        ]);

        expect(rec.parts[0].args).toBe('{"query":"neo"}');
        expect(rec.parts[0].parsedArgs).toEqual({query: 'neo'});
        expect(rec.parts[0].status).toBe('running');
        expect(rec.parts[0].endedAt).toBeNull();

        // Invalid JSON stays null in parsedArgs while keeping raw args
        reducer.apply([
            {type: 'TOOL_CALL_START', toolCallId: 'tc-bad', toolCallName: 'broken', parentMessageId: 'm-tc'},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-bad', delta: '{not-valid-json'},
            {type: 'TOOL_CALL_END', toolCallId: 'tc-bad'}
        ]);

        expect(rec.parts[1].args).toBe('{not-valid-json');
        expect(rec.parts[1].parsedArgs).toBeNull();
        expect(rec.parts[1].status).toBe('running');
    });

    test('AC-3: batch of 1,000 TEXT_MESSAGE_CONTENT deltas for one message fires exactly 1 recordChange event', () => {
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-batch'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm-1000', role: 'assistant'}
        ]);

        const changes = [];
        store.on('recordChange', event => changes.push(event));

        const deltas = [];
        for (let i = 0; i < 1000; i++) {
            deltas.push({type: 'TEXT_MESSAGE_CONTENT', messageId: 'm-1000', delta: 'a'});
        }

        reducer.apply(deltas);

        expect(changes).toHaveLength(1);
        expect(store.get('m-1000').parts[0].text.length).toBe(1000);
    });

    test('AC-4: untouched part objects preserve strict === identity across a batch updating another part', () => {
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-id'},
            {type: 'REASONING_START', messageId: 'r-id'},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'r-id', delta: 'initial reasoning'},
            {type: 'REASONING_END', messageId: 'r-id'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm-id', role: 'assistant'},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm-id', delta: 'hello'},
            {type: 'TOOL_CALL_START', toolCallId: 'tc-id', toolCallName: 'ping', parentMessageId: 'm-id'},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-id', delta: '{}'},
            {type: 'TOOL_CALL_END', toolCallId: 'tc-id'}
        ]);

        const rec          = store.get('m-id'),
              partsBefore  = rec.parts,
              reasonBefore = partsBefore[0],
              textBefore   = partsBefore[1],
              toolBefore   = partsBefore[2];

        // Batch updates ONLY the tool call part via TOOL_CALL_RESULT
        reducer.apply([
            {type: 'TOOL_CALL_RESULT', toolCallId: 'tc-id', content: 'pong'}
        ]);

        const partsAfter = rec.parts;

        expect(partsAfter).not.toBe(partsBefore);
        expect(partsAfter[0]).toBe(reasonBefore);
        expect(partsAfter[1]).toBe(textBefore);
        expect(partsAfter[2]).not.toBe(toolBefore);
        expect(partsAfter[2].result).toBe('pong');
        expect(partsAfter[2].status).toBe('done');
    });

    test('AC-5: tool call without parentMessageId, reasoning before text, and RUN_ERROR without an open message', () => {
        // 1. Tool call without parentMessageId opens an assistant message automatically
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-orphan-tc'},
            {type: 'TOOL_CALL_START', toolCallId: 'tc-1', toolCallName: 'lookup'},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-1', delta: '{"id":1}'},
            {type: 'TOOL_CALL_END', toolCallId: 'tc-1'},
            {type: 'TOOL_CALL_RESULT', toolCallId: 'tc-1', content: 'found'},
            {type: 'RUN_FINISHED', runId: 'run-orphan-tc'}
        ]);

        expect(store.count).toBe(1);
        const firstMsg = store.getAt(0);
        expect(firstMsg.role).toBe('assistant');
        expect(firstMsg.status).toBe('complete');
        expect(firstMsg.parts).toHaveLength(1);
        expect(firstMsg.parts[0]).toMatchObject({
            id        : 'tc-1',
            name      : 'lookup',
            parsedArgs: {id: 1},
            result    : 'found',
            status    : 'done',
            type      : 'toolCall'
        });

        // 2. Reasoning before text lands in front of text on that assistant message (no empty orphan)
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-reason-first'},
            {type: 'REASONING_MESSAGE_START', messageId: 'reason-2'},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'reason-2', delta: 'plan'},
            {type: 'REASONING_MESSAGE_END', messageId: 'reason-2'},
            {type: 'TEXT_MESSAGE_START', messageId: 'msg-after-reason', role: 'assistant'},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'msg-after-reason', delta: 'done'},
            {type: 'RUN_FINISHED', runId: 'run-reason-first'}
        ]);

        expect(store.count).toBe(2);
        const secondMsg = store.get('msg-after-reason');
        expect(secondMsg).not.toBeNull();
        expect(store.get('reason-2')).toBeNull();
        expect(secondMsg.parts.map(p => p.type)).toEqual(['reasoning', 'text']);
        expect(secondMsg.parts[0].text).toBe('plan');
        expect(secondMsg.parts[1].text).toBe('done');

        // 3. RUN_ERROR with no open message adds a failed assistant message with metadata.error
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-err-empty'},
            {type: 'RUN_ERROR', message: 'Upstream timeout', code: 'ETIMEDOUT'}
        ]);

        expect(store.count).toBe(3);
        const errMsg = store.getAt(2);
        expect(errMsg.role).toBe('assistant');
        expect(errMsg.status).toBe('failed');
        expect(errMsg.metadata.error).toEqual({code: 'ETIMEDOUT', message: 'Upstream timeout'});
    });

    test('AC-6: RUN_ERROR leaves zero messages in streaming status and records metadata.error', () => {
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-fail'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm-a', role: 'assistant'},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm-a', delta: 'partial '},
            {type: 'TOOL_CALL_START', toolCallId: 'tc-fail', toolCallName: 'fetch', parentMessageId: 'm-a'},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-fail', delta: '{"u":'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm-b', role: 'assistant'},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm-b', delta: 'also open'}
        ]);

        reducer.apply([
            {type: 'RUN_ERROR', message: 'Connection reset', code: 'ECONNRESET'}
        ]);

        const streaming = store.items.filter(rec => rec.status === 'streaming');
        expect(streaming).toHaveLength(0);

        const recA = store.get('m-a'),
              recB = store.get('m-b');

        expect(recA.status).toBe('failed');
        expect(recA.metadata.error).toEqual({code: 'ECONNRESET', message: 'Connection reset'});
        expect(recA.parts[1].status).toBe('failed');

        expect(recB.status).toBe('failed');
        expect(recB.metadata.error).toEqual({code: 'ECONNRESET', message: 'Connection reset'});
    });

    test('MESSAGES_SNAPSHOT preserves unchanged Record instances, updates changed ones, removes missing ones, and projects file parts', () => {
        reducer.apply([{
            type    : 'MESSAGES_SNAPSHOT',
            messages: [{
                id     : 'snap-1',
                role   : 'user',
                content: [
                    {type: 'text', id: 'snap-1-t', text: 'Summarize this PDF'},
                    {type: 'file', id: 'snap-1-f', name: 'report.pdf', mimeType: 'application/pdf', size: 4096, url: 'https://example.test/report.pdf'}
                ]
            }, {
                id     : 'snap-2',
                role   : 'assistant',
                content: 'Draft summary'
            }, {
                id     : 'snap-3',
                role   : 'assistant',
                content: 'Will be removed'
            }]
        }]);

        expect(store.count).toBe(3);

        const rec1Before = store.get('snap-1'),
              rec2Before = store.get('snap-2');

        expect(rec1Before.parts[1]).toEqual({
            id      : 'snap-1-f',
            mimeType: 'application/pdf',
            name    : 'report.pdf',
            size    : 4096,
            type    : 'file',
            url     : 'https://example.test/report.pdf'
        });

        const changes = [];
        store.on('recordChange', event => changes.push(event));

        reducer.apply([{
            type    : 'MESSAGES_SNAPSHOT',
            messages: [{
                id     : 'snap-1',
                role   : 'user',
                content: [
                    {type: 'text', id: 'snap-1-t', text: 'Summarize this PDF'},
                    {type: 'file', id: 'snap-1-f', name: 'report.pdf', mimeType: 'application/pdf', size: 4096, url: 'https://example.test/report.pdf'}
                ]
            }, {
                id     : 'snap-2',
                role   : 'assistant',
                content: 'Final summary'
            }]
        }]);

        expect(store.count).toBe(2);
        expect(store.get('snap-1')).toBe(rec1Before);
        expect(store.get('snap-2')).toBe(rec2Before);
        expect(store.get('snap-3')).toBeNull();
        expect(changes).toHaveLength(1);
        expect(changes[0].record).toBe(rec2Before);
        expect(rec2Before.parts[0].text).toBe('Final summary');

        // Reconciling a snapshot that updates one part preserves === identity on untouched sibling parts
        const filePartBefore = rec1Before.parts[1];
        reducer.apply([{
            type    : 'MESSAGES_SNAPSHOT',
            messages: [{
                id     : 'snap-1',
                role   : 'user',
                content: [
                    {type: 'text', id: 'snap-1-t', text: 'Summarize this PDF in 3 bullets'},
                    {type: 'file', id: 'snap-1-f', name: 'report.pdf', mimeType: 'application/pdf', size: 4096, url: 'https://example.test/report.pdf'}
                ]
            }, {
                id     : 'snap-2',
                role   : 'assistant',
                content: 'Final summary'
            }]
        }]);
        expect(rec1Before.parts[0].text).toBe('Summarize this PDF in 3 bullets');
        expect(rec1Before.parts[1]).toBe(filePartBefore);
    });

    test('STATE_SNAPSHOT and STATE_DELTA fire stateChange with zero record writes', () => {
        const stateEvents   = [],
              recordChanges = [];

        reducer.on('stateChange', payload => stateEvents.push(payload.event));
        store.on('recordChange', event => recordChanges.push(event));

        const snapEvent  = {type: 'STATE_SNAPSHOT', snapshot: {count: 1}},
              deltaEvent = {type: 'STATE_DELTA', delta: [{op: 'replace', path: '/count', value: 2}]};

        reducer.apply([snapEvent, deltaEvent]);

        expect(store.count).toBe(0);
        expect(recordChanges).toHaveLength(0);
        expect(stateEvents).toEqual([snapEvent, deltaEvent]);
    });

    test('metadata merges key-by-key (shallow, last wins) across events on the same message', () => {
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-meta'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm-meta', role: 'assistant', metadata: {model: 'v1', promptTokens: 10}},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm-meta', delta: 'hi', metadata: {completionTokens: 5}},
            {type: 'TEXT_MESSAGE_END', messageId: 'm-meta', metadata: {model: 'v2'}},
            {type: 'RUN_FINISHED', runId: 'run-meta'}
        ]);

        expect(store.get('m-meta').metadata).toEqual({
            completionTokens: 5,
            model           : 'v2',
            promptTokens    : 10
        });
    });

    test('unknown event types are ignored and warned once per distinct type', () => {
        const warnings = [],
              origWarn = console.warn;

        console.warn = (...args) => warnings.push(args.join(' '));

        try {
            reducer.apply([
                {type: 'FUTURE_EVENT_X', payload: 1},
                {type: 'FUTURE_EVENT_X', payload: 2},
                {type: 'FUTURE_EVENT_Y', payload: 3},
                {type: 'FUTURE_EVENT_Y', payload: 4}
            ]);
        } finally {
            console.warn = origWarn;
        }

        expect(store.count).toBe(0);
        expect(warnings).toHaveLength(2);
        expect(warnings[0]).toContain('FUTURE_EVENT_X');
        expect(warnings[1]).toContain('FUTURE_EVENT_Y');
    });

    test('apply() throws when store is missing', () => {
        const orphan = Neo.create(EventReducer);

        try {
            expect(() => orphan.apply([{type: 'RUN_STARTED', runId: 'r'}])).toThrow(/store/);
        } finally {
            orphan.destroy();
        }
    });

    test('EventReducer subclass merges handlers shallowly while keeping inherited handlers', () => {
        class CustomReducer extends EventReducer {
            static config = {
                className: 'Test.chat.CustomReducer',
                handlers : {
                    CUSTOM_PING: 'onCustomPing'
                }
            }

            pings = []

            onCustomPing(event) {
                this.pings.push(event.value)
            }
        }

        Neo.setupClass(CustomReducer);

        const custom = Neo.create(CustomReducer, {store});

        try {
            custom.apply([
                {type: 'RUN_STARTED', runId: 'run-sub'},
                {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm-sub', delta: 'hello'},
                {type: 'CUSTOM_PING', value: 42},
                {type: 'RUN_FINISHED', runId: 'run-sub'}
            ]);

            expect(custom.pings).toEqual([42]);
            expect(store.get('m-sub').parts[0].text).toBe('hello');
            expect(store.get('m-sub').status).toBe('complete');
        } finally {
            custom.destroy();
        }
    });

    test('Message model creates fresh per-record defaults and merges subclass fields cleanly', () => {
        const [rec1, rec2] = store.add([{id: 'fresh-1'}, {id: 'fresh-2'}]);

        expect(rec1.parts).toEqual([]);
        expect(rec1.metadata).toEqual({});
        expect(rec1.parts).not.toBe(rec2.parts);
        expect(rec1.metadata).not.toBe(rec2.metadata);
        expect(rec1.role).toBe('assistant');
        expect(rec1.status).toBe('complete');

        class ExtendedMessage extends MessageModel {
            static config = {
                className: 'Test.chat.ExtendedMessage',
                fields   : [{
                    defaultValue: 'default-tag',
                    name        : 'customTag',
                    type        : 'String'
                }]
            }
        }

        Neo.setupClass(ExtendedMessage);

        const extStore = Neo.create(MessagesStore, {model: ExtendedMessage});

        try {
            const [extRec] = extStore.add({id: 'ext-1'});
            expect(extRec.id).toBe('ext-1');
            expect(extRec.parts).toEqual([]);
            expect(extRec.status).toBe('complete');
            expect(extRec.customTag).toBe('default-tag');
        } finally {
            extStore.destroy();
        }
    });

    test('Neo.chat.agent.Base#run() throws subclass implementation contract error', async () => {
        const agent = Neo.create(AgentBase);

        try {
            await expect(agent.run({messages: [], runId: 'r1', threadId: 't1'}))
                .rejects
                .toThrow('Neo.chat.agent.Base: run() must be implemented in subclasses');
        } finally {
            agent.destroy();
        }
    });

    test('shorthand CHUNK events, TOOL_CALL_RESULT error status, ACTIVITY/CUSTOM hooks, and multi-interrupt RUN_FINISHED', () => {
        const warnings = [],
              origWarn = console.warn;

        console.warn = (...args) => warnings.push(args.join(' '));

        try {
            reducer.apply([
                {type: 'RUN_STARTED', runId: 'run-chunks'},
                {type: 'ACTIVITY_SNAPSHOT', messageId: 'act-1', activityType: 'search', content: {}},
                {type: 'ACTIVITY_DELTA', messageId: 'act-1', patch: []},
                {type: 'CUSTOM', name: 'telemetry', value: {ms: 12}},
                {type: 'REASONING_MESSAGE_CHUNK', messageId: 'r-chunk', delta: 'thinking'},
                {type: 'TEXT_MESSAGE_CHUNK', messageId: 'm-chunk', delta: 'hello '},
                {type: 'TEXT_MESSAGE_CHUNK', messageId: 'm-chunk', delta: 'world'},
                {type: 'TOOL_CALL_CHUNK', toolCallId: 'tc-err', toolCallName: 'fail_op', parentMessageId: 'm-chunk', delta: '{"x":1}'},
                {type: 'TOOL_CALL_END', toolCallId: 'tc-err'},
                {type: 'TOOL_CALL_RESULT', toolCallId: 'tc-err', content: 'boom', isError: true},
                {type: 'TOOL_CALL_START', toolCallId: 'tc-wait', toolCallName: 'wait_op', parentMessageId: 'm-chunk'},
                {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-wait', delta: '{}'},
                {type: 'TOOL_CALL_END', toolCallId: 'tc-wait'},
                {
                    type   : 'RUN_FINISHED',
                    runId  : 'run-chunks',
                    outcome: {
                        type      : 'interrupt',
                        interrupts: [
                            {id: 'int-a', reason: 'confirm', message: 'First?', toolCallId: 'tc-wait'},
                            {id: 'int-b', reason: 'confirm', message: 'Second?', expiresAt: 1770000100000}
                        ]
                    }
                }
            ]);
        } finally {
            console.warn = origWarn;
        }

        expect(warnings).toHaveLength(0);
        expect(store.count).toBe(1);

        const msg = store.get('m-chunk');
        expect(msg.status).toBe('complete');
        expect(msg.parts.map(p => p.type)).toEqual(['reasoning', 'text', 'toolCall', 'toolCall', 'interrupt', 'interrupt']);
        expect(msg.parts[0].text).toBe('thinking');
        expect(msg.parts[1].text).toBe('hello world');
        expect(msg.parts[2]).toMatchObject({id: 'tc-err', parsedArgs: {x: 1}, result: 'boom', status: 'failed'});
        expect(msg.parts[3]).toMatchObject({id: 'tc-wait', parsedArgs: {}, result: null, status: 'waiting'});
        expect(msg.parts[4]).toMatchObject({id: 'int-a', resolution: null, toolCallId: 'tc-wait', type: 'interrupt'});
        expect(msg.parts[5]).toMatchObject({expiresAt: new Date(1770000100000).toISOString(), id: 'int-b', resolution: null, type: 'interrupt'});
    });

    test('MESSAGES_SNAPSHOT attaches AG-UI role:tool results onto matching toolCall parts without creating separate messages', () => {
        reducer.apply([{
            type    : 'MESSAGES_SNAPSHOT',
            messages: [{
                id       : 'snap-tc-1',
                role     : 'assistant',
                content  : 'Running check',
                toolCalls: [{
                    id      : 'tc-snap-1',
                    type    : 'function',
                    function: {name: 'check', arguments: '{"ok":true}'}
                }]
            }, {
                id        : 'tool-msg-1',
                role      : 'tool',
                toolCallId: 'tc-snap-1',
                content   : '{"passed":true}'
            }]
        }]);

        expect(store.count).toBe(1);
        const rec = store.get('snap-tc-1');
        expect(rec.parts).toHaveLength(2);
        expect(rec.parts[1]).toMatchObject({
            args      : '{"ok":true}',
            id        : 'tc-snap-1',
            name      : 'check',
            parsedArgs: {ok: true},
            result    : '{"passed":true}',
            status    : 'done',
            type      : 'toolCall'
        });
    });

    test('RA-1: RUN_FINISHED reads only exact AG-UI outcome.{type:"interrupt",interrupts} shape and attaches cleanly', () => {
        // 1. Speculative non-AG-UI shapes must produce ZERO interrupt parts
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'r-spec'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm-spec', role: 'assistant'},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm-spec', delta: 'hello'},
            {type: 'TEXT_MESSAGE_END', messageId: 'm-spec'},
            {
                type      : 'RUN_FINISHED',
                runId     : 'r-spec',
                outcome   : 'interrupt',
                interrupt : {id: 'bad-1', reason: 'speculative'},
                interrupts: [{id: 'bad-2', reason: 'speculative'}],
                result    : {interrupt: {id: 'bad-3'}, interrupts: [{id: 'bad-4'}]}
            }
        ]);

        const specMsg = store.get('m-spec');
        expect(specMsg.status).toBe('complete');
        expect(specMsg.parts.filter(p => p.type === 'interrupt')).toHaveLength(0);

        // 2. Exact AG-UI shape attaches by toolCallId (marking toolCall waiting) or to lastAssistantMessageId
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'r-agui'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm-1', role: 'assistant'},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm-1', delta: 'Running tool'},
            {type: 'TEXT_MESSAGE_END', messageId: 'm-1'},
            {type: 'TOOL_CALL_START', toolCallId: 'tc-1', toolCallName: 'approve_op', parentMessageId: 'm-1'},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-1', delta: '{"ok":true}'},
            {type: 'TOOL_CALL_END', toolCallId: 'tc-1'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm-2', role: 'assistant'},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm-2', delta: 'Awaiting your input'},
            {
                type   : 'RUN_FINISHED',
                runId  : 'r-agui',
                outcome: {
                    type      : 'interrupt',
                    interrupts: [
                        {id: 'int-tc', reason: 'tool_approval', toolCallId: 'tc-1', message: 'Approve?'},
                        {id: 'int-msg', reason: 'user_input', message: 'Continue?'}
                    ]
                }
            }
        ]);

        const m1 = store.get('m-1'),
              m2 = store.get('m-2');

        expect(m1.status).toBe('complete');
        expect(m1.parts.find(p => p.id === 'tc-1').status).toBe('waiting');
        expect(m1.parts.filter(p => p.type === 'interrupt')).toEqual([
            expect.objectContaining({id: 'int-tc', toolCallId: 'tc-1', reason: 'tool_approval', message: 'Approve?', type: 'interrupt'})
        ]);

        expect(m2.status).toBe('complete');
        expect(m2.parts.filter(p => p.type === 'interrupt')).toEqual([
            expect.objectContaining({id: 'int-msg', toolCallId: null, reason: 'user_input', message: 'Continue?', type: 'interrupt'})
        ]);

        // 3. Interrupt with no assistant message in the run opens one assistant carrier message
        const emptyStore   = Neo.create(MessagesStore),
              emptyReducer = Neo.create(EventReducer, {store: emptyStore});

        try {
            emptyReducer.apply([
                {type: 'RUN_STARTED', runId: 'r-empty'},
                {
                    type   : 'RUN_FINISHED',
                    runId  : 'r-empty',
                    outcome: {
                        type      : 'interrupt',
                        interrupts: [{id: 'int-solo', reason: 'auth', message: 'Sign in'}]
                    }
                }
            ]);

            expect(emptyStore.count).toBe(1);
            expect(emptyStore.getAt(0).role).toBe('assistant');
            expect(emptyStore.getAt(0).status).toBe('complete');
            expect(emptyStore.getAt(0).parts).toEqual([
                expect.objectContaining({id: 'int-solo', reason: 'auth', message: 'Sign in', type: 'interrupt'})
            ]);
        } finally {
            emptyReducer.destroy();
            emptyStore.destroy();
        }
    });

    test('RA-2: overlapping reasoning + text across adoptMessageId produces identical single message m1 for every batch size', () => {
        const events = [
            {type: 'RUN_STARTED', runId: 'r-overlap', timestamp: 1770000010000},
            {type: 'REASONING_START', messageId: 'r1', timestamp: 1770000010100},
            {type: 'REASONING_MESSAGE_START', messageId: 'r1', timestamp: 1770000010100},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'r1', delta: 'First. '},
            {type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant', timestamp: 1770000010200},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'The answer.'},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'r1', delta: 'Second.'},
            {type: 'REASONING_MESSAGE_END', messageId: 'r1', timestamp: 1770000010300},
            {type: 'REASONING_END', messageId: 'r1', timestamp: 1770000010300},
            {type: 'TEXT_MESSAGE_END', messageId: 'm1', timestamp: 1770000010400},
            {type: 'RUN_FINISHED', runId: 'r-overlap', timestamp: 1770000010500}
        ];

        const batchSizes = [1, 2, 3, 4, 10, events.length],
              snapshots  = [];

        for (const batchSize of batchSizes) {
            const localStore   = Neo.create(MessagesStore),
                  localReducer = Neo.create(EventReducer, {store: localStore});

            for (let i = 0; i < events.length; i += batchSize) {
                localReducer.apply(events.slice(i, i + batchSize));
            }

            expect(localStore.count).toBe(1);
            expect(localStore.get('r1')).toBeNull();

            const msg = localStore.get('m1');
            expect(msg).not.toBeNull();
            expect(msg.status).toBe('complete');
            expect(msg.parts.map(p => p.type)).toEqual(['reasoning', 'text']);
            expect(msg.parts[0].text).toBe('First. Second.');
            expect(msg.parts[0].endedAt).toBe(new Date(1770000010300).toISOString());
            expect(msg.parts[1].text).toBe('The answer.');

            snapshots.push(snapshotStore(localStore));
            localReducer.destroy();
            localStore.destroy();
        }

        for (let i = 1; i < snapshots.length; i++) {
            expect(snapshots[i]).toEqual(snapshots[0]);
        }
    });

    test('RA-3: chunk events omit IDs to continue active part and end on next id, other event (reasoning), or run end', () => {
        // 1. TOOL_CALL_CHUNK omitting toolCallId + closed by next TOOL_CALL_CHUNK id and by RUN_FINISHED
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'r-chunk-tc'},
            {type: 'TOOL_CALL_CHUNK', toolCallId: 'c1', toolCallName: 'weather', delta: '{"city":'},
            {type: 'TOOL_CALL_CHUNK', delta: '"Berlin"}'}
        ]);

        let rec = store.getAt(0);
        expect(rec.parts).toHaveLength(1);
        expect(rec.parts[0]).toMatchObject({
            args      : '{"city":"Berlin"}',
            id        : 'c1',
            name      : 'weather',
            parsedArgs: null,
            status    : 'streaming'
        });

        // Next TOOL_CALL_CHUNK with a new ID closes c1 (parses args, marks running)
        reducer.apply([
            {type: 'TOOL_CALL_CHUNK', toolCallId: 'c2', toolCallName: 'clock', delta: '{"tz":'},
            {type: 'TOOL_CALL_CHUNK', delta: '"UTC"}'}
        ]);

        expect(rec.parts).toHaveLength(2);
        expect(rec.parts[0]).toMatchObject({
            id        : 'c1',
            parsedArgs: {city: 'Berlin'},
            status    : 'running'
        });
        expect(rec.parts[1]).toMatchObject({
            args      : '{"tz":"UTC"}',
            id        : 'c2',
            name      : 'clock',
            parsedArgs: null,
            status    : 'streaming'
        });

        // TOOL_CALL_RESULT on c2 parses args and marks done; RUN_FINISHED marks unresolved c1 waiting
        reducer.apply([
            {type: 'TOOL_CALL_RESULT', toolCallId: 'c2', content: '12:00Z'},
            {type: 'RUN_FINISHED', runId: 'r-chunk-tc'}
        ]);

        expect(rec.parts[0].status).toBe('waiting');
        expect(rec.parts[1]).toMatchObject({
            id        : 'c2',
            parsedArgs: {tz: 'UTC'},
            result    : '12:00Z',
            status    : 'done'
        });

        // 2. TOOL_CALL_CHUNK closed solely by RUN_FINISHED (no TOOL_CALL_END, no second call)
        const s2 = Neo.create(MessagesStore),
              r2 = Neo.create(EventReducer, {store: s2});

        try {
            r2.apply([
                {type: 'RUN_STARTED', runId: 'r-chunk-solo'},
                {type: 'TOOL_CALL_CHUNK', toolCallId: 'c1', toolCallName: 'weather', delta: '{"city":'},
                {type: 'TOOL_CALL_CHUNK', delta: '"Berlin"}'},
                {type: 'RUN_FINISHED', runId: 'r-chunk-solo'}
            ]);

            expect(s2.count).toBe(1);
            expect(s2.getAt(0).parts).toHaveLength(1);
            expect(s2.getAt(0).parts[0]).toMatchObject({
                args      : '{"city":"Berlin"}',
                id        : 'c1',
                name      : 'weather',
                parsedArgs: {city: 'Berlin'},
                status    : 'waiting'
            });
        } finally {
            r2.destroy();
            s2.destroy();
        }

        // 3. REASONING_MESSAGE_CHUNK & TEXT_MESSAGE_CHUNK omitting IDs + reasoning ends on next other event + text ends on next id
        const s3 = Neo.create(MessagesStore),
              r3 = Neo.create(EventReducer, {store: s3});

        try {
            r3.apply([
                {type: 'RUN_STARTED', runId: 'r-chunk-rt'},
                {type: 'REASONING_MESSAGE_CHUNK', messageId: 'rc1', delta: 'Step 1. ', timestamp: 1770000020000},
                {type: 'REASONING_MESSAGE_CHUNK', delta: 'Step 2.'},
                {type: 'TEXT_MESSAGE_CHUNK', messageId: 'tm1', delta: 'Hello ', timestamp: 1770000020100},
                {type: 'TEXT_MESSAGE_CHUNK', delta: 'world'}
            ]);

            const tm1 = s3.get('tm1');
            expect(tm1.status).toBe('streaming');
            expect(tm1.parts[0]).toMatchObject({
                endedAt: new Date(1770000020100).toISOString(),
                id     : 'rc1',
                text   : 'Step 1. Step 2.',
                type   : 'reasoning'
            });
            expect(tm1.parts[1]).toMatchObject({id: 'tm1', text: 'Hello world', type: 'text'});

            // Next TEXT_MESSAGE_CHUNK with a different messageId completes tm1 while the run continues
            r3.apply([
                {type: 'TEXT_MESSAGE_CHUNK', messageId: 'tm2', delta: 'Next message'}
            ]);

            expect(s3.get('tm1').status).toBe('complete');
            expect(s3.get('tm2').status).toBe('streaming');

            // Explicit TEXT_MESSAGE_END marks tm2 complete even while the run is still open
            r3.apply([
                {type: 'TEXT_MESSAGE_END', messageId: 'tm2'}
            ]);
            expect(s3.get('tm2').status).toBe('complete');

            r3.apply([{type: 'RUN_FINISHED', runId: 'r-chunk-rt'}]);
            expect(s3.get('tm2').status).toBe('complete');
        } finally {
            r3.destroy();
            s3.destroy();
        }
    });

    test('RA-4: MESSAGES_SNAPSHOT is non-destructive, keeps active run, normalizes multimodal files and reasoning role', () => {
        // 1. Stream an answer with reasoning, createdAt, metadata, and verify matching snapshot emits 0 recordChange
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'r-snap'},
            {type: 'REASONING_START', messageId: 'r1', timestamp: 1770000030000},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'r1', delta: 'Plan carefully'},
            {type: 'REASONING_END', messageId: 'r1', timestamp: 1770000030100},
            {type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant', timestamp: 1770000030200, metadata: {tokens: {total: 99}}},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'Hello'},
            {type: 'TEXT_MESSAGE_END', messageId: 'm1'}
        ]);

        const m1Before        = store.get('m1'),
              reasonBefore    = m1Before.parts[0],
              textBefore      = m1Before.parts[1],
              createdAtBefore = m1Before.createdAt,
              changes         = [];

        store.on('recordChange', event => changes.push(event));

        reducer.apply([{
            type    : 'MESSAGES_SNAPSHOT',
            messages: [{id: 'm1', role: 'assistant', content: 'Hello'}]
        }]);

        expect(changes).toHaveLength(0);
        expect(store.get('m1')).toBe(m1Before);
        expect(m1Before.createdAt).toBe(createdAtBefore);
        expect(m1Before.metadata).toEqual({tokens: {total: 99}});
        expect(m1Before.parts).toHaveLength(2);
        expect(m1Before.parts[0]).toBe(reasonBefore);
        expect(m1Before.parts[1]).toBe(textBefore);

        // 2. Run stays active across MESSAGES_SNAPSHOT so a subsequent RUN_FINISHED interrupt attaches to m1
        reducer.apply([{
            type   : 'RUN_FINISHED',
            runId  : 'r-snap',
            outcome: {
                type      : 'interrupt',
                interrupts: [{id: 'int-after-snap', reason: 'confirm', message: 'Ship it?'}]
            }
        }]);

        expect(store.count).toBe(1);
        expect(m1Before.parts.map(p => p.type)).toEqual(['reasoning', 'text', 'interrupt']);
        expect(m1Before.parts[2]).toMatchObject({id: 'int-after-snap', message: 'Ship it?', type: 'interrupt'});

        // 3. Another matching snapshot also preserves existing interrupt part with 0 recordChange
        const interruptBefore = m1Before.parts[2];
        changes.length        = 0;

        reducer.apply([{
            type    : 'MESSAGES_SNAPSHOT',
            messages: [{id: 'm1', role: 'assistant', content: 'Hello'}]
        }]);

        expect(changes).toHaveLength(0);
        expect(m1Before.parts[2]).toBe(interruptBefore);

        // 4. Multimodal content blocks (image, audio, video, document) + role:'reasoning' snapshot messages
        reducer.apply([{
            type    : 'MESSAGES_SNAPSHOT',
            messages: [{
                id     : 'u-mm',
                role   : 'user',
                content: [
                    {type: 'text', id: 'u-t', text: 'Inspect these'},
                    {type: 'image', id: 'img-url', source: {type: 'url', value: 'https://example.test/a.png', mimeType: 'image/png'}},
                    {type: 'image', id: 'img-data', source: {type: 'data', value: 'QUJD', mimeType: 'image/png'}},
                    {type: 'audio', id: 'aud-1', source: {type: 'data', value: 'data:audio/mpeg;base64,SUQz', mimeType: 'audio/mpeg'}},
                    {type: 'video', id: 'vid-1', url: 'https://example.test/v.mp4', mimeType: 'video/mp4', name: 'clip.mp4', size: 1234},
                    {type: 'document', id: 'doc-1', url: 'https://example.test/d.pdf', mimeType: 'application/pdf', name: 'spec.pdf', size: 5678}
                ]
            }, {
                id       : 'r-snap-1',
                role     : 'reasoning',
                content  : 'Thinking from snapshot',
                timestamp: 1770000040000
            }, {
                id     : 'a-snap-1',
                role   : 'assistant',
                content: 'Snapshot answer'
            }, {
                id     : 'r-trailing',
                role   : 'reasoning',
                content: 'Trailing standalone thought'
            }]
        }]);

        expect(store.count).toBe(3);

        const userMsg = store.get('u-mm');
        expect(userMsg.parts.slice(1)).toEqual([
            {id: 'img-url',  mimeType: 'image/png',       name: null,       size: null, type: 'file', url: 'https://example.test/a.png'},
            {id: 'img-data', mimeType: 'image/png',       name: null,       size: null, type: 'file', url: 'data:image/png;base64,QUJD'},
            {id: 'aud-1',    mimeType: 'audio/mpeg',      name: null,       size: null, type: 'file', url: 'data:audio/mpeg;base64,SUQz'},
            {id: 'vid-1',    mimeType: 'video/mp4',       name: 'clip.mp4', size: 1234, type: 'file', url: 'https://example.test/v.mp4'},
            {id: 'doc-1',    mimeType: 'application/pdf', name: 'spec.pdf', size: 5678, type: 'file', url: 'https://example.test/d.pdf'}
        ]);

        const assistantMsg = store.get('a-snap-1');
        expect(store.get('r-snap-1')).toBeNull();
        expect(assistantMsg.parts.map(p => p.type)).toEqual(['reasoning', 'text']);
        expect(assistantMsg.parts[0]).toMatchObject({
            id       : 'r-snap-1',
            startedAt: new Date(1770000040000).toISOString(),
            text     : 'Thinking from snapshot',
            type     : 'reasoning'
        });
        expect(assistantMsg.parts[1].text).toBe('Snapshot answer');

        // Trailing reasoning without following assistant becomes its own assistant carrier
        const trailing = store.get('r-trailing');
        expect(trailing).not.toBeNull();
        expect(trailing.role).toBe('assistant');
        expect(trailing.parts).toEqual([
            {endedAt: null, id: 'r-trailing', startedAt: null, text: 'Trailing standalone thought', type: 'reasoning'}
        ]);

        // Re-sending snapshot with updated role:reasoning replaces reasoning rather than duplicating it
        reducer.apply([{
            type    : 'MESSAGES_SNAPSHOT',
            messages: [{
                id     : 'r-snap-1',
                role   : 'reasoning',
                content: 'Updated thought'
            }, {
                id     : 'a-snap-1',
                role   : 'assistant',
                content: 'Snapshot answer'
            }]
        }]);

        const updatedAssistant = store.get('a-snap-1');
        expect(updatedAssistant.parts.filter(p => p.type === 'reasoning')).toHaveLength(1);
        expect(updatedAssistant.parts[0].text).toBe('Updated thought');
        expect(updatedAssistant.parts[0].startedAt).toBe(new Date(1770000040000).toISOString());
    });

    test('RA-5: RUN_ERROR fails only open messages and open tool calls, never completed messages or finished tool calls', () => {
        // Repro 1: m1 (complete), m2 (complete), then RUN_ERROR -> both stay complete, 1 new failed message added
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'r-err-1'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant'},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'First done'},
            {type: 'TEXT_MESSAGE_END', messageId: 'm1'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm2', role: 'assistant'},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm2', delta: 'Second done'},
            {type: 'TEXT_MESSAGE_END', messageId: 'm2'},
            {type: 'RUN_ERROR', message: 'Boom 1', code: 'E1'}
        ]);

        expect(store.count).toBe(3);
        expect(store.get('m1').status).toBe('complete');
        expect(store.get('m1').metadata.error).toBeUndefined();
        expect(store.get('m2').status).toBe('complete');
        expect(store.get('m2').metadata.error).toBeUndefined();
        expect(store.getAt(2).status).toBe('failed');
        expect(store.getAt(2).metadata.error).toEqual({code: 'E1', message: 'Boom 1'});

        // Repro 2: m1 (complete) with finished tool call (done), m2 (streaming), then RUN_ERROR
        const s2 = Neo.create(MessagesStore),
              r2 = Neo.create(EventReducer, {store: s2});

        try {
            r2.apply([
                {type: 'RUN_STARTED', runId: 'r-err-2'},
                {type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant'},
                {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'Done text'},
                {type: 'TEXT_MESSAGE_END', messageId: 'm1'},
                {type: 'TOOL_CALL_START', toolCallId: 'tc-done', toolCallName: 'ping', parentMessageId: 'm1'},
                {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-done', delta: '{}'},
                {type: 'TOOL_CALL_END', toolCallId: 'tc-done'},
                {type: 'TOOL_CALL_RESULT', toolCallId: 'tc-done', content: 'pong'},
                {type: 'TEXT_MESSAGE_START', messageId: 'm2', role: 'assistant'},
                {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm2', delta: 'Still going'},
                {type: 'RUN_ERROR', message: 'Boom 2', code: 'E2'}
            ]);

            expect(s2.count).toBe(2);
            expect(s2.get('m1').status).toBe('complete');
            expect(s2.get('m1').metadata.error).toBeUndefined();
            expect(s2.get('m1').parts[1].status).toBe('done');
            expect(s2.get('m2').status).toBe('failed');
            expect(s2.get('m2').metadata.error).toEqual({code: 'E2', message: 'Boom 2'});
        } finally {
            r2.destroy();
            s2.destroy();
        }

        // Repro 3: m1 (complete text) with an open tool call (running), then RUN_ERROR -> open tool call becomes failed
        const s3 = Neo.create(MessagesStore),
              r3 = Neo.create(EventReducer, {store: s3});

        try {
            r3.apply([
                {type: 'RUN_STARTED', runId: 'r-err-3'},
                {type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant'},
                {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'Running tool'},
                {type: 'TEXT_MESSAGE_END', messageId: 'm1'},
                {type: 'TOOL_CALL_START', toolCallId: 'tc-open', toolCallName: 'slow', parentMessageId: 'm1'},
                {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-open', delta: '{}'},
                {type: 'TOOL_CALL_END', toolCallId: 'tc-open'},
                {type: 'RUN_ERROR', message: 'Boom 3', code: 'E3'}
            ]);

            expect(s3.get('m1').status).toBe('complete');
            expect(s3.get('m1').metadata.error).toBeUndefined();
            expect(s3.get('m1').parts[1].status).toBe('failed');
            expect(s3.count).toBe(2);
            expect(s3.getAt(1).status).toBe('failed');
            expect(s3.getAt(1).metadata.error).toEqual({code: 'E3', message: 'Boom 3'});
        } finally {
            r3.destroy();
            s3.destroy();
        }
    });

    test('RA-6: reasoning end without timestamp always populates endedAt and preserves prior explicit timestamps', () => {
        // 1. REASONING_MESSAGE_END without timestamp sets ISO endedAt
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'r-ts-1'},
            {type: 'REASONING_START', messageId: 'r1'},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'r1', delta: 'thinking'},
            {type: 'REASONING_MESSAGE_END', messageId: 'r1'},
            {type: 'REASONING_END', messageId: 'r1'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant'},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'done'},
            {type: 'RUN_FINISHED', runId: 'r-ts-1'}
        ]);

        const endedAt1 = store.get('m1').parts[0].endedAt;
        expect(typeof endedAt1).toBe('string');
        expect(Number.isNaN(Date.parse(endedAt1))).toBe(false);

        // 2. Explicit timestamp on REASONING_MESSAGE_END is preserved when REASONING_END omits timestamp
        const explicitTs = 1770000050000;
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'r-ts-2'},
            {type: 'REASONING_START', messageId: 'r2', timestamp: 1770000049000},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'r2', delta: 'more'},
            {type: 'REASONING_MESSAGE_END', messageId: 'r2', timestamp: explicitTs},
            {type: 'REASONING_END', messageId: 'r2'},
            {type: 'TEXT_MESSAGE_START', messageId: 'm2', role: 'assistant'},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm2', delta: 'ok'},
            {type: 'RUN_FINISHED', runId: 'r-ts-2'}
        ]);

        expect(store.get('m2').parts[0].endedAt).toBe(new Date(explicitTs).toISOString());

        // 3. Unclosed reasoning closed by RUN_FINISHED without timestamp sets endedAt
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'r-ts-3'},
            {type: 'REASONING_MESSAGE_CHUNK', messageId: 'r3', delta: 'unclosed'},
            {type: 'RUN_FINISHED', runId: 'r-ts-3'}
        ]);

        const endedAt3 = store.get('r3').parts[0].endedAt;
        expect(typeof endedAt3).toBe('string');
        expect(Number.isNaN(Date.parse(endedAt3))).toBe(false);
    });

    test('RA-7: event metadata scopes strictly to what each event builds (message vs toolCall part vs run lifecycle)', () => {
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'r-scope', metadata: {runKey: 'ignore-me'}},
            {type: 'TEXT_MESSAGE_START', messageId: 'm-scope', role: 'assistant', metadata: {model: 'a', shared: 'msg'}},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'm-scope', delta: 'hi', metadata: {tokens: 10}},
            {type: 'TOOL_CALL_START', toolCallId: 'tc-scope', toolCallName: 'calc', parentMessageId: 'm-scope', metadata: {toolPhase: 'start', attempt: 1}},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-scope', delta: '{}', metadata: {bytes: 2}},
            {type: 'TOOL_CALL_END', toolCallId: 'tc-scope', metadata: {attempt: 2}},
            {type: 'TOOL_CALL_RESULT', toolCallId: 'tc-scope', content: '42', metadata: {latencyMs: 15}},
            {type: 'TEXT_MESSAGE_END', messageId: 'm-scope', metadata: {model: 'b'}},
            {type: 'RUN_FINISHED', runId: 'r-scope', metadata: {finishReason: 'stop', shouldNotLeak: true}}
        ]);

        const msg      = store.get('m-scope'),
              toolPart = msg.parts.find(p => p.id === 'tc-scope');

        expect(msg.metadata).toEqual({model: 'b', shared: 'msg', tokens: 10});
        expect(toolPart.metadata).toEqual({attempt: 2, bytes: 2, latencyMs: 15, toolPhase: 'start'});

        // RUN_ERROR metadata must NOT leak into message metadata (only metadata.error is written)
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'r-err-meta', metadata: {runOnly: 1}},
            {type: 'TEXT_MESSAGE_START', messageId: 'm-err-meta', role: 'assistant', metadata: {kept: true}},
            {type: 'RUN_ERROR', message: 'failed', code: 'EFAIL', metadata: {leaked: true}}
        ]);

        expect(store.get('m-err-meta').metadata).toEqual({
            error: {code: 'EFAIL', message: 'failed'},
            kept : true
        });
    });

    test('RA-8: nextId() skips existing restored store records without collisions', () => {
        store.add([
            {id: 'msg-1', role: 'user', parts: [{id: 'msg-1', type: 'text', text: 'Restored 1'}]},
            {id: 'msg-2', role: 'assistant', parts: [{id: 'msg-2', type: 'text', text: 'Restored 2'}]},
            {id: 'msg-3', role: 'user', parts: [{id: 'msg-3', type: 'text', text: 'Restored 3'}]}
        ]);

        reducer.apply([
            {type: 'RUN_STARTED', runId: 'r-restored'},
            {type: 'TEXT_MESSAGE_CONTENT', delta: 'Fresh synthetic message'},
            {type: 'RUN_FINISHED', runId: 'r-restored'}
        ]);

        expect(store.count).toBe(4);
        expect(store.get('msg-1').parts[0].text).toBe('Restored 1');
        expect(store.get('msg-2').parts[0].text).toBe('Restored 2');
        expect(store.get('msg-3').parts[0].text).toBe('Restored 3');
        expect(store.get('msg-4')).not.toBeNull();
        expect(store.get('msg-4').parts[0].text).toBe('Fresh synthetic message');
    });

    test('optional AG-UI event hooks (RAW, REASONING_ENCRYPTED_VALUE, STEP_STARTED, STEP_FINISHED) emit zero warnings', () => {
        const warnings = [],
              origWarn = console.warn;

        console.warn = (...args) => warnings.push(args.join(' '));

        try {
            reducer.apply([
                {type: 'RUN_STARTED', runId: 'r-opt'},
                {type: 'STEP_STARTED', stepName: 'plan'},
                {type: 'RAW', event: {vendor: 'custom'}},
                {type: 'REASONING_ENCRYPTED_VALUE', subtype: 'message', entityId: 'r1', encryptedValue: 'abc='},
                {type: 'STEP_FINISHED', stepName: 'plan'},
                {type: 'RUN_FINISHED', runId: 'r-opt'}
            ]);
        } finally {
            console.warn = origWarn;
        }

        expect(warnings).toHaveLength(0);
        expect(store.count).toBe(0);
    });

    test('distinct AG-UI reasoning block and thought IDs leave 1 reasoning part and stamp endedAt on REASONING_MESSAGE_END', () => {
        // 1. Explicit timestamps (1s ticks + 10s text answer -> 2s thinking duration, not 16s)
        const t0     = 1770000100000,
              events = [
                  {type: 'RUN_STARTED', runId: 'run-agui-r', timestamp: t0},
                  {type: 'REASONING_START', messageId: 'reasoning-001', timestamp: t0 + 1000},
                  {type: 'REASONING_MESSAGE_START', messageId: 'msg-123', role: 'reasoning', timestamp: t0 + 2000},
                  {type: 'REASONING_MESSAGE_CONTENT', messageId: 'msg-123', delta: 'First ', timestamp: t0 + 3000},
                  {type: 'REASONING_MESSAGE_CONTENT', messageId: 'msg-123', delta: 'step.', timestamp: t0 + 3500},
                  {type: 'REASONING_MESSAGE_END', messageId: 'msg-123', timestamp: t0 + 4000},
                  {type: 'REASONING_END', messageId: 'reasoning-001', timestamp: t0 + 5000},
                  {type: 'TEXT_MESSAGE_START', messageId: 'ans-1', role: 'assistant', timestamp: t0 + 6000},
                  {type: 'TEXT_MESSAGE_CONTENT', messageId: 'ans-1', delta: 'Final answer.', timestamp: t0 + 11000},
                  {type: 'TEXT_MESSAGE_END', messageId: 'ans-1', timestamp: t0 + 16000},
                  {type: 'RUN_FINISHED', runId: 'run-agui-r', timestamp: t0 + 18000}
              ];

        const snapshots = [];

        for (const batchSize of [1, 2, 3, events.length]) {
            const s = Neo.create(MessagesStore),
                  r = Neo.create(EventReducer, {store: s});

            try {
                for (let i = 0; i < events.length; i += batchSize) {
                    r.apply(events.slice(i, i + batchSize));
                }

                expect(s.count).toBe(1);
                expect(s.get('reasoning-001')).toBeNull();
                expect(s.get('msg-123')).toBeNull();

                const msg = s.get('ans-1');
                expect(msg.status).toBe('complete');
                expect(msg.parts.map(p => p.type)).toEqual(['reasoning', 'text']);
                expect(msg.parts[0]).toEqual({
                    endedAt  : new Date(t0 + 4000).toISOString(),
                    id       : 'msg-123',
                    startedAt: new Date(t0 + 2000).toISOString(),
                    text     : 'First step.',
                    type     : 'reasoning'
                });
                expect(Date.parse(msg.parts[0].endedAt) - Date.parse(msg.parts[0].startedAt)).toBe(2000);
                expect(msg.parts[1].text).toBe('Final answer.');

                snapshots.push(snapshotStore(s));
            } finally {
                r.destroy();
                s.destroy();
            }
        }

        for (let i = 1; i < snapshots.length; i++) {
            expect(snapshots[i]).toEqual(snapshots[0]);
        }

        // 2. Omitted timestamps with 1s wall-clock ticks -> endedAt stamped at REASONING_MESSAGE_END, not RUN_FINISHED
        const origNow = Date.now;
        let   tickNow = t0;

        Date.now = () => tickNow;

        try {
            const noTsEvents = [
                {type: 'RUN_STARTED', runId: 'run-agui-nots'},
                {type: 'REASONING_START', messageId: 'reasoning-001'},
                {type: 'REASONING_MESSAGE_START', messageId: 'msg-123', role: 'reasoning'},
                {type: 'REASONING_MESSAGE_CONTENT', messageId: 'msg-123', delta: 'Quick thought'},
                {type: 'REASONING_MESSAGE_END', messageId: 'msg-123'},
                {type: 'REASONING_END', messageId: 'reasoning-001'},
                {type: 'TEXT_MESSAGE_START', messageId: 'ans-nots', role: 'assistant'},
                {type: 'TEXT_MESSAGE_CONTENT', messageId: 'ans-nots', delta: 'Long answer'}
            ];

            for (const ev of noTsEvents) {
                tickNow += 1000;
                reducer.apply([ev]);
            }

            const expectedEndIso = new Date(t0 + 5000).toISOString();

            // Simulate 10 seconds passing while text finishes and run closes
            tickNow += 10000;
            reducer.apply([
                {type: 'TEXT_MESSAGE_END', messageId: 'ans-nots'},
                {type: 'RUN_FINISHED', runId: 'run-agui-nots'}
            ]);

            expect(store.count).toBe(1);
            const msg = store.get('ans-nots');
            expect(msg.parts.map(p => p.type)).toEqual(['reasoning', 'text']);
            expect(msg.parts[0].id).toBe('msg-123');
            expect(msg.parts[0].text).toBe('Quick thought');
            expect(msg.parts[0].endedAt).toBe(expectedEndIso);
        } finally {
            Date.now = origNow;
        }
    });

    test('consecutive thoughts and concurrent/overlapping thoughts keep accurate parts and endedAt', () => {
        const t0 = 1770000200000;

        // 1. Two consecutive thoughts within one REASONING_START..REASONING_END block
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-seq'},
            {type: 'REASONING_START', messageId: 'block-1', timestamp: t0},
            {type: 'REASONING_MESSAGE_START', messageId: 'thought-1', role: 'reasoning', timestamp: t0 + 1000},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'thought-1', delta: 'Plan A'},
            {type: 'REASONING_MESSAGE_END', messageId: 'thought-1', timestamp: t0 + 2000},
            {type: 'REASONING_MESSAGE_START', messageId: 'thought-2', role: 'reasoning', timestamp: t0 + 3000},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'thought-2', delta: 'Plan B'},
            {type: 'REASONING_MESSAGE_END', messageId: 'thought-2', timestamp: t0 + 5000},
            {type: 'REASONING_END', messageId: 'block-1', timestamp: t0 + 6000},
            {type: 'TEXT_MESSAGE_START', messageId: 'ans-seq', role: 'assistant', timestamp: t0 + 7000},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'ans-seq', delta: 'Done'},
            {type: 'TEXT_MESSAGE_END', messageId: 'ans-seq', timestamp: t0 + 8000},
            {type: 'RUN_FINISHED', runId: 'run-seq', timestamp: t0 + 9000}
        ]);

        expect(store.count).toBe(1);
        const seqMsg = store.get('ans-seq');
        expect(seqMsg.parts).toEqual([
            {endedAt: new Date(t0 + 2000).toISOString(), id: 'thought-1', startedAt: new Date(t0 + 1000).toISOString(), text: 'Plan A', type: 'reasoning'},
            {endedAt: new Date(t0 + 5000).toISOString(), id: 'thought-2', startedAt: new Date(t0 + 3000).toISOString(), text: 'Plan B', type: 'reasoning'},
            {id: 'ans-seq', text: 'Done', type: 'text'}
        ]);

        // 2. Two overlapping/concurrent thoughts across separate blocks
        const concEvents = [
            {type: 'RUN_STARTED', runId: 'run-conc', timestamp: t0},
            {type: 'REASONING_START', messageId: 'block-a', timestamp: t0 + 1000},
            {type: 'REASONING_MESSAGE_START', messageId: 'thought-a', role: 'reasoning', timestamp: t0 + 1000},
            {type: 'REASONING_START', messageId: 'block-b', timestamp: t0 + 1500},
            {type: 'REASONING_MESSAGE_START', messageId: 'thought-b', role: 'reasoning', timestamp: t0 + 1500},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'thought-a', delta: 'A1 '},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'thought-b', delta: 'B1 '},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'thought-a', delta: 'A2'},
            {type: 'REASONING_MESSAGE_END', messageId: 'thought-a', timestamp: t0 + 2500},
            {type: 'REASONING_END', messageId: 'block-a', timestamp: t0 + 2600},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'thought-b', delta: 'B2'},
            {type: 'REASONING_MESSAGE_END', messageId: 'thought-b', timestamp: t0 + 4000},
            {type: 'REASONING_END', messageId: 'block-b', timestamp: t0 + 4100},
            {type: 'TEXT_MESSAGE_START', messageId: 'ans-conc', role: 'assistant', timestamp: t0 + 5000},
            {type: 'TEXT_MESSAGE_CONTENT', messageId: 'ans-conc', delta: 'Merged answer'},
            {type: 'TEXT_MESSAGE_END', messageId: 'ans-conc', timestamp: t0 + 6000},
            {type: 'RUN_FINISHED', runId: 'run-conc', timestamp: t0 + 7000}
        ];

        const concSnapshots = [];

        for (const batchSize of [1, 2, 3, concEvents.length]) {
            const s = Neo.create(MessagesStore),
                  r = Neo.create(EventReducer, {store: s});

            try {
                for (let i = 0; i < concEvents.length; i += batchSize) {
                    r.apply(concEvents.slice(i, i + batchSize));
                }

                expect(s.count).toBe(1);
                const msg = s.get('ans-conc');
                expect(msg.parts).toEqual([
                    {endedAt: new Date(t0 + 2500).toISOString(), id: 'thought-a', startedAt: new Date(t0 + 1000).toISOString(), text: 'A1 A2', type: 'reasoning'},
                    {endedAt: new Date(t0 + 4000).toISOString(), id: 'thought-b', startedAt: new Date(t0 + 1500).toISOString(), text: 'B1 B2', type: 'reasoning'},
                    {id: 'ans-conc', text: 'Merged answer', type: 'text'}
                ]);
                concSnapshots.push(snapshotStore(s));
            } finally {
                r.destroy();
                s.destroy();
            }
        }

        for (let i = 1; i < concSnapshots.length; i++) {
            expect(concSnapshots[i]).toEqual(concSnapshots[0]);
        }
    });

    test('RUN_ERROR closes open reasoning parts with endedAt (with and without timestamps)', () => {
        const t0 = 1770000300000;

        // 1. Open distinct-ID reasoning thought closed by RUN_ERROR with explicit timestamp
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-r-err-1', timestamp: t0},
            {type: 'REASONING_START', messageId: 'block-err-1', timestamp: t0 + 1000},
            {type: 'REASONING_MESSAGE_START', messageId: 'thought-err-1', role: 'reasoning', timestamp: t0 + 1000},
            {type: 'REASONING_MESSAGE_CONTENT', messageId: 'thought-err-1', delta: 'Halfway through'},
            {type: 'RUN_ERROR', message: 'Model crashed', code: 'ECRASH', timestamp: t0 + 3000}
        ]);

        expect(store.count).toBe(1);
        const msg1 = store.getAt(0);
        expect(msg1.status).toBe('failed');
        expect(msg1.metadata.error).toEqual({code: 'ECRASH', message: 'Model crashed'});
        expect(msg1.parts).toEqual([{
            endedAt  : new Date(t0 + 3000).toISOString(),
            id       : 'thought-err-1',
            startedAt: new Date(t0 + 1000).toISOString(),
            text     : 'Halfway through',
            type     : 'reasoning'
        }]);

        // 2. Open reasoning thought closed by RUN_ERROR without timestamp falls back to ISO Date.now()
        const s2 = Neo.create(MessagesStore),
              r2 = Neo.create(EventReducer, {store: s2});

        try {
            r2.apply([
                {type: 'RUN_STARTED', runId: 'run-r-err-2'},
                {type: 'REASONING_START', messageId: 'block-err-2'},
                {type: 'REASONING_MESSAGE_START', messageId: 'thought-err-2', role: 'reasoning'},
                {type: 'REASONING_MESSAGE_CONTENT', messageId: 'thought-err-2', delta: 'Interrupted'},
                {type: 'RUN_ERROR', message: 'Dropped', code: 'EDROP'}
            ]);

            expect(s2.count).toBe(1);
            const msg2 = s2.getAt(0);
            expect(msg2.status).toBe('failed');
            expect(msg2.parts).toHaveLength(1);
            expect(msg2.parts[0].id).toBe('thought-err-2');
            expect(typeof msg2.parts[0].endedAt).toBe('string');
            expect(Number.isNaN(Date.parse(msg2.parts[0].endedAt))).toBe(false);
        } finally {
            r2.destroy();
            s2.destroy();
        }
    });

    test('completed tool-only steps stay complete on later RUN_ERROR while open tool calls still fail cleanly', () => {
        const events = [
            {type: 'RUN_STARTED', runId: 'run-tool-only'},
            {type: 'STEP_STARTED', stepName: 'step-1'},
            {type: 'TOOL_CALL_START', toolCallId: 'tc-1', toolCallName: 'fetch_a', parentMessageId: 'm-tool-1'},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-1', delta: '{"a":1}'},
            {type: 'TOOL_CALL_END', toolCallId: 'tc-1'},
            {type: 'TOOL_CALL_RESULT', toolCallId: 'tc-1', content: 'ok-a'},
            {type: 'STEP_FINISHED', stepName: 'step-1'},
            {type: 'STEP_STARTED', stepName: 'step-2'},
            {type: 'TOOL_CALL_START', toolCallId: 'tc-2', toolCallName: 'fetch_b', parentMessageId: 'm-tool-2'},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-2', delta: '{"b":2}'},
            {type: 'TOOL_CALL_END', toolCallId: 'tc-2'},
            {type: 'TOOL_CALL_RESULT', toolCallId: 'tc-2', content: 'ok-b'},
            {type: 'STEP_FINISHED', stepName: 'step-2'},
            {type: 'RUN_ERROR', message: 'Upstream 500', code: 'E500'}
        ];

        const snapshots = [];

        for (const batchSize of [1, 2, 3, events.length]) {
            const s = Neo.create(MessagesStore),
                  r = Neo.create(EventReducer, {store: s});

            try {
                for (let i = 0; i < events.length; i += batchSize) {
                    r.apply(events.slice(i, i + batchSize));
                }

                expect(s.count).toBe(3);

                const m1  = s.get('m-tool-1'),
                      m2  = s.get('m-tool-2'),
                      err = s.getAt(2);

                expect(m1.status).toBe('complete');
                expect(m1.metadata.error).toBeUndefined();
                expect(m1.parts[0].status).toBe('done');

                expect(m2.status).toBe('complete');
                expect(m2.metadata.error).toBeUndefined();
                expect(m2.parts[0].status).toBe('done');

                expect(err.role).toBe('assistant');
                expect(err.status).toBe('failed');
                expect(err.metadata.error).toEqual({code: 'E500', message: 'Upstream 500'});

                snapshots.push(snapshotStore(s));
            } finally {
                r.destroy();
                s.destroy();
            }
        }

        for (let i = 1; i < snapshots.length; i++) {
            expect(snapshots[i]).toEqual(snapshots[0]);
        }

        // Tool-only step 1 complete, step 2 still in-flight (no TOOL_CALL_RESULT) -> step 1 stays complete, step 2 fails
        const sOpen = Neo.create(MessagesStore),
              rOpen = Neo.create(EventReducer, {store: sOpen});

        try {
            rOpen.apply([
                {type: 'RUN_STARTED', runId: 'run-tool-open'},
                {type: 'TOOL_CALL_START', toolCallId: 'tc-ok', toolCallName: 'fetch_a', parentMessageId: 'm-ok'},
                {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-ok', delta: '{}'},
                {type: 'TOOL_CALL_END', toolCallId: 'tc-ok'},
                {type: 'TOOL_CALL_RESULT', toolCallId: 'tc-ok', content: 'done'},
                {type: 'TOOL_CALL_START', toolCallId: 'tc-hang', toolCallName: 'fetch_b', parentMessageId: 'm-hang'},
                {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-hang', delta: '{}'},
                {type: 'TOOL_CALL_END', toolCallId: 'tc-hang'},
                {type: 'RUN_ERROR', message: 'Timeout', code: 'ETIMEOUT'}
            ]);

            expect(sOpen.count).toBe(2);
            expect(sOpen.get('m-ok').status).toBe('complete');
            expect(sOpen.get('m-ok').metadata.error).toBeUndefined();
            expect(sOpen.get('m-ok').parts[0].status).toBe('done');

            expect(sOpen.get('m-hang').status).toBe('failed');
            expect(sOpen.get('m-hang').metadata.error).toEqual({code: 'ETIMEOUT', message: 'Timeout'});
            expect(sOpen.get('m-hang').parts[0].status).toBe('failed');
        } finally {
            rOpen.destroy();
            sOpen.destroy();
        }
    });

    test('2,000+ randomized multi-batch-size parity test across batch sizes [1, 2, 3, 4, 10, all]', () => {
        const mulberry32 = (seed) => {
            let a = seed >>> 0;
            return () => {
                a |= 0;
                a = a + 0x6D2B79F5 | 0;
                let t = Math.imul(a ^ a >>> 15, 1 | a);
                t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
                return ((t ^ t >>> 14) >>> 0) / 4294967296;
            };
        };

        const rand       = mulberry32(25197),
              batchSizes = [1, 2, 3, 4, 10],
              scenarios  = 2000,
              localStore = Neo.create(MessagesStore);

        try {
            for (let s = 0; s < scenarios; s++) {
                const events = [];
                let   ts     = 1770001000000 + s * 10000;
                const nextTs = () => (ts += 10);

                const preSeed = rand() < 0.25;
                const variant = s % 5;

                events.push({type: 'RUN_STARTED', runId: `run-${s}`, timestamp: nextTs(), metadata: {runOnly: s}});

                if (variant === 0) {
                    // Overlapping reasoning + text across adoptMessageId
                    events.push(
                        {type: 'REASONING_START', messageId: `r-${s}`, timestamp: nextTs()},
                        {type: 'REASONING_MESSAGE_START', messageId: `r-${s}`, timestamp: nextTs()},
                        {type: 'REASONING_MESSAGE_CONTENT', messageId: `r-${s}`, delta: 'A '},
                        {type: 'TEXT_MESSAGE_START', messageId: `m-${s}`, role: 'assistant', timestamp: nextTs(), metadata: {v: s}},
                        {type: 'TEXT_MESSAGE_CONTENT', messageId: `m-${s}`, delta: 'Ans'},
                        {type: 'REASONING_MESSAGE_CONTENT', messageId: `r-${s}`, delta: 'B'},
                        {type: 'REASONING_MESSAGE_END', messageId: `r-${s}`, timestamp: nextTs()},
                        {type: 'REASONING_END', messageId: `r-${s}`, timestamp: nextTs()},
                        {type: 'TEXT_MESSAGE_END', messageId: `m-${s}`, timestamp: nextTs()},
                        {type: 'RUN_FINISHED', runId: `run-${s}`, timestamp: nextTs()}
                    );
                } else if (variant === 1) {
                    // Chunk continuations without IDs (reasoning + text + toolCall)
                    events.push(
                        {type: 'REASONING_MESSAGE_CHUNK', messageId: `rc-${s}`, delta: 'T1 ', timestamp: nextTs()},
                        {type: 'REASONING_MESSAGE_CHUNK', delta: 'T2'},
                        {type: 'TEXT_MESSAGE_CHUNK', messageId: `mc-${s}`, delta: 'H1 ', timestamp: nextTs()},
                        {type: 'TEXT_MESSAGE_CHUNK', delta: 'H2'},
                        {type: 'TOOL_CALL_CHUNK', toolCallId: `tc-${s}-1`, toolCallName: 'fn1', delta: '{"k":', timestamp: nextTs(), metadata: {a: 1}},
                        {type: 'TOOL_CALL_CHUNK', delta: `${s}}`, metadata: {b: 2}}
                    );
                    if (rand() < 0.5) {
                        events.push(
                            {type: 'TOOL_CALL_CHUNK', toolCallId: `tc-${s}-2`, toolCallName: 'fn2', delta: '{"ok":true}', timestamp: nextTs()},
                            {type: 'TOOL_CALL_RESULT', toolCallId: `tc-${s}-2`, content: 'ok', timestamp: nextTs()}
                        );
                    }
                    events.push({type: 'RUN_FINISHED', runId: `run-${s}`, timestamp: nextTs()});
                } else if (variant === 2) {
                    // Non-destructive snapshot mid-run followed by RUN_FINISHED interrupt
                    events.push(
                        {type: 'REASONING_START', messageId: `rs-${s}`, timestamp: nextTs()},
                        {type: 'REASONING_MESSAGE_CONTENT', messageId: `rs-${s}`, delta: 'plan'},
                        {type: 'REASONING_END', messageId: `rs-${s}`, timestamp: nextTs()},
                        {type: 'TEXT_MESSAGE_START', messageId: `ms-${s}`, role: 'assistant', timestamp: nextTs(), metadata: {tokens: s}},
                        {type: 'TEXT_MESSAGE_CONTENT', messageId: `ms-${s}`, delta: 'Body'},
                        {type: 'TEXT_MESSAGE_END', messageId: `ms-${s}`, timestamp: nextTs()},
                        {type: 'MESSAGES_SNAPSHOT', messages: [{id: `ms-${s}`, role: 'assistant', content: 'Body'}]},
                        {
                            type     : 'RUN_FINISHED',
                            runId    : `run-${s}`,
                            timestamp: nextTs(),
                            outcome  : {type: 'interrupt', interrupts: [{id: `int-${s}`, reason: 'confirm', message: 'Go?'}]}
                        }
                    );
                } else if (variant === 3) {
                    // Completed message + finished/open toolCall + optional open message before RUN_ERROR
                    const leaveToolOpen = rand() < 0.5,
                          openSecondMsg = rand() < 0.5;

                    events.push(
                        {type: 'TEXT_MESSAGE_START', messageId: `me1-${s}`, role: 'assistant', timestamp: nextTs()},
                        {type: 'TEXT_MESSAGE_CONTENT', messageId: `me1-${s}`, delta: 'First'},
                        {type: 'TEXT_MESSAGE_END', messageId: `me1-${s}`, timestamp: nextTs()},
                        {type: 'TOOL_CALL_START', toolCallId: `tce-${s}`, toolCallName: 'work', parentMessageId: `me1-${s}`, timestamp: nextTs()},
                        {type: 'TOOL_CALL_ARGS', toolCallId: `tce-${s}`, delta: '{"x":1}'},
                        {type: 'TOOL_CALL_END', toolCallId: `tce-${s}`, timestamp: nextTs()}
                    );
                    if (!leaveToolOpen) {
                        events.push({type: 'TOOL_CALL_RESULT', toolCallId: `tce-${s}`, content: 'done', timestamp: nextTs()});
                    }
                    if (openSecondMsg) {
                        events.push(
                            {type: 'TEXT_MESSAGE_START', messageId: `me2-${s}`, role: 'assistant', timestamp: nextTs()},
                            {type: 'TEXT_MESSAGE_CONTENT', messageId: `me2-${s}`, delta: 'Partial'}
                        );
                    }
                    events.push({type: 'RUN_ERROR', message: 'err', code: 'E', timestamp: nextTs()});
                } else {
                    // Synthetic IDs + optional hooks + multimodal snapshot
                    events.push(
                        {type: 'STEP_STARTED', stepName: 's1'},
                        {type: 'RAW', event: {idx: s}},
                        {type: 'REASONING_ENCRYPTED_VALUE', encryptedValue: 'enc'},
                        {type: 'TEXT_MESSAGE_CONTENT', delta: `syn-${s}`, timestamp: nextTs()},
                        {type: 'STEP_FINISHED', stepName: 's1'},
                        {type: 'RUN_FINISHED', runId: `run-${s}`, timestamp: nextTs()}
                    );
                }

                const runBatch = (batchSize) => {
                    localStore.clear();
                    const localReducer = Neo.create(EventReducer, {store: localStore});

                    if (preSeed) {
                        localStore.add([
                            {id: 'msg-1', role: 'user', parts: [{id: 'msg-1', type: 'text', text: 'seed-1'}]},
                            {id: 'msg-2', role: 'assistant', parts: [{id: 'msg-2', type: 'text', text: 'seed-2'}]}
                        ]);
                    }

                    for (let i = 0; i < events.length; i += batchSize) {
                        localReducer.apply(events.slice(i, i + batchSize));
                    }

                    const out = snapshotStore(localStore);
                    localReducer.destroy();
                    return out;
                };

                const baseline = runBatch(events.length);

                for (const size of batchSizes) {
                    expect(runBatch(size)).toEqual(baseline);
                }
            }
        } finally {
            localStore.destroy();
        }
    });

    test('tool call leaves endedAt null after TOOL_CALL_END and stamps endedAt on RUN_ERROR or TOOL_CALL_RESULT', () => {
        const t0 = 1770003000000;

        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-dur-err', timestamp: t0},
            {type: 'TOOL_CALL_START', toolCallId: 'tc-err', toolCallName: 'slow_op', parentMessageId: 'm-dur-err', timestamp: t0},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-err', delta: '{"timeout":30}'},
            {type: 'TOOL_CALL_END', toolCallId: 'tc-err', timestamp: t0 + 914}
        ]);

        const recErr = store.get('m-dur-err');
        expect(recErr.parts[0].status).toBe('running');
        expect(recErr.parts[0].endedAt).toBeNull();

        reducer.apply([
            {type: 'RUN_ERROR', code: 'EFAIL', message: 'Tool timed out', timestamp: t0 + 13000}
        ]);

        expect(recErr.parts[0].status).toBe('failed');
        expect(recErr.parts[0].endedAt).toBe(new Date(t0 + 13000).toISOString());
        expect(Date.parse(recErr.parts[0].endedAt) - Date.parse(recErr.parts[0].startedAt)).toBe(13000);

        // Completed tool call stamps endedAt on TOOL_CALL_RESULT
        reducer.apply([
            {type: 'RUN_STARTED', runId: 'run-dur-ok', timestamp: t0},
            {type: 'TOOL_CALL_START', toolCallId: 'tc-ok', toolCallName: 'fast_op', parentMessageId: 'm-dur-ok', timestamp: t0},
            {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-ok', delta: '{}'},
            {type: 'TOOL_CALL_END', toolCallId: 'tc-ok', timestamp: t0 + 914}
        ]);

        const recOk = store.get('m-dur-ok');
        expect(recOk.parts[0].endedAt).toBeNull();

        reducer.apply([
            {type: 'TOOL_CALL_RESULT', toolCallId: 'tc-ok', content: 'ok', timestamp: t0 + 13000},
            {type: 'RUN_FINISHED', runId: 'run-dur-ok', timestamp: t0 + 13050}
        ]);

        expect(recOk.parts[0].status).toBe('done');
        expect(recOk.parts[0].endedAt).toBe(new Date(t0 + 13000).toISOString());
        expect(Date.parse(recOk.parts[0].endedAt) - Date.parse(recOk.parts[0].startedAt)).toBe(13000)
    });
});
