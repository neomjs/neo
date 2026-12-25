import XhrConnection from './data/connection/Xhr.mjs';

/**
 * @summary Sends `XMLHttpRequest` calls from the Data worker, callable from the App worker.
 *
 * A singleton of {@link Neo.data.connection.Xhr}, with `promiseJson()`, `promiseRequest()` and `setDefaultHeaders()` as
 * remote methods. A store with only a `url` uses a connection of its own, without these headers. {@link Neo.Fetch} is
 * its counterpart on `fetch()`.
 * @class Neo.Xhr
 * @extends Neo.data.connection.Xhr
 * @singleton
 */
class Xhr extends XhrConnection {
    static config = {
        /**
         * @member {String} className='Neo.Xhr'
         * @protected
         */
        className: 'Neo.Xhr',
        /**
         * @member {String} ntype='xhr'
         * @protected
         */
        ntype: 'xhr',
        /**
         * @member {Object} remote={app:['promiseRequest','promiseJson','setDefaultHeaders']}
         * @protected
         * @reactive
         */
        remote: {
            app: [
                'promiseJson',
                'promiseRequest',
                'setDefaultHeaders'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }
}

export default Neo.setupClass(Xhr);
