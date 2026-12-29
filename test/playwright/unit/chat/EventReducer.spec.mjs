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
            finishReason: 'interrupt',
            model       : 'demo-agent',
            tokens      : {completion: 48, prompt: 120, total: 168}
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
        expect(rec.parts[0].endedAt).toBe(new Date(1770000005000).toISOString());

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
                    type      : 'RUN_FINISHED',
                    runId     : 'run-chunks',
                    interrupts: [
                        {id: 'int-a', reason: 'confirm', message: 'First?', toolCallId: 'tc-wait'},
                        {id: 'int-b', reason: 'confirm', message: 'Second?', expiresAt: 1770000100000}
                    ]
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
});
