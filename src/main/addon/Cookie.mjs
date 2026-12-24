import Base from './Base.mjs';

/**
 * @summary Basic read and write access for document.cookie.
 * @class Neo.main.addon.Cookie
 * @extends Neo.main.addon.Base
 */
class Cookie extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.addon.Cookie'
         * @protected
         */
        className: 'Neo.main.addon.Cookie',
        /**
         * Remote method access for other workers
         * @member {Object} remote={app: [//...]}
         * @protected
         * @reactive
         */
        remote: {
            app: [
                'getCookie',
                'getCookies',
                'setCookie'
            ]
        }
    }

    /**
     * @param {Object} data
     * @param {String} data.name
     * @returns {String}
     */
    getCookie({name}) {
        let {cookie} = document
            .split('; ')
            .find(row => row.startsWith(name));

        return cookie ? cookie.split('=')[1] : null
    }

    /**
     * @param {Object} [data]
     * @returns {String}
     */
    getCookies(data) {
        return document.cookie
    }

    /**
     * @param {Object} data
     * @param {String} data.value
     */
    setCookie({value}) {
        document.cookie = value
    }
}

export default Neo.setupClass(Cookie);
