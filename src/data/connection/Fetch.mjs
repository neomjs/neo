import Base from './Base.mjs';

/**
 * Marks the params of a pipeline delete which have a `url`, since a request config looks the same. A symbol survives
 * a spread in a subclass and never reaches the query.
 * @type {Symbol}
 */
const pipelineParams = Symbol('pipelineParams');

/**
 * @summary A data connection which loads its data with the browser's `fetch()`.
 *
 * `read()` sends a GET to `url` with the read params as query. `create()`, `update()` and `delete()` send a POST, a
 * PATCH (see `updateMethod`) and a DELETE the same way, with `data` as the body. `request()` resolves with a record of the status and the
 * body, parsed as `responseType` (`json` by default), and rejects with the same record for a status outside 200-299.
 * @class Neo.data.connection.Fetch
 * @extends Neo.data.connection.Base
 */
class Fetch extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.connection.Fetch'
         * @protected
         */
        className: 'Neo.data.connection.Fetch',
        /**
         * @member {String} ntype='connection-fetch'
         * @protected
         */
        ntype: 'connection-fetch',
        /**
         * The HTTP method of `update()`: 'PATCH' for changed fields, or 'PUT' for a server which replaces the record.
         * Upper case, since `fetch()` passes a 'patch' on as it is written.
         * @member {String} updateMethod='PATCH'
         */
        updateMethod: 'PATCH'
    }

    /**
     * Defaults apply to every URL requested by this instance, including the Neo.Fetch singleton.
     * Per-request values override matching names case-insensitively.
     * @member {HeadersInit|null} defaultHeaders=null
     */
    defaultHeaders = null

    /**
     * @summary POSTs `params.data` to the connection's `url`.
     * @param {Object} [params] See `write()`
     * @returns {Promise<any>}
     */
    async create(params) {
        return this.write('POST', params)
    }

    /**
     * @summary Sends a DELETE, for a direct call as well as for a pipeline.
     * A string, or an object with a `url`, is a direct request like the one of `get()`: such an object is the request
     * config, so its other keys do not reach the query. An object without a `url` holds params, and so does any object
     * which a pipeline passes, see `runOperation()`.
     * @param {Object|String} [url] The URL, a request config with a `url`, or the params, see `write()`
     * @param {Object} [config] The request config for a string `url`
     * @returns {Promise<any>}
     */
    async delete(url, config) {
        if (Neo.isString(url) || (url?.url != null && !url[pipelineParams])) {
            return this.request(url, config, 'delete')
        }

        return this.write('DELETE', url)
    }

    /**
     * @param {Object|String} url
     * @param {Object} config
     * @returns {Promise<any>}
     */
    get(url, config) {
        return this.request(url, config, 'get');
    }

    /**
     * @param {Object|String} url
     * @param {Object} config
     * @returns {Promise<any>}
     */
    head(url, config) {
        return this.request(url, config, 'head');
    }

    /**
     * @param {Object|String} url
     * @param {Object} config
     * @returns {Promise<any>}
     */
    options(url, config) {
        return this.request(url, config, 'options');
    }

    /**
     * @summary Sends a PATCH. `fetch()` upper-cases the other verbs, but passes this one on as it is written.
     * @param {Object|String} url
     * @param {Object} config
     * @param {Object} data
     * @returns {Promise<any>}
     */
    patch(url, config, data) {
        return this.request(url, config, 'PATCH', data);
    }

    /**
     * @param {Object|String} url
     * @param {Object} config
     * @param {Object} data
     * @returns {Promise<any>}
     */
    post(url, config, data) {
        return this.request(url, config, 'post', data);
    }

    /**
     * @param {Object|String} url
     * @param {Object} config
     * @param {Object} data
     * @returns {Promise<any>}
     */
    put(url, config, data) {
        return this.request(url, config, 'put', data);
    }

    /**
     * @summary GETs the connection's `url` with the read params composed into its query by `appendParams()`.
     * Two read params are not query params: `url` replaces the connection's URL for this read, and `headers` are
     * sent as request headers over `defaultHeaders`. No other read param reaches the request config.
     * @param {Object} [params={}]
     * @param {HeadersInit} [params.headers] Request headers for this read
     * @param {String} [params.url] The URL to read instead of the connection's
     * @returns {Promise<any>}
     */
    async read({headers, url, ...query}={}) {
        return this.get(this.appendParams(url || this.url, query), {headers})
    }

    /**
     * @summary Reads the body of an answer. A refused answer never fails here, so its status always reaches the caller.
     * @param {Response} response
     * @param {String} responseType The native reader: 'arrayBuffer', 'blob', 'formData', 'json' or 'text'
     * @returns {Promise<any>} An empty JSON body is `null`. A refused body which is no JSON is its text.
     * @protected
     */
    async readBody(response, responseType) {
        let text = null;

        try {
            if (responseType !== 'json') {
                return await response[responseType]()
            }

            text = await response.text();

            return this.parseJson(text)
        } catch (error) {
            if (response.ok) {
                throw error
            }

            return text
        }
    }

    /**
     * @summary Dispatches a request through the connection's scoped URL resolver.
     * The response hands the request config back as `response.request`. In both URL forms its `url`
     * is the caller's original string; the resolved or redirected address is `response.url`.
     * Header inputs are copied; remote callers use serializable records or tuple lists.
     * @param {Object|String} url
     * @param {Object} config={}
     * @param {HeadersInit} [config.headers] Request headers, merged over connection defaults.
     * @param {String} method
     * @param {Object} [data]
     * @returns {Promise<any>}
     */
    async request(url, config={}, method, data) {
        if (!Neo.isString(url)) {
            config = url;
            url    = config.url
        } else {
            config.url = url
        }

        let me      = this,
            headers = new Headers(me.defaultHeaders ?? undefined),
            answer, response;

        new Headers(config.headers ?? undefined).forEach((value, name) => headers.set(name, value));

        answer = await fetch(me.resolveUrl(url), {
            body  : data,
            headers,
            method: method || config.method
        });

        response = {
            data      : await me.readBody(answer, config.responseType || 'json'),
            ok        : answer.ok,
            redirected: answer.redirected,
            request   : config,
            status    : answer.status,
            statusText: answer.statusText,
            type      : answer.type,
            url       : answer.url
        };

        if (!answer.ok) {
            throw response
        }

        return response
    }

    /**
     * @summary Marks the params of a delete which have a `url`, so that `delete()` does not read them as a request config.
     * @param {String} operation
     * @param {Object} [params]
     * @returns {Promise<any>}
     * @protected
     */
    runOperation(operation, params) {
        if (operation === 'delete' && params?.url != null) {
            // The spread misses inherited and non-enumerable values, which write() reads
            let {body, data, headers, url} = params;

            params = {...params, body, data, headers, url, [pipelineParams]: true}
        }

        return super.runOperation(operation, params)
    }

    /**
     * @summary Sends an `updateMethod` request with `params.data` to the connection's `url`.
     * @param {Object} [params] See `write()`
     * @returns {Promise<any>}
     */
    async update(params) {
        return this.write(this.updateMethod, params)
    }

    /**
     * @summary Sends the params of a pipeline write. Like for `read()`, `url` replaces the connection's URL, `headers`
     * are request headers, and every param which is not named here goes into the query.
     * A plain object or an array is sent as JSON, any other body, such as a class instance, as it is.
     * @param {String} method
     * @param {Object} [params={}]
     * @param {*} [params.body] Alias of `data`
     * @param {*} [params.data=params.body] The request body
     * @param {HeadersInit} [params.headers] Request headers for this write
     * @param {String} [params.url] The URL to write to instead of the connection's
     * @returns {Promise<any>}
     * @protected
     */
    async write(method, {body, data=body, headers, url, [pipelineParams]: marker, ...query}={}) {
        let me    = this,
            proto = data && typeof data === 'object' ? Object.getPrototypeOf(data) : undefined;

        // The Object.prototype of any realm is a root which owns isPrototypeOf. Neo.isObject() misses a field named constructor.
        if (Array.isArray(data) || proto === null ||
            (proto && Object.getPrototypeOf(proto) === null && Object.hasOwn(proto, 'isPrototypeOf'))) {
            data    = JSON.stringify(data);
            // A record, since the response hands the headers back and a Headers instance cannot cross workers
            headers = {
                ...(!new Headers(me.defaultHeaders ?? undefined).has('Content-Type') && {'content-type': 'application/json'}),
                ...Object.fromEntries(new Headers(headers ?? undefined))
            }
        }

        return me.request(me.appendParams(url || me.url, query), {headers}, method, data)
    }
}

export default Neo.setupClass(Fetch);
