import Base from './Base.mjs';

/**
 * @summary A data connection which loads with `XMLHttpRequest`; a {@link Neo.data.Store} with only a `url` uses it.
 *
 * `read()` puts the read params into the query and resolves with the response and its parsed `json`.
 * @class Neo.data.connection.Xhr
 * @extends Neo.data.connection.Base
 */
class Xhr extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.connection.Xhr'
         * @protected
         */
        className: 'Neo.data.connection.Xhr',
        /**
         * @member {String} ntype='connection-xhr'
         * @protected
         */
        ntype: 'connection-xhr',
        /**
         * @member {Function} callback=null
         */
        callback: null,
        /**
         * @member {Object|null} defaultHeaders=null
         */
        defaultHeaders: null,
        /**
         * Active in-flight requests keyed by generated request id; initialized per instance in {@link #construct}.
         * @member {Object|null} requests=null
         */
        requests: null,
        /**
         * @member {Object} scope=null
         */
        scope: null,
        /**
         * The milliseconds after which a request without its full answer fails. 0 waits forever.
         * @member {Number} timeout=5000
         */
        timeout: 5000
    }

    /**
     * @summary Ensures each connection instance owns an isolated in-flight request map.
     * Any caller-supplied `requests` reference is replaced with a fresh object so shared config objects cannot
     * cross-abort sibling connections.
     * @param {Object} [config] Configuration object for the connection instance
     */
    construct(config) {
        super.construct({
            ...config,
            requests: {}
        })
    }

    /**
     * @summary Aborts all in-flight `XMLHttpRequest`s owned by this connection and tears down the instance.
     * Clears `requests` before aborting so synchronous `abort` events cannot re-enter callbacks during teardown.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me       = this,
            requests = me.requests;

        me.requests = {};

        if (requests) {
            Object.values(requests).forEach(request => {
                request?.xhr?.abort?.()
            })
        }

        super.destroy(...args)
    }

    /**
     * @summary The record of a request's outcome, since an event object cannot be cloned across messaging.
     * @param {Object} event
     * @returns {Object} `type` is the native event which ended the request: 'abort', 'error', 'load' or 'timeout'
     */
    getResponse(event) {
        let {target, type}                             = event,
            {readyState, response, status, statusText} = target;

        return {
            readyState,
            response,
            status,
            statusText,
            type,
            headers: target.getAllResponseHeaders()
        }
    }

    /**
     * @summary Handles native `abort`, `error`, and `timeout` events for active requests, ignoring post-destroy events.
     * @param {Object} e Native XMLHttpRequest progress event
     */
    onError(e) {
        let me      = this,
            id      = e.currentTarget.neoId,
            request = me.requests?.[id];

        if (!request) return;

        let {callback, scope} = request;

        delete me.requests[id];

        Object.keys(request).forEach(key => {
            request[key] = null
        });

        callback?.apply(scope || me, [me.getResponse(e), false])
    }

    /**
     * @summary Calls the request back with its response, as a success only for an answer the server accepted.
     * A status outside 200–299 is a failure, as the Fetch connection rejects it. A `file://` read reports status 0
     * on its `load` event, so status 0 with a body is a success; a failed network request fires `error` instead.
     * Late events after teardown are ignored silently.
     * @param {Object} e Native XMLHttpRequest load event
     */
    onLoad(e) {
        let me      = this,
            id      = e.currentTarget.neoId,
            request = me.requests?.[id];

        if (!request) return;

        let {callback, scope}  = request,
            {response, status} = e.target,
            success            = (status >= 200 && status < 300) || (status === 0 && Boolean(response));

        delete me.requests[id];

        Object.keys(request).forEach(key => {
            request[key] = null
        });

        callback?.apply(scope || me, [me.getResponse(e), success])
    }

    /**
     *
     */
    onProgress() {

    }

    /**
     * @summary Resolves an accepted answer with its parsed body as `json`, and rejects a refused one with its response.
     * The rejection carries the response's `status` and `statusText`, and `json` when the refused body parses, so a
     * caller reads a server's error body from it. An accepted body that does not parse rejects with the parse error, an
     * empty one resolves with `null`.
     * @param {Object} opts The request options of {@link #request}
     * @returns {Promise<Object>} The response, with its parsed body as `json`
     */
    promiseJson(opts) {
        let me = this;

        if (me.isDestroyed) return Promise.reject(Neo.isDestroyed);

        return me.trap(new Promise((resolve, reject) => {
            me.request(opts, (data, success) => {
                if (success) {
                    try {
                        resolve(Object.assign(data, {json: me.parseJson(data.response)}))
                    } catch(err) {
                        reject({
                            reject: true,
                            error : err.message
                        })
                    }
                } else {
                    try {
                        data.json = JSON.parse(data.response)
                    } catch {}

                    reject(data)
                }
            })
        }))
    }

    /**
     * @summary Resolves an accepted answer with its response, and rejects a refused one with its response and `status`.
     * @param {Object} opts The request options of {@link #request}
     * @returns {Promise<Object>} The response
     */
    promiseRequest(opts) {
        let me = this;

        if (me.isDestroyed) return Promise.reject(Neo.isDestroyed);

        return me.trap(new Promise((resolve, reject) => {
            me.request(opts, (data, success) => {
                if (success) {
                    resolve(data)
                } else {
                    reject(data)
                }
            })
        }))
    }

    /**
     * @summary GETs the connection's `url` with the read params composed into its query by `appendParams()`.
     * Two read params are not query params: `url` replaces the connection's URL for this read, and `headers` are
     * sent as request headers over `defaultHeaders`.
     * @param {Object} [params={}]
     * @param {Object} [params.headers] Request headers for this read
     * @param {String} [params.url] The URL to read instead of the connection's
     * @returns {Promise<any>}
     */
    async read({headers, url, ...query}={}) {
        return this.promiseJson({headers, params: query, url: url || this.url})
    }

    /**
     * @summary Dispatches Xhr after URL resolution, keeping the bypass for URLs inside the Neo package.
     * @param {Object} opts
     * @param {Function} opts.callback
     * @param {Object} opts.data
     * @param {Object} opts.headers Request headers. They replace `defaultHeaders` of the same name in any case, as HTTP
     * header names are, the way the Fetch connection merges them
     * @param {Boolean} opts.insideNeo true for calls with relative URLs inside the Neo package
     * @param {String} opts.method DELETE, GET, POST, PUT
     * @param {Object|URLSearchParams|Array[]|String} opts.params Composed into the query by `appendParams()`
     * @param {String} opts.responseType
     * @param {Object} opts.scope
     * @param {String} opts.url
     * @param {Function} [callback=opts.callback] Completion handler supplied by the promise helpers
     * @returns {XMLHttpRequest|null}
     * @protected
     */
    request(opts, callback=opts.callback) {
        let me = this;

        if (me.isDestroyed) return null;

        let headers = new Headers(me.defaultHeaders ?? undefined),
            id      = Neo.getId('xhr-request'),
            method  = opts.method || 'GET',
            xhr     = new XMLHttpRequest(),
            url     = opts.url;

        new Headers(opts.headers ?? undefined).forEach((value, name) => headers.set(name, value));

        if (!url) {
            console.error('Neo.Xhr.request without a given url' + JSON.stringify(opts))
        } else {
            url = me.resolveUrl(url, opts.insideNeo);

            if (opts.params) {
                url = me.appendParams(url, opts.params)
            }

            xhr.neoId = id;

            me.requests[id] = {
                callback: typeof callback === 'function' && callback,
                scope   : opts.scope,
                xhr
            };

            xhr.responseType = opts.responseType || 'text';
            xhr.timeout      = me.timeout;

            xhr.addEventListener('abort',    me.onError.bind(me));
            xhr.addEventListener('error',    me.onError.bind(me));
            xhr.addEventListener('load',     me.onLoad.bind(me));
            xhr.addEventListener('progress', me.onProgress.bind(me));
            xhr.addEventListener('timeout',  me.onError.bind(me));

            xhr.open(method, url, true);

            headers.forEach((value, name) => {
                xhr.setRequestHeader(name, value)
            });

            xhr.send(opts.data);

            return xhr
        }
    }

    /**
     * @param form
     * @param {Object} opts
     * @returns {XMLHttpRequest}
     */
    sendForm(form, opts) {
        opts.data = new FormData(form);

        return this.request(opts)
    }

    /**
     * Needed for remote method access
     *
     * @param {Object} value
     */
    setDefaultHeaders(value) {
        this.defaultHeaders = value
    }
}

export default Neo.setupClass(Xhr);
