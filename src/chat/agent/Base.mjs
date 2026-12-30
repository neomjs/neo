import CoreBase from '../../core/Base.mjs';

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
}

export default Neo.setupClass(Base);
