import {setup} from '../../../setup.mjs';

const appName = 'ChatRefusalTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import http             from 'node:http';
import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../src/Neo.mjs';
import * as core        from '../../../../../src/core/_export.mjs';
import ChatContainer    from '../../../../../src/chat/Container.mjs';
import AgUi             from '../../../../../src/chat/agent/AgUi.mjs';
import OpenAiCompatible from '../../../../../src/chat/agent/OpenAiCompatible.mjs';
import Session          from '../../../../../src/chat/Session.mjs';
import InterceptorBase  from '../../../../../src/data/interceptor/Base.mjs';

const adapterCases = [
    {Adapter: AgUi, name: 'AgUi'},
    {Adapter: OpenAiCompatible, name: 'OpenAiCompatible'}
];

let interceptorCalls       = [],
    replacementGetterReads = {body: 0, contentType: 0, status: 0};

/**
 * Creates a replacement error whose refusal metadata getters must remain untouched.
 * @returns {Error} Replacement error with throwing metadata getters
 */
function createReplacementError() {
    let error = new Error('Try the smaller model.');

    Object.defineProperties(error, {
        body: {
            get() {
                replacementGetterReads.body++;
                throw new Error('Replacement body must remain untouched')
            }
        },
        contentType: {
            get() {
                replacementGetterReads.contentType++;
                throw new Error('Replacement contentType must remain untouched')
            }
        },
        status: {
            get() {
                replacementGetterReads.status++;
                throw new Error('Replacement status must remain untouched')
            }
        }
    });

    return error
}

/**
 * @summary Observes a transport refusal and optionally replaces its rejection.
 * @class Test.Unit.Chat.Refusal.Interceptor
 * @extends Neo.data.interceptor.Base
 */
class RefusalInterceptor extends InterceptorBase {
    static config = {
        className: 'Test.Unit.Chat.Refusal.Interceptor',
        mode     : 'inspect'
    }

    /**
     * @summary Records the transport fields and preserves or replaces the rejection.
     * @param {Error} error Transport refusal
     * @returns {never}
     */
    responseError(error) {
        interceptorCalls.push({
            body       : error?.body,
            contentType: error?.contentType,
            mode       : this.mode,
            status     : error?.status
        });

        if (this.mode === 'replace') {
            throw createReplacementError()
        }

        if (this.mode === 'edit') {
            error.message = 'Try the smaller model.'
        }

        throw error
    }
}

Neo.setupClass(RefusalInterceptor);

/**
 * Starts a loopback server whose open sockets can be released during a stalled-refusal test.
 * @param {Function} handler Node HTTP request listener
 * @returns {Promise<{close: Function, url: String}>}
 */
async function startServer(handler) {
    const server = http.createServer(handler);

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

    return {
        close: async () => {
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve))
        },
        url: `http://127.0.0.1:${server.address().port}/chat`
    }
}

/**
 * Reads a request body before the test server answers.
 * @param {http.IncomingMessage} req Incoming request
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
 * Formats events as SSE frames.
 * @param {Object[]} events Events to serialize
 * @param {Boolean} [includeDone=false] Whether to append the OpenAI done sentinel
 * @returns {String}
 */
function toSse(events, includeDone=false) {
    let lines = events.map(event => `data: ${JSON.stringify(event)}\n\n`);
    if (includeDone) lines.push('data: [DONE]\n\n');
    return lines.join('')
}

/**
 * Answers a retry with a minimal successful stream for the selected adapter.
 * @param {Function} Adapter Adapter class
 * @param {http.ServerResponse} res Server response
 * @param {Object} body Parsed request body
 * @returns {void}
 */
function answerSuccess(Adapter, res, body) {
    res.writeHead(200, {'Content-Type': 'text/event-stream'});

    if (Adapter === AgUi) {
        let messageId = `message-${body.runId}`;
        res.end(toSse([
            {runId: body.runId, threadId: body.threadId, type: 'RUN_STARTED'},
            {messageId, role: 'assistant', type: 'TEXT_MESSAGE_START'},
            {delta: 'Recovered answer.', messageId, type: 'TEXT_MESSAGE_CONTENT'},
            {messageId, type: 'TEXT_MESSAGE_END'},
            {runId: body.runId, threadId: body.threadId, type: 'RUN_FINISHED'}
        ]));
        return
    }

    let id = `cmpl-${body.runId}`;
    res.end(toSse([{
        id,
        choices: [{index: 0, delta: {content: 'Recovered answer.'}, finish_reason: 'stop'}]
    }], true))
}

/**
 * @summary Regression coverage for bounded chat refusal detail and its lifecycle.
 */
test.describe('Neo.chat refusal detail', () => {
    let agents = [], containers = [], servers = [], sessions = [];

    const trackServer = async handler => {
        const server = await startServer(handler);
        servers.push(server);
        return server
    };

    const createAgent = (Adapter, url, config={}) => {
        const agent = Neo.create(Adapter, {...config, url});
        agents.push(agent);
        return agent
    };

    const createSession = agent => {
        const session = Neo.create(Session, {agent});
        sessions.push(session);
        return session
    };

    const runSession = async (Adapter, url, config={}) => {
        const agent   = createAgent(Adapter, url, config),
              session = createSession(agent);
        await session.send('Question');
        return session
    };

    test.afterEach(async () => {
        for (const container of containers.reverse()) {
            if (!container.isDestroyed) container.destroy()
        }
        for (const session of sessions.reverse()) {
            if (!session.isDestroyed) session.destroy()
        }
        for (const agent of agents.reverse()) {
            if (!agent.isDestroyed) agent.destroy()
        }
        for (const server of servers.reverse()) {
            await server.close()
        }

        agents      = [];
        containers  = [];
        servers     = [];
        sessions    = [];
        interceptorCalls = [];
        replacementGetterReads = {body: 0, contentType: 0, status: 0}
    });

    test('both adapters retain status and plain or JSON detail, including split UTF-8', async () => {
        const refusals = [{
            body       : 'Model missing. Choose another.',
            contentType: 'text/plain'
        }, {
            body       : JSON.stringify({error: {message: 'Model missing. Choose another.'}}),
            contentType: 'application/json'
        }, {
            body       : 'Model missing — Café 🚀. Choose another.',
            contentType: 'text/plain',
            fragment   : true
        }];

        for (const {Adapter} of adapterCases) {
            for (const refusal of refusals) {
                const server = await trackServer(async (req, res) => {
                    await readBody(req);
                    res.writeHead(404, {'Content-Type': refusal.contentType});

                    if (refusal.fragment) {
                        const raw = Buffer.from(refusal.body, 'utf8');
                        for (let i = 0; i < raw.length; i++) {
                            res.write(raw.subarray(i, i + 1));
                            await new Promise(resolve => setImmediate(resolve))
                        }
                        res.end()
                    } else {
                        res.end(refusal.body)
                    }
                });

                const session = await runSession(Adapter, server.url),
                      error   = session.store.getAt(session.store.count - 1)?.metadata?.error;

                expect(error?.message).toContain('HTTP 404');
                expect(error?.message).toContain('Model missing');
                expect(error?.message).not.toContain('HTTP error!');
                if (refusal.fragment) expect(error?.message).toContain('Café 🚀')
            }
        }
    });

    test('both adapters fall back to status for empty, malformed, HTML, raw-object, oversized, and stalled bodies', async () => {
        const modes = [{
            body       : '',
            contentType: 'text/plain',
            name       : 'empty'
        }, {
            body       : '{"error":',
            contentType: 'application/json',
            name       : 'malformed'
        }, {
            body       : JSON.stringify({error: {message: {nested: 1}}}),
            contentType: 'application/json',
            name       : 'raw object message'
        }, {
            body       : '[object Object]',
            contentType: 'text/plain',
            name       : 'raw object string'
        }, {
            body       : '<html><body>Model missing</body></html>',
            contentType: 'text/html',
            name       : 'html'
        }, {
            body       : 'x'.repeat(5000),
            contentType: 'text/plain',
            name       : 'oversized'
        }, {
            body       : 'Model missing.',
            contentType: 'text/plain',
            name       : 'stalled',
            stalled    : true
        }];

        for (const {Adapter} of adapterCases) {
            for (const mode of modes) {
                const server = await trackServer(async (req, res) => {
                    await readBody(req);
                    res.writeHead(404, {'Content-Type': mode.contentType});
                    if (mode.stalled) {
                        res.write(mode.body)
                    } else {
                        res.end(mode.body)
                    }
                });

                const session = await runSession(Adapter, server.url),
                      error   = session.store.getAt(session.store.count - 1)?.metadata?.error;

                expect(error?.message, `${Adapter.name}: ${mode.name}`).toMatch(/^HTTP 404\.?$/)
            }
        }
    });

    test('caller abort during a pending refusal is silent for both adapters', async () => {
        for (const {Adapter} of adapterCases) {
            let markStarted;
            const started = new Promise(resolve => {markStarted = resolve}),
                  server  = await trackServer(async (req, res) => {
                      await readBody(req);
                      res.writeHead(404, {'Content-Type': 'text/plain'});
                      res.write('Model missing.');
                      markStarted()
                  }),
                  agent   = createAgent(Adapter, server.url),
                  controller = new AbortController(),
                  events  = [];

            const runPromise = agent.run({messages: []}, {
                onEvents: batch => events.push(...batch),
                signal  : controller.signal
            });

            await started;
            await new Promise(resolve => setTimeout(resolve, 50));
            controller.abort();
            await runPromise;
            await new Promise(resolve => setTimeout(resolve, 30));

            expect(events.filter(event => event.type === 'RUN_ERROR')).toHaveLength(0)
        }
    });

    test('Session destruction during a pending refusal produces no late RUN_ERROR', async () => {
        for (const {Adapter} of adapterCases) {
            let markStarted;
            const started = new Promise(resolve => {markStarted = resolve}),
                  server  = await trackServer(async (req, res) => {
                      await readBody(req);
                      res.writeHead(404, {'Content-Type': 'text/plain'});
                      res.write('Model missing.');
                      markStarted()
                  }),
                  agent   = createAgent(Adapter, server.url),
                  observed = [],
                  originalRun = agent.run.bind(agent);

            agent.run = (input, options={}) => originalRun(input, {
                ...options,
                onEvents: batch => {
                    observed.push(...batch);
                    options.onEvents?.(batch)
                }
            });

            const session     = createSession(agent),
                  sendPromise = session.send('Question');

            await started;
            await new Promise(resolve => setTimeout(resolve, 50));
            session.destroy();
            await sendPromise;
            await new Promise(resolve => setTimeout(resolve, 30));

            expect(observed.filter(event => event.type === 'RUN_ERROR')).toHaveLength(0)
        }
    });

    test('Session stop during a pending refusal returns to idle without late RUN_ERROR for both adapters', async () => {
        const originalFetch = globalThis.fetch;

        try {
            for (const {Adapter} of adapterCases) {
                let agentRunPromise, markReading, rejectRead;
                const reading = new Promise(resolve => {markReading = resolve});

                globalThis.fetch = async () => ({
                    ok     : false,
                    status : 404,
                    headers: new Headers({'Content-Type': 'text/plain'}),
                    body   : {
                        getReader() {
                            return {
                                read() {
                                    markReading();
                                    return new Promise((resolve, reject) => {rejectRead = reject})
                                },
                                cancel() {
                                    rejectRead?.(new DOMException('Stop cancellation', 'AbortError'));
                                    return Promise.resolve()
                                },
                                releaseLock() {}
                            }
                        }
                    }
                });

                const agent       = createAgent(Adapter, 'http://test.com/chat'),
                      observed    = [],
                      originalRun = agent.run.bind(agent);

                agent.run = (input, options={}) => {
                    agentRunPromise = originalRun(input, {
                        ...options,
                        onEvents: batch => {
                            observed.push(...batch);
                            options.onEvents?.(batch)
                        }
                    });
                    return agentRunPromise
                };

                const session     = createSession(agent),
                      sendPromise = session.send('Question');

                await reading;
                session.stop();

                expect(await sendPromise).toEqual({success: true});
                await agentRunPromise;
                expect(session.status).toBe('idle');
                expect(observed.filter(event => event.type === 'RUN_ERROR')).toHaveLength(0)
            }
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('responseError sees transport detail and preserves replacement or edited messages', async () => {
        for (const {Adapter} of adapterCases) {
            for (const mode of ['inspect', 'replace', 'edit']) {
                interceptorCalls = [];
                replacementGetterReads = {body: 0, contentType: 0, status: 0};
                const server = await trackServer(async (req, res) => {
                    await readBody(req);
                    res.writeHead(404, {'Content-Type': 'application/json'});
                    res.end(JSON.stringify({error: {message: 'Model missing. Choose another.'}}))
                });

                const session = await runSession(Adapter, server.url, {
                    pipelineConfig: {interceptors: [{module: RefusalInterceptor, mode}]}
                });
                const error = session.store.getAt(session.store.count - 1)?.metadata?.error;

                expect(interceptorCalls).toHaveLength(1);
                expect(interceptorCalls[0].status).toBe(404);
                expect(interceptorCalls[0].contentType).toBe('application/json');
                expect(interceptorCalls[0].body).toContain('Model missing');

                if (mode === 'replace') {
                    expect(error?.message).toBe('Try the smaller model.');
                    expect(replacementGetterReads).toEqual({body: 0, contentType: 0, status: 0})
                } else if (mode === 'edit') {
                    expect.soft(error?.message, `${Adapter.name}: same-object rethrow`).toBe('Try the smaller model.')
                } else {
                    expect(error?.message).toContain('Model missing');
                    expect(error?.message).not.toContain('HTTP error!')
                }
            }
        }
    });

    test('replacement errors keep their message without reading refusal fields', () => {
        for (const {Adapter} of adapterCases) {
            let agent = createAgent(Adapter, 'http://test.com');
            replacementGetterReads = {body: 0, contentType: 0, status: 0};
            const replacement = createReplacementError();

            expect(agent.formatRunError(replacement)).toBe('Try the smaller model.');
            expect(replacementGetterReads).toEqual({body: 0, contentType: 0, status: 0})
        }
    });

    test('mounted retry keeps the draft and sends one request with the original history', async () => {
        for (const {Adapter} of adapterCases) {
            const requests = [],
                  server   = await trackServer(async (req, res) => {
                      const body = JSON.parse(await readBody(req));
                      requests.push(body);

                      if (requests.length === 1) {
                          res.writeHead(404, {'Content-Type': 'application/json'});
                          res.end(JSON.stringify({error: {message: 'Model missing. Choose another.'}}));
                          return
                      }

                      answerSuccess(Adapter, res, body)
                  }),
                  agent    = createAgent(Adapter, server.url),
                  session  = createSession(agent),
                  container = Neo.create(ChatContainer, {appName, session});

            containers.push(container);

            await container.getController().send({files: [], text: 'Question'});
            container.getComposer().draft = {files: [], text: 'Keep this draft'};

            expect(container.state).toBe('failed');
            expect(container.getErrorState().description).toContain('HTTP 404');
            expect(container.getErrorState().description).toContain('Model missing');
            expect(container.getErrorState().description).not.toContain('HTTP error!');

            await container.getController().retry();

            expect(requests).toHaveLength(2);
            expect(requests[1].messages).toHaveLength(1);
            expect(requests[1].messages[0]).toMatchObject({content: 'Question', role: 'user'});
            expect(container.getComposer().draft.text).toBe('Keep this draft');
            expect(container.getErrorState().hidden).toBe(true);
            expect(container.state).toBe('idle')
        }
    });

    test('destroy during a held stream or incomplete 404 resolves without a late event', async () => {
        for (const {Adapter} of adapterCases) {
            for (const refuse of [false, true]) {
                let markReady, releaseRest;
                const ready  = new Promise(resolve => {markReady = resolve}),
                      rest   = new Promise(resolve => {releaseRest = resolve}),
                      closed = Promise.withResolvers(),
                      server = await trackServer(async (req, res) => {
                          await readBody(req);
                          req.on('close', closed.resolve);
                          res.on('close', closed.resolve);

                          if (refuse) {
                              res.writeHead(404, {'Content-Type': 'text/plain'});
                              res.write('Model missing.');
                              markReady();
                              await rest;
                              return
                          }

                          res.writeHead(200, {'Content-Type': 'text/event-stream'});
                          res.write(Adapter === AgUi
                              ? toSse([
                                  {runId: 'r1', threadId: 't1', type: 'RUN_STARTED'},
                                  {messageId: 'm1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                                  {delta: 'Hi', messageId: 'm1', type: 'TEXT_MESSAGE_CONTENT'}
                              ])
                              : `data: ${JSON.stringify({id: 'm1', choices: [{index: 0, delta: {content: 'Hi'}, finish_reason: null}]})}\n\n`);
                          markReady();
                          await rest;
                          if (!res.writableEnded) res.end()
                      }),
                      agent  = createAgent(Adapter, server.url),
                      events = [];
                let markChunk;
                const chunk = new Promise(resolve => {markChunk = resolve});

                const runPromise = agent.run({messages: [], runId: 'r1', threadId: 't1'}, {
                    onEvents: batch => {
                        events.push(...batch);
                        if (batch.some(event => event.type === 'TEXT_MESSAGE_CONTENT')) markChunk()
                    }
                });

                await ready;
                if (refuse) await new Promise(resolve => setTimeout(resolve, 50));
                else await chunk;

                const seen = events.length;
                agent.destroy();
                await Promise.all([runPromise, closed.promise]);
                if (refuse) await new Promise(resolve => setTimeout(resolve, 300));
                releaseRest();
                expect(events.length).toBe(seen)
            }
        }
    });

    test('cancelling one of three runs leaves the others live until destroy', async () => {
        for (const {Adapter} of adapterCases) {
            const proceed = {A: Promise.withResolvers(), B: Promise.withResolvers(), C: Promise.withResolvers()},
                  server  = await trackServer(async (req, res) => {
                      const body = JSON.parse(await readBody(req)),
                            id   = body.runId || body.messages[0].content;

                      res.writeHead(200, {'Content-Type': 'text/event-stream'});
                      res.write(Adapter === AgUi
                          ? toSse([{delta: `${id}1`, messageId: id, type: 'TEXT_MESSAGE_CONTENT'}])
                          : `data: ${JSON.stringify({id, choices: [{index: 0, delta: {content: `${id}1`}, finish_reason: null}]})}\n\n`);
                      await proceed[id].promise;
                      if (!res.writableEnded) {
                          res.write(Adapter === AgUi
                              ? toSse([{delta: `${id}2`, messageId: id, type: 'TEXT_MESSAGE_CONTENT'}])
                              : `data: ${JSON.stringify({id, choices: [{index: 0, delta: {content: `${id}2`}, finish_reason: null}]})}\n\n`)
                      }
                  }),
                  signals = {A: new AbortController(), B: new AbortController(), C: new AbortController()},
                  got     = {A: [], B: [], C: []},
                  first   = {A: Promise.withResolvers(), B: Promise.withResolvers(), C: Promise.withResolvers()},
                  second  = {B: Promise.withResolvers(), C: Promise.withResolvers()},
                  agent   = createAgent(Adapter, server.url),
                  runs    = {};

            for (const id of ['A', 'B', 'C']) {
                runs[id] = agent.run({messages: [{content: id, id, role: 'user'}], runId: id, threadId: id}, {
                    onEvents: batch => {
                        got[id].push(...batch);
                        if (got[id].some(event => event.delta === `${id}1`)) first[id].resolve();
                        if (got[id].some(event => event.delta === `${id}2`)) second[id]?.resolve()
                    },
                    signal: signals[id].signal
                })
            }

            await Promise.all([first.A.promise, first.B.promise, first.C.promise]);
            signals.A.abort();
            await runs.A;
            proceed.B.resolve();
            proceed.C.resolve();
            await Promise.all([second.B.promise, second.C.promise]);
            agent.destroy();
            await Promise.all([runs.B, runs.C]);
            expect(signals.B.signal.aborted).toBe(false);
            expect(signals.C.signal.aborted).toBe(false)
        }
    });

    test('cancelling or destroying inside getRequestBody sends no request', async () => {
        for (const {Adapter, name} of adapterCases) {
            for (const action of ['complete', 'cancel', 'destroy']) {
                let   posts  = 0;
                const caller = new AbortController(),
                      events  = [],
                      server  = await trackServer(async (req, res) => {
                          posts++;
                          await readBody(req);
                          res.writeHead(200, {'Content-Type': 'text/event-stream'});
                          res.end(Adapter === AgUi
                              ? toSse([{runId: 'r1', threadId: 't1', type: 'RUN_FINISHED'}])
                              : `data: ${JSON.stringify({id: 'm1', choices: [{index: 0, delta: {content: 'Hi'}, finish_reason: 'stop'}]})}\n\n`)
                      }),
                      agent   = createAgent(Adapter, server.url),
                      getBody = agent.getRequestBody;

                agent.getRequestBody = function(input) {
                    const body = getBody.call(this, input);
                    if (action === 'cancel')  caller.abort();
                    if (action === 'destroy') agent.destroy();
                    return body
                };

                await agent.run({messages: [], runId: 'r1', threadId: 't1'}, {
                    onEvents: batch => events.push(...batch),
                    signal  : caller.signal
                });

                expect(posts, `${name} ${action}`).toBe(action === 'complete' ? 1 : 0);
                expect(events.at(-1)?.type).toBe(action === 'complete' ? 'RUN_FINISHED' : undefined)
            }
        }
    });
});
