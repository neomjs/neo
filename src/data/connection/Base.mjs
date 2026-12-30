import CoreBase   from '../../core/Base.mjs';
import Observable from '../../core/Observable.mjs';

/**
 * @summary The parent of the data connections, which deliver the raw data that a {@link Neo.data.Pipeline} processes.
 *
 * {@link Neo.data.connection.Fetch}, {@link Neo.data.connection.IndexedDB}, {@link Neo.data.connection.Xhr},
 * {@link Neo.data.connection.Rpc}, {@link Neo.data.connection.Stream} and {@link Neo.data.connection.WebSocket} extend
 * it. `create()`, `read()`, `update()` and `delete()` throw unless a subclass implements them. In a pipeline they run
 * in the App worker, or in the Data worker with `workerExecution: 'data'`.
 * @class Neo.data.connection.Base
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 */
class Base extends CoreBase {
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.data.connection.Base'
         * @protected
         */
        className: 'Neo.data.connection.Base',
        /**
         * @member {String} ntype='connection'
         * @protected
         */
        ntype: 'connection',
        /**
         * The url to connect to
         * @member {String|null} url=null
         */
        url: null
    }

    /**
     * @summary Adds query params to a URL that may already carry a query or a fragment.
     *
     * The params go before a `#fragment` and join an existing query with `&`. An empty query (`/data?`) or one that
     * ends in `&` gets no second separator; a `?` inside a query value (`/data?q=why?`) is part of that value, so
     * the params still join with `&`. Empty params leave the URL as it is. String composition keeps relative URLs
     * relative, which `new URL()` cannot do without a base.
     *
     * A plain object is a record of params, as a Store's read sends them. Its arrays and plain objects are sent as
     * JSON (`sorters=[{"direction":"DESC","property":"score"}]`, URL-encoded), so a server can parse them back,
     * `null` and `undefined` values are left out, and any other value is sent as its string. Any other input, such as
     * a query string, a `URLSearchParams` or an iterable of `[key, value]` pairs, composes as `new URLSearchParams()`
     * reads it, with repeated keys kept in order.
     * @param {String} url
     * @param {Object|URLSearchParams|Array[]|String} params
     * @returns {String}
     */
    appendParams(url, params) {
        let hashIndex  = url.indexOf('#'),
            base       = hashIndex > -1 ? url.substring(0, hashIndex) : url,
            hash       = hashIndex > -1 ? url.substring(hashIndex)    : '',
            queryIndex = base.indexOf('?'),
            existing   = queryIndex > -1 ? base.substring(queryIndex + 1) : null,
            record     = Neo.isObject(params),
            search     = new URLSearchParams(record ? undefined : params),
            query, separator;

        if (record) {
            for (const [key, value] of Object.entries(params)) {
                if (value != null) {
                    search.append(key, Array.isArray(value) || Neo.isObject(value) ? JSON.stringify(value) : value)
                }
            }
        }

        query = search.toString();

        if (!query) {
            return url
        }

        separator = existing === null ? '?' : existing === '' || existing.endsWith('&') ? '' : '&';

        return base + separator + query + hash
    }

    /**
     * @summary Creates data. Subclasses which support it implement it.
     * @param {Object} [params]
     * @returns {Promise<any>}
     */
    async create(params) {
        throw new Error('connection.Base: create() needs to get implemented in subclasses')
    }

    /**
     * @summary Deletes data. Subclasses which support it implement it.
     * @param {Object} [params]
     * @returns {Promise<any>}
     */
    async delete(params) {
        throw new Error('connection.Base: delete() needs to get implemented in subclasses')
    }

    /**
     * @summary Parses the text of a JSON body. An empty body, as of a 204, is `null`.
     * @param {String} text
     * @returns {*}
     * @throws {SyntaxError} The text is no JSON
     */
    parseJson(text) {
        return text === '' ? null : JSON.parse(text)
    }

    /**
     * @summary Prepares a request body without changing non-JSON body types.
     * Explicit content types, including connection defaults, take precedence.
     * @param {Object} [options={}] Request body and headers.
     * @param {*} [options.body] Body to prepare.
     * @param {HeadersInit} [options.headers] Request headers.
     * @param {HeadersInit} [options.defaultHeaders] Connection headers.
     * @returns {Object} The body and headers to send.
     * @protected
     */
    prepareBody({body, headers, defaultHeaders}={}) {
        let proto = body && typeof body === 'object' ? Object.getPrototypeOf(body) : undefined;

        // Recognize plain objects from other realms, including objects with a constructor field.
        if (Array.isArray(body) || proto === null ||
            (proto && Object.getPrototypeOf(proto) === null && Object.hasOwn(proto, 'isPrototypeOf'))) {
            body = JSON.stringify(body);

            let requestHeaders = new Headers(headers ?? undefined);

            if (!requestHeaders.has('content-type') && !new Headers(defaultHeaders ?? undefined).has('content-type')) {
                requestHeaders.set('content-type', 'application/json')
            }

            // Fetch returns these headers in request metadata, which must also cross workers.
            headers = Object.fromEntries(requestHeaders)
        }

        return {body, headers}
    }

    /**
     * @param {Object} [params]
     * @returns {Promise<any>}
     */
    async read(params) {
        throw new Error('connection.Base: read() needs to get implemented in subclasses')
    }

    /**
     * @summary Resolves workspace-relative data URLs against the realm's registered document base.
     * Package-hosted workers sit at a different depth from the page. Only that layout uses the
     * effective document base; Engine/dist workers and pages inside the package keep worker-relative
     * URLs. The base belongs to the realm's registration owner. Use an absolute URL for another base.
     * @param {String} url
     * @param {Boolean} [insideNeo=false] True keeps a worker-relative URL inside the Neo package.
     * @returns {String} The resolved workspace URL, or the original URL outside that layout.
     */
    resolveUrl(url, insideNeo=false) {
        let   base = Neo.config.url?.base,
              href = globalThis.location?.href;

        if (insideNeo || !base || !href || typeof url !== 'string' ||
            !(url.startsWith('./') || url.startsWith('../'))) {
            return url
        }

        let packagePath = '/node_modules/neo.mjs/';

        return new URL(href).pathname.includes(packagePath) && !new URL(base).pathname.includes(packagePath)
            ? new URL(url, base).href
            : url
    }

    /**
     * @summary Runs an operation of a {@link Neo.data.Pipeline}, which always hands over one params argument.
     * A subclass whose own methods also take other arguments overrides this to tell the two kinds of call apart.
     * @param {String} operation 'create', 'delete', 'read' or 'update'
     * @param {Object} [params]
     * @returns {Promise<any>}
     * @protected
     */
    runOperation(operation, params) {
        return this[operation](params)
    }

    /**
     * @summary Updates data. Subclasses which support it implement it.
     * @param {Object} [params]
     * @returns {Promise<any>}
     */
    async update(params) {
        throw new Error('connection.Base: update() needs to get implemented in subclasses')
    }
}

export default Neo.setupClass(Base);
