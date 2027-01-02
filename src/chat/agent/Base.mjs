import CoreBase from '../../core/Base.mjs';

const controlCharsRegex    = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/,
      htmlRegex            = /<[^>]+>/,
      jsonContentTypeRegex = /(^application\/json\b|^text\/json\b|\+json\b)/i,
      streamRefusalSymbol  = Symbol.for('Neo.data.connection.Stream.refusal');

/**
 * @summary Abstract transport contract for executing an AG-UI agent run and streaming event batches.
 *
 * Subclasses implement {@link #run} against a concrete backend protocol (SSE, WebSocket, worker RPC, or local
 * mock) and forward incoming AG-UI event arrays to `onEvents` while observing `signal` for cooperative cancellation.
 *
 * @class Neo.chat.agent.Base
 * @extends Neo.core.Base
 */
class Base extends CoreBase {
    static config = {
        /**
         * @member {String} className='Neo.chat.agent.Base'
         * @protected
         */
        className: 'Neo.chat.agent.Base',
        /**
         * @member {String} ntype='chat-agent'
         * @protected
         */
        ntype: 'chat-agent'
    }

    /**
     * Active per-run abort controllers aborted on {@link #destroy}.
     * @member {Set<AbortController>} #activeRuns
     * @private
     */
    #activeRuns = new Set()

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
     * @summary Formats a transport refusal as one status-led message with a short plain-text explanation.
     *
     * Only errors marked by the opt-in Stream refusal path are reformatted. JSON interpretation stays in this chat
     * layer, and an application interceptor which replaces or edits the rejection keeps its own message untouched.
     * @param {*} error Caught run error
     * @param {String} [fallback='Run failed'] Message used when the error has no message of its own
     * @returns {String} The original message or `HTTP <status> — <detail>` with a status-only fallback
     * @protected
     */
    formatRunError(error, fallback='Run failed') {
        let me = this,
            body,
            contentType,
            rawBody,
            normalized,
            status,
            detail      = '', parsed;

        if (!me.isTransportRefusal(error)) {
            return error?.message || String(error ?? fallback)
        }

        if (error.message !== error[streamRefusalSymbol]) {
            return error.message
        }

        body        = error.body;
        contentType = error.contentType;
        rawBody     = typeof body === 'string' ? body.trim() : '';
        normalized  = rawBody.replace(/\s+/g, ' ');
        status      = error.status;
        contentType = typeof contentType === 'string' ? contentType.split(';', 1)[0].trim().toLowerCase() : '';

        if (rawBody && !htmlRegex.test(normalized) && !controlCharsRegex.test(normalized) &&
            !normalized.includes('\uFFFD') && contentType !== 'text/html' && contentType !== 'application/xhtml+xml') {
            if (jsonContentTypeRegex.test(contentType) || /^[\[{]/.test(rawBody)) {
                try {
                    parsed = JSON.parse(rawBody);
                    if (typeof parsed?.error?.message === 'string') {
                        detail = parsed.error.message.replace(/\s+/g, ' ').trim()
                    }
                } catch {}
            } else if (!contentType || contentType.startsWith('text/')) {
                detail = normalized
            }
        }

        if (detail && (htmlRegex.test(detail) || controlCharsRegex.test(detail) || detail.includes('\uFFFD') ||
            /^\[object [^\]]+\]$/.test(detail))) {
            detail = ''
        }

        return `HTTP ${status}${detail ? ` — ${detail}` : ''}`
    }

    /**
     * @summary Checks whether an error carries the opt-in Stream refusal marker and original message.
     * @param {*} error Caught run error
     * @returns {Boolean} True only for errors marked by Stream before refusal metadata is read
     * @protected
     */
    isTransportRefusal(error) {
        return Boolean(error && typeof error === 'object' && typeof error[streamRefusalSymbol] === 'string')
    }

    /**
     * @summary Executes one AG-UI agent run, delivering incoming event batches to `onEvents` until completion or abort.
     *
     * Implementations accept an AG-UI `RunAgentInput` object (`threadId`, `runId`, `messages`, `state`, `tools`,
     * `context`, `forwardedProps`), invoke `onEvents(events)` for each received batch of AG-UI events, stop streaming
     * when `signal` aborts, and resolve after the run finishes or aborts.
     * @param {Object}      input            AG-UI `RunAgentInput` payload for the turn
     * @param {Object}      [options={}]     Streaming callbacks and cancellation options
     * @param {Function}    [options.onEvents] Callback invoked with each array of AG-UI events
     * @param {AbortSignal} [options.signal]   Optional abort signal used to cancel the active run
     * @returns {Promise<void>} Resolves once the run completes or aborts
     */
    async run(input, {signal, onEvents}={}) {
        throw new Error('Neo.chat.agent.Base: run() must be implemented in subclasses')
    }

    /**
     * @summary Tracks a per-run abort controller and returns a release function for every exit.
     * @param {AbortSignal} [signal] Optional caller cancellation signal
     * @returns {Object} `{controller, release}` for the run
     * @protected
     */
    startRun(signal) {
        let me         = this,
            controller = new AbortController(),
            onAbort    = () => controller.abort(signal.reason);

        me.#activeRuns.add(controller);
        signal?.addEventListener('abort', onAbort, {once: true});
        if (signal?.aborted) onAbort();

        return {
            controller,
            release() {
                me.#activeRuns.delete(controller);
                signal?.removeEventListener('abort', onAbort)
            }
        }
    }
}

export default Neo.setupClass(Base);
