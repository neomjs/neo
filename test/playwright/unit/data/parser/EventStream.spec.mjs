import {setup} from '../../../setup.mjs';

const appName = 'EventStreamParserTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}    from '@playwright/test';
import Neo               from '../../../../../src/Neo.mjs';
import * as core         from '../../../../../src/core/_export.mjs';
import Connection        from '../../../../../src/data/connection/Base.mjs';
import EventStreamParser from '../../../../../src/data/parser/EventStream.mjs';
import Interceptor       from '../../../../../src/data/interceptor/Base.mjs';
import ParserBase        from '../../../../../src/data/parser/Base.mjs';
import Pipeline          from '../../../../../src/data/Pipeline.mjs';
import StreamParser      from '../../../../../src/data/parser/Stream.mjs';
import '../../../../../src/manager/Instance.mjs';

const encoder = new TextEncoder();

let recordedBatches = [];

/**
 * Creates a ReadableStream from an array of Uint8Array or string chunks.
 * @param {Array<Uint8Array|String>} chunks
 * @returns {ReadableStream}
 */
function streamFromChunks(chunks) {
    return new ReadableStream({
        start(controller) {
            for (const chunk of chunks) {
                controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk)
            }
            controller.close()
        }
    })
}

/** @summary Subclass overriding `processLine` without duplicating `read()`. */
class PrefixEventStream extends EventStreamParser {
    static config = {
        className: 'Test.Unit.Data.Parser.PrefixEventStream'
    }

    /**
     * @summary Prefixes every `data:` payload before delegating to `super.processLine()`.
     * @param {String} line
     * @param {Array}  chunk
     */
    processLine(line, chunk) {
        if (line.startsWith('data: ')) {
            line = 'data: [custom] ' + line.slice(6)
        }
        super.processLine(line, chunk)
    }
}
PrefixEventStream = Neo.setupClass(PrefixEventStream);

/** @summary Subclass overriding `parseJson` without duplicating `read()`. */
class TaggedJsonEventStream extends EventStreamParser {
    static config = {
        className: 'Test.Unit.Data.Parser.TaggedJsonEventStream',
        json     : true
    }

    /**
     * @summary Tags each decoded JSON object via `super.parseJson()`.
     * @param {String} text
     * @returns {*}
     */
    parseJson(text) {
        return {...super.parseJson(text), tagged: true}
    }
}
TaggedJsonEventStream = Neo.setupClass(TaggedJsonEventStream);

/** @summary Post-parse interceptor verifying per-batch SSE interception in Pipeline. */
class BatchRecorderInterceptor extends Interceptor {
    static config = {
        className: 'Test.Unit.Data.Parser.BatchRecorderInterceptor'
    }

    /**
     * @summary Records and tags every intercepted batch.
     * @param {*}      value
     * @param {Object} context
     * @returns {Promise<*>}
     */
    async postParse(value, context) {
        recordedBatches.push(value.map(item => ({...item})));
        return value.map(item => ({...item, intercepted: true}))
    }
}
BatchRecorderInterceptor = Neo.setupClass(BatchRecorderInterceptor);

/**
 * @summary Tests for Neo.data.parser.EventStream and Pipeline streaming parser contract.
 */
test.describe('Neo.data.parser.EventStream', () => {
    let parser;

    test.beforeEach(() => {
        parser = Neo.create(EventStreamParser)
    });

    test.afterEach(() => {
        if (parser && !parser.isDestroyed) {
            parser.destroy()
        }
    });

    test('AC-1: parses line endings, BOM, comments, fields, spaces, id, retry, and blueprint:false configs', async () => {
        const bom     = new Uint8Array([0xEF, 0xBB, 0xBF]),
              payload = [
                  ': leading comment\r\n',
                  'event: custom\r',
                  'id: evt-1\n',
                  'retry: 2500\r\n',
                  'unknownField: ignored\n',
                  'data: line 1\r\n',
                  'data:  two leading spaces\r',
                  'data:\ttab preserved\n',
                  'data\n',
                  '\r\n',
                  // Blank line with event type but no data resets event type and dispatches nothing
                  'event: orphan\n',
                  '\n',
                  // Second event inherits lastEventId and defaults to event: 'message'
                  'id: bad\0id\n',
                  'retry: -10\n',
                  'retry: 100ms\n',
                  'retry: 1.5\n',
                  'retry: 100 \n',
                  'retry\n',
                  'data: after invalid id and retry\n',
                  '\n',
                  // Field without colon resets id to empty string; retry: 0 is valid ASCII digits
                  'id\n',
                  'retry: 0\n',
                  'data:\n',
                  '\n'
              ].join(''),
              bodyBytes = encoder.encode(payload),
              fullBytes = new Uint8Array(bom.length + bodyBytes.length);

        fullBytes.set(bom, 0);
        fullBytes.set(bodyBytes, bom.length);

        const events = [];
        parser.on('data', batch => events.push(...batch));

        const result = await parser.read({stream: streamFromChunks([fullBytes]), total: fullBytes.length});

        expect(result).toEqual({success: true, count: 3});
        expect(events).toEqual([{
            event: 'custom',
            data : 'line 1\n two leading spaces\n\ttab preserved\n',
            id   : 'evt-1'
        }, {
            event: 'message',
            data : 'after invalid id and retry',
            id   : 'evt-1'
        }, {
            event: 'message',
            data : '',
            id   : ''
        }]);

        expect(parser.lastEventId).toBe('');
        expect(parser.retry).toBe(0);

        // Verify non-reactive configs and blueprint: false exclusion
        const proto = EventStreamParser.prototype;
        expect(Object.getOwnPropertyDescriptor(proto, 'lastEventId')?.get).toBeUndefined();
        expect(Object.getOwnPropertyDescriptor(proto, 'retry')?.get).toBeUndefined();
        expect(Object.getOwnPropertyDescriptor(proto, 'json')?.get).toBeUndefined();

        parser.lastEventId = 'persisted-id';
        parser.retry       = 5000;
        const blueprint = parser.toConfig();
        expect('lastEventId' in blueprint).toBe(false);
        expect('retry' in blueprint).toBe(false);

        // Only ONE leading BOM is stripped; a second BOM becomes part of the field name and is ignored
        const doubleBom     = new Uint8Array([0xEF, 0xBB, 0xBF, 0xEF, 0xBB, 0xBF]),
              secondPayload = encoder.encode('data: ignored-due-to-bom\n\ndata: kept\n\n'),
              combined      = new Uint8Array(doubleBom.length + secondPayload.length);
        combined.set(doubleBom, 0);
        combined.set(secondPayload, doubleBom.length);

        const bomEvents = [];
        const p2        = Neo.create(EventStreamParser);
        p2.on('data', batch => bomEvents.push(...batch));
        await p2.read({stream: streamFromChunks([combined]), total: combined.length});
        expect(bomEvents).toEqual([{event: 'message', data: 'kept', id: ''}]);
        p2.destroy()
    });

    test('AC-2: exhaustive every-single-byte cut and 1-byte-at-a-time streaming yield identical events', async () => {
        const bom  = new Uint8Array([0xEF, 0xBB, 0xBF]),
              text = [
                  ': comment with 🚀 and äöüß\r\n',
                  'event: greeting\r\n',
                  'id: u-1\r',
                  'retry: 1500\n',
                  'data: Hallo äöüß 🚀\r\n',
                  'data: zweite Zeile\r',
                  '\r\n',
                  'data: third\n',
                  '\n',
                  'data: cr-only\r',
                  '\r'
              ].join(''),
              encoded = encoder.encode(text),
              bytes   = new Uint8Array(bom.length + encoded.length);

        bytes.set(bom, 0);
        bytes.set(encoded, bom.length);

        const expected = [{
            event: 'greeting',
            data : 'Hallo äöüß 🚀\nzweite Zeile',
            id   : 'u-1'
        }, {
            event: 'message',
            data : 'third',
            id   : 'u-1'
        }, {
            event: 'message',
            data : 'cr-only',
            id   : 'u-1'
        }];

        // Test every possible 2-chunk byte split position (0..bytes.length)
        for (let cut = 0; cut <= bytes.length; cut++) {
            const p      = Neo.create(EventStreamParser),
                  events = [],
                  chunks = [bytes.slice(0, cut), bytes.slice(cut)];

            p.on('data', batch => events.push(...batch));
            const res = await p.read({stream: streamFromChunks(chunks), total: bytes.length});

            expect(res, `cut=${cut}`).toEqual({success: true, count: expected.length});
            expect(events, `cut=${cut}`).toEqual(expected);
            expect(p.lastEventId, `cut=${cut}`).toBe('u-1');
            expect(p.retry, `cut=${cut}`).toBe(1500);
            p.destroy()
        }

        // Test 1-byte-at-a-time streaming across the entire payload
        const byteChunks = [];
        for (let i = 0; i < bytes.length; i++) {
            byteChunks.push(bytes.slice(i, i + 1))
        }

        const byteEvents = [];
        parser.on('data', batch => byteEvents.push(...batch));
        const byteRes = await parser.read({stream: streamFromChunks(byteChunks), total: bytes.length});

        expect(byteRes).toEqual({success: true, count: expected.length});
        expect(byteEvents).toEqual(expected);
        expect(parser.lastEventId).toBe('u-1');
        expect(parser.retry).toBe(1500)
    });

    test('AC-3: emits complete events in the same turn without timers and batches same-chunk events', async () => {
        parser.timeout = () => {
            throw new Error('EventStream must not schedule timeout delays')
        };

        let controller;
        const stream = new ReadableStream({
            start(c) {controller = c}
        });

        const batches  = [],
              progress = [];
        parser.on('data', batch => batches.push(batch));
        parser.on('progress', info => progress.push(info));

        const readPromise = parser.read({stream});

        // Two complete events in one network chunk arrive together in ONE batch before any timer fires
        let timerFired = false;
        setTimeout(() => {timerFired = true}, 0);

        controller.enqueue(encoder.encode('data: first\n\nevent: second\ndata: two\n\n'));

        // Yield microtasks only (no setTimeout)
        await Promise.resolve();
        await Promise.resolve();

        expect(timerFired).toBe(false);
        expect(batches).toEqual([[
            {event: 'message', data: 'first', id: ''},
            {event: 'second',  data: 'two',   id: ''}
        ]]);

        // Second chunk arrives with a third event
        controller.enqueue(encoder.encode('data: third\n\n'));
        controller.close();

        const res = await readPromise;
        expect(res).toEqual({success: true, count: 3});
        expect(batches.length).toBe(2);
        expect(batches[1]).toEqual([{event: 'message', data: 'third', id: ''}]);
        expect(progress.length).toBe(2);
        expect(progress[0].total).toBe(0);
        expect(progress[1].loaded).toBeGreaterThan(progress[0].loaded)
    });

    test('AC-4: drops incomplete events at EOF without a closing blank line', async () => {
        const events = [];
        parser.on('data', batch => events.push(...batch));

        // First event closed with blank line; second event has newline but NO blank line; third has no newline
        const res1 = await parser.read({
            stream: streamFromChunks(['data: complete\n\ndata: incomplete-with-lf\n']),
            total : 0
        });
        expect(res1).toEqual({success: true, count: 1});
        expect(events).toEqual([{event: 'message', data: 'complete', id: ''}]);

        const events2 = [];
        const p2      = Neo.create(EventStreamParser);
        p2.on('data', batch => events2.push(...batch));
        const res2 = await p2.read({
            stream: streamFromChunks(['data: incomplete-no-lf']),
            total : 0
        });
        expect(res2).toEqual({success: true, count: 0});
        expect(events2).toEqual([]);
        p2.destroy()
    });

    test('WHATWG lastEventId buffer commits only on blank-line boundary (EOF, abort, and data-less id)', async () => {
        // 1. Stream ends at EOF before the closing blank line of event 2: lastEventId stays at '1'
        const eofEvents = [];
        parser.on('data', batch => eofEvents.push(...batch));
        const eofRes = await parser.read({
            stream: streamFromChunks(['id: 1\ndata: a\n\nid: 2\ndata: b\n']),
            total : 0
        });
        expect(eofRes).toEqual({success: true, count: 1});
        expect(eofEvents).toEqual([{event: 'message', data: 'a', id: '1'}]);
        expect(parser.lastEventId).toBe('1');

        // Subsequent read on the same parser resets the id buffer back to '1' (no leakage from incomplete '2')
        const nextEvents = [];
        const pReconnect = parser;
        const onNext     = batch => nextEvents.push(...batch);
        pReconnect.on('data', onNext);
        const nextRes = await pReconnect.read({
            stream: streamFromChunks(['data: resumed\n\n']),
            total : 0
        });
        pReconnect.un('data', onNext);
        expect(nextRes).toEqual({success: true, count: 1});
        expect(nextEvents).toEqual([{event: 'message', data: 'resumed', id: '1'}]);
        expect(pReconnect.lastEventId).toBe('1');

        // 2. Stream aborts after id: 2 / data: b before the closing blank line: lastEventId stays at '1'
        let   step     = 0;
        const abortErr = Object.assign(new Error('aborted'), {name: 'AbortError'}),
              abortEvents = [],
              pAbort      = Neo.create(EventStreamParser),
              abortStream = {
                  getReader: () => ({
                      read: async () => {
                          step++;
                          if (step === 1) {
                              return {value: encoder.encode('id: 1\ndata: a\n\nid: 2\ndata: b\n'), done: false}
                          }
                          throw abortErr
                      },
                      cancel: async () => {}
                  })
              };
        pAbort.on('data', batch => abortEvents.push(...batch));
        const abortRes = await pAbort.read({stream: abortStream, total: 0});
        expect(abortRes).toEqual({success: true, count: 1, aborted: true});
        expect(abortEvents).toEqual([{event: 'message', data: 'a', id: '1'}]);
        expect(pAbort.lastEventId).toBe('1');
        pAbort.destroy();

        // 3. Data-less event with id: 7 and a blank line commits lastEventId without dispatching an event
        const idOnlyEvents = [],
              pIdOnly      = Neo.create(EventStreamParser);
        pIdOnly.on('data', batch => idOnlyEvents.push(...batch));
        const idOnlyRes = await pIdOnly.read({
            stream: streamFromChunks(['id: 7\n\n']),
            total : 0
        });
        expect(idOnlyRes).toEqual({success: true, count: 0});
        expect(idOnlyEvents).toEqual([]);
        expect(pIdOnly.lastEventId).toBe('7');
        pIdOnly.destroy()
    });

    test('AC-5: json:true parses JSON, omits [DONE], warns once on invalid JSON and continues', async () => {
        const jsonParser = Neo.create(EventStreamParser, {json: true}),
              events     = [],
              warnings   = [],
              origWarn   = console.warn;

        console.warn = (...args) => warnings.push(args);

        try {
            jsonParser.on('data', batch => events.push(...batch));

            const payload = [
                'data: {"token":"Hello"}\n\n',
                'data: {not-valid-json}\n\n',
                'data: {"token":" world"}\n\n',
                'data: [DONE]\n\n'
            ].join('');

            const res = await jsonParser.read({
                stream: streamFromChunks([payload]),
                total : payload.length
            });

            expect(res).toEqual({success: true, count: 2});
            expect(events).toEqual([
                {event: 'message', data: {token: 'Hello'},  id: ''},
                {event: 'message', data: {token: ' world'}, id: ''}
            ]);
            expect(warnings.length).toBe(1);

            // A standalone [DONE] chunk must not fire a data event or increment count
            const doneBatches = [];
            const pDone       = Neo.create(EventStreamParser, {json: true});
            pDone.on('data', batch => doneBatches.push(batch));
            const doneRes = await pDone.read({
                stream: streamFromChunks(['data: [DONE]\n\n']),
                total : 0
            });
            expect(doneRes).toEqual({success: true, count: 0});
            expect(doneBatches).toEqual([]);
            pDone.destroy();

            // json: false keeps [DONE] as plain string
            const plainEvents = [];
            parser.on('data', batch => plainEvents.push(...batch));
            const plainRes = await parser.read({
                stream: streamFromChunks(['data: [DONE]\n\n']),
                total : 0
            });
            expect(plainRes).toEqual({success: true, count: 1});
            expect(plainEvents).toEqual([{event: 'message', data: '[DONE]', id: ''}]);

            // json config is captured when read() starts
            let ctrl;
            const liveStream = new ReadableStream({start(c) {ctrl = c}});
            const snapEvents = [];
            const pSnap      = Neo.create(EventStreamParser, {json: true});
            pSnap.on('data', batch => snapEvents.push(...batch));
            const snapPromise = pSnap.read({stream: liveStream, total: 0});
            pSnap.json = false; // mutated mid-read; active read keeps json=true
            ctrl.enqueue(encoder.encode('data: {"ok":true}\n\n'));
            ctrl.close();
            await snapPromise;
            expect(snapEvents).toEqual([{event: 'message', data: {ok: true}, id: ''}]);
            pSnap.destroy()
        } finally {
            console.warn = origWarn;
            jsonParser.destroy()
        }
    });

    test('AC-6: handles pre-aborted, mid-stream AbortError, and reader/transformChunk failures', async () => {
        // Pre-aborted
        const preEvents = [];
        parser.on('data', batch => preEvents.push(...batch));
        expect(await parser.read({aborted: true})).toEqual({success: true, count: 0, aborted: true});
        expect(preEvents).toEqual([]);

        // Mid-stream AbortError returns partial count and cancels reader
        let   readStep       = 0;
        const abortCancelled = [],
              abortErr       = Object.assign(new Error('stream aborted'), {name: 'AbortError'}),
              abortStream    = {
                  getReader: () => ({
                      read: async () => {
                          readStep++;
                          if (readStep === 1) {
                              return {value: encoder.encode('data: one\n\ndata: two\n\n'), done: false}
                          }
                          throw abortErr
                      },
                      cancel: async reason => {abortCancelled.push(reason)}
                  })
              };

        const midEvents = [];
        const pMid      = Neo.create(EventStreamParser);
        pMid.on('data', batch => midEvents.push(...batch));
        const midRes = await pMid.read({stream: abortStream, total: 0});
        expect(midRes).toEqual({success: true, count: 2, aborted: true});
        expect(midEvents.length).toBe(2);
        expect(abortCancelled).toEqual([abortErr]);
        pMid.destroy();

        // Reader failure preserves original error even if cancel() rejects
        const readFailure   = new Error('read refused'),
              readCancelled = [],
              failStream    = {
                  getReader: () => ({
                      read  : async () => {throw readFailure},
                      cancel: async reason => {readCancelled.push(reason); throw new Error('cancel refused')}
                  })
              };
        await expect(parser.read({stream: failStream, total: 0})).rejects.toBe(readFailure);
        expect(readCancelled).toEqual([readFailure]);

        // transformChunk Error and null refusal both cancel the reader and preserve original failure
        for (const failure of [new Error('chunk refused'), null]) {
            const cancelled = [],
                  stream    = new ReadableStream({
                      start(controller) {controller.enqueue(encoder.encode('data: a\n\n'))},
                      cancel(reason) {cancelled.push(reason); throw new Error('cancel also refused')}
                  });

            const pFail = Neo.create(EventStreamParser);
            await expect(
                pFail.read({stream, total: 0}, {transformChunk: () => {throw failure}})
            ).rejects.toBe(failure);
            expect(cancelled).toEqual([failure]);
            pFail.destroy()
        }
    });

    test('AC-7: Pipeline skips read cache, runs postParse per batch, and exposes isStreamParser flags', async () => {
        const baseParser   = Neo.create(ParserBase),
              streamParser = Neo.create(StreamParser);

        expect(baseParser.isStreamParser).toBe(false);
        expect(streamParser.isStreamParser).toBe(true);
        expect(parser.isStreamParser).toBe(true);
        baseParser.destroy();
        streamParser.destroy();

        recordedBatches = [];

        const pipeline = Neo.create(Pipeline, {
                  cache       : true,
                  interceptors: [{module: BatchRecorderInterceptor}]
              }),
              connection  = Neo.create(Connection),
              sseParser   = Neo.create(EventStreamParser);

        await Promise.all([pipeline.ready(), connection.ready(), sseParser.ready()]);

        let readCount = 0;
        connection.read = async () => {
            readCount++;
            return {
                stream: streamFromChunks([
                    `data: read-${readCount}-a\n\n`,
                    `data: read-${readCount}-b\n\n`
                ]),
                total: 0
            }
        };

        pipeline.set({connection, parser: sseParser});

        const emitted = [];
        pipeline.on('data', batch => emitted.push(batch));

        // First read
        const first = await pipeline.read({channel: 'updates'});
        expect(first).toEqual({success: true, count: 2});

        // Second read with identical params must NOT be served from cache
        const second = await pipeline.read({channel: 'updates'});
        expect(second).toEqual({success: true, count: 2});
        expect(readCount).toBe(2);

        // postParse ran per emitted batch in arrival order (4 batches total, never on {success, count})
        expect(recordedBatches).toEqual([
            [{event: 'message', data: 'read-1-a', id: ''}],
            [{event: 'message', data: 'read-1-b', id: ''}],
            [{event: 'message', data: 'read-2-a', id: ''}],
            [{event: 'message', data: 'read-2-b', id: ''}]
        ]);

        // Pipeline 'data' events received the postParse-transformed batches
        expect(emitted).toEqual([
            [{event: 'message', data: 'read-1-a', id: '', intercepted: true}],
            [{event: 'message', data: 'read-1-b', id: '', intercepted: true}],
            [{event: 'message', data: 'read-2-a', id: '', intercepted: true}],
            [{event: 'message', data: 'read-2-b', id: '', intercepted: true}]
        ]);

        pipeline.destroy()
    });

    test('subclass hooks processLine() and parseJson() customize parsing without duplicating read()', async () => {
        const prefixParser = Neo.create(PrefixEventStream),
              prefixEvents = [];

        prefixParser.on('data', batch => prefixEvents.push(...batch));
        const r1 = await prefixParser.read({
            stream: streamFromChunks(['data: hello\n\n']),
            total : 0
        });
        expect(r1).toEqual({success: true, count: 1});
        expect(prefixEvents).toEqual([{event: 'message', data: '[custom] hello', id: ''}]);
        prefixParser.destroy();

        const taggedParser = Neo.create(TaggedJsonEventStream),
              taggedEvents = [];

        taggedParser.on('data', batch => taggedEvents.push(...batch));
        const r2 = await taggedParser.read({
            stream: streamFromChunks(['data: {"id":7}\n\n']),
            total : 0
        });
        expect(r2).toEqual({success: true, count: 1});
        expect(taggedEvents).toEqual([{event: 'message', data: {id: 7, tagged: true}, id: ''}]);
        taggedParser.destroy()
    });
});
