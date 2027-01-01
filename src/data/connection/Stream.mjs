import Base from './Base.mjs';

const errorBodyByteLimit  = 4096,
      errorBodyDeadlineMs = 250,
      streamRefusalSymbol = Symbol.for('Neo.data.connection.Stream.refusal');

/**
 * @summary A transport layer implementation that opens a network request via fetch and returns the raw byte stream.
 *
 * @class Neo.data.connection.Stream
 * @extends Neo.data.connection.Base
 *
 * @summary A Transport Layer implementation that initiates a network request and returns a raw byte stream.
 *
 * `connection.Stream` is strictly responsible for the **Transport** phase of the Data Pipeline.
 * It uses the native `fetch` API to open a connection, handle optional `DecompressionStream` logic
 * (like gzip or deflate), and returns the raw `ReadableStream`.
 *
 * **Crucial Architectural Boundary:**
 * This class knows nothing about the format of the data (JSON, CSV, XML) or how it translates
 * to records. It simply provides the byte pipe. A downstream Parser (e.g., {@link Neo.data.parser.Stream})
 * must be used in the Pipeline to deserialize the byte stream into structured JavaScript objects.
 * This separation adheres to the single responsibility principle and allows this connection to be
 * reused for entirely different streaming data formats.
 *
 * @see Neo.data.Pipeline
 * @see Neo.data.parser.Stream
 */
class Stream extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.connection.Stream'
         * @protected
         */
        className: 'Neo.data.connection.Stream',
        /**
         * @member {String} ntype='connection-stream'
         * @protected
         */
        ntype: 'connection-stream',
        /**
         * Internal opt-in for reading a bounded refusal body before the request is cleaned up.
         * Ordinary connections keep the historical status error and never touch the body.
         * @member {Boolean} captureErrorBody=false
         * @protected
         */
        captureErrorBody: false,
        /**
         * Set the compression algorithm to use for the stream.
         * Valid values: 'gzip', 'deflate', null.
         * @member {String|null} compression=null
         */
        compression: null,
        /**
         * Default HTTP method for reads.
         * @member {String} method='GET'
         */
        method: 'GET'
    }

    /**
     * @member {Set<AbortController>} abortControllers
     * @protected
     */
    abortControllers = new Set()

    /**
     * @summary Aborts every open request, including streams still being read.
     */
    abort() {
        for (let controller of this.abortControllers || []) {
            controller.abort()
        }
    }

    /**
     * @summary Creates a non-OK response error, optionally capturing a bounded UTF-8 refusal body.
     *
     * The default path returns the historical error without reading `response.body`. Opted-in connections keep
     * their request controller registered until this method settles, so caller abort and destruction still cancel
     * the read. Byte and deadline limits cancel only the body reader; they never abort the request controller.
     * `maxBytes` and `timeoutMs` are protected test inputs, not public connection settings.
     * @param {Response} response Non-OK fetch response
     * @param {Object} [options={}] Capture options
     * @param {AbortSignal} [options.signal] Signal for the tracked request
     * @param {Number} [options.maxBytes=4096] Maximum number of body bytes to read
     * @param {Number} [options.timeoutMs=250] Maximum body-read time in milliseconds
     * @returns {Promise<Error>} The status error, with `body`, `status`, and `contentType` when opted in
     * @protected
     */
    async createHttpError(response, {signal, maxBytes=errorBodyByteLimit, timeoutMs=errorBodyDeadlineMs}={}) {
        let me    = this,
            error = new Error(`HTTP error! status: ${response.status}`);

        if (!me.captureErrorBody) {
            return error
        }

        Object.defineProperty(error, streamRefusalSymbol, {value: error.message});

        error.body   = '';
        error.status = response.status;

        try {
            error.contentType = response.headers?.get?.('content-type') ?? null
        } catch {
            error.contentType = null
        }

        if (signal?.aborted) {
            throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
        }

        let body;
        try {
            body = response.body
        } catch {
            return error
        }

        if (!body) {
            return error
        }

        let reader, cancelReader = () => {}, decoder = new TextDecoder('utf-8', {fatal: false}),
            text = '', byteLength = 0, complete = false, failed = false, limited = false, cancelled = false,
            timer, onAbort, abortPromise, deadlinePromise;

        try {
            reader = body.getReader();
            cancelReader = () => {
                if (cancelled) return;
                cancelled = true;

                try {
                    let cancellation = reader.cancel();
                    cancellation?.catch?.(() => {})
                } catch {}
            };

            abortPromise = new Promise((resolve, reject) => {
                onAbort = () => {
                    cancelReader();
                    reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'))
                };

                signal?.addEventListener('abort', onAbort, {once: true});
                if (signal?.aborted) onAbort()
            });

            deadlinePromise = new Promise((resolve, reject) => {
                if (Number.isFinite(timeoutMs) && timeoutMs >= 0) {
                    timer = setTimeout(() => {
                        limited = true;
                        cancelReader();
                        reject(new Error('Refusal body deadline exceeded'))
                    }, timeoutMs)
                }
            });

            while (!complete && !limited && !failed) {
                let result = await Promise.race([reader.read(), abortPromise, deadlinePromise]);

                if (signal?.aborted) {
                    throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
                }
                if (limited || failed) break;

                if (result.done) {
                    complete = true;
                    text += decoder.decode()
                } else {
                    let value  = typeof result.value === 'string' ? new TextEncoder().encode(result.value) : result.value,
                        length = value?.byteLength ?? 0;

                    if (byteLength + length > maxBytes) {
                        limited = true;
                        cancelReader();
                        break
                    }

                    byteLength += length;
                    text += decoder.decode(value, {stream: true})
                }
            }
        } catch (cause) {
            if (signal?.aborted) {
                throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
            }
            if (cause?.name === 'AbortError' && !limited) {
                throw cause
            }
            failed = true
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            if (!complete) cancelReader();
            await Promise.resolve();
            try {reader?.releaseLock?.()} catch {}
        }

        if (complete && !failed && !limited) {
            error.body = text
        }

        return error
    }

    /**
     * @summary Aborts open requests before the base class removes instance fields.
     * @param {...*} args Arguments forwarded to `super.destroy()`.
     */
    destroy(...args) {
        this.abort();
        super.destroy(...args)
    }

    /**
     * @summary Opens the native stream after scoped URL resolution.
     * @param {Object} [params]
     * @param {HeadersInit} [params.headers] Request headers.
     * @param {String} [params.method] HTTP method for this read.
     * @param {*} [params.body] Request body.
     * @param {String} [params.url] URL for this read.
     * @param {AbortSignal} [params.signal] Cancels only this read.
     * @returns {Promise<Object>}
     */
    async read(params) {
        let me      = this,
            url     = params?.url || me.url,
            method  = params?.method || me.method,
            body    = params?.body,
            headers = params?.headers;

        if (me.isDestroyed) {
            throw Neo.isDestroyed
        }

        if (!url) {
            throw new Error('No URL specified for connection.Stream')
        }

        if (body != null && ['GET', 'HEAD'].includes(method.toUpperCase())) {
            throw new Error('connection.Stream cannot send a body with ' + method.toUpperCase())
        }

        ({body, headers} = me.prepareBody({body, headers}));

        let controllers = me.abortControllers,
            controller  = new AbortController(),
            signal      = controller.signal,
            external    = params?.signal,
            onAbort     = () => controller.abort(external.reason),
            streamAbort,
            cleanup    = () => {
                external?.removeEventListener('abort', onAbort);
                streamAbort && signal.removeEventListener('abort', streamAbort);
                controllers.delete(controller)
            };

        controllers.add(controller);

        try {
            if (external?.aborted) {
                onAbort()
            } else {
                external?.addEventListener('abort', onAbort, {once: true})
            }

            let response = await fetch(me.resolveUrl(url), {body, headers, method, signal});

            if (!response.ok) {
                throw await me.createHttpError(response, {signal})
            }

            if (!response.body) {
                throw new Error('ReadableStream not supported in this environment.')
            }

            let stream = response.body;

            if (me.compression) {
                if (typeof DecompressionStream === 'undefined') {
                    throw new Error('DecompressionStream not supported in this environment.')
                }
                stream = stream.pipeThrough(new DecompressionStream(me.compression))
            }

            // Keep the controller until the returned stream finishes or is cancelled.
            let reader = stream.getReader();

            reader.closed.catch(cleanup);

            stream = new ReadableStream({
                start(output) {
                    // Error the wrapper too: it can already hold a chunk when fetch is aborted.
                    streamAbort = () => {
                        output.error(new DOMException('The operation was aborted.', 'AbortError'));
                        cleanup()
                    };
                    signal.addEventListener('abort', streamAbort, {once: true});
                    signal.aborted && streamAbort()
                },
                async pull(output) {
                    try {
                        let {done, value} = await reader.read();

                        if (done) {
                            output.close();
                            cleanup()
                        } else {
                            output.enqueue(value)
                        }
                    } catch (error) {
                        cleanup();
                        output.error(error)
                    }
                },
                cancel(reason) {
                    cleanup();
                    return reader.cancel(reason)
                }
            });

            return {
                response,
                stream,
                total: parseInt(response.headers.get('content-length') || 0, 10)
            }
        } catch (e) {
            cleanup();

            if (signal.aborted || e.name === 'AbortError') {
                return { aborted: true }
            }
            throw e
        }
    }
}

export default Neo.setupClass(Stream);
