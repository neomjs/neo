import Base            from './Base.mjs';
import FetchConnection from '../../data/connection/Fetch.mjs';

const messageIdKeys     = ['id', 'parentId', 'parentMessageId', 'toolCallId'],
      runLifecycleTypes = new Set(['RUN_ERROR', 'RUN_FINISHED', 'RUN_STARTED']),
      speedChangeReason = Symbol('speedChange'),
      topLevelIdKeys    = ['messageId', 'parentId', 'parentMessageId', 'partId', 'reasoningId', 'toolCallId'];

/**
 * @summary Replays a recorded AG-UI `.jsonl` run at real pace, accelerated pace, or all at once.
 *
 * Uses wall-clock progress from {@link #now} and cancellable waits from {@link Neo.core.Base#timeout} rather than
 * chaining one timer per event. When a background tab throttles timers, every event whose due timestamp has passed
 * is flushed together in a single ordered `onEvents` batch. Each {@link #run} scopes `threadId`, `runId`, and all
 * nested message, part, tool call, and interrupt identifiers so the same recording can play repeatedly inside one
 * conversation without colliding with prior turns.
 *
 * @example
 * // A server can record any AG-UI run to a .jsonl file in five lines:
 * import fs from 'node:fs';
 * const out = fs.createWriteStream('run.jsonl', {flags: 'a'});
 * for await (const event of agentStream) {
 *     out.write(JSON.stringify({...event, timestamp: event.timestamp ?? Date.now()}) + '\n');
 * }
 * out.end();
 *
 * @class Neo.chat.agent.Replay
 * @extends Neo.chat.agent.Base
 */
class Replay extends Base {
    static config = {
        /**
         * @member {String} className='Neo.chat.agent.Replay'
         * @protected
         */
        className: 'Neo.chat.agent.Replay',
        /**
         * @member {String} ntype='chat-agent-replay'
         * @protected
         */
        ntype: 'chat-agent-replay',
        /**
         * Optional array of recorded AG-UI event objects. Read when {@link #run} starts unless {@link #runs} is set.
         * @member {Object[]|null} events=null
         */
        events: null,
        /**
         * Optional sequence of recordings, each a `.jsonl` URL string or an array of AG-UI event objects.
         * Each {@link #run} call consumes the next entry and wraps back to index `0` after the last.
         * @member {Array<String|Object[]>|null} runs=null
         */
        runs: null,
        /**
         * Playback pace multiplier (`1` = real pace, `4` = 4x faster, `0` = all events in one batch without timers).
         * Changing `speed` mid-run recalculates any active wait cleanly.
         * @member {Number} speed_=1
         * @reactive
         */
        speed_: 1,
        /**
         * Optional URL pointing to a `.jsonl` AG-UI recording. Read when {@link #run} starts unless {@link #runs}
         * or {@link #events} is set.
         * @member {String|null} url=null
         */
        url: null
    }

    /**
     * Lazily instantiated Fetch connection used by {@link #loadEvents}.
     * @member {Neo.data.connection.Fetch|null} #connection=null
     * @private
     */
    #connection = null
    /**
     * Monotonic fallback run counter used only when `input.runId` is omitted.
     * @member {Number} #runCounter=0
     * @private
     */
    #runCounter = 0
    /**
     * Next index into {@link #runs} consumed on the next {@link #run} call.
     * @member {Number} #runIndex=0
     * @private
     */
    #runIndex = 0
    /**
     * Active wait controllers woken when {@link #speed} changes mid-run.
     * @member {Set<AbortController>} #waitControllers=new Set()
     * @private
     */
    #waitControllers = new Set()

    /**
     * @summary Wakes any active replay waits so they recalculate their remaining delay at the new speed.
     * @param {Number} value    New speed multiplier
     * @param {Number} oldValue Previous speed multiplier
     * @protected
     */
    afterSetSpeed(value, oldValue) {
        if (oldValue !== undefined && this.#waitControllers.size > 0) {
            for (const controller of [...this.#waitControllers]) {
                controller.abort(speedChangeReason)
            }
        }
    }

    /**
     * @summary Rejects non-finite or negative playback speed values (`Infinity` is never used; `0` means immediate).
     * @param {Number} value    Candidate speed value
     * @param {Number} oldValue Previous speed value
     * @returns {Number} Validated speed value
     * @protected
     */
    beforeSetSpeed(value, oldValue) {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
            console.error('Neo.chat.agent.Replay: speed must be a finite number >= 0', value, this);
            return oldValue !== undefined ? oldValue : 1
        }

        return value
    }

    /**
     * @summary Computes monotonic virtual timeline offsets in milliseconds for an ordered list of recorded events.
     * @param {Object[]} events Ordered AG-UI events
     * @returns {Number[]} Parallel array of virtual offsets in milliseconds starting at `0`
     * @protected
     */
    computeOffsets(events) {
        let offsets = [],
            prevTs  = null,
            virtual = 0,
            ts;

        for (const event of events) {
            ts = event?.timestamp;

            if (typeof ts === 'number' && Number.isFinite(ts)) {
                if (prevTs !== null && ts > prevTs) {
                    virtual += ts - prevTs
                }

                prevTs = prevTs === null ? ts : Math.max(prevTs, ts)
            }

            offsets.push(virtual)
        }

        return offsets
    }

    /**
     * @summary Releases internal wait tracking and destroys the lazy Fetch connection before base teardown.
     */
    destroy() {
        let me = this;

        me.#waitControllers.clear();
        me.#connection?.destroy();
        me.#connection = null;

        super.destroy()
    }

    /**
     * @summary Fetches and parses a `.jsonl` AG-UI recording from `url` via {@link Neo.data.connection.Fetch}.
     * @param {String} url URL pointing to a newline-delimited JSON recording
     * @returns {Promise<Object[]>} Parsed AG-UI event objects
     * @protected
     */
    async loadEvents(url) {
        let me         = this,
            connection = me.#connection ??= Neo.create(FetchConnection),
            response   = await connection.get(url, {responseType: 'text'}),
            text       = response?.data;

        if (typeof text !== 'string') {
            throw new Error(`Neo.chat.agent.Replay: expected text response from "${url}"`)
        }

        return me.parseJsonl(text)
    }

    /**
     * @summary Returns the current wall-clock timestamp in milliseconds. Override in tests with a stand-in clock.
     * @returns {Number} Current timestamp in milliseconds
     * @protected
     */
    now() {
        return Date.now()
    }

    /**
     * @summary Parses newline-delimited JSON text into an ordered array of AG-UI event objects.
     * @param {String} text Raw `.jsonl` recording text
     * @returns {Object[]} Parsed AG-UI event objects
     * @protected
     */
    parseJsonl(text) {
        let events = [],
            lines  = text.split(/\r?\n/),
            i      = 0,
            len    = lines.length,
            line, parsed;

        for (; i < len; i++) {
            line = lines[i].trim();
            if (!line) continue;

            try {
                parsed = JSON.parse(line)
            } catch (error) {
                throw new SyntaxError(`Neo.chat.agent.Replay: invalid JSON on line ${i + 1}: ${error.message}`)
            }

            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error(`Neo.chat.agent.Replay: expected JSON object on line ${i + 1}`)
            }

            events.push(parsed)
        }

        return events
    }

    /**
     * @summary Prefixes a non-empty string identifier with `prefix`, leaving empty or non-string values unchanged.
     * @param {*}      value  Candidate identifier value
     * @param {String} prefix Run-scoped identifier prefix
     * @returns {*} Prefixed identifier or original value
     * @protected
     */
    prefixId(value, prefix) {
        return typeof value === 'string' && value.length > 0 ? `${prefix}${value}` : value
    }

    /**
     * @summary Resolves the recording source for the next {@link #run} call, cycling through {@link #runs} when configured.
     * @returns {String|Object[]} Recording URL string or array of AG-UI event objects
     * @protected
     */
    resolveSource() {
        let me = this,
            source;

        if (Array.isArray(me.runs) && me.runs.length > 0) {
            source       = me.runs[me.#runIndex % me.runs.length];
            me.#runIndex = (me.#runIndex + 1) % me.runs.length;
            return source
        }

        if (Array.isArray(me.events)) {
            return me.events
        }

        if (typeof me.url === 'string' && me.url.length > 0) {
            return me.url
        }

        throw new Error('Neo.chat.agent.Replay: configure runs, events, or url before calling run()')
    }

    /**
     * @summary Deep-clones an event and scopes its `threadId`, `runId`, and nested IDs to the active run.
     * @param {Object}      event            Recorded AG-UI event object
     * @param {Object}      [scope={}]       Target run identity
     * @param {String}      [scope.runId]    Run identifier assigned to this replay
     * @param {String|null} [scope.threadId] Thread identifier assigned to this replay
     * @returns {Object} Cloned and run-scoped AG-UI event object
     * @protected
     */
    rewriteEvent(event, {runId, threadId}={}) {
        let me          = this,
            copy        = structuredClone(event),
            isLifecycle = runLifecycleTypes.has(copy.type),
            prefix      = runId != null && runId !== '' ? `${runId}:` : '',
            parts;

        if (threadId != null && (Object.hasOwn(copy, 'threadId') || isLifecycle)) {
            copy.threadId = threadId
        }

        if (runId != null && (Object.hasOwn(copy, 'runId') || isLifecycle)) {
            copy.runId = runId
        }

        if (!prefix) {
            return copy
        }

        for (const key of topLevelIdKeys) {
            if (Object.hasOwn(copy, key)) {
                copy[key] = me.prefixId(copy[key], prefix)
            }
        }

        if (copy.outcome?.type === 'interrupt' && Array.isArray(copy.outcome.interrupts)) {
            for (const interrupt of copy.outcome.interrupts) {
                if (!interrupt || typeof interrupt !== 'object') continue;
                if (Object.hasOwn(interrupt, 'id'))         interrupt.id         = me.prefixId(interrupt.id, prefix);
                if (Object.hasOwn(interrupt, 'toolCallId')) interrupt.toolCallId = me.prefixId(interrupt.toolCallId, prefix)
            }
        }

        if (copy.type === 'MESSAGES_SNAPSHOT' && Array.isArray(copy.messages)) {
            for (const msg of copy.messages) {
                if (!msg || typeof msg !== 'object') continue;

                for (const key of messageIdKeys) {
                    if (Object.hasOwn(msg, key)) {
                        msg[key] = me.prefixId(msg[key], prefix)
                    }
                }

                if (Array.isArray(msg.toolCalls)) {
                    for (const toolCall of msg.toolCalls) {
                        if (toolCall && typeof toolCall === 'object' && Object.hasOwn(toolCall, 'id')) {
                            toolCall.id = me.prefixId(toolCall.id, prefix)
                        }
                    }
                }

                parts = Array.isArray(msg.parts) ? msg.parts : (Array.isArray(msg.content) ? msg.content : null);

                if (parts) {
                    for (const part of parts) {
                        if (!part || typeof part !== 'object') continue;
                        if (Object.hasOwn(part, 'id'))         part.id         = me.prefixId(part.id, prefix);
                        if (Object.hasOwn(part, 'toolCallId')) part.toolCallId = me.prefixId(part.toolCallId, prefix)
                    }
                }
            }
        }

        return copy
    }

    /**
     * @summary Replays the next configured recording, batching every due event per clock tick until completion or abort.
     * @param {Object}      [input={}]         AG-UI `RunAgentInput` payload carrying `threadId` and `runId`
     * @param {Object}      [options={}]       Streaming callbacks and cancellation options
     * @param {Function}    [options.onEvents] Callback invoked with each ordered batch of AG-UI events
     * @param {AbortSignal} [options.signal]   Optional abort signal used to cancel playback immediately
     * @returns {Promise<void>} Resolves once playback finishes or aborts
     */
    async run(input={}, {onEvents, signal}={}) {
        let me = this,
            activeSpeed, anchorReal, anchorVirtual, batch, currentVirtual,
            cursor, now, offsets, rawEvents, runId, scopedEvents, source, threadId, waitMs;

        if (signal?.aborted || me.isDestroyed) return;

        source = me.resolveSource();

        if (typeof source === 'string') {
            rawEvents = await me.loadEvents(source)
        } else if (Array.isArray(source)) {
            rawEvents = source
        } else {
            throw new Error('Neo.chat.agent.Replay: recording source must be a URL string or an array of events')
        }

        if (signal?.aborted || me.isDestroyed || rawEvents.length === 0) return;

        runId        = input?.runId ?? `replay-${++me.#runCounter}`;
        threadId     = input?.threadId;
        scopedEvents = rawEvents.map(event => me.rewriteEvent(event, {runId, threadId}));

        if (me.speed === 0) {
            onEvents?.(scopedEvents);
            return
        }

        offsets       = me.computeOffsets(scopedEvents);
        cursor        = 0;
        activeSpeed   = me.speed;
        anchorReal    = me.now();
        anchorVirtual = 0;

        while (cursor < scopedEvents.length && !signal?.aborted && !me.isDestroyed) {
            if (me.speed === 0) {
                onEvents?.(scopedEvents.slice(cursor));
                return
            }

            if (me.speed !== activeSpeed) {
                now            = me.now();
                anchorVirtual += Math.max(0, now - anchorReal) * activeSpeed;
                anchorReal     = now;
                activeSpeed    = me.speed
            }

            currentVirtual = anchorVirtual + Math.max(0, me.now() - anchorReal) * activeSpeed;
            batch          = [];

            while (cursor < scopedEvents.length && offsets[cursor] <= currentVirtual + 1e-6) {
                batch.push(scopedEvents[cursor++])
            }

            if (batch.length > 0) {
                onEvents?.(batch);
                if (cursor >= scopedEvents.length || signal?.aborted || me.isDestroyed) return;
                continue
            }

            waitMs = (offsets[cursor] - currentVirtual) / activeSpeed;

            if (!await me.waitForNextTick(waitMs, signal)) {
                return
            }
        }
    }

    /**
     * @summary Waits `waitMs` milliseconds via {@link Neo.core.Base#timeout}, waking early on abort or mid-run speed change.
     * @param {Number}      waitMs   Delay in milliseconds
     * @param {AbortSignal} [signal] Optional caller abort signal
     * @returns {Promise<Boolean>} `true` to continue the replay loop, `false` when cancelled or destroyed
     * @protected
     */
    async waitForNextTick(waitMs, signal) {
        let me             = this,
            waitController = new AbortController(),
            onCallerAbort  = () => waitController.abort(signal.reason);

        if (signal?.aborted || me.isDestroyed) return false;

        signal?.addEventListener('abort', onCallerAbort, {once: true});
        me.#waitControllers.add(waitController);

        try {
            await me.timeout(waitMs, {signal: waitController.signal});
            return !signal?.aborted && !me.isDestroyed
        } catch (error) {
            if (signal?.aborted || me.isDestroyed || error === Neo.isDestroyed) return false;
            if (error === speedChangeReason || waitController.signal.reason === speedChangeReason) return true;
            throw error
        } finally {
            me.#waitControllers.delete(waitController);
            signal?.removeEventListener('abort', onCallerAbort)
        }
    }
}

export default Neo.setupClass(Replay);
