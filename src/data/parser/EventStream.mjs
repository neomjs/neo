import Base           from './Base.mjs';
import {isDescriptor} from '../../core/ConfigSymbols.mjs';

const ASCII_DIGITS_REGEX = /^\d+$/;

/**
 * @summary A streaming parser for Server-Sent Events (`text/event-stream`) compliant with the WHATWG HTML Living Standard.
 *
 * Parses incremental `ReadableStream` responses into `{event, data, id}` objects and fires `data` events
 * immediately per network chunk without timer delays, making it suitable for live feeds and LLM token streams.
 *
 * Implements the WHATWG EventStream grammar:
 * - Strips one leading UTF-8 BOM (`U+FEFF`), even when split across byte chunks.
 * - Handles `\n`, `\r\n`, and `\r` line endings across arbitrary chunk boundaries.
 * - Ignores comment lines beginning with `:` and unknown fields.
 * - Joins consecutive `data:` lines with `\n`, buffers `id:` values (ignoring values containing `U+0000`)
 *   and commits `lastEventId` on each blank-line boundary, and parses ASCII-digit `retry:` values into milliseconds.
 * - Drops incomplete events at EOF if no closing blank line arrived without mutating `lastEventId`.
 *
 * A parser instance supports one active `read()` at a time. When `json: true`, each event's `data` payload is
 * decoded via `parseJson()` and `[DONE]` sentinel events are omitted without firing `data` or incrementing the
 * resolved count.
 *
 * @class Neo.data.parser.EventStream
 * @extends Neo.data.parser.Base
 */
class EventStream extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.parser.EventStream'
         * @protected
         */
        className: 'Neo.data.parser.EventStream',
        /**
         * @member {String} ntype='parser-event-stream'
         * @protected
         */
        ntype: 'parser-event-stream',
        /**
         * Marks this parser as a streaming parser so `Neo.data.Pipeline` bypasses read caching
         * and runs `postParse` interceptors per emitted batch.
         * @member {Boolean} isStreamParser=true
         */
        isStreamParser: true,
        /**
         * True to decode each event's `data` text via `parseJson()` and omit `[DONE]` sentinel markers.
         * Read once when `read()` starts.
         * @member {Boolean} json=false
         */
        json: false,
        /**
         * Last event ID committed at a blank-line event boundary from an `id:` field that did not contain
         * a `U+0000` NULL character. Excluded from blueprints because it reflects runtime stream state.
         * @member {String} lastEventId={[isDescriptor]: true, blueprint: false, value: ''}
         */
        lastEventId: {[isDescriptor]: true, blueprint: false, value: ''},
        /**
         * Reconnection delay in milliseconds parsed from the most recent valid ASCII-digit `retry:` field.
         * Excluded from blueprints because it reflects runtime stream state.
         * @member {Number|null} retry={[isDescriptor]: true, blueprint: false, value: null}
         */
        retry: {[isDescriptor]: true, blueprint: false, value: null}
    }

    /**
     * Accumulated `data:` field lines for the event currently being parsed.
     * @member {String[]} #dataLines=[]
     * @private
     */
    #dataLines = []
    /**
     * Buffered `event:` type for the event currently being parsed.
     * @member {String} #eventType=''
     * @private
     */
    #eventType = ''
    /**
     * WHATWG last event ID buffer updated by `id:` fields and committed to `lastEventId` on each blank line.
     * @member {String|null} #lastEventIdBuffer=null
     * @private
     */
    #lastEventIdBuffer = null
    /**
     * Snapshot of `this.json` captured when `read()` starts, or `null` outside `read()`.
     * @member {Boolean|null} #parseAsJson=null
     * @private
     */
    #parseAsJson = null

    /**
     * @summary Decodes an event's `data` string when `json` is enabled.
     * Subclasses may override this hook to customize JSON decoding without duplicating `read()`.
     * @param {String} text Raw event data text
     * @returns {*} Parsed JSON value
     * @throws {SyntaxError} When `text` is not valid JSON
     */
    parseJson(text) {
        return JSON.parse(text)
    }

    /**
     * @summary Processes a single decoded SSE line and appends any dispatched event to `chunk`.
     * Blank lines commit the buffered `id:` value to `lastEventId` (even with no `data:` lines) and dispatch
     * the buffered event if at least one `data:` line was seen; comment lines and unknown fields are ignored.
     * @param {String} line  Single line without its trailing line ending
     * @param {Array}  chunk Batch array collecting events completed in the current network chunk
     */
    processLine(line, chunk) {
        let me = this;

        if (line === '') {
            if (me.#lastEventIdBuffer !== null) {
                me.lastEventId = me.#lastEventIdBuffer
            }

            if (me.#dataLines.length === 0) {
                me.#eventType = '';
                return
            }

            let data  = me.#dataLines.join('\n'),
                event = me.#eventType || 'message';

            me.#dataLines = [];
            me.#eventType = '';

            if (me.#parseAsJson ?? Boolean(me.json)) {
                if (data.trim() === '[DONE]') {
                    return
                }

                try {
                    data = me.parseJson(data)
                } catch (e) {
                    console.warn('JSON parse error in EventStream parser:', e, data);
                    return
                }
            }

            chunk.push({data, event, id: me.lastEventId});
            return
        }

        if (line.startsWith(':')) {
            return
        }

        let colonIndex = line.indexOf(':'),
            field, value;

        if (colonIndex === -1) {
            field = line;
            value = ''
        } else {
            field = line.slice(0, colonIndex);
            value = line.slice(colonIndex + 1);

            if (value.startsWith(' ')) {
                value = value.slice(1)
            }
        }

        if (field === 'data') {
            me.#dataLines.push(value)
        } else if (field === 'event') {
            me.#eventType = value
        } else if (field === 'id') {
            if (!value.includes('\0')) {
                me.#lastEventIdBuffer = value
            }
        } else if (field === 'retry') {
            if (ASCII_DIGITS_REGEX.test(value)) {
                me.retry = parseInt(value, 10)
            }
        }
    }

    /**
     * @summary Parses an SSE `ReadableStream` incrementally, emitting complete events per network chunk.
     * Awaits an optional `transformChunk` hook before each `data` event and cancels the reader on failure
     * before propagating the original error.
     * @param {Object}   rawData                  Output from the stream connection (`{stream, total}` or `{aborted: true}`)
     * @param {Object}   [options={}]             Per-read options
     * @param {Function} [options.transformChunk] Awaited per-chunk transform run before firing `data`
     * @returns {Promise<Object>} Resolves with `{success: true, count}` or `{success: true, count, aborted: true}`
     */
    async read(rawData, {transformChunk}={}) {
        let me    = this,
            count = 0,
            reader;

        if (rawData.aborted) {
            return {success: true, count: 0, aborted: true}
        }

        let {stream, total} = rawData;

        me.#dataLines         = [];
        me.#eventType         = '';
        me.#lastEventIdBuffer = me.lastEventId;
        me.#parseAsJson       = Boolean(me.json);

        try {
            reader = stream.getReader();

            let decoder   = new TextDecoder('utf-8'),
                buffer    = '',
                loaded    = 0,
                pendingCR = false;

            while (true) {
                let {value, done} = await reader.read();

                if (done) {
                    decoder.decode();
                    break
                }

                loaded += value.byteLength;
                me.fire('progress', {loaded, total: total || 0});

                let text  = decoder.decode(value, {stream: true}),
                    chunk = [];

                if (text.length > 0) {
                    let start = 0,
                        len   = text.length,
                        i     = 0,
                        ch;

                    if (pendingCR) {
                        pendingCR = false;

                        if (text.charCodeAt(0) === 10) {
                            start = 1;
                            i     = 1
                        }
                    }

                    for (; i < len; i++) {
                        ch = text.charCodeAt(i);

                        if (ch === 10 || ch === 13) {
                            let line = buffer + text.slice(start, i);
                            buffer = '';

                            me.processLine(line, chunk);

                            if (ch === 13) {
                                if (i + 1 < len) {
                                    if (text.charCodeAt(i + 1) === 10) {
                                        i++
                                    }
                                } else {
                                    pendingCR = true
                                }
                            }

                            start = i + 1
                        }
                    }

                    if (start < len) {
                        buffer += text.slice(start)
                    }
                }

                if (chunk.length > 0) {
                    if (transformChunk) {
                        chunk = await transformChunk(chunk)
                    }

                    me.fire('data', chunk);
                    count += Array.isArray(chunk) ? chunk.length : 1
                }
            }

            return {success: true, count}
        } catch (e) {
            try { await reader?.cancel(e) } catch {}
            let aborted;
            try { aborted = e?.name === 'AbortError' } catch {}
            if (aborted) {
                return {success: true, count, aborted: true}
            }
            throw e
        } finally {
            me.#dataLines         = [];
            me.#eventType         = '';
            me.#lastEventIdBuffer = null;
            me.#parseAsJson       = null
        }
    }
}

/**
 * Fires once per network chunk that completes one or more SSE events, after the optional `transformChunk`
 * completes. The event carries the array of `{event, data, id}` objects directly, not an object wrapper.
 * @event data
 * @param {*} data The array of parsed SSE events, or the replacement returned by `transformChunk`
 */

/**
 * Fires after each read receives bytes from the stream.
 * @event progress
 * @param {Object} data
 * @param {Number} data.loaded The bytes received so far
 * @param {Number} data.total  The expected byte count, 0 when the response does not provide one
 */

export default Neo.setupClass(EventStream);
