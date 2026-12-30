import List           from './Base.mjs';
import TreeBuilder    from '../util/vdom/TreeBuilder.mjs';
import VNodeUtil      from '../util/VNode.mjs';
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
         * Component config or factory for one pooled row. A factory receives
         * `{component, list, logicalIndex, poolIndex, record}` (plus any subclass `extraConfig` keys) and must
         * return a config whose module stays compatible with the component already occupying that slot.
         * @member {Object|Function|null} itemConfig=null
         */
        itemConfig: null,
        /**
         * Defaults merged below every first-created pooled component.
         * @member {Object|null} itemDefaults=null
         */
        itemDefaults: null,
        /**
         * @member {Neo.component.Base[]|null} items=null
         */
        items: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Property through which a pooled component receives its current Store record.
         * @member {String} recordProperty='record'
         */
        recordProperty: 'record'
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
     * @summary Creates or reconfigures the pooled component instance assigned to `poolIndex`.
     *
     * When `silent` is true (default, during a parent list `createItems()` pass), updates apply silently and
     * raise `updateDepth` / `denseUpdate` so the parent update delivers nested changes in one pass. When `silent`
     * is false (single-record updates), the row component updates itself without redrawing sibling rows.
     * @param {Object}      data
     * @param {Object|null} [data.extraConfig=null] Additional configs merged into the factory context and row config
     * @param {Number}      data.logicalIndex       Store index of `record`
     * @param {Number}      data.poolIndex          Physical pool slot index
     * @param {Object}      data.record             Store record to bind
     * @param {Boolean}     [data.silent=true]      True silences row `set()` for inclusion in a parent VDOM pass
     * @returns {Neo.component.Base|null}
     * @protected
     */
    getPooledComponent({extraConfig=null, logicalIndex, poolIndex, record, silent=true}) {
        let me        = this,
            component = me.items?.[poolIndex],
            config    = typeof me.itemConfig === 'function' ? me.itemConfig({
                ...(extraConfig || {}),
                component,
                list: me,
                logicalIndex,
                poolIndex,
                record
            }) : me.itemConfig;

        if (!config || Neo.typeOf(config) !== 'Object') {
            component && me.retirePooledComponents([component]);
            me.items && delete me.items[poolIndex];
            return null
        }

        config = {
            ...config,
            ...(extraConfig || {}),
            [me.recordProperty]: record
        };

        if (component && typeof config.module === 'function' && !(component instanceof config.module)) {
            me.retirePooledComponents([component]);
            delete me.items[poolIndex];
            component = null
        }

        if (component) {
            let update = {...config};

            delete update.appName;
            delete update.className;
            delete update.id;
            delete update.module;
            delete update.ntype;
            delete update.parentId;
            delete update.windowId;

            component.lastRecordVersion = record.version;
            component.set(update, silent)
        } else {
            me.items ??= [];
            component = me.items[poolIndex] = Neo.create({
                ...(me.itemDefaults || {}),
                ...config,
                appName : me.appName,
                id      : me.getComponentId(poolIndex),
                parentId: me.id,
                theme   : me.theme,
                windowId: me.windowId
            });
            component.lastRecordVersion = record.version
        }

        if (silent) {
            // The list is one component boundary above the pooled item. Include that distance before
            // adding the item's own nested depth, otherwise mounted child components stop at
            // `neoIgnore` and keep the record that first occupied their physical slot.
            me.updateDepth = Math.max(me.updateDepth, 1 + TreeBuilder.getComponentDepth(component));
            // The re-bind is silent, so a row update merging into this cycle must not make it sparse
            me.denseUpdate = true
        }

        return component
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
     * @summary Destroys pooled row components and unlinks them from this list's stored vnode in one walk.
     * An ancestor's sync follows its reference to this list into that vnode, where a destroyed row would throw.
     * Each row stays as the vnode it last rendered, so the next update removes its node, as in `Neo.grid.Body`.
     * @param {Neo.component.Base[]} components
     * @protected
     */
    retirePooledComponents(components) {
        if (!components.length) {
            return
        }

        let retired = {};

        for (const component of components) {
            retired[component.id] = component.vnode;
            component.destroy()
        }

        this.vnode && VNodeUtil.unlinkRetiredReferences(this.vnode, retired)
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

    /**
     * @summary Destroys component slots beyond `poolSize`, leaving holes intact so teardown skips empty indices.
     * @param {Number} poolSize
     * @protected
     */
    trimComponentPool(poolSize) {
        let items = this.items || [];

        this.retirePooledComponents(items.slice(poolSize).filter(Boolean));
        items.length = Math.min(items.length, poolSize)
    }
}

export default Neo.setupClass(Component);
