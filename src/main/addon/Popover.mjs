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
     * @returns {Boolean} false when the target or popover element is missing (no throw)
     */
    hide(data) {
        let popover = this.getPopover(data?.id);

        if (!popover) return false;

        popover.hidePopover();

        return true
    }

    /**
     * @param {Object} data
     * @param {String} data.id
     * @returns {Boolean} false when the target or popover element is missing (no throw)
     */
    show(data) {
        let popover = this.getPopover(data?.id);

        if (!popover) return false;

        popover.showPopover();

        return true
    }

    /**
     * @param {Object} data
     * @param {String} data.id
     * @returns {Boolean} false when the target or popover element is missing (no throw)
     */
    toggle(data) {
        let popover = this.getPopover(data?.id);

        if (!popover) return false;

        popover.togglePopover();

        return true
    }

    /**
     * Resolves the popover DOM element for the component id carrying the `popovertarget` attribute.
     * @param {String} parentId
     * @returns {HTMLElement|null} null when the parent, its `popovertarget` attribute or the popover element is missing
     */
    getPopover(parentId) {
        const parent    = DomAccess.getElement(parentId),
              popoverId = parent?.getAttribute('popovertarget');

        return popoverId ? DomAccess.getElement(popoverId) : null
    }
}

export default Neo.setupClass(Popover);
