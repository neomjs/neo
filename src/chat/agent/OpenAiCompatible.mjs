import Base              from './Base.mjs';
import EventStreamParser from '../../data/parser/EventStream.mjs';
import Pipeline          from '../../data/Pipeline.mjs';
import StreamConnection  from '../../data/connection/Stream.mjs';
import {generateUUID}    from '../../util/UUID.mjs';
import {isDescriptor}    from '../../core/ConfigSymbols.mjs';

/**
 * @summary Translates OpenAI-compatible `/v1/chat/completions` SSE streams into AG-UI events for {@link Neo.chat.Session}.
 *
 * Connects any OpenAI-compatible server (llama.cpp, vLLM, LM Studio, Ollama, or a hosted proxy) to the Neo chat stack
 * using {@link Neo.data.Pipeline}, {@link Neo.data.connection.Stream}, and {@link Neo.data.parser.EventStream}. Views
 * and sessions stay strictly on the AG-UI vocabulary while this adapter converts outgoing messages/tools and incoming
 * text, reasoning (`reasoning_content` / `reasoning`), interleaved indexed tool calls, `finish_reason`, and `usage`.
 *
 * **Security warning — never embed an API key in a browser app:** Any secret passed in {@link #headers} inside a
 * client-side Neo app is visible to every user via browser DevTools and bundled assets. In production, point
 * {@link #url} at your own server endpoint (for example `'/api/chat/completions'`) that attaches credentials
 * server-side, or inject short-lived session credentials through {@link #pipelineConfig} `interceptors`:
 *
 * ```javascript
 * // Production: route through your own backend proxy instead of putting API keys in the browser
 * const agent = Neo.create(Neo.chat.agent.OpenAiCompatible, {
 *     model: 'gpt-4o-mini',
 *     url  : '/api/chat/completions'
 * });
 * ```
 *
 * **Quick local example** streaming a local model answer into a {@link Neo.component.markdown.Component}
 * (enable CORS on your local server for browser dev, e.g. `OLLAMA_ORIGINS="*"` for Ollama or Enable CORS in LM Studio):
 *
 * ```javascript
 * import Markdown         from 'neo.mjs/src/component/markdown/Component.mjs';
 * import OpenAiCompatible from 'neo.mjs/src/chat/agent/OpenAiCompatible.mjs';
 * import Viewport         from 'neo.mjs/src/container/Viewport.mjs';
 *
 * class ChatViewport extends Viewport {
 *     static config = {
 *         className: 'MyApp.view.ChatViewport',
 *         items    : [{module: Markdown, reference: 'answer', value: ''}]
 *     }
 *
 *     onConstructed() {
 *         super.onConstructed();
 *
 *         const view  = this.getReference('answer'),
 *               agent = Neo.create(OpenAiCompatible, {
 *                   model: 'gemma4:31b',
 *                   url  : 'http://127.0.0.1:11434/v1/chat/completions'
 *               });
 *
 *         agent.run({
 *             messages: [{id: 'u1', role: 'user', content: 'Explain Neo.mjs workers in two bullet points.'}]
 *         }, {
 *             onEvents(events) {
 *                 for (const event of events) {
 *                     if (event.type === 'TEXT_MESSAGE_CONTENT') {
 *                         view.value = (view.value || '') + event.delta
 *                     }
 *                 }
 *             }
 *         })
 *     }
 * }
 * ```
 *
 * Subclasses customize the outgoing JSON payload via {@link #getRequestBody} and parse vendor-specific delta fields
 * via {@link #translateDelta}.
 *
 * @class Neo.chat.agent.OpenAiCompatible
 * @extends Neo.chat.agent.Base
 */
class OpenAiCompatible extends Base {
    static config = {
        /**
         * @member {String} className='Neo.chat.agent.OpenAiCompatible'
         * @protected
         */
        className: 'Neo.chat.agent.OpenAiCompatible',
        /**
         * @member {String} ntype='chat-agent-openai-compatible'
         * @protected
         */
        ntype: 'chat-agent-openai-compatible',
        /**
         * Maps OpenAI `finish_reason` strings to completion directives (`{endRun, metadata, toolCalls}`),
         * method names on this instance, or functions `(state, finishReason) => events`.
         * Merged shallowly entry by entry so subclasses can add or replace individual reasons.
         * Read during a run.
         * @member {Object} finishReasons
         */
        finishReasons: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {
                content_filter: {endRun: true, metadata: {finishReason: 'content_filter'}},
                length        : {endRun: true, metadata: {finishReason: 'length'}},
                stop          : {endRun: true},
                tool_calls    : {endRun: true, toolCalls: true}
            }
        },
        /**
         * Optional HTTP headers sent with each run request. Read when a run starts.
         * Never place long-lived API secrets here in browser-distributed apps.
         * @member {Object|null} headers=null
         */
        headers: null,
        /**
         * Model identifier sent in the `/v1/chat/completions` request body when set. Read when a run starts.
         * @member {String|null} model=null
         */
        model: null,
        /**
         * Configuration used to build a per-run {@link Neo.data.Pipeline}.
         * Merged deeply so adding `interceptors` keeps `connection.Stream` (`POST`) and `parser.EventStream` (`json: true`).
         * Read when a run starts.
         * @member {Object} pipelineConfig
         */
        pipelineConfig: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                connection: {
                    method: 'POST',
                    module: StreamConnection
                },
                parser: {
                    json  : true,
                    module: EventStreamParser
                }
            }
        },
        /**
         * Maps AG-UI message roles to OpenAI chat completion roles.
         * Merged shallowly entry by entry so subclasses can add, remap, or remove (`null`) roles.
         * Unknown roles are omitted and warned once. Read during a run.
         * @member {Object} roles
         */
        roles: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {
                assistant: 'assistant',
                developer: 'developer',
                system   : 'system',
                tool     : 'tool',
                user     : 'user'
            }
        },
        /**
         * Optional system instruction prepended as the first `{role: 'system', content}` message.
         * Omitted when unset. Read when a run starts.
         * @member {String|null} systemPrompt=null
         */
        systemPrompt: null,
        /**
         * Optional sampling temperature forwarded in the request body when set. Read when a run starts.
         * @member {Number|null} temperature=null
         */
        temperature: null,
        /**
         * AG-UI tool descriptors (`{name, description, parameters}`) serialized as OpenAI function tools.
         * Read when a run starts.
         * @member {Object[]} tools=[]
         */
        tools: [],
        /**
         * Endpoint URL accepting OpenAI-compatible `POST /v1/chat/completions` streaming requests.
         * Required before calling {@link #run}. Read when a run starts.
         * @member {String|null} url=null
         */
        url: null
    }

    /**
     * Tracks unsupported outgoing file/binary MIME types already reported via `console.warn`.
     * @member {Set<String>} #warnedFileTypes=new Set()
     * @private
     */
    #warnedFileTypes = new Set()
    /**
     * Tracks unknown AG-UI message roles already reported via `console.warn`.
     * @member {Set<String>} #warnedRoles=new Set()
     * @private
     */
    #warnedRoles = new Set()

    /**
     * @summary Builds the HTTP header map for one run from {@link #headers}.
     * @param {Object} input AG-UI `RunAgentInput` payload
     * @returns {Object} Shallow-copied headers object (empty object when {@link #headers} is unset)
     * @protected
     */
    buildHeaders(input) {
        return Neo.isObject(this.headers) ? {...this.headers} : {}
    }

    /**
     * @summary Closes an open reasoning block, attaching optional message-level `metadata` to `REASONING_END`.
     * @param {Object}      data                 Close payload
     * @param {Object[]}    data.events          Event buffer for the current batch
     * @param {Object|null} [data.metadata=null] Optional metadata merged onto the message on close
     * @param {Object}      data.state           Active run translation state
     * @returns {void}
     * @protected
     */
    closeReasoning({events, metadata=null, state}) {
        if (!state.reasoningOpen) return;

        let timestamp = Date.now(),
            endEvent  = {messageId: state.reasoningId, timestamp, type: 'REASONING_END'};

        if (metadata) endEvent.metadata = metadata;

        events.push(
            {messageId: state.reasoningId, timestamp, type: 'REASONING_MESSAGE_END'},
            endEvent
        );
        state.reasoningOpen = false
    }

    /**
     * @summary Emits `TOOL_CALL_END` (and any deferred start/args) for every still-open tool call.
     * @param {Object}   state  Active run translation state
     * @param {Object[]} events Event buffer for the current batch
     * @returns {void}
     * @protected
     */
    closeToolCalls(state, events) {
        let entries = state.toolCallList.slice().sort((a, b) => a.index - b.index || a.order - b.order),
            entry;

        for (entry of entries) {
            if (entry.ended) continue;

            if (!entry.started) {
                events.push({
                    parentMessageId: state.messageId,
                    toolCallId     : entry.id,
                    toolCallName   : entry.name,
                    type           : 'TOOL_CALL_START'
                });
                entry.started = true;

                if (entry.pendingArgs) {
                    events.push({delta: entry.pendingArgs, toolCallId: entry.id, type: 'TOOL_CALL_ARGS'});
                    entry.pendingArgs = ''
                }
            }

            events.push({toolCallId: entry.id, type: 'TOOL_CALL_END'});
            entry.ended = true
        }
    }

    /**
     * @summary Converts one AG-UI content or attachment part into an OpenAI multimodal content part.
     * Image files become `{type: 'image_url', image_url: {url}}`; non-image files are omitted and warned once.
     * @param {Object} part AG-UI content, `binary`, or `file` part
     * @returns {Object|null} OpenAI content part, or `null` when omitted
     * @protected
     */
    convertContentPart(part) {
        let me = this,
            mimeType, url, warnKey;

        if (!part || typeof part !== 'object') return null;

        if (part.type === 'text') {
            return {text: part.text ?? '', type: 'text'}
        }

        if (part.type === 'image_url' && part.image_url?.url) {
            return {image_url: {...part.image_url}, type: 'image_url'}
        }

        if (part.type === 'binary' || part.type === 'file') {
            mimeType = part.mimeType ?? part.mime_type ?? '';
            url      = part.url || (part.data && mimeType ? `data:${mimeType};base64,${part.data}` : null);

            if (typeof mimeType === 'string' && mimeType.toLowerCase().startsWith('image/') && url) {
                return {image_url: {url}, type: 'image_url'}
            }

            warnKey = mimeType || part.type;
            if (!me.#warnedFileTypes.has(warnKey)) {
                me.#warnedFileTypes.add(warnKey);
                console.warn(`Neo.chat.agent.OpenAiCompatible: omitting unsupported or incomplete file part "${warnKey}"`)
            }
            return null
        }

        return null
    }

    /**
     * @summary Converts one AG-UI message into an OpenAI `/v1/chat/completions` message object.
     * Unknown roles are omitted and warned once; non-image files are omitted and warned once.
     * @param {Object} message AG-UI message object from `input.messages`
     * @returns {Object|null} OpenAI message object, or `null` when omitted
     * @protected
     */
    convertMessage(message) {
        let me         = this,
            roles      = me.roles || {},
            sourceRole = message?.role,
            mappedRole = sourceRole ? roles[sourceRole] : null,
            content, converted, out, rawCalls, rawContent, textParts, toolCallId;

        if (!message || typeof message !== 'object') return null;

        if (!mappedRole) {
            if (sourceRole && !me.#warnedRoles.has(sourceRole)) {
                me.#warnedRoles.add(sourceRole);
                console.warn(`Neo.chat.agent.OpenAiCompatible: omitting message with unknown role "${sourceRole}"`)
            }
            return null
        }

        if (mappedRole === 'tool') {
            toolCallId = message.toolCallId ?? message.tool_call_id ?? '';
            content    = typeof message.content === 'string'
                ? message.content
                : JSON.stringify(message.content ?? '');

            return {content, role: 'tool', tool_call_id: toolCallId}
        }

        rawContent = Array.isArray(message.content)
            ? message.content
            : (Array.isArray(message.parts) ? message.parts : message.content);

        if (Array.isArray(rawContent)) {
            converted = [];
            for (const part of rawContent) {
                let item = me.convertContentPart(part);
                if (item) converted.push(item)
            }

            if (converted.length === 0) {
                content = ''
            } else if (converted.every(item => item.type === 'text')) {
                content = converted.map(item => item.text).join('')
            } else {
                content = converted
            }
        } else {
            content = typeof rawContent === 'string' ? rawContent : ''
        }

        out = {content, role: mappedRole};

        rawCalls = Array.isArray(message.toolCalls)
            ? message.toolCalls
            : (Array.isArray(message.tool_calls)
                ? message.tool_calls
                : (Array.isArray(message.parts) ? message.parts.filter(part => part?.type === 'toolCall') : null));

        if (mappedRole === 'assistant' && rawCalls?.length > 0) {
            out.tool_calls = rawCalls.map(tc => {
                let args = tc.function?.arguments ?? tc.args ?? '';

                return {
                    function: {
                        arguments: typeof args === 'string' ? args : JSON.stringify(args),
                        name     : tc.function?.name ?? tc.name ?? ''
                    },
                    id  : tc.id ?? '',
                    type: 'function'
                }
            });

            if (out.content === '') out.content = null
        } else if (Array.isArray(out.content)) {
            textParts = out.content.filter(item => item.type === 'text');
            if (textParts.length === out.content.length) {
                out.content = textParts.map(item => item.text).join('')
            }
        }

        return out
    }

    /**
     * @summary Serializes configured {@link #tools} and per-run `input.tools` into OpenAI function tool descriptors.
     * @param {Object} input AG-UI `RunAgentInput` payload
     * @returns {Object[]} OpenAI `{type: 'function', function}` tool array
     * @protected
     */
    convertTools(input) {
        let me       = this,
            combined = [],
            seen     = new Map(),
            entry, fn, item, name;

        for (const list of [me.tools, input?.tools]) {
            if (!Array.isArray(list)) continue;

            for (item of list) {
                if (!item || typeof item !== 'object') continue;

                if (item.type === 'function' && Neo.isObject(item.function)) {
                    fn    = item.function;
                    entry = {function: {...fn}, type: 'function'}
                } else if (item.name) {
                    fn = {name: item.name};
                    if (item.description != null) fn.description = item.description;
                    if (item.parameters  != null) fn.parameters  = item.parameters;
                    entry = {function: fn, type: 'function'}
                } else {
                    continue
                }

                name = entry.function.name;
                if (name && seen.has(name)) {
                    combined[seen.get(name)] = entry
                } else {
                    if (name) seen.set(name, combined.length);
                    combined.push(entry)
                }
            }
        }

        return combined
    }

    /**
     * @summary Builds a fresh per-run {@link Neo.data.Pipeline} from {@link #pipelineConfig}.
     * @returns {Neo.data.Pipeline} Configured pipeline instance for one run
     * @protected
     */
    createPipeline() {
        let config = Neo.clone(this.pipelineConfig || {}, true);

        config.connection = {
            method: 'POST',
            module: StreamConnection,
            ...(config.connection || {})
        };
        config.parser = {
            json  : true,
            module: EventStreamParser,
            ...(config.parser || {})
        };

        return Neo.create(Pipeline, config)
    }

    /**
     * @summary Initializes mutable per-run translation state with stable identifiers.
     * @param {Object} input AG-UI `RunAgentInput` payload
     * @returns {Object} Run translation state object
     * @protected
     */
    createRunState(input) {
        return {
            finishReason  : null,
            hadError      : false,
            hasReasoning  : false,
            messageId     : null,
            reasoningId   : null,
            reasoningIndex: 0,
            reasoningOpen : false,
            runId         : input?.runId    || generateUUID(),
            started       : false,
            textStarted   : false,
            threadId      : input?.threadId || generateUUID(),
            toolCallList  : [],
            toolCalls     : new Map(),
            usage         : null
        }
    }

    /**
     * @summary Delivers a non-empty AG-UI event array to `onEvents` unless `signal` is already aborted.
     * @param {Object}           data          Delivery payload
     * @param {Object[]}         data.events   AG-UI events to deliver
     * @param {Function|null}    data.onEvents Callback receiving the event batch
     * @param {AbortSignal|null} data.signal   Optional cancellation signal
     * @returns {void}
     * @protected
     */
    emitEvents({events, onEvents, signal}) {
        if (!signal?.aborted && Neo.isFunction(onEvents) && events.length > 0) {
            onEvents(events)
        }
    }

    /**
     * @summary Produces the closing AG-UI events at stream EOF, attaching `finishReason` and `usage` metadata to the last message event.
     * Emits `RUN_ERROR` when the stream closed without any `finish_reason`.
     * @param {Object} state Active run translation state
     * @returns {Object[]} Closing AG-UI events for this run
     * @protected
     */
    finalizeRun(state) {
        let me     = this,
            events = [],
            directive, endEvent, metadata;

        if (state.hadError) return events;

        if (!state.finishReason) {
            events.push({
                code   : 'STREAM_INCOMPLETE',
                message: 'OpenAI-compatible stream ended before finish_reason',
                type   : 'RUN_ERROR'
            });
            return events
        }

        directive = me.resolveFinishReason(state.finishReason, state);

        if (Array.isArray(directive)) {
            return directive
        }

        metadata = {};
        if (Neo.isObject(directive?.metadata)) Object.assign(metadata, directive.metadata);
        if (Neo.isObject(state.usage))         metadata.usage = state.usage;
        if (Object.keys(metadata).length === 0) metadata = null;

        state.messageId ??= generateUUID();

        if (state.textStarted) {
            me.closeReasoning({events, state});
            me.closeToolCalls(state, events);
            endEvent = {messageId: state.messageId, type: 'TEXT_MESSAGE_END'};
            if (metadata) endEvent.metadata = metadata;
            events.push(endEvent)
        } else if (state.toolCallList.length > 0) {
            me.closeReasoning({events, state});
            me.closeToolCalls(state, events);
            endEvent = {messageId: state.messageId, type: 'TEXT_MESSAGE_END'};
            if (metadata) endEvent.metadata = metadata;
            events.push(endEvent)
        } else if (state.reasoningOpen) {
            me.closeReasoning({events, metadata, state})
        } else if (state.hasReasoning) {
            endEvent = {messageId: state.messageId, type: 'TEXT_MESSAGE_END'};
            if (metadata) endEvent.metadata = metadata;
            events.push(endEvent)
        } else {
            endEvent = {messageId: state.messageId, type: 'TEXT_MESSAGE_END'};
            if (metadata) endEvent.metadata = metadata;
            events.push(
                {messageId: state.messageId, role: 'assistant', type: 'TEXT_MESSAGE_START'},
                endEvent
            )
        }

        if (directive?.endRun !== false) {
            events.push({runId: state.runId, threadId: state.threadId, type: 'RUN_FINISHED'})
        }

        return events
    }

    /**
     * @summary Builds the JSON request body posted to `/v1/chat/completions`.
     * Override in subclasses to attach server-specific fields (for example `stream_options` or vendor parameters).
     * @param {Object} input AG-UI `RunAgentInput` payload
     * @returns {Object} OpenAI chat completions request body
     */
    getRequestBody(input) {
        let me       = this,
            messages = [],
            body, converted, tools;

        if (typeof me.systemPrompt === 'string' && me.systemPrompt.length > 0) {
            messages.push({content: me.systemPrompt, role: 'system'})
        }

        if (Array.isArray(input?.messages)) {
            for (const message of input.messages) {
                converted = me.convertMessage(message);
                if (converted) messages.push(converted)
            }
        }

        body = {messages, stream: true};

        if (me.model != null && me.model !== '') body.model       = me.model;
        if (me.temperature != null)              body.temperature = me.temperature;

        tools = me.convertTools(input);
        if (tools.length > 0) body.tools = tools;

        return body
    }

    /**
     * @summary Resolves the configured {@link #finishReasons} entry for `finishReason`.
     * @param {String} finishReason OpenAI `choice.finish_reason` value
     * @param {Object} state        Active run translation state
     * @returns {Object|Object[]} Completion directive object or custom AG-UI event array
     * @protected
     */
    resolveFinishReason(finishReason, state) {
        let me    = this,
            entry = me.finishReasons?.[finishReason];

        if (Neo.isFunction(entry)) return entry.call(me, state, finishReason);
        if (typeof entry === 'string' && Neo.isFunction(me[entry])) return me[entry](state, finishReason);
        if (Neo.isObject(entry)) return entry;

        return {endRun: true, metadata: {finishReason}}
    }

    /**
     * @summary Executes one streaming `/v1/chat/completions` request and delivers translated AG-UI event batches.
     * Resolves when the answer finishes, fails with `RUN_ERROR`, or is aborted via `signal`.
     * @param {Object}      [input={}]         AG-UI `RunAgentInput` payload
     * @param {Object}      [options={}]       Streaming callbacks and cancellation options
     * @param {Function}    [options.onEvents] Callback invoked with each translated AG-UI event array
     * @param {AbortSignal} [options.signal]   Optional abort signal cancelling the request and silencing further callbacks
     * @returns {Promise<void>} Resolves once the run finishes, errors, or aborts
     */
    async run(input={}, {onEvents, signal}={}) {
        let me = this,
            body, headers, onData, pipeline, result, state;

        if (!me.url) {
            throw new Error('Neo.chat.agent.OpenAiCompatible: url config is required')
        }

        if (signal?.aborted) return;

        state    = me.createRunState(input);
        body     = me.getRequestBody(input);
        headers  = me.buildHeaders(input);
        pipeline = me.createPipeline();

        onData = batch => {
            if (signal?.aborted) return;

            let events = [],
                items  = Array.isArray(batch) ? batch : [batch],
                chunk, translated;

            for (const item of items) {
                chunk = item && typeof item === 'object' && Object.hasOwn(item, 'data') ? item.data : item;
                if (!chunk || typeof chunk !== 'object') continue;

                translated = me.translateChunk(chunk, state);
                if (translated.length > 0) events.push(...translated)
            }

            me.emitEvents({events, onEvents, signal})
        };

        pipeline.on('data', onData);

        try {
            await pipeline.ready();
            if (signal?.aborted) return;

            result = await pipeline.read({
                body,
                headers,
                method: 'POST',
                signal,
                url   : me.url
            });

            if (signal?.aborted || result?.aborted) return;

            me.emitEvents({events: me.finalizeRun(state), onEvents, signal})
        } catch (error) {
            if (signal?.aborted || error?.name === 'AbortError') return;

            me.emitEvents({
                events: [{
                    code   : error?.code ?? null,
                    message: error?.message || String(error ?? 'OpenAI-compatible stream failed'),
                    type   : 'RUN_ERROR'
                }],
                onEvents,
                signal
            })
        } finally {
            pipeline.un('data', onData);
            pipeline.destroy()
        }
    }

    /**
     * @summary Translates one parsed OpenAI SSE chunk object into zero or more AG-UI events.
     * @param {Object} chunk Parsed JSON object from one SSE `data:` frame
     * @param {Object} state Active run translation state
     * @returns {Object[]} Translated AG-UI events for this chunk
     * @protected
     */
    translateChunk(chunk, state) {
        let me     = this,
            events = [],
            choice, deltaEvents;

        if (!state.started) {
            state.started = true;
            events.push({runId: state.runId, threadId: state.threadId, type: 'RUN_STARTED'})
        }

        if (chunk.error) {
            state.hadError = true;
            events.push({
                code   : chunk.error?.code ?? null,
                message: chunk.error?.message || String(chunk.error),
                type   : 'RUN_ERROR'
            });
            return events
        }

        if (!state.messageId) {
            state.messageId = typeof chunk.id === 'string' && chunk.id.length > 0 ? chunk.id : generateUUID()
        }

        if (Neo.isObject(chunk.usage)) {
            state.usage = chunk.usage
        }

        choice = Array.isArray(chunk.choices) ? chunk.choices[0] : null;
        if (!choice || typeof choice !== 'object') return events;

        if (Neo.isObject(choice.delta)) {
            deltaEvents = me.translateDelta(choice.delta, state);
            if (Array.isArray(deltaEvents) && deltaEvents.length > 0) events.push(...deltaEvents)
        }

        if (typeof choice.finish_reason === 'string' && choice.finish_reason.length > 0) {
            state.finishReason = choice.finish_reason
        }

        return events
    }

    /**
     * @summary Translates one OpenAI `choice.delta` object (reasoning, text, indexed tool calls) into AG-UI events.
     * Override in subclasses to extract vendor-specific delta fields alongside `super.translateDelta(delta, state)`.
     * @param {Object} delta OpenAI `choices[0].delta` payload
     * @param {Object} state Active run translation state
     * @returns {Object[]} Translated AG-UI events for this delta
     */
    translateDelta(delta, state) {
        let me        = this,
            events    = [],
            reasoning = typeof delta.reasoning_content === 'string'
                ? delta.reasoning_content
                : (typeof delta.reasoning === 'string' ? delta.reasoning : ''),
            args, entry, fn, index, name, timestamp;

        if (reasoning.length > 0) {
            if (!state.reasoningOpen) {
                timestamp            = Date.now();
                state.reasoningId    = state.reasoningIndex === 0
                    ? `${state.messageId}-reasoning`
                    : `${state.messageId}-reasoning-${state.reasoningIndex}`;
                state.reasoningIndex++;
                state.reasoningOpen  = true;
                state.hasReasoning   = true;

                events.push(
                    {messageId: state.reasoningId, timestamp, type: 'REASONING_START'},
                    {messageId: state.reasoningId, role: 'reasoning', timestamp, type: 'REASONING_MESSAGE_START'}
                )
            }

            events.push({delta: reasoning, messageId: state.reasoningId, type: 'REASONING_MESSAGE_CONTENT'})
        }

        if (typeof delta.content === 'string' && delta.content.length > 0) {
            if (state.reasoningOpen) me.closeReasoning({events, state});

            if (!state.textStarted) {
                state.textStarted = true;
                events.push({messageId: state.messageId, role: 'assistant', type: 'TEXT_MESSAGE_START'})
            }

            events.push({delta: delta.content, messageId: state.messageId, type: 'TEXT_MESSAGE_CONTENT'})
        }

        if (Array.isArray(delta.tool_calls)) {
            if (state.reasoningOpen) me.closeReasoning({events, state});

            for (const tc of delta.tool_calls) {
                if (!tc || typeof tc !== 'object') continue;

                index = Number.isInteger(tc.index) ? tc.index : 0;
                entry = state.toolCalls.get(index);

                // Some servers (e.g. Ollama) emit each parallel tool call with index: 0 and a distinct non-empty id
                if (entry && entry.hasServerId && typeof tc.id === 'string' && tc.id.length > 0 && tc.id !== entry.id) {
                    if (entry.started && !entry.ended) {
                        events.push({toolCallId: entry.id, type: 'TOOL_CALL_END'});
                        entry.ended = true
                    }
                    entry = null
                }

                if (!entry) {
                    let hasServerId = typeof tc.id === 'string' && tc.id.length > 0;
                    entry = {
                        ended      : false,
                        hasServerId,
                        id         : hasServerId ? tc.id : `${state.messageId}-tool-${index}`,
                        index,
                        name       : '',
                        order      : state.toolCallList.length,
                        pendingArgs: '',
                        started    : false
                    };
                    state.toolCalls.set(index, entry);
                    state.toolCallList.push(entry)
                }

                fn   = tc.function;
                name = typeof fn?.name === 'string' ? fn.name : '';
                args = typeof fn?.arguments === 'string' ? fn.arguments : '';

                if (name && !entry.name) entry.name = name;

                if (!entry.started) {
                    if (entry.name) {
                        events.push({
                            parentMessageId: state.messageId,
                            toolCallId     : entry.id,
                            toolCallName   : entry.name,
                            type           : 'TOOL_CALL_START'
                        });
                        entry.started = true;

                        if (entry.pendingArgs) {
                            events.push({delta: entry.pendingArgs, toolCallId: entry.id, type: 'TOOL_CALL_ARGS'});
                            entry.pendingArgs = ''
                        }
                    } else if (args.length > 0) {
                        entry.pendingArgs += args;
                        args = ''
                    }
                }

                if (entry.started && args.length > 0) {
                    events.push({delta: args, toolCallId: entry.id, type: 'TOOL_CALL_ARGS'})
                }
            }
        }

        return events
    }
}

export default Neo.setupClass(OpenAiCompatible);
