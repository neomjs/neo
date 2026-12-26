import {API_URL, LOCAL_STORAGE_KEY} from './config.mjs';
import CoreBase                     from '../../../src/core/Base.mjs';

/**
 * @summary Base class of the RealWorld2 API services, wrapping the authorized HTTP requests.
 * @class RealWorld2.api.Base
 * @extends Neo.core.Base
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
         * @member {String} className='RealWorld2.api.Base'
         * @protected
         */
        className: 'RealWorld2.api.Base',
        /**
         * @member {Object|null} defaultHeaders=null
         */
        defaultHeaders: null,
        /**
         * @member {Boolean} isReady=false
         * @reactive
         */
        isReady: false,
        /**
         * @member {String} resource=''
         */
        resource: '/'
    }

    /**
     * Every API singleton waits for the same stored-token read: the first construction starts
     * `Base.tokenPromise`, and each instance becomes ready when it settles.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        Base.tokenPromise ??= me.timeout(Neo.config.environment === 'development' ? 0 : 200)
            .then(() => Neo.main.addon.LocalStorage.readLocalStorageItem({key: LOCAL_STORAGE_KEY}))
            .then(data => {
                Base.token = data.value || null;
                return Base.token
            });

        Base.tokenPromise.then(token => me.onReady(token))
    }

    /**
     * @param {Object} [opts={}]
     * @param {Object} [opts.data]
     * @param {Object} [opts.params]
     * @param {String} [opts.resource]
     * @param {String} [opts.slug]
     * @param {String} [opts.url]
     * @returns {String} url
     */
    createUrl(opts) {
        if (opts.url) {
            return API_URL + opts.url;
        }

        return API_URL + (opts.resource || this.resource) + (opts.slug ? '/' + opts.slug : '');
    }

    /**
     * @param {Object} [opts={}]
     * @param {Object} [opts.data]
     * @param {Object} [opts.params]
     * @param {String} [opts.resource]
     * @param {String} [opts.slug]
     * @returns {Promise<any>}
     */
    delete(opts={}) {
        console.log('delete', opts);

        return Neo.Xhr.promiseJson({
            data  : opts.data,
            method: 'DELETE',
            params: opts.params,
            url   : this.createUrl(opts),

            headers: {
                ...this.defaultHeaders,
                'Content-Type'    : 'application/json',
                'X-Requested-With': 'XMLHttpRequest'
            }
        }).catch(error => this.onRequestFailure(error, 'delete'));
    }

    /**
     * @param {Object} [opts={}]
     * @param {Object} [opts.data]
     * @param {Object} [opts.params]
     * @param {String} [opts.resource]
     * @param {String} [opts.slug]
     * @returns {Promise<any>}
     */
    get(opts={}) {
        console.log('get', opts);

        return Neo.Xhr.promiseJson({
            data  : opts.data,
            method: 'GET',
            params: opts.params,
            url   : this.createUrl(opts),

            headers: {
                ...this.defaultHeaders,
                'Content-Type'    : 'application/json',
                'X-Requested-With': 'XMLHttpRequest'
            }
        }).catch(error => this.onRequestFailure(error, 'get'));
    }

    /**
     * Placeholder method which gets triggered once the token is fetched from the local storage
     * @param {String|null} token
     */
    onReady(token) {
        let me = this;

        if (token) {
            me.defaultHeaders = me.defaultHeaders || {};
            me.defaultHeaders['Authorization'] = 'Token ' + token;
        }

        me.isReady = true;
        me.fire('ready', token);
    }

    /**
     * @summary Hands a refused request whose body names `errors` back as its result, and logs any other failure.
     * The API refuses a request with `{errors}` in its body, a 422 for an invalid form for example, and the views
     * show `data.json.errors`. Any other failure resolves the request without a result.
     * @param {Object} error The rejection of `Neo.Xhr.promiseJson()`
     * @param {String} method The api method that sent the request
     * @returns {Object|undefined} The refused response, when its body names `errors`
     * @protected
     */
    onRequestFailure(error, method) {
        if (error?.json?.errors) {
            return error;
        }

        console.log(`RealWorld2.api.Base:${method}()`, error);
    }

    /**
     * @param {Object} [opts={}]
     * @param {Object} [opts.data]
     * @param {Object} [opts.params]
     * @param {String} [opts.resource]
     * @param {String} [opts.slug]
     * @returns {Promise<any>}
     */
    post(opts={}) {
        console.log('post', opts);

        let params = opts.params;
        delete opts.params;

        return Neo.Xhr.promiseJson({
            data  : opts.data,
            method: 'POST',
            params,
            url   : this.createUrl(opts),

            headers: {
                ...this.defaultHeaders,
                'Content-Type'    : 'application/json',
                'X-Requested-With': 'XMLHttpRequest'
            }
        }).catch(error => this.onRequestFailure(error, 'post'));
    }

    /**
     * @param {Object} [opts={}]
     * @param {Object} [opts.data]
     * @param {Object} [opts.params]
     * @param {String} [opts.resource]
     * @param {String} [opts.slug]
     * @returns {Promise<any>}
     */
    put(opts={}) {
        console.log('put', opts);

        let params = opts.params;
        delete opts.params;

        return Neo.Xhr.promiseJson({
            data  : opts.data,
            method: 'PUT',
            params,
            url   : this.createUrl(opts),

            headers: {
                ...this.defaultHeaders,
                'Content-Type'    : 'application/json',
                'X-Requested-With': 'XMLHttpRequest'
            }
        }).catch(error => this.onRequestFailure(error, 'put'));
    }
}

Base.token        = null;
Base.tokenPromise = null;

export default Neo.setupClass(Base);
