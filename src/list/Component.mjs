import List           from './Base.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary Base class for lists that render component-backed list items.
 * @class Neo.list.Component
 * @extends Neo.list.Base
 */
class Component extends List {
    static config = {
        /**
         * @member {String} className='Neo.list.Component'
         * @protected
         */
        className: 'Neo.list.Component',
        /**
         * @member {String} ntype='component-list'
         * @protected
         */
        ntype: 'component-list',
        /**
         * @member {Neo.component.Base[]|null} items=null
         */
        items: {[isDescriptor]: true, blueprint: false, value: null}
    }

    /**
     * Triggered after the appName config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAppName(value, oldValue) {
        super.afterSetAppName(value, oldValue);

        value && this.items?.forEach(item => {
            item.appName = value
        })
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        value && this.items?.forEach(item => {
            item.windowId = value
        })
    }

    /**
     * @summary Destroys all owned item components before tearing down the list.
     * @param {...*} args
     */
    destroy(...args) {
        let items = this.items || [];

        items.forEach(item => {
            item.destroy()
        });

        super.destroy(...args)
    }

    /**
     * @param {Number} index
     * @returns {String}
     */
    getComponentId(index) {
        return `${this.id}__${index}__component`
    }

    /**
     * @param {Number|String} recordId
     * @returns {String}
     */
    getItemId(recordId) {
        return `${this.id}__${this.store.indexOf(recordId)}`
    }

    /**
     * @summary The inverse of `getItemId()`: strips the `${this.id}__` prefix, since the list id itself may contain `__`.
     * @param {String} vnodeId
     * @returns {String|Number|undefined} Undefined once no record has the item's position
     */
    getItemRecordId(vnodeId) {
        let me      = this,
            {store} = me,
            prefix  = `${me.id}__`,
            itemId  = vnodeId.startsWith(prefix) ? vnodeId.slice(prefix.length) : vnodeId.split('__')[1];

        return store.getKeyAt(parseInt(itemId))
    }

    /**
     * @param {Object} data
     * @param {Object[]} data.items
     * @param {Object[]} data.previousItems
     * @param {Neo.data.Store} data.scope
     */
    onStoreSort(data) {
        this.sortItems(data);
        super.onStoreSort(data)
    }

    /**
     * @summary Reorders active components while retaining spare owned slots for later growth and teardown.
     * @param {Object} data
     * @param {Object[]} data.items
     * @param {Object[]} data.previousItems
     * @param {Neo.data.Store} data.scope
     */
    sortItems(data) {
        let me       = this,
            newItems = [],
            active, fromIndex, previousKeys;

        if (me.items) {
            me.items.forEach(item => {
                item.setSilent({id: null})
            });

            previousKeys = data.previousItems.map(e => me.store.getKey(e));

            data.items.forEach(item => {
                fromIndex = previousKeys.indexOf(me.store.getKey(item));
                newItems.push(me.items[fromIndex])
            });

            active         = new Set(newItems);
            me.updateDepth = -1;
            me.items       = newItems.concat(me.items.filter(item => !active.has(item)))
        }
    }
}

export default Neo.setupClass(Component);
