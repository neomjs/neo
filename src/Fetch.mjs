import FetchConnection from './data/connection/Fetch.mjs';

/**
 * @summary Sends HTTP requests with `fetch()` from the Data worker, callable from the App worker.
 *
 * A singleton of {@link Neo.data.connection.Fetch}, with `get()`, `post()`, `put()`, `patch()`, `delete()`, `head()`
 * and `options()` as remote methods. A call from the App worker carries one argument: an object with `url` and the
 * request options, or an array of all the arguments. Each resolves with the status and the parsed body, and rejects for
 * a status outside 200-299.
 * @class Neo.Fetch
 * @extends Neo.data.connection.Fetch
 * @singleton
 */
class Fetch extends FetchConnection {
    static config = {
        /**
         * @member {String} className='Neo.Fetch'
         * @protected
         */
        className: 'Neo.Fetch',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'delete',
                'get',
                'head',
                'options',
                'patch',
                'post',
                'put'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }
}

export default Neo.setupClass(Fetch);
