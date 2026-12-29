import {setup} from '../../../setup.mjs';

const appName = 'ChatOpenAiCompatibleTest';

setup({
    appConfig: {
        name: appName
    }
});

import fs               from 'node:fs';
import http             from 'node:http';
import path             from 'node:path';
import {fileURLToPath}  from 'node:url';
import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../src/Neo.mjs';
import * as core        from '../../../../../src/core/_export.mjs';
import EventReducer     from '../../../../../src/chat/EventReducer.mjs';
import InterceptorBase  from '../../../../../src/data/interceptor/Base.mjs';
import MessagesStore    from '../../../../../src/chat/store/Messages.mjs';
import OpenAiCompatible from '../../../../../src/chat/agent/OpenAiCompatible.mjs';

/**
 * @summary Test interceptor attaching a bearer header to outgoing pipeline requests.
 * @class Test.Unit.Chat.OpenAiCompatible.AuthInterceptor
 * @extends Neo.data.interceptor.Base
 */
class AuthInterceptor extends InterceptorBase {
    static config = {
        className: 'Test.Unit.Chat.OpenAiCompatible.AuthInterceptor'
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
                Authorization: 'Bearer intercepted-session-token'
            }
        }
    }
}

Neo.setupClass(AuthInterceptor);

/**
 * @summary Subclass exercising shallow-merged `roles`/`finishReasons`, `getRequestBody`, and `translateDelta`.
 * @class Test.Unit.Chat.OpenAiCompatible.CustomVendorAgent
 * @extends Neo.chat.agent.OpenAiCompatible
 */
class CustomVendorAgent extends OpenAiCompatible {
    static config = {
        className    : 'Test.Unit.Chat.OpenAiCompatible.CustomVendorAgent',
        finishReasons: {
            max_tokens: {endRun: true, metadata: {finishReason: 'max_tokens'}}
        },
        roles: {
            developer: null,
            reviewer : 'user'
        }
    }

    /**
     * @summary Adds `stream_options.include_usage` to the outgoing request body.
     * @param {Object} input AG-UI `RunAgentInput`
     * @returns {Object} Customized request payload
     */
    getRequestBody(input) {
        return {
            ...super.getRequestBody(input),
            stream_options: {include_usage: true}
        }
    }

    /**
     * @summary Translates vendor `citations` fields into AG-UI `CUSTOM` events alongside base delta translation.
     * @param {Object} delta OpenAI delta payload
     * @param {Object} state Active run translation state
     * @returns {Object[]} Translated AG-UI events
     */
    translateDelta(delta, state) {
        let events = super.translateDelta(delta, state);

        if (Array.isArray(delta.citations)) {
            events.push({
                name : 'citations',
                type : 'CUSTOM',
                value: delta.citations
            })
        }

        return events
    }
}

Neo.setupClass(CustomVendorAgent);

/**
 * Starts a local HTTP server on an ephemeral loopback port and returns its base URL and close helper.
 * @param {Function} handler Node HTTP `(req, res)` request listener
 * @returns {Promise<{close: Function, url: String}>}
 */
async function startServer(handler) {
    const server = http.createServer(handler);

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

    const {port} = server.address();

    return {
        close: () => new Promise(resolve => server.close(resolve)),
        url  : `http://127.0.0.1:${port}/v1/chat/completions`
    }
}

/**
 * Reads the full UTF-8 body from a Node HTTP IncomingMessage.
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
 * Formats an array of chunk objects (or raw strings) as OpenAI SSE frames terminated by `[DONE]`.
 * @param {Array<Object|String>} chunks
 * @param {Boolean} [includeDone=true]
 * @returns {String}
 */
function toSse(chunks, includeDone=true) {
    let lines = chunks.map(item => `data: ${typeof item === 'string' ? item : JSON.stringify(item)}\n\n`);
    if (includeDone) lines.push('data: [DONE]\n\n');
    return lines.join('')
}

const __filename  = fileURLToPath(import.meta.url),
      __dirname   = path.dirname(__filename),
      fixturesDir = path.join(__dirname, 'fixtures');

/**
 * Verbatim recorded SSE fixtures from two distinct local OpenAI-compatible servers:
 * - Server 1: Ollama 0.20.2 (`gemma4:31b`) — `delta.reasoning` with repeated empty `content: ""` + two parallel tool calls + trailing `usage`.
 * - Server 2: LM Studio 0.4.28+2 (`gpt-oss-20b` MLX) — `delta.reasoning` + final text (`391.`) and fragment-by-fragment streamed `tool_calls` with `id` only on the first chunk + trailing `usage`.
 */
const RECORDED_FIXTURES = {
    lmstudioReasoningText: {
        file  : 'lmstudio-0.4.28-gpt-oss-20b-reasoning-text.txt',
        model : 'gpt-oss-20b (MLX)',
        server: 'LM Studio 0.4.28+2'
    },
    lmstudioStreamedTool: {
        file  : 'lmstudio-0.4.28-gpt-oss-20b-streamed-tool.txt',
        model : 'gpt-oss-20b (MLX)',
        server: 'LM Studio 0.4.28+2'
    },
    ollamaReasoningTools: {
        file  : 'ollama-0.20.2-gemma4-31b-reasoning-tools.txt',
        model : 'gemma4:31b',
        server: 'Ollama 0.20.2'
    }
};

/**
 * Serves a raw SSE fixture buffer either whole or split into small arbitrary byte slices.
 * @param {Buffer}  raw
 * @param {Boolean} fragmented
 * @returns {Promise<{close: Function, url: String}>}
 */
function serveRawFixture(raw, fragmented=false) {
    return startServer(async (req, res) => {
        await readBody(req);
        res.writeHead(200, {'Content-Type': 'text/event-stream'});

        if (!fragmented) {
            res.end(raw);
            return
        }

        const sliceSizes = [13, 29, 7, 41, 19, 53];
        let   offset     = 0,
            step   = 0;

        while (offset < raw.length) {
            const size = sliceSizes[step++ % sliceSizes.length];
            res.write(raw.subarray(offset, offset + size));
            offset += size
        }

        res.end()
    })
}

/**
 * @summary Unit tests for Neo.chat.agent.OpenAiCompatible.
 */
test.describe('Neo.chat.agent.OpenAiCompatible', () => {
    let reducer, store;

    test.beforeEach(() => {
        store   = Neo.create(MessagesStore);
        reducer = Neo.create(EventReducer, {store});
    });

    test.afterEach(() => {
        reducer?.destroy();
        store?.destroy();
    });

    test('validates required url and converts Session AG-UI messages, InputContent parts, tools, and warn-once omissions', async () => {
        const agentNoUrl = Neo.create(OpenAiCompatible);
        await expect(agentNoUrl.run({messages: []})).rejects.toThrow(/url config is required/);
        agentNoUrl.destroy();

        const warnings = [],
              origWarn = console.warn;

        console.warn = msg => warnings.push(String(msg));

        try {
            const agent = Neo.create(OpenAiCompatible, {
                model       : 'local-model',
                systemPrompt: 'Be concise.',
                temperature : 0.2,
                tools       : [{
                    description: 'Read weather',
                    name       : 'get_weather',
                    parameters : {properties: {city: {type: 'string'}}, type: 'object'}
                }],
                url         : 'http://127.0.0.1:1/v1/chat/completions'
            });

            // Matches the whole AG-UI RunAgentInput shape emitted by Neo.chat.Session#buildRunInput()
            const body = agent.getRequestBody({
                context       : [],
                forwardedProps: {},
                messages      : [
                    {
                        content: [
                            {text: 'Inspect this image and file.', type: 'text'},
                            {
                                metadata: {name: 'a.png'},
                                source  : {mimeType: 'image/png', type: 'url', value: 'https://example.com/a.png'},
                                type    : 'image'
                            },
                            {
                                source: {mimeType: 'image/jpeg', type: 'data', value: 'AQID'},
                                type  : 'image'
                            },
                            {
                                metadata: {name: 'doc.pdf'},
                                source  : {mimeType: 'application/pdf', type: 'url', value: 'https://example.com/doc.pdf'},
                                type    : 'document'
                            },
                            {
                                metadata: {name: 'doc2.pdf'},
                                source  : {mimeType: 'application/pdf', type: 'url', value: 'https://example.com/doc2.pdf'},
                                type    : 'document'
                            },
                            {
                                source: {mimeType: 'audio/mpeg', type: 'url', value: 'https://example.com/clip.mp3'},
                                type  : 'audio'
                            },
                            {
                                source: {mimeType: 'audio/wav', type: 'url', value: 'https://example.com/clip2.wav'},
                                type  : 'audio'
                            },
                            {
                                source: {mimeType: 'video/mp4', type: 'url', value: 'https://example.com/demo.mp4'},
                                type  : 'video'
                            },
                            {
                                source: {mimeType: 'video/webm', type: 'url', value: 'https://example.com/demo2.webm'},
                                type  : 'video'
                            },
                            {payload: 1, type: 'custom_widget'},
                            {payload: 2, type: 'custom_widget'}
                        ],
                        id  : 'u1',
                        role: 'user'
                    },
                    {content: 'Ignored critic 1', id: 'c1', role: 'critic'},
                    {content: 'Ignored critic 2', id: 'c2', role: 'critic'},
                    {
                        content  : '',
                        id       : 'a1',
                        role     : 'assistant',
                        toolCalls: [{
                            function: {arguments: '{"city":"Berlin"}', name: 'get_weather'},
                            id      : 'call_1',
                            type    : 'function'
                        }]
                    },
                    {
                        content   : '{"tempC":18}',
                        id        : 'call_1-result',
                        role      : 'tool',
                        toolCallId: 'call_1'
                    }
                ],
                runId   : 'run-1',
                threadId: 'thread-1',
                tools   : [{
                    description: 'Read time',
                    name       : 'get_time',
                    parameters : {properties: {tz: {type: 'string'}}, type: 'object'}
                }]
            });

            expect(body).toEqual({
                messages: [
                    {content: 'Be concise.', role: 'system'},
                    {
                        content: [
                            {text: 'Inspect this image and file.', type: 'text'},
                            {image_url: {url: 'https://example.com/a.png'}, type: 'image_url'},
                            {image_url: {url: 'data:image/jpeg;base64,AQID'}, type: 'image_url'}
                        ],
                        role: 'user'
                    },
                    {
                        content   : null,
                        role      : 'assistant',
                        tool_calls: [{
                            function: {arguments: '{"city":"Berlin"}', name: 'get_weather'},
                            id      : 'call_1',
                            type    : 'function'
                        }]
                    },
                    {
                        content     : '{"tempC":18}',
                        role        : 'tool',
                        tool_call_id: 'call_1'
                    }
                ],
                model      : 'local-model',
                stream     : true,
                temperature: 0.2,
                tools      : [
                    {
                        function: {
                            description: 'Read weather',
                            name       : 'get_weather',
                            parameters : {properties: {city: {type: 'string'}}, type: 'object'}
                        },
                        type: 'function'
                    },
                    {
                        function: {
                            description: 'Read time',
                            name       : 'get_time',
                            parameters : {properties: {tz: {type: 'string'}}, type: 'object'}
                        },
                        type: 'function'
                    }
                ]
            });

            // Unknown role and each unsupported/unknown content part type reported exactly once
            expect(warnings.filter(w => w.includes('"critic"'))).toHaveLength(1);
            expect(warnings.filter(w => w.includes('"document"'))).toHaveLength(1);
            expect(warnings.filter(w => w.includes('"audio"'))).toHaveLength(1);
            expect(warnings.filter(w => w.includes('"video"'))).toHaveLength(1);
            expect(warnings.filter(w => w.includes('"custom_widget"'))).toHaveLength(1);

            // Incomplete image and non-AG-UI part/message keys are not guessed
            const strictBody = agent.getRequestBody({
                messages: [
                    {
                        content: [
                            {source: {type: 'data', value: 'AQID'}, type: 'image'},
                            {mimeType: 'image/png', type: 'binary', url: 'https://example.com/old.png'}
                        ],
                        id  : 'u2',
                        role: 'user'
                    },
                    {id: 'u3', parts: [{text: 'legacy', type: 'text'}], role: 'user'},
                    {content: '', id: 'a2', role: 'assistant', tool_calls: [{id: 'c2', name: 'x'}]},
                    {content: 'ok', id: 't2', role: 'tool', tool_call_id: 'c2'}
                ]
            });

            expect(strictBody.messages).toEqual([
                {content: 'Be concise.', role: 'system'},
                {content: '', role: 'user'},
                {content: '', role: 'user'},
                {content: '', role: 'assistant'},
                {content: 'ok', role: 'tool', tool_call_id: ''}
            ]);
            expect(warnings.filter(w => w.includes('"image"'))).toHaveLength(1);
            expect(warnings.filter(w => w.includes('"binary"'))).toHaveLength(1);

            agent.destroy();

            // Unset optional configs are omitted from the request body
            const minimal = Neo.create(OpenAiCompatible, {url: 'http://127.0.0.1:1/v1/chat/completions'});
            expect(minimal.getRequestBody({messages: [{id: 'u1', role: 'user', content: 'Hi'}]})).toEqual({
                messages: [{content: 'Hi', role: 'user'}],
                stream  : true
            });
            minimal.destroy()
        } finally {
            console.warn = origWarn
        }
    });

    test('pipelineConfig deep-merges interceptors while preserving Stream + EventStream defaults', async () => {
        let receivedAuth   = null,
            receivedCustom = null,
            receivedBody   = null;

        const server = await startServer(async (req, res) => {
            receivedAuth   = req.headers.authorization;
            receivedCustom = req.headers['x-client'];
            receivedBody   = JSON.parse(await readBody(req));

            res.writeHead(200, {'Content-Type': 'text/event-stream'});
            res.end(toSse([
                {id: 'chatcmpl-auth', choices: [{index: 0, delta: {role: 'assistant', content: 'Authorized'}, finish_reason: null}]},
                {id: 'chatcmpl-auth', choices: [{index: 0, delta: {}, finish_reason: 'stop'}]},
                {id: 'chatcmpl-auth', choices: [], usage: {completion_tokens: 1, prompt_tokens: 5, total_tokens: 6}}
            ]))
        });

        try {
            const agent = Neo.create(OpenAiCompatible, {
                headers       : {'X-Client': 'neo-test'},
                model         : 'demo-model',
                pipelineConfig: {interceptors: [{module: AuthInterceptor}]},
                url           : server.url
            });

            await agent.run(
                {messages: [{content: 'Hello', id: 'u1', role: 'user'}], runId: 'r-auth', threadId: 't-auth'},
                {onEvents: events => reducer.apply(events)}
            );

            expect(receivedAuth).toBe('Bearer intercepted-session-token');
            expect(receivedCustom).toBe('neo-test');
            expect(receivedBody.model).toBe('demo-model');
            expect(store.count).toBe(1);

            const msg = store.getAt(0);
            expect(msg.id).toBe('chatcmpl-auth');
            expect(msg.status).toBe('complete');
            expect(msg.parts).toEqual([{id: 'chatcmpl-auth', text: 'Authorized', type: 'text'}]);
            expect(msg.metadata).toEqual({
                usage: {completion_tokens: 1, prompt_tokens: 5, total_tokens: 6}
            });

            agent.destroy()
        } finally {
            await server.close()
        }
    });

    test('finish_reason length and tool_calls (with empty id and interleaved indexes) translate cleanly through EventReducer', async () => {
        let requestIndex = 0;

        const server = await startServer(async (req, res) => {
            await readBody(req);
            requestIndex++;
            res.writeHead(200, {'Content-Type': 'text/event-stream'});

            if (requestIndex === 1) {
                res.end(toSse([
                    {id: 'cmpl-len', choices: [{index: 0, delta: {content: 'Cut short', unknown_field: 42}, finish_reason: null}]},
                    {id: 'cmpl-len', choices: [{index: 0, delta: {}, finish_reason: 'length'}], usage: {completion_tokens: 2, prompt_tokens: 4, total_tokens: 6}}
                ]));
                return
            }

            // Interleaved tool calls addressed by index, with empty id on index 1 and omitted id on follow-up chunks
            res.end(toSse([
                {id: 'cmpl-tools', choices: [{index: 0, delta: {role: 'assistant', content: null, tool_calls: [{index: 0, id: 'call_w', type: 'function', function: {name: 'get_weather', arguments: '{"ci'}}]}, finish_reason: null}]},
                {id: 'cmpl-tools', choices: [{index: 0, delta: {tool_calls: [{index: 1, id: '', type: 'function', function: {name: 'get_time', arguments: '{"tz":'}}]}, finish_reason: null}]},
                {id: 'cmpl-tools', choices: [{index: 0, delta: {tool_calls: [{index: 0, function: {arguments: 'ty":"Berlin"}'}}]}, finish_reason: null}]},
                {id: 'cmpl-tools', choices: [{index: 0, delta: {tool_calls: [{index: 1, function: {arguments: '"UTC"}'}}]}, finish_reason: null}]},
                {id: 'cmpl-tools', choices: [{index: 0, delta: {}, finish_reason: 'tool_calls'}]},
                {id: 'cmpl-tools', choices: [], usage: {completion_tokens: 18, prompt_tokens: 30, total_tokens: 48}}
            ]))
        });

        try {
            const agent = Neo.create(OpenAiCompatible, {url: server.url});

            // 1. finish_reason: length
            await agent.run(
                {messages: [{content: 'Long', id: 'u1', role: 'user'}]},
                {onEvents: events => reducer.apply(events)}
            );

            const lenMsg = store.get('cmpl-len');
            expect(lenMsg.status).toBe('complete');
            expect(lenMsg.parts).toEqual([{id: 'cmpl-len', text: 'Cut short', type: 'text'}]);
            expect(lenMsg.metadata).toEqual({
                finishReason: 'length',
                usage       : {completion_tokens: 2, prompt_tokens: 4, total_tokens: 6}
            });

            // 2. finish_reason: tool_calls with interleaved indexed chunks and empty second id
            await agent.run(
                {messages: [{content: 'Weather and time', id: 'u2', role: 'user'}]},
                {onEvents: events => reducer.apply(events)}
            );

            const toolMsg = store.get('cmpl-tools');
            expect(toolMsg.status).toBe('complete');
            expect(toolMsg.parts).toHaveLength(2);
            expect(toolMsg.parts[0]).toMatchObject({
                args      : '{"city":"Berlin"}',
                id        : 'call_w',
                name      : 'get_weather',
                parsedArgs: {city: 'Berlin'},
                status    : 'waiting',
                type      : 'toolCall'
            });
            expect(toolMsg.parts[1]).toMatchObject({
                args      : '{"tz":"UTC"}',
                id        : 'cmpl-tools-tool-1',
                name      : 'get_time',
                parsedArgs: {tz: 'UTC'},
                status    : 'waiting',
                type      : 'toolCall'
            });
            expect(toolMsg.metadata).toEqual({
                usage: {completion_tokens: 18, prompt_tokens: 30, total_tokens: 48}
            });

            agent.destroy()
        } finally {
            await server.close()
        }
    });

    test('AC-2: mid-stream socket break, clean EOF without finish_reason, and HTTP error emit RUN_ERROR while preserving arrived text', async () => {
        let mode = 'break';

        const server = await startServer(async (req, res) => {
            await readBody(req);

            if (mode === 'http500') {
                res.writeHead(500, {'Content-Type': 'text/plain'});
                res.end('upstream error');
                return
            }

            res.writeHead(200, {'Content-Type': 'text/event-stream'});
            res.write(`data: ${JSON.stringify({id: `cmpl-${mode}`, choices: [{index: 0, delta: {content: 'Partial '}, finish_reason: null}]})}\n\n`);
            res.write(`data: ${JSON.stringify({id: `cmpl-${mode}`, choices: [{index: 0, delta: {content: 'answer.'}, finish_reason: null}]})}\n\n`);

            if (mode === 'break') {
                setTimeout(() => req.socket.destroy(), 20)
            } else {
                // Clean EOF without finish_reason or [DONE]
                res.end()
            }
        });

        try {
            const agent = Neo.create(OpenAiCompatible, {url: server.url});

            // 1. Mid-stream socket reset
            const breakEvents = [];
            await agent.run(
                {messages: [{content: 'Break', id: 'u1', role: 'user'}]},
                {
                    onEvents: events => {
                        breakEvents.push(...events);
                        reducer.apply(events)
                    }
                }
            );

            expect(breakEvents.some(e => e.type === 'RUN_ERROR')).toBe(true);
            const brokenMsg = store.get('cmpl-break');
            expect(brokenMsg.status).toBe('failed');
            expect(brokenMsg.parts).toEqual([{id: 'cmpl-break', text: 'Partial answer.', type: 'text'}]);
            expect(brokenMsg.metadata.error?.message).toBeTruthy();

            // 2. Clean EOF without finish_reason
            mode = 'eof';
            const eofEvents = [];
            await agent.run(
                {messages: [{content: 'Truncated', id: 'u2', role: 'user'}]},
                {
                    onEvents: events => {
                        eofEvents.push(...events);
                        reducer.apply(events)
                    }
                }
            );

            expect(eofEvents.some(e => e.type === 'RUN_ERROR' && e.code === 'STREAM_INCOMPLETE')).toBe(true);
            const eofMsg = store.get('cmpl-eof');
            expect(eofMsg.status).toBe('failed');
            expect(eofMsg.parts).toEqual([{id: 'cmpl-eof', text: 'Partial answer.', type: 'text'}]);

            // 3. HTTP 500 error
            mode = 'http500';
            const errEvents = [];
            await agent.run(
                {messages: [{content: 'Fail', id: 'u3', role: 'user'}]},
                {onEvents: events => errEvents.push(...events)}
            );

            expect(errEvents).toHaveLength(1);
            expect(errEvents[0].type).toBe('RUN_ERROR');
            expect(errEvents[0].message).toContain('500');

            agent.destroy()
        } finally {
            await server.close()
        }
    });

    test('abort signal stops streaming immediately and never invokes onEvents again', async () => {
        let serverHits = 0;

        const server = await startServer(async (req, res) => {
            serverHits++;
            await readBody(req);
            res.writeHead(200, {'Content-Type': 'text/event-stream'});
            res.write(`data: ${JSON.stringify({id: 'cmpl-abort', choices: [{index: 0, delta: {content: 'First '}, finish_reason: null}]})}\n\n`);

            const timer = setTimeout(() => {
                if (!res.writableEnded) {
                    res.write(`data: ${JSON.stringify({id: 'cmpl-abort', choices: [{index: 0, delta: {content: 'Second'}, finish_reason: 'stop'}]})}\n\n`);
                    res.end('data: [DONE]\n\n')
                }
            }, 60);

            req.on('close', () => clearTimeout(timer))
        });

        try {
            const agent = Neo.create(OpenAiCompatible, {url: server.url});

            // Pre-aborted signal returns without hitting server
            const preAborted = new AbortController();
            preAborted.abort();
            const preEvents = [];
            await agent.run(
                {messages: [{content: 'Skip', id: 'u0', role: 'user'}]},
                {onEvents: events => preEvents.push(...events), signal: preAborted.signal}
            );
            expect(serverHits).toBe(0);
            expect(preEvents).toEqual([]);

            // Mid-stream abort silences subsequent chunks and closing events
            const controller = new AbortController(),
                  received   = [];

            await agent.run(
                {messages: [{content: 'Abort', id: 'u1', role: 'user'}]},
                {
                    onEvents: events => {
                        received.push(...events);
                        controller.abort()
                    },
                    signal: controller.signal
                }
            );

            await new Promise(resolve => setTimeout(resolve, 100));

            expect(received.map(e => e.type)).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT']);
            expect(received[2].delta).toBe('First ');

            agent.destroy()
        } finally {
            await server.close()
        }
    });

    test('subclasses extend roles, finishReasons, getRequestBody, and translateDelta cleanly', async () => {
        let receivedBody = null;

        const server = await startServer(async (req, res) => {
            receivedBody = JSON.parse(await readBody(req));
            res.writeHead(200, {'Content-Type': 'text/event-stream'});
            res.end(toSse([
                {id: 'cmpl-sub', choices: [{index: 0, delta: {citations: ['doc-1'], content: 'Cited.'}, finish_reason: null}]},
                {id: 'cmpl-sub', choices: [{index: 0, delta: {}, finish_reason: 'max_tokens'}]}
            ]))
        });

        const origWarn = console.warn;
        console.warn = () => {};

        try {
            const agent  = Neo.create(CustomVendorAgent, {url: server.url}),
                  events = [];

            await agent.run({
                messages: [
                    {content: 'Drop me', id: 'd1', role: 'developer'},
                    {content: 'Review this', id: 'r1', role: 'reviewer'},
                    {content: 'Normal user', id: 'u1', role: 'user'}
                ]
            }, {
                onEvents: batch => {
                    events.push(...batch);
                    reducer.apply(batch)
                }
            });

            expect(receivedBody.stream_options).toEqual({include_usage: true});
            expect(receivedBody.messages).toEqual([
                {content: 'Review this', role: 'user'},
                {content: 'Normal user', role: 'user'}
            ]);
            expect(events.some(e => e.type === 'CUSTOM' && e.name === 'citations' && e.value[0] === 'doc-1')).toBe(true);

            const msg = store.get('cmpl-sub');
            expect(msg.metadata).toEqual({finishReason: 'max_tokens'});

            agent.destroy()
        } finally {
            console.warn = origWarn;
            await server.close()
        }
    });

    test('AC-1: recorded answers from Ollama 0.20.2 and LM Studio 0.4.28+2 produce identical reduced messages across full and fragmented chunking', async () => {
        const snapshot = targetStore => targetStore.items.map(rec => ({
            id      : rec.id,
            metadata: rec.metadata,
            parts   : rec.parts.map(part => part.type === 'reasoning'
                ? {id: part.id, text: part.text, type: part.type}
                : part
            ),
            role  : rec.role,
            status: rec.status
        }));

        const replayFixture = async (fileName, fragmented) => {
            const raw    = fs.readFileSync(path.join(fixturesDir, fileName)),
                  server = await serveRawFixture(raw, fragmented),
                  s      = Neo.create(MessagesStore),
                  r      = Neo.create(EventReducer, {store: s}),
                  agent  = Neo.create(OpenAiCompatible, {url: server.url});

            try {
                await agent.run(
                    {messages: [{content: 'Replay', id: 'u1', role: 'user'}]},
                    {onEvents: events => r.apply(events)}
                );

                return {
                    messages: snapshot(s),
                    rawParts: s.getAt(0)?.parts || []
                }
            } finally {
                agent.destroy();
                r.destroy();
                s.destroy();
                await server.close()
            }
        };

        // Server 1: Ollama 0.20.2 (gemma4:31b) — reasoning + two parallel tool calls + trailing usage
        const ollamaFull = await replayFixture(RECORDED_FIXTURES.ollamaReasoningTools.file, false),
              ollamaFrag = await replayFixture(RECORDED_FIXTURES.ollamaReasoningTools.file, true);

        expect(ollamaFrag.messages).toEqual(ollamaFull.messages);
        expect(ollamaFull.messages).toHaveLength(1);
        expect(ollamaFull.messages[0].id).toBe('chatcmpl-389');
        expect(ollamaFull.messages[0].status).toBe('complete');
        expect(ollamaFull.messages[0].parts.map(p => p.type)).toEqual(['reasoning', 'toolCall', 'toolCall']);
        expect(ollamaFull.messages[0].parts[0].text).toContain('call both tools');
        expect(ollamaFull.rawParts[0].startedAt).toBeTruthy();
        expect(ollamaFull.rawParts[0].endedAt).toBeTruthy();
        expect(ollamaFull.messages[0].parts[1]).toMatchObject({
            id        : 'call_3v9ue924',
            name      : 'get_weather',
            parsedArgs: {city: 'Berlin'},
            status    : 'waiting',
            type      : 'toolCall'
        });
        expect(ollamaFull.messages[0].parts[2]).toMatchObject({
            id        : 'call_1s5irya8',
            name      : 'get_time',
            parsedArgs: {tz: 'Europe/Berlin'},
            status    : 'waiting',
            type      : 'toolCall'
        });
        expect(ollamaFull.messages[0].metadata).toEqual({
            usage: {completion_tokens: 111, prompt_tokens: 118, total_tokens: 229}
        });

        // Server 2a: LM Studio 0.4.28+2 (gpt-oss-20b MLX) — reasoning + text answer + trailing usage
        const lmsTextFull = await replayFixture(RECORDED_FIXTURES.lmstudioReasoningText.file, false),
              lmsTextFrag = await replayFixture(RECORDED_FIXTURES.lmstudioReasoningText.file, true);

        expect(lmsTextFrag.messages).toEqual(lmsTextFull.messages);
        expect(lmsTextFull.messages).toHaveLength(1);
        expect(lmsTextFull.messages[0].id).toBe('chatcmpl-hjy6cm6gzbq1mgsdeajhdi');
        expect(lmsTextFull.messages[0].status).toBe('complete');
        expect(lmsTextFull.messages[0].parts.map(p => p.type)).toEqual(['reasoning', 'text']);
        expect(lmsTextFull.messages[0].parts[0].text).toContain('17 * 23');
        expect(lmsTextFull.messages[0].parts[1].text).toContain('391');
        expect(lmsTextFull.messages[0].metadata.usage).toMatchObject({
            completion_tokens: 83,
            prompt_tokens    : 81,
            total_tokens     : 164
        });

        // Server 2b: LM Studio 0.4.28+2 (gpt-oss-20b MLX) — reasoning + token-by-token streamed tool call fragments
        const lmsToolFull = await replayFixture(RECORDED_FIXTURES.lmstudioStreamedTool.file, false),
              lmsToolFrag = await replayFixture(RECORDED_FIXTURES.lmstudioStreamedTool.file, true);

        expect(lmsToolFrag.messages).toEqual(lmsToolFull.messages);
        expect(lmsToolFull.messages).toHaveLength(1);
        expect(lmsToolFull.messages[0].id).toBe('chatcmpl-lded5atr9aja22648emf');
        expect(lmsToolFull.messages[0].parts.map(p => p.type)).toEqual(['reasoning', 'toolCall']);
        expect(lmsToolFull.messages[0].parts[1]).toMatchObject({
            args      : '{"city":"Berlin"}',
            id        : '979805744',
            name      : 'get_weather',
            parsedArgs: {city: 'Berlin'},
            status    : 'waiting',
            type      : 'toolCall'
        });
        expect(lmsToolFull.messages[0].metadata.usage).toMatchObject({
            completion_tokens: 41,
            prompt_tokens    : 160,
            total_tokens     : 201
        })
    });

    test('translates reasoning_content deltas (DeepSeek/vLLM style) and falls back to reasoning when reasoning_content is empty', async () => {
        const server = await startServer(async (req, res) => {
            await readBody(req);
            res.writeHead(200, {'Content-Type': 'text/event-stream'});
            res.end(toSse([
                {id: 'cmpl-rc', choices: [{index: 0, delta: {reasoning_content: 'Step 1. '}, finish_reason: null}]},
                {id: 'cmpl-rc', choices: [{index: 0, delta: {reasoning: 'Step 2.', reasoning_content: ''}, finish_reason: null}]},
                {id: 'cmpl-rc', choices: [{index: 0, delta: {content: 'Done.'}, finish_reason: null}]},
                {id: 'cmpl-rc', choices: [{index: 0, delta: {}, finish_reason: 'stop'}]}
            ]))
        });

        try {
            const agent = Neo.create(OpenAiCompatible, {url: server.url});
            await agent.run(
                {messages: [{content: 'Think', id: 'u1', role: 'user'}]},
                {onEvents: events => reducer.apply(events)}
            );

            const msg = store.get('cmpl-rc');
            expect(msg.parts.map(p => p.type)).toEqual(['reasoning', 'text']);
            expect(msg.parts[0].text).toBe('Step 1. Step 2.');
            expect(msg.parts[1].text).toBe('Done.');
            agent.destroy()
        } finally {
            await server.close()
        }
    });
});
