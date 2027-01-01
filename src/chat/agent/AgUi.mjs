import Base              from './Base.mjs';
import EventStreamParser from '../../data/parser/EventStream.mjs';
import Pipeline          from '../../data/Pipeline.mjs';
import StreamConnection  from '../../data/connection/Stream.mjs';
import {generateUUID}    from '../../util/UUID.mjs';
import {isDescriptor}    from '../../core/ConfigSymbols.mjs';

/**
 * @summary Connects {@link Neo.chat.Session} to any AG-UI HTTP+SSE agent endpoint over {@link Neo.data.Pipeline}.
 *
 * Posts an AG-UI `RunAgentInput` JSON body via {@link Neo.data.connection.Stream} and forwards parsed AG-UI events
 * from {@link Neo.data.parser.EventStream} directly to `onEvents` without translating payloads. Each {@link #run}
 * builds a fresh per-run {@link Neo.data.Pipeline} in the App worker, supports cooperative cancellation via
 * `AbortSignal`, converts HTTP/transport failures and truncated streams into `RUN_ERROR`, and destroys the pipeline
 * on exit.
 *
 * **Security warning — never embed an API key in a browser app:** Any secret passed in {@link #headers} inside a
 * client-side Neo app is visible via browser DevTools and bundled assets. In production, point {@link #url} at your
 * own backend proxy that attaches credentials server-side, or inject short-lived session credentials through
 * {@link #pipelineConfig} `interceptors`.
 *
 * Subclasses override {@link #getRequestBody} to customize the posted wire payload, {@link #buildHeaders} for request
 * headers, {@link #mergeTools} for tool descriptors, {@link #createPipeline} for pipeline construction, or
 * {@link #extractEvents} for custom SSE payload unwrapping.
 *
 * @class Neo.chat.agent.AgUi
 * @extends Neo.chat.agent.Base
 */
class AgUi extends Base {
    static config = {
        /**
         * @member {String} className='Neo.chat.agent.AgUi'
         * @protected
         */
        className: 'Neo.chat.agent.AgUi',
        /**
         * @member {String} ntype='chat-agent-ag-ui'
         * @protected
         */
        ntype: 'chat-agent-ag-ui',
        /**
         * Optional HTTP headers sent with each run request. Read when a run starts.
         * Never place long-lived API secrets here in browser-distributed apps.
         * @member {Object|null} headers=null
         */
        headers: null,
        /**
         * Configuration used to build a per-run {@link Neo.data.Pipeline}.
         * Merged deeply so adding `interceptors` keeps `connection.Stream` (`POST`) and `parser.EventStream` (`json: true`).
         * The default connection opts into bounded refusal capture with `captureErrorBody: true`; inherited
         * {@link Neo.chat.agent.Base#formatRunError} formats marked errors for `RUN_ERROR` and preserves interceptor messages.
         * Read when a run starts.
         * @member {Object} pipelineConfig
         */
        pipelineConfig: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                connection: {
                    captureErrorBody: true,
                    method          : 'POST',
                    module          : StreamConnection
                },
                parser: {
                    json  : true,
                    module: EventStreamParser
                }
            }
        },
        /**
         * AG-UI tool descriptors (`{name, description, parameters}`) merged into every run's `input.tools`.
         * Read when a run starts.
         * @member {Object[]} tools=[]
         */
        tools: [],
        /**
         * Endpoint URL accepting AG-UI `RunAgentInput` POST requests and streaming SSE AG-UI events.
         * Required before calling {@link #run}. Read when a run starts.
         * @member {String|null} url=null
         */
        url: null
    }

    /**
     * Active per-run abort controllers aborted on {@link #destroy}.
     * @member {Set<AbortController>} #activeRuns
     * @private
     */
    #activeRuns = new Set()

    /**
     * @summary Builds the HTTP header map for one run, defaulting `Accept` to `text/event-stream` without clobbering caller headers.
     * @param {Object} input AG-UI `RunAgentInput` payload
     * @returns {Object} Shallow-copied headers object for the stream request
     * @protected
     */
    buildHeaders(input) {
        let headers   = Neo.isObject(this.headers) ? {...this.headers} : {},
            hasAccept = Object.keys(headers).some(key => key.toLowerCase() === 'accept');

        if (!hasAccept) {
            headers.Accept = 'text/event-stream'
        }

        return headers
    }

    /**
     * @summary Builds a fresh per-run {@link Neo.data.Pipeline} from {@link #pipelineConfig}.
     * @returns {Neo.data.Pipeline} Configured pipeline instance for one run
     * @protected
     */
    createPipeline() {
        return Neo.create(Pipeline, Neo.mergeConfig(
            this.constructor.config.pipelineConfig,
            this.pipelineConfig || {},
            'deep'
        ))
    }

    /**
     * @summary Aborts every in-flight run before tearing down the agent instance.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        for (const controller of this.#activeRuns) {
            controller.abort()
        }

        this.#activeRuns.clear();
        super.destroy(...args)
    }

    /**
     * @summary Delivers a non-empty AG-UI event array to `onEvents` unless destroyed or aborted.
     * @param {Object}           data          Delivery payload
     * @param {Object[]}         data.events   AG-UI events to deliver
     * @param {Function|null}    data.onEvents Callback receiving the event batch
     * @param {AbortSignal|null} data.signal   Optional cancellation signal
     * @returns {void}
     * @protected
     */
    emitEvents({events, onEvents, signal}) {
        if (!this.isDestroying && !this.isDestroyed && !signal?.aborted && Neo.isFunction(onEvents) && events.length > 0) {
            onEvents(events)
        }
    }

    /**
     * @summary Unwraps an {@link Neo.data.parser.EventStream} batch and keeps valid AG-UI event objects.
     * @param {*} payload Parsed SSE batch emitted by the pipeline
     * @returns {Object[]} Ordered valid AG-UI event objects with truthy `type` fields
     * @protected
     */
    extractEvents(payload) {
        return Array.isArray(payload) ? payload.map(item => item?.data).filter(event => event?.type) : []
    }

    /**
     * @summary Builds the outgoing AG-UI `RunAgentInput` JSON body, preserving all input fields and defaulting `protocolVersion` to `'1.0'`.
     * @param {Object} [input={}] AG-UI `RunAgentInput` payload
     * @returns {Object} Outgoing `RunAgentInput` request body
     */
    getRequestBody(input={}) {
        let payload = input ?? {};

        return {
            context        : [],
            forwardedProps : {},
            messages       : [],
            protocolVersion: '1.0',
            ...payload,
            runId   : payload.runId    || generateUUID(),
            threadId: payload.threadId || generateUUID(),
            tools   : this.mergeTools(payload)
        }
    }

    /**
     * @summary Merges configured {@link #tools} with per-run `input.tools`, deduplicating by tool `name`.
     * @param {Object} input AG-UI `RunAgentInput` payload
     * @returns {Object[]} Merged AG-UI tool descriptors
     * @protected
     */
    mergeTools(input) {
        return [...new Map([...(this.tools || []), ...(input?.tools || [])].map(tool => [tool.name, tool])).values()]
    }

    /**
     * @summary Executes one AG-UI HTTP+SSE run and forwards parsed AG-UI event batches to `onEvents`.
     * Resolves when the stream completes, fails with `RUN_ERROR`, is cancelled via `signal`, or the agent is destroyed.
     * @param {Object}      [input={}]         AG-UI `RunAgentInput` payload
     * @param {Object}      [options={}]       Streaming callbacks and cancellation options
     * @param {Function}    [options.onEvents] Callback invoked with each ordered AG-UI event array
     * @param {AbortSignal} [options.signal]   Optional abort signal cancelling the request and silencing further callbacks
     * @returns {Promise<void>} Resolves once the run finishes, errors, or aborts
     */
    async run(input={}, {onEvents, signal}={}) {
        let me               = this,
            sawTerminalEvent = false,
            body, controller, headers, onData, onExternalAbort, onRunAbort, pipeline, result, runId, runSignal;

        if (me.isDestroying || me.isDestroyed) return;

        if (!me.url) {
            throw new Error('Neo.chat.agent.AgUi: url config is required')
        }

        if (signal?.aborted) return;

        body       = me.getRequestBody(input);
        headers    = me.buildHeaders(input);
        runId      = body?.runId || input?.runId || null;
        pipeline   = me.createPipeline();
        controller = new AbortController();
        runSignal  = controller.signal;

        onExternalAbort = () => controller.abort(signal.reason);
        onRunAbort      = () => pipeline.connection?.abort?.();

        onData = payload => {
            if (runSignal.aborted || me.isDestroying || me.isDestroyed) return;

            let events = me.extractEvents(payload);

            if (events.length === 0) return;

            for (const event of events) {
                if (event.type === 'RUN_FINISHED' || event.type === 'RUN_ERROR') {
                    sawTerminalEvent = true
                }
            }

            me.emitEvents({events, onEvents, signal: runSignal})
        };

        me.#activeRuns.add(controller);
        signal?.addEventListener('abort', onExternalAbort, {once: true});
        runSignal.addEventListener('abort', onRunAbort, {once: true});
        pipeline.on('data', onData);

        try {
            await pipeline.ready();
            if (runSignal.aborted || me.isDestroying || me.isDestroyed) return;

            result = await pipeline.read({
                body,
                headers,
                method: 'POST',
                signal: runSignal,
                url   : me.url
            });

            if (runSignal.aborted || result?.aborted) return;

            if (!sawTerminalEvent) {
                me.emitEvents({
                    events: [{
                        code   : 'STREAM_INCOMPLETE',
                        message: 'AG-UI stream ended without RUN_FINISHED or RUN_ERROR',
                        ...(runId ? {runId} : {}),
                        type   : 'RUN_ERROR'
                    }],
                    onEvents,
                    signal: runSignal
                })
            }
        } catch (error) {
            if (runSignal.aborted || error?.name === 'AbortError') return;

            if (!sawTerminalEvent) {
                me.emitEvents({
                    events: [{
                        code   : error?.code ?? null,
                        message: me.formatRunError(error, 'AG-UI stream failed'),
                        ...(runId ? {runId} : {}),
                        type   : 'RUN_ERROR'
                    }],
                    onEvents,
                    signal: runSignal
                })
            }
        } finally {
            me.#activeRuns.delete(controller);
            signal?.removeEventListener('abort', onExternalAbort);
            runSignal.removeEventListener('abort', onRunAbort);
            pipeline.un('data', onData);
            pipeline.destroy()
        }
    }
}

export default Neo.setupClass(AgUi);
