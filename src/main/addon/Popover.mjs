import Base      from './Base.mjs';
import DomAccess from '../DomAccess.mjs';

/**
 * @summary Addon exposing the popover plugin's show, hide and toggle to the App Worker.
 *
 * Addon for Popover
 * @class Neo.main.addon.Popover
 * @extends Neo.main.addon.Base
 */
class Popover extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.addon.Popover'
         * @protected
         */
        className: 'Neo.main.addon.Popover',
        /**
         * Remote method access for other workers
         * @member {Object} remote={app: [//...]}
         * @protected
         * @reactive
         */
        remote: {
            app: [
                'hide',
                'show',
                'toggle'
            ]
        }
    }

    /**
     * @param {Object} data
     * @param {String} data.id
     * @returns {Boolean}
     */
    hide(data) {
        this.getPopover(data.id).hidePopover();
        return true
    }

    /**
     * @param {Object} data
     * @param {String} data.id
     * @returns {Boolean}
     */
    show(data) {
        this.getPopover(data.id).showPopover();
        return true
    }

    /**
     * @param {Object} data
     * @param {String} data.id
     * @returns {Boolean}
     */
    toggle(data) {
        this.getPopover(data.id).togglePopover();
        return true
    }

    getPopover(parentId) {
        const parent = DomAccess.getElement(parentId);

        return DomAccess.getElement(parent.getAttribute('popovertarget'))
    }
}

export default Neo.setupClass(Popover);
