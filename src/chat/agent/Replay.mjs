import Base            from './Base.mjs';
import FetchConnection from '../../data/connection/Fetch.mjs';

const endTypes          = new Set(['REASONING_END', 'REASONING_MESSAGE_END', 'RUN_ERROR', 'RUN_FINISHED']),
      interruptIdKeys   = ['id', 'toolCallId'],
      messageIdKeys     = ['id', 'parentId', 'parentMessageId', 'toolCallId'],
      runLifecycleTypes = new Set(['RUN_ERROR', 'RUN_FINISHED', 'RUN_STARTED']),
      speedChangeReason = Symbol('speedChange'),
      toolCallIdKeys    = ['id'],
      topLevelIdKeys    = ['messageId', 'parentId', 'parentMessageId', 'partId', 'reasoningId', 'toolCallId'];

/**
 * @summary Replays a recorded AG-UI `.jsonl` run at real pace, accelerated pace, or all at once.
 *
 * Uses wall-clock progress from {@link #now} and cancellable waits from {@link Neo.core.Base#timeout} rather than
 * chaining one timer per event. When a background tab throttles timers, every event whose due timestamp has passed
 * is flushed together in a single ordered `onEvents` batch. Each {@link #run} scopes `threadId`, `runId`, and all
 * nested message, part, tool call, and interrupt identifiers so the same recording can play repeatedly inside one
 * conversation without colliding with prior turns. When `input.resume` is present, the resumed run receives its own
 * `runId` while keeping the identifier prefix of the interrupted run so follow-up `TOOL_CALL_RESULT` events resolve
 * the paused tool call.
 *
 * Timestamps of the emitted copies move to the time of playback, so a running clock counts from the present and not
 * from the day of the recording. A thought or tool call keeps its recorded duration, and it never starts later than
 * its delivery, so a run can be stopped at any {@link #speed}. A tool call which waits for an approval keeps the offset
 * of the run that started it, see {@link #shiftTimestamps}.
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
     * Maps emitted scoped interrupt IDs to the identifier prefix of the run that emitted them.
     * @member {Map<String, String>} #interruptPrefixes=new Map()
     * @private
     */
    #interruptPrefixes = new Map()
    /**
     * Identifier prefix used by the most recent run, kept as fallback when resuming without an interrupt ID match.
     * @member {String|null} #lastPrefix=null
     * @private
     */
    #lastPrefix = null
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
     * Maps each `threadId` (or `null`) to the identifier prefix of its latest run.
     * @member {Map<String|null, String>} #threadPrefixes=new Map()
     * @private
     */
    #threadPrefixes = new Map()
    /**
     * Maps each scoped tool call ID to the time offset of the run that started it, so a resumed run can keep it.
     * @member {Map<String, Number>} #toolCallOffsets=new Map()
     * @private
     */
    #toolCallOffsets = new Map()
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
     * @summary Awaits {@link #loadEvents} while stopping immediately if `signal` aborts.
     * @param {String}      url      URL pointing to a newline-delimited JSON recording
     * @param {AbortSignal} [signal] Optional caller abort signal
     * @returns {Promise<Object[]|null>} Parsed AG-UI event objects, or `null` when aborted before load settles
     * @protected
     */
    async awaitLoadEvents(url, signal) {
        let me = this,
            loadPromise, onAbort;

        if (signal?.aborted || me.isDestroyed) return null;

        loadPromise = Promise.resolve(me.loadEvents(url));
        if (!signal) return loadPromise;

        loadPromise.catch(() => {});

        try {
            return await Promise.race([
                loadPromise,
                new Promise(resolve => {
                    onAbort = () => resolve(null);
                    signal.addEventListener('abort', onAbort, {once: true})
                })
            ])
        } finally {
            signal.removeEventListener('abort', onAbort)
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
        let baseTs = null,
            maxTs  = null;

        return events.map(event => {
            let ts = event?.timestamp;

            if (typeof ts === 'number' && Number.isFinite(ts)) {
                baseTs ??= ts;
                maxTs    = maxTs === null ? ts : Math.max(maxTs, ts)
            }

            return baseTs === null ? 0 : maxTs - baseTs
        })
    }

    /**
     * @summary Releases internal wait, prefix, and time offset tracking and destroys the lazy Fetch connection before base teardown.
     */
    destroy() {
        let me = this;

        me.#waitControllers.clear();
        me.#interruptPrefixes.clear();
        me.#threadPrefixes.clear();
        me.#toolCallOffsets.clear();
        me.#lastPrefix = null;
        me.#connection?.destroy();
        me.#connection = null;

        super.destroy()
    }

    /**
     * @summary Returns the milliseconds that move a recording to the time of its playback.
     *
     * The first timestamp becomes `now`. With `speed: 0` the last one does, because the whole run is already over when it
     * arrives: a part without an end timestamp gets the current time as its end, which must not lie before its start.
     * Override this method to return `null` when the events already carry present timestamps.
     * @param {Object}   data         Timing payload
     * @param {Object[]} data.events  Ordered AG-UI events with their recorded timestamps
     * @param {Number}   data.now     Time at which the playback starts, from {@link #now}
     * @param {Number[]} data.offsets Virtual offsets of the events, from {@link #computeOffsets}
     * @returns {Number|null} Offset in milliseconds, or `null` to keep all timestamps as they are
     * @protected
     */
    getTimeOffset({events, now, offsets}) {
        let first = events.find(event => Number.isFinite(event.timestamp));

        if (!first) return null;

        return now - first.timestamp - (this.speed === 0 ? offsets.at(-1) : 0)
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
     * @summary Prefixes each non-empty string identifier listed in `keys` on `target`.
     * @param {Object}   data        Prefixing payload
     * @param {String[]} data.keys   Identifier property names to prefix
     * @param {String}   data.prefix Run-scoped identifier prefix
     * @param {Object}   data.target Object whose identifier properties are updated in place
     * @protected
     */
    prefixKeys({keys, prefix, target}) {
        let value;

        if (!target || typeof target !== 'object') return;

        for (const key of keys) {
            value = target[key];
            if (typeof value === 'string' && value.length > 0) target[key] = `${prefix}${value}`
        }
    }

    /**
     * @summary Resolves the identifier prefix for a run, keeping the resumed run's prefix when `input.resume` is set.
     * @param {Object}      input AG-UI `RunAgentInput` payload
     * @param {String|null} runId Run identifier assigned to this replay
     * @returns {String} Identifier prefix ending in `:` or empty string when unscoped
     * @protected
     */
    resolveIdPrefix(input, runId) {
        let me      = this,
            resume  = input?.resume,
            entries = Array.isArray(resume) ? resume : (resume ? [resume] : []),
            prefix;

        if (entries.length > 0) {
            for (const entry of entries) {
                prefix = me.#interruptPrefixes.get(entry?.interruptId);
                if (prefix) return prefix
            }

            prefix = me.#threadPrefixes.get(input?.threadId ?? null) ?? me.#lastPrefix;
            if (prefix) return prefix
        }

        return runId != null && runId !== '' ? `${runId}:` : ''
    }

    /**
     * @summary Resolves the recording source for the next {@link #run} call, cycling through {@link #runs} when configured.
     *
     * The order of {@link #runs} does not depend on `input`. Override this method to choose a recording by what was asked.
     * @param {Object} [input] AG-UI `RunAgentInput` payload of the run
     * @returns {String|Object[]} Recording URL string or array of AG-UI event objects
     * @protected
     */
    resolveSource(input) {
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
     * @param {String}      [scope.idPrefix] Optional identifier prefix (defaults to `${runId}:` when `runId` is set)
     * @param {String}      [scope.runId]    Run identifier assigned to this replay
     * @param {String|null} [scope.threadId] Thread identifier assigned to this replay
     * @returns {Object} Cloned and run-scoped AG-UI event object
     * @protected
     */
    rewriteEvent(event, {idPrefix, runId, threadId}={}) {
        let me          = this,
            copy        = structuredClone(event),
            isLifecycle = runLifecycleTypes.has(copy.type),
            prefix      = idPrefix ?? (runId != null && runId !== '' ? `${runId}:` : ''),
            parts;

        if (threadId != null && (Object.hasOwn(copy, 'threadId') || isLifecycle)) copy.threadId = threadId;
        if (runId != null && (Object.hasOwn(copy, 'runId') || isLifecycle))       copy.runId    = runId;
        if (!prefix) return copy;

        me.prefixKeys({keys: topLevelIdKeys, prefix, target: copy});

        if (copy.outcome?.type === 'interrupt') {
            for (const item of copy.outcome.interrupts || []) me.prefixKeys({keys: interruptIdKeys, prefix, target: item})
        }

        if (copy.type === 'MESSAGES_SNAPSHOT') {
            for (const msg of copy.messages || []) {
                me.prefixKeys({keys: messageIdKeys, prefix, target: msg});
                for (const call of msg?.toolCalls || []) me.prefixKeys({keys: toolCallIdKeys, prefix, target: call});
                parts = Array.isArray(msg?.parts) ? msg.parts : (Array.isArray(msg?.content) ? msg.content : []);
                for (const part of parts) me.prefixKeys({keys: interruptIdKeys, prefix, target: part})
            }
        }

        return copy
    }

    /**
     * @summary Replays the next configured recording, batching every due event per clock tick until completion or abort.
     * @param {Object}      [input={}]         AG-UI `RunAgentInput` payload carrying `threadId`, `runId`, and optional `resume`
     * @param {Object}      [options={}]       Streaming callbacks and cancellation options
     * @param {Function}    [options.onEvents] Callback invoked with each ordered batch of AG-UI events
     * @param {AbortSignal} [options.signal]   Optional abort signal used to cancel playback immediately
     * @returns {Promise<void>} Resolves once playback finishes or aborts
     */
    async run(input={}, {onEvents, signal}={}) {
        let me = this,
            activeSpeed, anchorReal, anchorVirtual, batch, currentVirtual, cursor, deliver,
            idPrefix, now, offsets, rawEvents, runId, scopedEvents, source, threadId, timeline, waitMs;

        if (signal?.aborted || me.isDestroyed) return;

        source = me.resolveSource(input);

        if (typeof source === 'string') {
            rawEvents = await me.awaitLoadEvents(source, signal)
        } else if (Array.isArray(source)) {
            rawEvents = source
        } else {
            throw new Error('Neo.chat.agent.Replay: recording source must be a URL string or an array of events')
        }

        if (!rawEvents || signal?.aborted || me.isDestroyed || rawEvents.length === 0) return;

        runId        = input?.runId ?? `replay-${++me.#runCounter}`;
        threadId     = input?.threadId;
        idPrefix     = me.resolveIdPrefix(input, runId);
        scopedEvents = rawEvents.map(event => me.rewriteEvent(event, {idPrefix, runId, threadId}));
        offsets      = me.computeOffsets(scopedEvents);
        anchorReal   = me.now();

        timeline     = {
            isResumed  : Boolean(input?.resume),
            itemOffsets: new Map(),
            latest     : null,
            timeOffset : me.getTimeOffset({events: scopedEvents, now: anchorReal, offsets})
        };

        deliver = events => {
            me.shiftTimestamps({events, now: me.now(), timeline});
            me.trackRunPrefix({events, idPrefix, threadId});
            onEvents?.(events)
        };

        if (me.speed === 0) {
            deliver(scopedEvents);
            return
        }

        cursor        = 0;
        activeSpeed   = me.speed;
        anchorVirtual = 0;

        while (cursor < scopedEvents.length && !signal?.aborted && !me.isDestroyed) {
            if (me.speed === 0) {
                deliver(scopedEvents.slice(cursor));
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
                deliver(batch);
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
     * @summary Moves the finite timestamps of a batch of scoped event copies to the time of playback.
     *
     * A fast playback delivers events before their recorded time has passed. The first event of a message, thought or
     * tool call is therefore never dated after its delivery: {@link Neo.chat.Session#stop} closes an open part with the
     * current time, which must not lie before its start. The later events of the same item keep its offset, so a
     * completed item has its recorded duration.
     *
     * A tool call which started in an interrupted run also keeps its offset when a resumed run delivers its result,
     * however long the approval took. All else in a resumed run is new and uses the offset of the resumed run.
     *
     * An end without a timestamp gets the latest recorded time before it. {@link Neo.chat.EventReducer} would use the
     * current time, which a fast playback reaches before the start it belongs to.
     * @param {Object}                 data                      Timing payload
     * @param {Object[]}               data.events               Scoped copies of the recorded events, updated in place
     * @param {Number}                 data.now                  Time of the delivery, from {@link #now}
     * @param {Object}                 data.timeline             State of the run, updated in place
     * @param {Boolean}                data.timeline.isResumed   True when the run continues an interrupted one
     * @param {Map<String, Number>}    data.timeline.itemOffsets Offsets of the items which started in this run
     * @param {Number|null}            data.timeline.latest      Latest recorded time so far
     * @param {Number|null}            data.timeline.timeOffset  Offset of the run, at first from {@link #getTimeOffset}
     * @protected
     */
    shiftTimestamps({events, now, timeline}) {
        let {isResumed, itemOffsets} = timeline,
            toolCallOffsets          = this.#toolCallOffsets,
            isEnd, itemId, offset, timestamp, toolCallId;

        if (timeline.timeOffset === null) return;

        for (const event of events) {
            ({timestamp, toolCallId} = event);

            isEnd  = endTypes.has(event.type);
            itemId = toolCallId ?? event.messageId ?? event.reasoningId ?? event.type;
            offset = itemOffsets.get(itemId) ?? (isResumed ? toolCallOffsets.get(toolCallId) : undefined);

            if (Number.isFinite(timestamp)) {
                timeline.latest = Math.max(timeline.latest ?? timestamp, timestamp);

                if (!isEnd && (offset === undefined || event.type?.endsWith('_START'))) {
                    timeline.timeOffset = Math.min(timeline.timeOffset, now - timestamp);
                    offset              = Math.min(timeline.timeOffset, offset ?? timeline.timeOffset);

                    itemOffsets.set(itemId, offset);
                    toolCallId && toolCallOffsets.set(toolCallId, offset)
                }

                event.timestamp += offset ?? timeline.timeOffset
            } else if (isEnd && timestamp == null && timeline.latest !== null) {
                event.timestamp = timeline.latest + (offset ?? timeline.timeOffset)
            }
        }
    }

    /**
     * @summary Records the active run's identifier prefix for the thread and for any delivered interrupt IDs.
     * @param {Object}      data          Tracking payload
     * @param {Object[]}    data.events   Delivered batch of scoped AG-UI events
     * @param {String}      data.idPrefix Identifier prefix used by the run
     * @param {String|null} data.threadId Thread identifier for the run
     * @protected
     */
    trackRunPrefix({events, idPrefix, threadId}) {
        let me = this;

        if (!idPrefix) return;

        me.#lastPrefix = idPrefix;
        me.#threadPrefixes.set(threadId ?? null, idPrefix);

        for (const event of events) {
            if (event.outcome?.type !== 'interrupt') continue;
            for (const item of event.outcome.interrupts || []) {
                if (item?.id) me.#interruptPrefixes.set(item.id, idPrefix)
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
