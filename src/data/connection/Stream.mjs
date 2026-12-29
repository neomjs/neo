import Base from './Base.mjs';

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
                throw new Error(`HTTP error! status: ${response.status}`)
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
