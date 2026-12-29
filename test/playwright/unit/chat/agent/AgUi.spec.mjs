import {setup} from '../../../setup.mjs';

const appName = 'ChatAgUiTest';

setup({
    appConfig: {
        name: appName
    }
});

import fs              from 'node:fs';
import http            from 'node:http';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../src/Neo.mjs';
import * as core       from '../../../../../src/core/_export.mjs';
import AgUi            from '../../../../../src/chat/agent/AgUi.mjs';
import InterceptorBase from '../../../../../src/data/interceptor/Base.mjs';
import Session         from '../../../../../src/chat/Session.mjs';

const __filename      = fileURLToPath(import.meta.url),
      __dirname       = path.dirname(__filename),
      recordedRunPath = path.join(__dirname, '..', 'fixtures', 'recorded-run.jsonl');

/**
 * @summary Test interceptor attaching a bearer header to outgoing AG-UI pipeline requests.
 * @class Test.Unit.Chat.AgUi.AuthInterceptor
 * @extends Neo.data.interceptor.Base
 */
class AuthInterceptor extends InterceptorBase {
    static config = {
        className: 'Test.Unit.Chat.AgUi.AuthInterceptor'
    }

    /**
     * @summary Adds an `Authorization` header to outgoing stream requests.
     * @param {Object} params Outgoing pipeline request params
     * @returns {Object} Updated request params
     */
    request(params) {
        return {
            ...params,
            headers: {
                ...(params.headers || {}),
                Authorization: 'Bearer ag-ui-session-token'
            }
        }
    }
}

Neo.setupClass(AuthInterceptor);

/**
 * @summary Subclass exercising `getRequestBody` override to customize `protocolVersion`.
 * @class Test.Unit.Chat.AgUi.VersionedAgUi
 * @extends Neo.chat.agent.AgUi
 */
class VersionedAgUi extends AgUi {
    static config = {
        className: 'Test.Unit.Chat.AgUi.VersionedAgUi'
    }

    /**
     * @summary Overrides `protocolVersion` in every outgoing `RunAgentInput` payload.
     * @param {Object} input AG-UI `RunAgentInput` payload
     * @returns {Object} Customized `RunAgentInput` body
     */
    getRequestBody(input) {
        return {
            ...super.getRequestBody(input),
            protocolVersion: '2.0'
        }
    }
}

Neo.setupClass(VersionedAgUi);

/**
 * Starts a local HTTP server on an ephemeral loopback port and returns its URL and close helper.
 * @param {Function} handler Node HTTP `(req, res)` request listener
 * @returns {Promise<{close: Function, url: String}>}
 */
async function startServer(handler) {
    const server = http.createServer(handler);

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

    const {port} = server.address();

    return {
        close: () => new Promise(resolve => server.close(resolve)),
        url  : `http://127.0.0.1:${port}/ag-ui`
    }
}

/**
 * Reads the full UTF-8 request body from a Node HTTP IncomingMessage.
 * @param {http.IncomingMessage} req
 * @returns {Promise<String>}
 */
function readBody(req) {
    return new Promise((resolve, reject) => {
        let chunks = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject)
    })
}

/**
 * Formats AG-UI event objects as SSE `data:` frames.
 * @param {Object[]} events
 * @returns {String}
 */
function toSse(events) {
    return events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
}

/**
 * Deterministic PRNG (Mulberry32) producing reproducible pseudo-random byte cut sizes.
 * @param {Number} seed
 * @returns {Function}
 */
function createPrng(seed) {
    let state = seed >>> 0;

    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/**
 * @summary Unit tests for Neo.chat.agent.AgUi.
 */
test.describe('Neo.chat.agent.AgUi', () => {
    let servers  = [],
        sessions = [];

    const trackServer = async handler => {
        const srv = await startServer(handler);
        servers.push(srv);
        return srv
    };

    const trackSession = session => {
        sessions.push(session);
        return session
    };

    test.afterEach(async () => {
        for (const session of sessions) {
            if (!session.isDestroyed) session.destroy()
        }
        sessions = [];

        for (const srv of servers) {
            await srv.close()
        }
        servers = []
    });

    test('replays recorded-run.jsonl as SSE identically across 1-event-per-chunk and deterministic random byte cuts (including mid-UTF-8 and split \\n\\n)', async () => {
        const fixtureLines  = fs.readFileSync(recordedRunPath, 'utf8').trim().split(/\r?\n/),
              fixtureEvents = fixtureLines.map(line => JSON.parse(line));

        // Append a multi-byte UTF-8 delta right before the second TEXT_MESSAGE_END to exercise mid-UTF-8 byte cuts
        const utf8Fixture = fixtureEvents.slice(),
              endIdx      = utf8Fixture.findIndex(e => e.type === 'TEXT_MESSAGE_END' && e.messageId === 'msg-2');
        utf8Fixture.splice(endIdx, 0, {
            delta    : ' Café 🚀 日本語.',
            messageId: 'msg-2',
            type     : 'TEXT_MESSAGE_CONTENT'
        });

        const rawBuffer = Buffer.from(toSse(utf8Fixture), 'utf8');

        const runWithMode = async mode => {
            const srv = await trackServer(async (req, res) => {
                await readBody(req);
                res.writeHead(200, {'Content-Type': 'text/event-stream'});

                if (mode === 'per-event') {
                    for (const event of utf8Fixture) {
                        res.write(`data: ${JSON.stringify(event)}\n\n`)
                    }
                    res.end();
                    return
                }

                // Deterministic random byte cuts (1..17 bytes) splitting UTF-8 code points, JSON strings, and \n\n frames
                const nextRand = createPrng(25199);
                let   offset   = 0;

                while (offset < rawBuffer.length) {
                    const size = 1 + Math.floor(nextRand() * 17);
                    res.write(rawBuffer.subarray(offset, offset + size));
                    offset += size;
                    await new Promise(resolve => setImmediate(resolve))
                }

                res.end()
            });

            const stateEvents = [],
                  agent       = Neo.create(AgUi, {url: srv.url}),
                  session     = trackSession(Neo.create(Session, {agent}));

            session.on('stateChange', data => stateEvents.push(data.event));

            try {
                await session.send('Check Berlin weather and prepare staging deploy');

                const userId   = session.store.getAt(0).id,
                      messages = session.store.items.map(rec => ({
                          id      : rec.id === userId ? '<user-id>' : rec.id,
                          metadata: rec.metadata,
                          parentId: rec.parentId === userId ? '<user-id>' : rec.parentId,
                          parts   : rec.parts.map(part => part.id === `${userId}-text` ? {...part, id: '<user-text-id>'} : part),
                          role    : rec.role,
                          status  : rec.status
                      }));

                return {
                    messages,
                    stateEvents,
                    status: session.status
                }
            } finally {
                agent.destroy()
            }
        };

        const perEvent   = await runWithMode('per-event'),
              randomCuts = await runWithMode('random-cuts');

        expect(randomCuts.messages).toEqual(perEvent.messages);
        expect(randomCuts.stateEvents).toEqual(perEvent.stateEvents);
        expect(randomCuts.status).toBe('waiting');
        expect(perEvent.status).toBe('waiting');
        expect(perEvent.messages).toHaveLength(3);
        expect(perEvent.messages[2].parts.find(p => p.type === 'text').text).toContain('Café 🚀 日本語.');
        expect(perEvent.stateEvents.map(e => e.type)).toEqual(['STATE_SNAPSHOT', 'STATE_DELTA'])
    });

    test('POSTs a valid RunAgentInput merging agent and per-run tools without duplicates, preserves optional fields, headers, and subclass getRequestBody override', async () => {
        const requests = [];

        const srv = await trackServer(async (req, res) => {
            requests.push({
                body   : JSON.parse(await readBody(req)),
                headers: req.headers,
                method : req.method
            });

            res.writeHead(200, {'Content-Type': 'text/event-stream'});
            res.end(toSse([
                {runId: 'run-ac2', threadId: 'thread-ac2', type: 'RUN_STARTED'},
                {runId: 'run-ac2', threadId: 'thread-ac2', type: 'RUN_FINISHED'}
            ]))
        });

        const baseAgent = Neo.create(AgUi, {
            headers: {'X-Client': 'neo-ag-ui'},
            tools  : [
                {description: 'Agent weather v1', name: 'get_weather', parameters: {type: 'object'}},
                {description: 'Agent time', name: 'get_time', parameters: {type: 'object'}}
            ],
            url: srv.url
        });

        try {
            await baseAgent.run({
                context        : [{description: 'tz', value: 'Europe/Berlin'}],
                forwardedProps : {traceId: 'trace-1'},
                messages       : [{content: 'Hello', id: 'u1', role: 'user'}],
                protocolVersion: '1.0',
                resume         : [{interruptId: 'int-1', payload: {approved: true}, status: 'resolved'}],
                runId          : 'run-ac2',
                state          : {step: 1},
                threadId       : 'thread-ac2',
                tools          : [
                    {description: 'Per-run weather v2', name: 'get_weather', parameters: {properties: {city: {type: 'string'}}, type: 'object'}},
                    {description: 'Per-run notes', name: 'read_notes', parameters: {type: 'object'}}
                ]
            });

            expect(requests).toHaveLength(1);
            expect(requests[0].method).toBe('POST');
            expect(requests[0].headers.accept).toBe('text/event-stream');
            expect(requests[0].headers['content-type']).toBe('application/json');
            expect(requests[0].headers['x-client']).toBe('neo-ag-ui');
            expect(requests[0].body).toEqual({
                context        : [{description: 'tz', value: 'Europe/Berlin'}],
                forwardedProps : {traceId: 'trace-1'},
                messages       : [{content: 'Hello', id: 'u1', role: 'user'}],
                protocolVersion: '1.0',
                resume         : [{interruptId: 'int-1', payload: {approved: true}, status: 'resolved'}],
                runId          : 'run-ac2',
                state          : {step: 1},
                threadId       : 'thread-ac2',
                tools          : [
                    {description: 'Per-run weather v2', name: 'get_weather', parameters: {properties: {city: {type: 'string'}}, type: 'object'}},
                    {description: 'Agent time', name: 'get_time', parameters: {type: 'object'}},
                    {description: 'Per-run notes', name: 'read_notes', parameters: {type: 'object'}}
                ]
            });

            // Caller-provided Accept and Content-Type headers are not clobbered
            const customHeaderAgent = Neo.create(AgUi, {
                headers: {
                    accept        : 'text/event-stream, application/json',
                    'Content-Type': 'application/vnd.ag-ui+json'
                },
                url: srv.url
            });

            try {
                await customHeaderAgent.run({messages: [], runId: 'r2', threadId: 't2'});
                expect(requests[1].headers.accept).toBe('text/event-stream, application/json');
                expect(requests[1].headers['content-type']).toBe('application/vnd.ag-ui+json')
            } finally {
                customHeaderAgent.destroy()
            }

            // Subclass override customizes protocolVersion while preserving base RunAgentInput fields
            const versioned = Neo.create(VersionedAgUi, {url: srv.url});

            try {
                await versioned.run({messages: [{content: 'Ping', id: 'u3', role: 'user'}], runId: 'r3', threadId: 't3'});
                expect(requests[2].body).toEqual({
                    context        : [],
                    forwardedProps : {},
                    messages       : [{content: 'Ping', id: 'u3', role: 'user'}],
                    protocolVersion: '2.0',
                    runId          : 'r3',
                    threadId       : 't3',
                    tools          : []
                })
            } finally {
                versioned.destroy()
            }
        } finally {
            baseAgent.destroy()
        }
    });

    test('defaults protocolVersion to 1.0 and forwards parentRunId, non-object forwardedProps, and unknown fields intact', async () => {
        const posted = [];

        const srv = await trackServer(async (req, res) => {
            const body = JSON.parse(await readBody(req));
            posted.push(body);

            res.writeHead(200, {'Content-Type': 'text/event-stream'});
            res.end(toSse([
                {runId: body.runId, threadId: body.threadId, type: 'RUN_STARTED'},
                {runId: body.runId, threadId: body.threadId, type: 'RUN_FINISHED'}
            ]))
        });

        const agent = Neo.create(AgUi, {url: srv.url});

        try {
            await agent.run({
                customExtension: {v: 2},
                forwardedProps : ['a', 'b'],
                messages       : [{content: 'Hi', id: 'u1', role: 'user'}],
                parentRunId    : 'parent-run-1',
                runId          : 'run-pass',
                threadId       : 'thread-pass'
            });

            expect(posted).toHaveLength(1);
            expect(posted[0]).toEqual({
                context        : [],
                customExtension: {v: 2},
                forwardedProps : ['a', 'b'],
                messages       : [{content: 'Hi', id: 'u1', role: 'user'}],
                parentRunId    : 'parent-run-1',
                protocolVersion: '1.0',
                runId          : 'run-pass',
                threadId       : 'thread-pass',
                tools          : []
            });

            // Null input safely produces defaults including protocolVersion: '1.0' and generated ids
            await agent.run(null);

            expect(posted).toHaveLength(2);
            expect(posted[1]).toMatchObject({
                context        : [],
                forwardedProps : {},
                messages       : [],
                protocolVersion: '1.0',
                tools          : []
            });
            expect(typeof posted[1].runId).toBe('string');
            expect(posted[1].runId.length).toBeGreaterThan(0);
            expect(typeof posted[1].threadId).toBe('string');
            expect(posted[1].threadId.length).toBeGreaterThan(0)
        } finally {
            agent.destroy()
        }
    });

    test('destroy() aborts in-flight streaming runs, closes the server connection, and resolves run() promptly', async () => {
        let serverHits     = 0,
            closedObserved = false,
            resolveServerClose,
            resolveFirstChunk;

        const serverClosed = new Promise(resolve => { resolveServerClose = resolve }),
              firstChunk   = new Promise(resolve => { resolveFirstChunk = resolve });

        const srv = await trackServer(async (req, res) => {
            serverHits++;
            await readBody(req);
            res.writeHead(200, {'Content-Type': 'text/event-stream'});
            res.write(toSse([
                {runId: 'r-destroy', threadId: 't-destroy', type: 'RUN_STARTED'},
                {messageId: 'm-destroy', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'Streaming...', messageId: 'm-destroy', type: 'TEXT_MESSAGE_CONTENT'}
            ]));

            const interval = setInterval(() => {
                if (!res.writableEnded) {
                    res.write(': keepalive\n\n')
                }
            }, 25);

            const onClose = () => {
                clearInterval(interval);
                closedObserved = true;
                resolveServerClose()
            };

            res.on('close', onClose);
            req.on('close', onClose)
        });

        const agent    = Neo.create(AgUi, {url: srv.url}),
              received = [];
        let destroyed          = false,
            eventsAfterDestroy = 0;

        const runPromise = agent.run(
            {messages: [{content: 'Stream forever', id: 'u1', role: 'user'}], runId: 'r-destroy', threadId: 't-destroy'},
            {
                onEvents: events => {
                    if (destroyed) {
                        eventsAfterDestroy += events.length;
                        return
                    }
                    received.push(...events);
                    if (events.some(e => e.type === 'TEXT_MESSAGE_CONTENT')) {
                        resolveFirstChunk()
                    }
                }
            }
        );

        await firstChunk;
        destroyed = true;
        agent.destroy();

        const completed = await Promise.race([
            Promise.all([runPromise, serverClosed]).then(() => true),
            new Promise(resolve => setTimeout(() => resolve(false), 2000))
        ]);

        expect(completed).toBe(true);
        expect(closedObserved).toBe(true);
        expect(eventsAfterDestroy).toBe(0);
        expect(agent.isDestroyed).toBe(true);
        expect(received.map(e => e.type)).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT']);

        // Calling run() on an already-destroyed agent resolves cleanly without opening a request
        await agent.run({messages: [{content: 'After destroy', id: 'u2', role: 'user'}]});
        expect(serverHits).toBe(1)
    });

    test('converts HTTP 401 and HTTP 500 responses into RUN_ERROR carrying status code in Session', async () => {
        let statusCode = 401;

        const srv = await trackServer(async (req, res) => {
            await readBody(req);
            res.writeHead(statusCode, {'Content-Type': 'text/plain'});
            res.end(statusCode === 401 ? 'Unauthorized' : 'Internal Server Error')
        });

        const agent   = Neo.create(AgUi, {url: srv.url}),
              session = trackSession(Neo.create(Session, {agent}));

        try {
            // 401 Unauthorized
            await session.send('Auth check');
            expect(session.status).toBe('failed');

            const err401 = session.store.getAt(session.store.count - 1);
            expect(err401.role).toBe('assistant');
            expect(err401.status).toBe('failed');
            expect(err401.metadata.error?.message).toContain('401');

            // 500 Internal Server Error
            statusCode = 500;
            await session.send('Server error check');
            expect(session.status).toBe('failed');

            const err500 = session.store.getAt(session.store.count - 1);
            expect(err500.role).toBe('assistant');
            expect(err500.status).toBe('failed');
            expect(err500.metadata.error?.message).toContain('500')
        } finally {
            agent.destroy()
        }
    });

    test('emits RUN_ERROR on truncated 200 SSE stream without terminal event and avoids duplicate RUN_ERROR after terminal event', async () => {
        let mode = 'truncated';

        const srv = await trackServer(async (req, res) => {
            await readBody(req);
            res.writeHead(200, {'Content-Type': 'text/event-stream'});

            if (mode === 'truncated') {
                res.write(toSse([
                    {runId: 'r-trunc', threadId: 't-trunc', type: 'RUN_STARTED'},
                    {messageId: 'm-trunc', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                    {delta: 'Partial answer before EOF.', messageId: 'm-trunc', type: 'TEXT_MESSAGE_CONTENT'}
                ]));
                res.end();
                return
            }

            if (mode === 'reset-midstream') {
                res.write(toSse([
                    {runId: 'r-reset', threadId: 't-reset', type: 'RUN_STARTED'},
                    {messageId: 'm-reset', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                    {delta: 'Before socket drop.', messageId: 'm-reset', type: 'TEXT_MESSAGE_CONTENT'}
                ]));
                setTimeout(() => req.socket.destroy(), 20);
                return
            }

            // Already sent RUN_ERROR before socket drops
            res.write(toSse([
                {runId: 'r-dup', threadId: 't-dup', type: 'RUN_STARTED'},
                {code: 'UPSTREAM', message: 'Upstream rejected', runId: 'r-dup', type: 'RUN_ERROR'}
            ]));
            setTimeout(() => req.socket.destroy(), 20)
        });

        const agent   = Neo.create(AgUi, {url: srv.url}),
              session = trackSession(Neo.create(Session, {agent}));

        try {
            // 1. Clean 200 EOF without RUN_FINISHED or RUN_ERROR must fail Session (not synthesize RUN_FINISHED)
            await session.send('Truncated stream');
            expect(session.status).toBe('failed');

            const truncMsg = session.store.get('m-trunc');
            expect(truncMsg.status).toBe('failed');
            expect(truncMsg.parts).toEqual([{id: 'm-trunc', text: 'Partial answer before EOF.', type: 'text'}]);
            expect(truncMsg.metadata.error?.code).toBe('STREAM_INCOMPLETE');

            // 2. Mid-stream socket reset records RUN_ERROR and preserves partial text
            mode = 'reset-midstream';
            await session.send('Reset stream');
            expect(session.status).toBe('failed');

            const resetMsg = session.store.get('m-reset');
            expect(resetMsg.status).toBe('failed');
            expect(resetMsg.parts).toEqual([{id: 'm-reset', text: 'Before socket drop.', type: 'text'}]);
            expect(resetMsg.metadata.error?.message).toBeTruthy();

            // 3. Socket reset after server already sent RUN_ERROR emits exactly one RUN_ERROR
            mode = 'after-terminal';
            const received = [];
            await agent.run(
                {messages: [{content: 'No dup', id: 'u3', role: 'user'}], runId: 'r-dup', threadId: 't-dup'},
                {onEvents: batch => received.push(...batch)}
            );

            const runErrors = received.filter(e => e.type === 'RUN_ERROR');
            expect(runErrors).toHaveLength(1);
            expect(runErrors[0].code).toBe('UPSTREAM')
        } finally {
            agent.destroy()
        }
    });

    test('honors pre-aborted and mid-stream AbortSignal without invoking onEvents again', async () => {
        let serverHits = 0;

        const srv = await trackServer(async (req, res) => {
            serverHits++;
            await readBody(req);
            res.writeHead(200, {'Content-Type': 'text/event-stream'});
            res.write(toSse([
                {runId: 'r-abort', threadId: 't-abort', type: 'RUN_STARTED'},
                {messageId: 'm-abort', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'First chunk ', messageId: 'm-abort', type: 'TEXT_MESSAGE_CONTENT'}
            ]));

            const timer = setTimeout(() => {
                if (!res.writableEnded) {
                    res.write(toSse([
                        {delta: 'Late chunk', messageId: 'm-abort', type: 'TEXT_MESSAGE_CONTENT'},
                        {messageId: 'm-abort', type: 'TEXT_MESSAGE_END'},
                        {runId: 'r-abort', threadId: 't-abort', type: 'RUN_FINISHED'}
                    ]));
                    res.end()
                }
            }, 60);

            req.on('close', () => clearTimeout(timer))
        });

        const agent = Neo.create(AgUi, {url: srv.url});

        try {
            // Pre-aborted signal never opens a connection or calls onEvents
            const preAborted = new AbortController(),
                  preEvents  = [];
            preAborted.abort();

            await agent.run(
                {messages: [{content: 'Skip', id: 'u0', role: 'user'}]},
                {onEvents: events => preEvents.push(...events), signal: preAborted.signal}
            );

            expect(serverHits).toBe(0);
            expect(preEvents).toEqual([]);

            // Mid-stream abort stops streaming and silences any subsequent callbacks
            const controller = new AbortController(),
                  received   = [];
            let callCount = 0;

            await agent.run(
                {messages: [{content: 'Abort me', id: 'u1', role: 'user'}], runId: 'r-abort', threadId: 't-abort'},
                {
                    onEvents: events => {
                        callCount++;
                        received.push(...events);
                        controller.abort()
                    },
                    signal: controller.signal
                }
            );

            await new Promise(resolve => setTimeout(resolve, 100));

            expect(callCount).toBe(1);
            expect(received.map(e => e.type)).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT']);
            expect(received[2].delta).toBe('First chunk ')
        } finally {
            agent.destroy()
        }
    });

    test('pipelineConfig deep-merges interceptors while preserving Stream POST, EventStream json:true, and headers', async () => {
        let receivedHeaders = null,
            receivedMethod  = null;

        const srv = await trackServer(async (req, res) => {
            receivedHeaders = req.headers;
            receivedMethod  = req.method;
            await readBody(req);

            res.writeHead(200, {'Content-Type': 'text/event-stream'});
            res.end(toSse([
                {runId: 'r-int', threadId: 't-int', type: 'RUN_STARTED'},
                {messageId: 'm-int', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'Authenticated response', messageId: 'm-int', type: 'TEXT_MESSAGE_CONTENT'},
                {messageId: 'm-int', type: 'TEXT_MESSAGE_END'},
                {runId: 'r-int', threadId: 't-int', type: 'RUN_FINISHED'}
            ]))
        });

        const agent = Neo.create(AgUi, {
            headers       : {'X-App': 'neo-chat'},
            pipelineConfig: {interceptors: [{module: AuthInterceptor}]},
            url           : srv.url
        });
        const session = trackSession(Neo.create(Session, {agent}));

        try {
            await session.send('Secret prompt');

            expect(receivedMethod).toBe('POST');
            expect(receivedHeaders.authorization).toBe('Bearer ag-ui-session-token');
            expect(receivedHeaders['x-app']).toBe('neo-chat');
            expect(receivedHeaders.accept).toBe('text/event-stream');
            expect(receivedHeaders['content-type']).toBe('application/json');
            expect(session.status).toBe('idle');

            const msg = session.store.get('m-int');
            expect(msg.status).toBe('complete');
            expect(msg.parts).toEqual([{id: 'm-int', text: 'Authenticated response', type: 'text'}])
        } finally {
            agent.destroy()
        }
    });

    test('completes a full Neo.chat.Session front-end tool-call round-trip via answerToolCall', async () => {
        const postedBodies = [],
              weatherTool  = {
                  description: 'Returns local weather for a city',
                  name       : 'get_weather',
                  parameters : {properties: {city: {type: 'string'}}, required: ['city'], type: 'object'}
              };

        const srv = await trackServer(async (req, res) => {
            const body = JSON.parse(await readBody(req));
            postedBodies.push(body);
            res.writeHead(200, {'Content-Type': 'text/event-stream'});

            if (postedBodies.length === 1) {
                res.end(toSse([
                    {runId: body.runId, threadId: body.threadId, type: 'RUN_STARTED'},
                    {parentMessageId: 'a-tool-1', toolCallId: 'tc-weather-1', toolCallName: 'get_weather', type: 'TOOL_CALL_START'},
                    {delta: '{"city":', toolCallId: 'tc-weather-1', type: 'TOOL_CALL_ARGS'},
                    {delta: '"Berlin"}', toolCallId: 'tc-weather-1', type: 'TOOL_CALL_ARGS'},
                    {toolCallId: 'tc-weather-1', type: 'TOOL_CALL_END'},
                    {runId: body.runId, threadId: body.threadId, type: 'RUN_FINISHED'}
                ]));
                return
            }

            const toolMsg = body.messages.find(m => m.role === 'tool' && m.toolCallId === 'tc-weather-1'),
                  parsed  = JSON.parse(toolMsg.content);

            res.end(toSse([
                {runId: body.runId, threadId: body.threadId, type: 'RUN_STARTED'},
                {messageId: 'a-final-2', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: `Berlin is ${parsed.tempC}C and ${parsed.condition}.`, messageId: 'a-final-2', type: 'TEXT_MESSAGE_CONTENT'},
                {messageId: 'a-final-2', type: 'TEXT_MESSAGE_END'},
                {runId: body.runId, threadId: body.threadId, type: 'RUN_FINISHED'}
            ]))
        });

        const toolCalls = [],
              agent     = Neo.create(AgUi, {tools: [weatherTool], url: srv.url}),
              session   = trackSession(Neo.create(Session, {agent}));

        session.on('toolCall', data => toolCalls.push(data));

        try {
            await session.send('What is the weather in Berlin?');

            expect(postedBodies).toHaveLength(1);
            expect(postedBodies[0].tools).toEqual([weatherTool]);
            expect(session.status).toBe('waiting');
            expect(toolCalls).toHaveLength(1);
            expect(toolCalls[0]).toMatchObject({
                args      : '{"city":"Berlin"}',
                name      : 'get_weather',
                parsedArgs: {city: 'Berlin'},
                toolCallId: 'tc-weather-1'
            });

            const waitingMsg = session.store.get('a-tool-1');
            expect(waitingMsg.parts[0].status).toBe('waiting');

            const outcome = await session.answerToolCall('tc-weather-1', {condition: 'sunny', tempC: 19});

            expect(outcome).toEqual({success: true});
            expect(postedBodies).toHaveLength(2);
            expect(postedBodies[1].tools).toEqual([weatherTool]);

            const toolResultMsg = postedBodies[1].messages.find(m => m.role === 'tool');
            expect(toolResultMsg).toMatchObject({
                content   : JSON.stringify({condition: 'sunny', tempC: 19}),
                role      : 'tool',
                toolCallId: 'tc-weather-1'
            });

            expect(session.status).toBe('idle');
            const finalMsg = session.store.get('a-final-2');
            expect(finalMsg.status).toBe('complete');
            expect(finalMsg.parts).toEqual([{id: 'a-final-2', text: 'Berlin is 19C and sunny.', type: 'text'}])
        } finally {
            agent.destroy()
        }
    });

    test('validates required url, ignores non-event SSE frames, and isolates sequential and concurrent pipelines', async () => {
        const agentNoUrl = Neo.create(AgUi);
        await expect(agentNoUrl.run({messages: []})).rejects.toThrow(/url config is required/);
        agentNoUrl.destroy();

        const srv = await trackServer(async (req, res) => {
            const body  = JSON.parse(await readBody(req)),
                  delay = body.runId === 'run-slow' ? 35 : 5;

            res.writeHead(200, {'Content-Type': 'text/event-stream'});
            // Include comment, non-event JSON object, and valid AG-UI events
            res.write(': keepalive\n\n');
            res.write('data: {"ignored":true}\n\n');
            res.write(toSse([
                {runId: body.runId, threadId: body.threadId, type: 'RUN_STARTED'},
                {messageId: `msg-${body.runId}`, role: 'assistant', type: 'TEXT_MESSAGE_START'}
            ]));

            setTimeout(() => {
                res.end(toSse([
                    {delta: `Answer for ${body.runId}`, messageId: `msg-${body.runId}`, type: 'TEXT_MESSAGE_CONTENT'},
                    {messageId: `msg-${body.runId}`, type: 'TEXT_MESSAGE_END'},
                    {runId: body.runId, threadId: body.threadId, type: 'RUN_FINISHED'}
                ]))
            }, delay)
        });

        const agent = Neo.create(AgUi, {url: srv.url});

        try {
            const slowEvents = [],
                  fastEvents = [],
                  seqEvents  = [];

            // Two concurrent runs on one AgUi instance remain completely isolated
            await Promise.all([
                agent.run({messages: [], runId: 'run-slow', threadId: 't1'}, {onEvents: e => slowEvents.push(...e)}),
                agent.run({messages: [], runId: 'run-fast', threadId: 't2'}, {onEvents: e => fastEvents.push(...e)})
            ]);

            // Followed by a sequential run
            await agent.run({messages: [], runId: 'run-seq', threadId: 't3'}, {onEvents: e => seqEvents.push(...e)});

            expect(slowEvents.every(e => typeof e.type === 'string')).toBe(true);
            expect(slowEvents.find(e => e.type === 'TEXT_MESSAGE_CONTENT').delta).toBe('Answer for run-slow');
            expect(fastEvents.find(e => e.type === 'TEXT_MESSAGE_CONTENT').delta).toBe('Answer for run-fast');
            expect(seqEvents.find(e => e.type === 'TEXT_MESSAGE_CONTENT').delta).toBe('Answer for run-seq')
        } finally {
            agent.destroy()
        }
    })
});
