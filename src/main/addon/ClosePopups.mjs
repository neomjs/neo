import Base from './Base.mjs';

/**
 * @summary Closes this document's Neo popups when their opener leaves, including children still loading.
 *
 * Opt in through `mainThreadAddons` only when all popups share the opener's lifetime.
 * The App Worker's disconnect can arrive after this document's last port has gone.
 * Main still owns the handles during pagehide. A cached page can return with its children.
 * @class Neo.main.addon.ClosePopups
 * @extends Neo.main.addon.Base
 */
class ClosePopups extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.addon.ClosePopups'
         * @protected
         */
        className: 'Neo.main.addon.ClosePopups'
    }

    /** @member {AbortController} #listener Owns the document subscription. */
    #listener = new AbortController()

    /**
     * @summary Listen in the opener's realm only.
     * @param {Object} config Addon configuration
     */
    construct(config) {
        super.construct(config);

        let me = this;

        window.addEventListener('pagehide', me.onPageHide.bind(me), {signal: me.#listener.signal})
    }

    /**
     * @summary Release the subscription even when the document outlives the addon.
     */
    destroy() {
        this.#listener.abort();
        super.destroy()
    }

    /**
     * @summary Retire local handles and any pending approval before the document goes away.
     * @param {PageTransitionEvent} event Native page lifecycle notification
     * @protected
     */
    onPageHide(event) {
        if (!event.persisted) {
            Neo.Main.windowCloseAll()
        }
    }
}

export default Neo.setupClass(ClosePopups);
