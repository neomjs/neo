import Flexbox from './Flexbox.mjs';

/**
 * @summary The VBox layout arranges components vertically in a container.
 * @class Neo.layout.VBox
 * @extends Neo.layout.Flexbox
 */
class VBox extends Flexbox {
    static config = {
        /**
         * @member {String} className='Neo.layout.VBox'
         * @protected
         */
        className: 'Neo.layout.VBox',
        /**
         * @member {String} ntype='layout-vbox'
         * @protected
         */
        ntype: 'layout-vbox',
        /**
         * @member {String} direction='column'
         * @protected
         * @reactive
         */
        direction: 'column'
    }

    /**
     * Applies the flex value to an item of the container this layout is bound to
     * @param {Neo.component.Base} item
     * @param {Number} index
     */
    applyChildAttributes(item, index) {
        // Do not apply flex if fixed height
        !item.height && super.applyChildAttributes(item, index)
    }

    /**
     * @param {Neo.component.Base} item
     * @returns {Object}
     * @protected
     */
    getItemStyle(item) {
        return item.height ? {} : super.getItemStyle(item)
    }
}

export default Neo.setupClass(VBox);
