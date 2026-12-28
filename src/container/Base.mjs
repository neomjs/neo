import Component      from '../component/Base.mjs';
import LayoutBase     from '../layout/Base.mjs';
import LayoutCard     from '../layout/Card.mjs';
import LayoutFit      from '../layout/Fit.mjs';
import LayoutGrid     from '../layout/Grid.mjs';
import LayoutHbox     from '../layout/HBox.mjs';
import LayoutVBox     from '../layout/VBox.mjs';
import Logger         from '../util/Logger.mjs';
import NeoArray       from '../util/Array.mjs';
import VDomUpdate     from '../manager/VDomUpdate.mjs';
import VNodeUtil      from '../util/VNode.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

const itemPatchExcludedKeys = new Set([
    'appName',
    'bind',
    'className',
    'id',
    'module',
    'ntype',
    'ownsTheme',
    'parentId',
    'parentIndex',
    'weight',
    'windowId'
]);

/**
 * @summary Base container primitive managing child component lifecycles, layouts, theme inheritance, and region elevation.
 *
 * `Neo.container.Base` is the foundational region class for panels, toolbars, viewports, dialogs, and composite views.
 * Setting {@link #raised} adds `neo-raised` so the region paints `--neo-container-raised-background-color` and
 * `--neo-container-raised-box-shadow` one step above its ground without re-valuing inherited surface roles.
 *
 * @class Neo.container.Base
 * @extends Neo.component.Base
 */
class Container extends Component {
    static config = {
        /**
         * @member {String} className='Neo.container.Base'
         * @protected
         */
        className: 'Neo.container.Base',
        /**
         * @member {String} ntype='container'
         * @protected
         */
        ntype: 'container',
        /**
         * @member {String[]} baseCls=['neo-container']
         */
        baseCls: ['neo-container'],
        /**
         * @member {Boolean} dragResortable_=false
         * @reactive
         */
        dragResortable_: false,
        /**
         * Form groups can be set on any container level and are joined into descendant field paths.
         * @member {String|null} formGroup_=null
         * @reactive
         */
        formGroup_: null,
        /**
         * Default configuration for child items within this container.
         * This config uses a descriptor to enable deep merging with instance based itemDefaults.
         * @member {Object} itemDefaults_={[isDescriptor]: true, merge: 'deep', value: null}
         * @reactive
         */
        itemDefaults_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * An array or keyed object of config objects, component instances, or class modules for each child component.
         *
         * Reassigning `items` (directly or via `set({items})`) on a constructed container reconciles children in place:
         * - Subclasses that override {@link #createItems} (such as `Neo.toolbar.Base` or `Neo.container.Panel`) destroy
         *   previous unkept children and delegate to their own {@link #createItems} so spacers, actions, headers, and
         *   body containers are preserved.
         * - Same-class config objects at the same slot reuse the existing child instance silently via `set(patch, true)`
         *   only when identity (`id`, `name`, `reference`) matches and neither old child nor new config declares `bind`,
         *   resetting config keys omitted since the previous config back to `itemDefaults` / class defaults (and
         *   re-applying layout child attributes when `flex` changes or is omitted) so recycled containers such as
         *   `Neo.grid.column.Component` action cells incur zero component churn without leaking field state or bindings.
         * - Existing `Neo.core.Base` instances in the new list are kept (and reordered if moved) without destruction.
         * - Different-class, renamed, bound, new-slot, and lazy configs are instantiated via {@link #createItem}.
         * - Replaced or removed child instances are destroyed and their retired VNode references unlinked, parked
         *   active cards start loading, and `itemsCreated` fires once reconciled.
         * @member {Object[]} items_=[]
         * @example <caption>As a keyed object map</caption>
         * import Button      from '../button/Base.mjs';
         * import Toolbar     from '../toolbar/Base.mjs';
         *
         * let myButton = Neo.create(Button, {
         *     text: 'Button1'
         * });
         *
         * Neo.create(Toolbar, {
         *     //...
         *     items: {
         *         buttonRef : {
         *             ntype: 'button',   // by ntype
         *             text : 'Button 2'
         *         },
         *         secondRef : {
         *             module: Button,    // by imported module
         *             text  : 'Button 3'
         *         }
         *     }
         * });
         * @example <caption>As an array of instances, configs, or modules</caption>
         * import Button      from '../button/Base.mjs';
         * import MyRedButton from 'myapp/MyRedButton.mjs';
         * import Toolbar     from '../toolbar/Base.mjs';
         *
         * let myButton = Neo.create(Button, {
         *     text: 'Button1'
         * });
         *
         * Neo.create(Toolbar, {
         *     //...
         *     items: [
         *         myButton,              // passed instance
         *         {
         *             ntype: 'button',   // by ntype
         *             text : 'Button 2'
         *         },
         *         {
         *             module: Button,    // by imported module
         *             text  : 'Button 3'
         *         },
         *         MyRedButton            // you can drop imported modules directly into the items array
         *     ]
         * });
         * @reactive
         */
        items_: {
            [isDescriptor]: true,
            clone         : 'shallow',
            cloneOnGet    : 'none',
            isEqual       : () => false,
            value         : []
        },
        /**
         * @member {Object|String|null} layout_={ntype: 'vbox', align: 'stretch'}
         * @reactive
         */
        layout_: {
            ntype: 'vbox',
            align: 'stretch'
        },
        /**
         * True paints this container's region one step above its ground (`neo-raised`), reading
         * `--neo-container-raised-background-color` and `--neo-container-raised-box-shadow`.
         * @member {Boolean} raised_=false
         * @reactive
         */
        raised_: false,
        /**
         * @member {Neo.draggable.container.SortZone|null} sortZone=null
         */
        sortZone: null,
        /**
         * @member {String} sortZoneCls='Neo.draggable.container.SortZone'
         */
        sortZoneCls: 'Neo.draggable.container.SortZone',
        /**
         * @member {Object} sortZoneConfig=null
         */
        sortZoneConfig: null,
        /**
         * @member {Object} _vdom={cn: []}
         */
        _vdom:
        {cn: []}
    }

    /**
     * Tracks config keys previously applied to each child instance via config objects so same-class
     * takeover resets keys omitted from a subsequent config back to their defaults.
     * @member {WeakMap<Neo.core.Base, Set<String>>} #appliedItemKeys=new WeakMap()
     */
    #appliedItemKeys = new WeakMap()
    /**
     * True while internal mutators (`insert`, `removeAll`) write `items` after updating children and VDOM,
     * preventing {@link #afterSetItems} from reconciling the array a second time.
     * @member {Boolean} #isInternalItemsWrite=false
     */
    #isInternalItemsWrite = false

    /**
     * Inserts an item or array of items at the last index. An instance this container already owns moves to the
     * end instead of being added a second time.
     * @param {Object|Array} item
     * @param {Boolean} [silent=false]
     * @param {Boolean} [removeFromPreviousParent=true]
     * @returns {Neo.component.Base|Neo.component.Base[]}
     */
    add(item, silent=false, removeFromPreviousParent=true) {
        let me = this;
        return me.insert(me.items ? me.items.length : 0, item, silent, removeFromPreviousParent)
    }

    /**
     * Triggered after the appName config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAppName(value, oldValue) {
        let me = this;

        super.afterSetAppName(value, oldValue);

        if (value && me.items) {
            me.items.forEach(item => {
                if (!Neo.isString(item)) {
                    item.appName = value
                }
            })
        }

        if (value && me.layout) {
            me.layout.appName = value
        }

        if (me.sortZone) {
            me.sortZone.appName = value
        }
    }

    /**
     * @summary Synchronizes descendant input names when this container's form group changes.
     * @param {String|null} value The new form group
     * @param {String|null} oldValue The previous form group
     * @protected
     */
    afterSetFormGroup(value, oldValue) {
        if (oldValue !== undefined) {
            this.syncDescendantInputNames()
        }
    }

    /**
     * @summary Reconciles child instances, VDOM references, and lifecycle cleanup when `items` is reassigned after construction.
     *
     * Subclasses that override {@link #createItems} destroy unkept previous children and delegate to their own
     * {@link #createItems}. Otherwise, same-class plain config objects at the same slot whose identity (`id`, `name`,
     * `reference`) matches and that carry no `bind` update the existing child instance in place via a silent
     * `set(patch, true)` call (resetting keys omitted since the previous config back to `itemDefaults` or class
     * defaults and re-applying layout attributes when `flex` changes), preventing component churn in recycled
     * containers such as `Neo.grid.column.Component` cells. Pre-built instances kept in the new list survive
     * reordering intact; replaced or removed children are destroyed and unlinked from `vnode` before one container
     * update flushes the reconciled tree, parked active cards start loading, and `itemsCreated` fires.
     * @param {Array} value
     * @param {Array} oldValue
     * @protected
     */
    afterSetItems(value, oldValue) {
        let me = this;

        if (!me.isConstructed || me.#isInternalItemsWrite || me.isDestroying || me.isDestroyed) {
            return
        }

        let prevItems         = Array.isArray(oldValue) ? oldValue : [],
            nextRaw           = Array.isArray(value)    ? value    : [],
            explicitInstances = new Set(),
            retired           = null,
            hadRetired        = false;

        for (let entry of nextRaw) {
            if (Neo.typeOf(entry) === 'NeoInstance') {
                explicitInstances.add(entry)
            }
        }

        if (me.createItems !== Container.prototype.createItems) {
            for (let oldItem of prevItems) {
                if (oldItem instanceof Neo.core.Base && !explicitInstances.has(oldItem) && !oldItem.isDestroyed && !oldItem.isDestroying) {
                    if (oldItem.vnode) {
                        (retired ??= {})[oldItem.id] = oldItem.vnode
                    }

                    oldItem.destroy(false, true);
                    hadRetired = true
                }
            }

            if (retired && me.vnode) {
                VNodeUtil.unlinkRetiredReferences(me.vnode, retired)
            }

            if (hadRetired || nextRaw.length > 0 || prevItems.length > 0) {
                me.denseUpdate = true
            }

            me.#isInternalItemsWrite = true;

            try {
                me.parseItemConfigs(me._items);
                me.createItems()
            } finally {
                me.#isInternalItemsWrite = false
            }

            me.loadActiveCardIfParked();
            return
        }

        let itemsRoot = me.getVdomItemsRoot(),
            kept      = new Set(),
            nextItems = [],
            nextCn    = [];

        for (let index = 0, len = nextRaw.length; index < len; index++) {
            let entry     = nextRaw[index],
                entryType = Neo.typeOf(entry),
                oldItem   = prevItems[index],
                child;

            if (entryType === 'NeoInstance') {
                kept.add(entry);

                if (entry.parent === me) {
                    entry.parentIndex = index;
                    child             = entry
                } else {
                    child = me.createItem(entry, index)
                }

                me.applyLayoutChildAttributes({child, index});
                nextItems.push(child);
                nextCn.push(child.createVdomReference())
            } else if (
                entryType === 'Object' &&
                me.canReuseChild({child: oldItem, config: entry, explicitInstances, kept})
            ) {
                kept.add(oldItem);
                me.updateItemInPlace({child: oldItem, config: entry, index});
                nextItems.push(oldItem);
                nextCn.push(oldItem.createVdomReference())
            } else {
                child = me.createItem(entryType === 'Object' ? {...entry} : entry, index);
                nextItems.push(child);

                if (child instanceof Neo.core.Base) {
                    me.applyLayoutChildAttributes({child, index});
                    nextCn.push(child.createVdomReference())
                } else {
                    nextCn.push(child.vdom)
                }
            }
        }

        for (let oldItem of prevItems) {
            if (oldItem instanceof Neo.core.Base && !kept.has(oldItem) && !oldItem.isDestroyed && !oldItem.isDestroying) {
                if (oldItem.vnode) {
                    (retired ??= {})[oldItem.id] = oldItem.vnode
                }

                oldItem.destroy(false, true);
                hadRetired = true
            }
        }

        if (retired && me.vnode) {
            VNodeUtil.unlinkRetiredReferences(me.vnode, retired)
        }

        me._items    = nextItems;
        itemsRoot.cn = nextCn;

        me.updateDepth = -1;

        if (hadRetired || nextItems.length > 0 || prevItems.length > 0) {
            me.denseUpdate = true
        }

        me.update();
        me.fire('itemsCreated', {id: me.id, items: me._items});
        me.loadActiveCardIfParked()
    }

    /**
     * @param {Neo.layout.Base|null} value
     * @param {Neo.layout.Base|null} oldValue
     * @protected
     */
    afterSetLayout(value, oldValue) {
        let me = this;

        if (me.vnodeInitialized) {
            oldValue?.removeRenderAttributes();
            value?.applyRenderAttributes();

            me.items.forEach((item, index) => {
                oldValue?.removeChildAttributes(item, index);
                value?.applyChildAttributes(item, index)
            })
        }

        oldValue?.destroy?.()
    }

    /**
     * @summary Cascades unmounts immediately, and `mounted: true` only to items with a vnode which this container's
     * landed tree contains (or to all when test-mode VDOM updates are disabled). A vnode alone proves no DOM: an item
     * can bring one from another window. The `syncVnodeTree` of the render that draws them mounts the other items.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        if (oldValue !== undefined) {
            super.afterSetMounted(value, oldValue);

            let vdomDisabledInTest = Neo.config.unitTestMode && !Neo.config.allowVdomUpdatesInTests,
                landedIds          = value && !vdomDisabledInTest ? VNodeUtil.getComponentIds(this.vnode) : null;

            for (let i = 0, {items} = this, {length} = items; i < length; i++) {
                if (!items[i].vdom.removeDom && (!landedIds || items[i].vnode && landedIds.has(items[i].id))) {
                    items[i].mounted = value
                }
            }
        }
    }

    /**
     * Triggered after the needsVdomUpdate config got changed. A cleared flag passes into the items an update covers:
     * all of them for `depth: -1`, none for `depth: 1` (the container alone), one level less per level down. An item
     * beyond the depth keeps its flag, so an update it still owes, and every promise merged into it, runs.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @param {Number} [depth=-1] The depth the update that cleared the flag rendered
     * @protected
     */
    afterSetNeedsVdomUpdate(value, oldValue, depth=-1) {
        if (!value && depth !== 1) {
            this.items?.forEach(item => {
                // check for e.g. Toolbar items like '->'
                if (typeof item !== 'string') {
                    // we can not set the config directly => it could already be false,
                    // and we still want to pass it further into subtrees
                    item._needsVdomUpdate = false;
                    item.afterSetNeedsVdomUpdate?.(false, true, depth === -1 ? -1 : depth - 1)
                }
            })
        }
    }

    /**
     * Triggered after the vnodeInitializing config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsVnodeInitializing(value, oldValue) {
        if (oldValue !== undefined) {
            let {items} = this,
                i       = 0,
                len     = items.length;

            for (; i < len; i++) {
                if (!items[i].vdom.removeDom) {
                    items[i].isVnodeInitializing = value
                }
            }
        }
    }

    /**
     * @summary Lazily creates the container's sort zone when `dragResortable` is enabled and updates item drag classes on runtime toggles.
     * The hook awaits the sort-zone module, so a container destroyed or toggled off during that await creates no zone.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetDragResortable(value, oldValue) {
        let me = this,
            module;

        if (value && !me.sortZone) {
            if (me.sortZoneConfig?.module) {
                module = me.sortZoneConfig.module;

                if (!me.isConstructed) {
                    await Promise.resolve()
                }
            } else {
                module = await me.trap(me.loadSortZoneModule());
                module = module.default
            }

            if (me.isDestroyed || me.isDestroying || !me.dragResortable || me.sortZone) {
                return
            }

            me.createSortZone(Neo.merge({
                module,
                appName            : me.appName,
                boundaryContainerId: me.id,
                owner              : me,
                windowId           : me.windowId
            }, me.sortZoneConfig))
        } else if (me.sortZone) {
            me.sortZone.adjustItemCls(Boolean(value))
        }
    }

    /**
     * @summary Synchronizes descendant input names when this container moves beneath a different parent.
     * @param {String|null} value The new parent component id
     * @param {String|null} oldValue The previous parent component id
     * @protected
     */
    afterSetParentId(value, oldValue) {
        super.afterSetParentId(value, oldValue);

        if (oldValue !== undefined) {
            this.syncDescendantInputNames()
        }
    }

    /**
     * Triggered after the raised config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetRaised(value, oldValue) {
        if (value || oldValue !== undefined) {
            this.toggleCls('neo-raised', value)
        }
    }

    /**
     * Triggered after the theme config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);

        (value || oldValue !== undefined) && this.items?.forEach(item => {
            if (!(item instanceof Neo.core.Base)) return;
            if (item.applyParentTheme && item.ownsTheme != null) {
                !item.ownsTheme && item.applyParentTheme(value)
            } else if (!item.theme || item.theme === oldValue) {
                item.theme = value
            }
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

        let me       = this,
            {layout} = me;

        value && me.items?.forEach(item => {
            if (!Neo.isString(item)) {
                item.windowId = value
            }
        })

        if (value && layout && !Neo.isString(layout)) {
            layout.windowId = value
        }

        if (me.sortZone) {
            me.sortZone.windowId = value
        }
    }

    /**
     * @summary Applies the container layout's child attributes to `child` silently (optionally clearing stale
     * layout attributes first, e.g. when `flex` changed or was omitted during in-place takeover) so the parent's
     * single container update flushes all changes together.
     * @param {Object}        data
     * @param {Neo.core.Base} data.child               Child instance receiving layout attributes
     * @param {Number}        data.index               Slot index inside `items`
     * @param {Boolean}       [data.resetFirst=false]  True to call `layout.removeChildAttributes` before re-applying
     * @protected
     */
    applyLayoutChildAttributes({child, index, resetFirst=false}) {
        let {layout} = this;

        if (layout instanceof LayoutBase) {
            let prevSilent = child.silentVdomUpdate;

            child.silentVdomUpdate = true;

            try {
                resetFirst && layout.removeChildAttributes(child, index);
                layout.applyChildAttributes(child, index)
            } finally {
                child.silentVdomUpdate = prevSilent
            }
        }
    }

    /**
     * Comparator ordering keyed container items by their numeric `weight` property.
     * @param {Object} a            First item config
     * @param {Number} [a.weight=0] First item weight
     * @param {Object} b            Second item config
     * @param {Number} [b.weight=0] Second item weight
     * @returns {Number}
     * @protected
     * @static
     */
    static byWeight({weight: lhs=0}, {weight: rhs=0}) {
        return lhs - rhs
    }

    /**
     * Convert items object to an array for onward storage as _items
     * @param {Object|Object[]|null} value
     * @param {Object|Object[]} oldValue
     * @returns {Object[]}
     * @protected
     */
    beforeSetItems(value, oldValue) {
        if (value == null) {
            return []
        }

        if (Neo.typeOf(value) === 'Object') {
            let result = [],
                hasWeight, item;

            for (const ref in value) {
                item = value[ref];

                if (Neo.typeOf(item) === 'Object') {
                    item = {...item, reference: ref}
                } else {
                    item.reference = ref
                }

                result.push(item);
                hasWeight ||= ('weight' in item)
            }

            if (hasWeight) {
                result.sort(Container.byWeight)
            }

            value = result
        }

        return value
    }

    /**
     * @param {Object|String} value
     * @param {Object|String|Neo.layout.Base} oldValue
     * @returns {Neo.layout.Base}
     * @protected
     */
    beforeSetLayout(value, oldValue) {
        return this.createLayout(value)
    }

    /**
     * @summary Reports whether an existing child instance at the same slot may be updated in place for `config`.
     *
     * Requires matching class and identity (`id`, `name`, `reference`) and no `bind` declaration on either the
     * existing child or the incoming config so form fields never carry user-entered values or `originalConfig`
     * across distinct fields and `StateProvider` bindings are cleanly recreated.
     * @param {Object}        data
     * @param {*}             data.child             Existing occupant at the slot
     * @param {Object}        data.config            Incoming plain child config object
     * @param {Set<Object>}   data.explicitInstances Pre-built instances explicitly present in the incoming `items`
     * @param {Set<Object>}   data.kept              Instances already claimed by earlier slots
     * @returns {Boolean}
     * @protected
     */
    canReuseChild({child, config, explicitInstances, kept}) {
        let me = this;

        if (
            !(child instanceof Neo.core.Base) ||
            child.isDestroyed ||
            child.isDestroying ||
            explicitInstances.has(child) ||
            kept.has(child)
        ) {
            return false
        }

        if (config.id && config.id !== child.id) {
            return false
        }

        if (me.resolveItemClassName(config) !== child.className) {
            return false
        }

        let defaults = me.itemDefaults;

        if ((child.name ?? null) !== (config.name ?? defaults?.name ?? null)) {
            return false
        }

        if ((child.reference ?? null) !== (config.reference ?? defaults?.reference ?? null)) {
            return false
        }

        if (child.bind || config.bind || defaults?.bind) {
            return false
        }

        return true
    }

    /**
     * @param {*} item
     * @param {Number} index
     * @param {Boolean} [removeFromPreviousParent=true]
     * @returns {Neo.component.Base|Object} Object for lazy loaded items
     */
    createItem(item, index, removeFromPreviousParent=true) {
        let me       = this,
            config   = {appName: me.appName, parentId: me.id, parentIndex: index, windowId: me.windowId},
            defaults = {...me.itemDefaults},
            lazyLoadItem, module, parent;

        // An item that names its class takes none from the defaults
        if (item.className || item.module || item.ntype) {
            delete defaults.className;
            delete defaults.module;
            delete defaults.ntype
        }

        switch (Neo.typeOf(item)) {
            case 'NeoClass': {
                item = Neo.create({
                    ownsTheme: Boolean(defaults.theme || item.config.theme),
                    theme    : item.config.theme || me.theme,
                    ...defaults,
                    className: item.prototype.className,
                    module   : item,
                    ...config
                });
                break
            }

            case 'NeoInstance': {
                parent = item.parent;

                // A prebuilt instance can carry a copy of its owner's theme (e.g. grid.View).
                // On its first adoption, an equal owner/destination theme keeps the legacy inheritance.
                // A theme it holds for want of a window is its choice, as a painted one is.
                let theme         = item.heldTheme || item.theme,
                    inheritsTheme = item.applyParentTheme && item.ownsTheme != null ? !item.ownsTheme :
                        !theme || theme === (parent || me).theme;

                if (parent && parent !== me) {
                    if (removeFromPreviousParent) {
                        parent.remove?.(item, false);
                        delete item.vdom.removeDom
                    }

                    if (parent.windowId !== me.windowId) {
                        // In case we are duplicating vdom into a different browser window, we need a silent
                        // _mounted update to ensure that afterSetMounted() still gets triggered.
                        item[removeFromPreviousParent ? 'mounted' : '_mounted'] = false
                    }

                    // Convenience logic, especially for moving components into different browser windows:
                    // A component might rely on references & handler methods inside the previous controller realm
                    // todo: We need ?. until functional.component.Base supports controllers
                    let controller = !me.getController() && parent.getController?.();

                    if (controller) {
                        if (!item.controller) {
                            item.controller = {parent: controller}
                        } else {
                            item.controller.parent ??= controller
                        }
                    }
                }

                // Carried inside the existing batch: a separate assignment afterwards would run a second
                // reactive cycle across the subtree. An explicit `theme` in `config` still wins, as any
                // other key does.
                if (item.applyParentTheme) {
                    item.ownsTheme = !inheritsTheme
                }
                if (inheritsTheme && item.applyParentTheme) {
                    item.applyParentTheme(me.theme, config)
                } else {
                    item.set(inheritsTheme ? {theme: me.theme, ...config} : config)
                }
                if (!inheritsTheme && item.applyParentTheme) {
                    item.syncThemeClass(item.theme, item.theme)
                }
                item.getStateProvider?.()?.createBindings(item);
                break
            }

            case 'Object': {
                let trackedKeys = new Set();

                for (let key in item) {
                    if (!itemPatchExcludedKeys.has(key)) {
                        trackedKeys.add(key)
                    }
                }

                // An ntype resolves its class default during construction. Only the module path below supplies a parent fallback.
                config.ownsTheme = true;
                Neo.assignDefaults(item, defaults);

                if (!item.module && !item.ntype) {
                    // Data names a loaded class with its className
                    item.module = item.className ? Neo.ns(item.className) : Component
                }

                module = item.module;

                lazyLoadItem = module && !module.isClass && Neo.isFunction(module);

                if (module && !lazyLoadItem) {
                    item.className = module.prototype.className;
                    // The item config's own theme first — the precedence every other item config key
                    // has — then itemDefaults, the class default, the parent. A nested theme is how
                    // a light scope lives inside a dark host, and the shared tooltip reads it.
                    let declaredTheme = item.theme || defaults.theme || module.config.theme;
                    config.ownsTheme = Boolean(declaredTheme);
                    item.theme       = declaredTheme || me.theme
                }

                if (item.handlerScope === 'this') {
                    item.handlerScope = me;

                    if (Neo.typeOf(item.handler) === 'String' && Neo.typeOf(me[item.handler]) === 'Function') {
                        item.handler = me[item.handler]
                    }
                }

                Object.assign(item, config);

                if (!lazyLoadItem) {
                    item = Neo[item.className ? 'create' : 'ntype'](item);
                    me.#appliedItemKeys.set(item, trackedKeys)
                } else {
                    item.vdom = Object.assign(item.vdom || {}, {removeDom: true})
                }

                break
            }

            case 'String': {
                item = Neo.create({
                    module   : Component,
                    ownsTheme: false,
                    vdom     : {text: item},
                    ...config
                });

                break
            }
        }

        return item
    }

    /**
     * @protected
     */
    createItems() {
        let me        = this,
            items     = me._items,
            itemsRoot = me.getVdomItemsRoot(),
            {layout}  = me,
            vdom;

        itemsRoot.cn = [];

        items.forEach((item, index) => {
            item = me.createItem(item, index);
            // Creating the item can insert() a sibling, which stores a shallow copy of items, taken while this
            // item was still a config: the created instance goes into the array the container holds now.
            me._items[index] = item;

            if (item instanceof Neo.core.Base) {
                layout?.applyChildAttributes(item, index);
                vdom = item.createVdomReference()
            } else {
                vdom = item.vdom
            }

            // Creating an item can insert a sibling into this container (the Popover plugin adds its popover to
            // the owner's parent), and that sibling's vnode is already in cn: the item's own vnode goes before it.
            itemsRoot.cn.splice(index, 0, vdom)
        });

        // We need to add items into the vdom
        me.updateDepth = -1;
        me.isConstructed && me.update();

        me.fire('itemsCreated', {id: me.id, items: me._items})
    }

    /**
     * @param {Object|String|Neo.layout.Base} value
     * @protected
     * @returns {Neo.layout.Base}
     */
    createLayout(value) {
        if (value) {
            let me                      = this,
                {appName, id, windowId} = me;

            if (value instanceof LayoutBase && value.isLayout) {
                Object.assign(value, {appName, containerId: id, windowId})
            } else {
                value = me.parseLayoutClass(value);
                Object.assign(value, {appName, containerId: id, windowId});
                value = Neo[value.className ? 'create' : 'ntype'](value)
            }
        }

        return value
    }

    /**
     * @param {Object} config
     */
    createSortZone(config) {
        this.sortZone = Neo.create(config)
    }

    /**
     * @summary Destroys the container's sort zone (deferring while drag-end is active), layout, and child items before delegating component teardown.
     * @param {Boolean} [updateParentVdom=false] true to remove the component from the parent vdom => real dom
     * @param {Boolean} [silent=false] true to update the vdom silently (useful for destroying multiple child items in a row)
     */
    destroy(updateParentVdom=false, silent=false) {
        let me = this;

        if (me.sortZone) {
            if (me.sortZone.dragEndActive) {
                me.sortZone.destroyOnDragEnd = true
            } else {
                me.sortZone.destroy()
            }

            me.sortZone = null
        }

        me.layout?.destroy();

        me.items?.forEach(item => {
            item.destroy?.(false, true)
        });

        super.destroy(updateParentVdom, silent)
    }

    /**
     * @summary The children somebody wrote. A class that builds its `items` itself overrides this method.
     *
     * An item whose module has not been loaded is still a config, with what {@link #createItem} has written into it.
     * @param {Array|null} items
     * @returns {Array|null|undefined}
     * @protected
     */
    getAuthoredItems(items) {
        return items?.map(item => {
            if (Neo.typeOf(item) !== 'Object') {
                return item
            }

            let {_needsVdomUpdate, appName, ownsTheme, parentId, parentIndex, theme, vdom, windowId, ...config} = item,
                {removeDom, ...ownVdom}                                                                         = vdom || {};

            return {...config, ...ownsTheme && {theme}, ...Object.keys(ownVdom).length > 0 && {vdom: ownVdom}}
        })
    }

    /**
     * Preserves dynamic container state classes across `cls` assignments.
     * @returns {String[]}
     */
    getBaseClass() {
        let result = super.getBaseClass();

        if (this.raised) {
            result.push('neo-raised')
        }

        return result
    }

    /**
     * @summary The defaults, with `layout` and an `items` object in the form this container keeps them.
     * @param {Object} [config]
     * @returns {Object}
     * @protected
     */
    getBlueprintBaseline(config) {
        let me              = this,
            baseline        = super.getBlueprintBaseline(config),
            {items, layout} = baseline;

        return {
            ...baseline,
            items : me.beforeSetItems(Neo.clone(items, true, true)),
            layout: layout && me.parseLayoutClass(Neo.clone(layout, true, true))
        }
    }

    /**
     * An alternative for `getReference()` which is useful before a component tree got created.
     * `getReference()` relies on child items being registered inside `manager.Component`,
     * while this method simply walks down the items array.
     *
     * However, classes / modules inside the items tree can not get parsed further.
     * @param {String} reference
     * @param {Object[]} items=this.items
     * @returns {Object|Neo.component.Base|null}
     */
    getItem(reference, items=this.items) {
        let i   = 0,
            len = items.length,
            childItem, item;

        for (; i < len; i++) {
            item = items[i];
            if (item.reference === reference) {
                return item
            } else if (item.items) {
                childItem = this.getItem(reference, item.items);

                if (childItem) {
                    return childItem
                }
            }
        }

        return null
    }

    /**
     * @summary What an item gets when its config says nothing: `itemDefaults`, and a plain component as its class.
     * @param {Neo.component.Base} item
     * @returns {Object|null} `null` for a component this container owns without listing it, such as a menu
     * @protected
     */
    getSlotDefaults(item) {
        let {_items, _itemDefaults: defaults} = this;

        if (!_items?.includes(item)) {
            return null
        }

        return defaults?.className || defaults?.module || defaults?.ntype ? defaults : {...defaults, module: Component}
    }

    /**
     * @summary Adds the layout.
     * @returns {Neo.core.Base[]}
     * @protected
     */
    getThemedParts() {
        let {layout} = this;

        return [...super.getThemedParts(), ...layout ? [layout] : []]
    }

    /**
     * Specify a different vdom items root if needed (useful in case this container uses a wrapper node).
     * @returns {Object} The new vdom items root
     */
    getVdomItemsRoot() {
        return this.getVdomRoot()
    }

    /**
     * Finds the index of a direct child component inside this.items.
     * @param {Neo.component.Base|String} itemId Either the item reference or the item id
     * @returns {Number} -1 in case no match was found
     */
    indexOf(itemId) {
        let me  = this,
            i   = 0,
            len = me.items?.length || 0;

        if (!Neo.isString(itemId)) {
            itemId = itemId.id;
        }

        for (; i < len; i++) {
            if (me.items[i].id === itemId) {
                return i
            }
        }

        return -1
    }

    /**
     * Inserts an item or array of items at a specific index.
     *
     * **Atomic Moves:**
     * If the `item` is an existing `Neo.component.Base` instance that already has a parent container
     * within the same browser window, this method performs an **atomic move**.
     * 1. The item is silently removed from its old parent (without triggering a DOM removal).
     * 2. The item is inserted into this container.
     * 3. The lowest common ancestor of both parents updates, with this container at full depth whatever its last
     *    update left it at, so the payload carries both places and sends a `moveNode` delta. For an array it is the
     *    lowest common ancestor of all their parents. No update of one parent alone gets ahead of it
     *    ({@link Neo.manager.VDomUpdate#splitsMove}).
     * 4. The `DeltaUpdates` system detects the existing DOM node and moves it physically, preserving
     *    DOM state such as focus, input values, and iframe content.
     *
     * An instance already owned by this container moves in place between its old and destination slot once in
     * `items` and the VDOM items root, keeping the instance alive. The current index is a no-op, so `add()`
     * appends an existing child at the end. A silent call updates both orders and leaves the flush to the caller.
     *
     * A lazy config (`{module: () => import('...')}`) PARKS, exactly as it does at construction:
     * the config itself takes the items slot and a `removeDom` placeholder vnode holds its index
     * in the vdom, so a card layout can replace both with the loaded instance. A card layout loads a
     * parked item when its index activates; when the inserted index is already the active one, this
     * method starts that load itself. The parked config is what gets returned in that case.
     *
     * @param {Number} index
     * @param {Array|Object|Neo.component.Base} item
     * @param {Boolean} [silent=false] True leaves the update to the caller. After a move, that is one of a common ancestor.
     * @param {Boolean} [removeFromPreviousParent=true]
     * @returns {Neo.component.Base|Neo.component.Base[]}
     */
    insert(index, item, silent=false, removeFromPreviousParent=true) {
        let me      = this,
            {items} = me,
            isMove  = false,
            carrier, currentIndex, holders, i, itemParent, itemType, len, parked, returnArray, vdom;

        if (Array.isArray(item)) {
            i           = 0;
            len         = item.length;
            returnArray = [];

            for (; i < len; i++) {
                // insert the array backwards
                returnArray.unshift(me.insert(index, item[len - 1 - i], true, removeFromPreviousParent))
            }

            item = returnArray
        } else {
            itemType = Neo.typeOf(item);

            if (itemType === 'NeoInstance') {
                itemParent = item.parent;

                if (itemParent === me) {
                    currentIndex = items.indexOf(item);

                    if (currentIndex === index) {
                        return item
                    }

                    if (currentIndex > -1) {
                        me.moveExistingItem(currentIndex, index);
                        index = me.items.indexOf(item);

                        if (!silent) {
                            carrier             = VDomUpdate.getMoveCarrier(me);
                            carrier.updateDepth = -1;

                            carrier.promiseUpdate().then(() => {
                                me.fire('insert', {index, item})
                            })
                        }

                        return item
                    }
                } else if (itemParent && removeFromPreviousParent) {
                    holders = [itemParent, ...itemParent.getParents()];

                    if (itemParent.windowId === me.windowId && [me, ...me.getParents()].some(parent => holders.includes(parent))) {
                        isMove = true;
                        VDomUpdate.registerMove(item.id, holders);
                        itemParent.remove(item, false, true, true);
                        removeFromPreviousParent = false;

                        // The move flushes at the lowest common ancestor, where this container can still be a root of
                        // its own: its depth must reach the newcomer, which its vnode does not hold yet
                        me.updateDepth = -1
                    }
                }
            }

            item   = me.createItem(item, index, removeFromPreviousParent);
            parked = !(item instanceof Neo.core.Base);

            if (parked) {
                // A lazy `module` config parks, exactly as construction parks it (see createItems()):
                // the config takes the slot and its `removeDom` placeholder vnode keeps the indices
                // aligned for the card layout's later loadModule() replacement.
                vdom = item.vdom
            } else {
                // added the true param => for card layouts, we do not want a dynamically inserted cmp to get removed right away
                // since it will most likely get activated right away.
                // Before onConstructed() the layout is still its config object (e.g. menu.Panel adding its list from
                // afterSetList()): createItems() applies the child attributes once the instance exists.
                if (me.layout instanceof LayoutBase) {
                    me.layout.applyChildAttributes(item, index, true)
                }
                vdom = item.createVdomReference()
            }

            items.splice(index, 0, item);

            me.#isInternalItemsWrite = true;

            try {
                me.items = items
            } finally {
                me.#isInternalItemsWrite = false
            }

            me.getVdomItemsRoot().cn.splice(index, 0, vdom);

            // A card layout loads a parked item when its index ACTIVATES. An index that is already
            // active fired that hook long before this insert, so the inserter starts the load itself;
            // the settled instance publishes through its own update, independent of the caller's
            // (possibly silent) transaction. A parked item at any other index loads on activation.
            if (parked && me.layout?.loadModule && me.layout.activeIndex === index) {
                me.layout.loadModule(item, index).then(() => {
                    if (!me.isDestroyed) {
                        me.updateDepth = -1;
                        me.update()
                    }
                }).catch(error => {
                    // The failure route this call site owes: loadModule() flags the item `isLoading`
                    // before its await and has no catch of its own, so a rejected import (a chunk that
                    // fails to fetch, a module that throws while evaluating) would otherwise leave an
                    // unhandled rejection; the flag clears on settle. The config stays parked
                    // behind its placeholder, unflagged, so the next activation retries the load.
                    console.error(`${me.id}: the lazy module inserted at index ${index} failed to load`, error)
                })
            }
        }

        if (isMove || !silent) {
            carrier             = VDomUpdate.getMoveCarrier(me);
            carrier.updateDepth = -1; // pass the full vdom tree to honor new nested component trees

            silent || carrier.promiseUpdate().then(() => {
                me.fire('insert', {index, item})
            })
        }

        return item;
    }

    /**
     * @summary Starts loading a parked lazy-module config sitting at a card layout's `activeIndex` after runtime
     * `items` replacement, mirroring the active-slot load path in {@link #insert}.
     * @protected
     */
    loadActiveCardIfParked() {
        let me          = this,
            {layout}    = me,
            activeIndex = layout?.activeIndex,
            activeItem  = Neo.isNumber(activeIndex) ? me._items?.[activeIndex] : null;

        if (layout?.loadModule && activeItem && !(activeItem instanceof Neo.core.Base) && Neo.typeOf(activeItem.module) === 'Function') {
            layout.loadModule(activeItem, activeIndex).then(() => {
                if (!me.isDestroyed) {
                    me.updateDepth = -1;
                    me.update()
                }
            }).catch(error => {
                console.error(`${me.id}: the lazy module at index ${activeIndex} failed to load`, error)
            })
        }
    }

    /**
     * Load items from a remote endpoint.
     * See: https://github.com/neomjs/neo/tree/dev/examples/serverside
     * The response should return a JSON file in the following format:
     * {"modules": [], "items": []}
     * See: https://github.com/neomjs/neo/blob/dev/examples/serverside/gridContainer/resources/data/grid-container.json
     * It is important to add modules which are not already imported inside your app yet.
     * @param {Object} data
     * @param {Object} [data.options={}]
     * @param {String} data.url
     * @returns {Promise<Object[]>}
     */
    async loadItems({options={}, url}) {
        let me         = this,
            response   = await me.trap(fetch(url, options)),
            remoteData = await me.trap(response.json());

        if (remoteData.modules?.length > 0) {
            await me.trap(Promise.all(remoteData.modules.map(modulePath => {
                // Adjust relative URLs
                if (!modulePath.startsWith('http')) {
                    modulePath = (Neo.config.environment === 'development' ? '../../' : '../../../../') + modulePath
                }

                return import(/* webpackIgnore: true */ modulePath)
            })))
        }

        return remoteData.items
    }

    /**
     * @returns {Promise<any>}
     */
    loadSortZoneModule() {
        return import('../draggable/container/SortZone.mjs')
    }

    /**
     *
     */
    mergeConfig(...args) {
        let me     = this,
            config = super.mergeConfig(...args),
            ctorItems;

        // Avoid any interference on prototype level
        // Does not clone existing Neo instances
        if (config.items) {
            ctorItems = me.constructor.config.items;

            // If we are passed an object, merge the class's own items object into it
            if (Neo.typeOf(config.items) === 'Object') {
                if (Neo.isArray(ctorItems)) {
                    me.items = Neo.clone(config.items, true, true)
                } else {
                    me.items = Neo.merge(Neo.clone(ctorItems, true, true), Neo.clone(config.items, true, true))
                }
            } else {
                me._items = Neo.clone(config.items, true, true)
            }
            delete config.items
        }

        return config
    }

    /**
     * @summary Moves an existing direct child to another slot inside `items` and the VDOM items root.
     *
     * The child instance, its VDOM reference and its state stay intact while the sibling slots shift around it.
     * No update is scheduled, so callers keep the move inside their own update cycle.
     * @param {Number} fromIndex Current slot of the child
     * @param {Number} toIndex   Destination slot of the child
     * @returns {Neo.component.Base|Object} The moved child
     * @protected
     */
    moveExistingItem(fromIndex, toIndex) {
        let me      = this,
            {items} = me,
            item    = items[fromIndex],
            child, index;

        if (fromIndex !== toIndex) {
            NeoArray.move(items,                    fromIndex, toIndex);
            NeoArray.move(me.getVdomItemsRoot().cn, fromIndex, toIndex)
        }

        for (index = 0; index < items.length; index++) {
            child = items[index];

            if (child instanceof Neo.core.Base && child.parentIndex !== index) {
                child.parentIndex = index
            }
        }

        // the next update cycle needs to include direct children
        if (me.updateDepth !== -1 && me.updateDepth < 2) {
            me.updateDepth = 2
        }

        return item
    }

    /**
     * Moves an existing item to a new index
     * @param {Number} fromIndex
     * @param {Number} toIndex
     * @returns {Neo.component.Base}
     */
    moveTo(fromIndex, toIndex) {
        let me   = this,
            item = me.items[fromIndex];

        fromIndex !== toIndex && me.switchItems(toIndex, fromIndex);

        return item
    }

    /**
     *
     */
    onConstructed() {
        let me           = this,
            layoutConfig = me.layout;

        // If the layout is a config object (not an instance), deep clone it
        // to prevent prototype pollution.
        if (layoutConfig && !(layoutConfig instanceof LayoutBase)) {
            layoutConfig = Neo.clone(layoutConfig, true)
        }

        // in case the Container does not have a layout config, the setter won't trigger
        me._layout = me.createLayout(layoutConfig);
        me._layout?.applyRenderAttributes();

        super.onConstructed();

        me.parseItemConfigs(me._items);
        me.createItems()
    }

    /**
     * @param {Object|String} config
     * @protected
     * @returns {Object} layoutConfig
     */
    parseLayoutClass(config) {
        if (Neo.isObject(config)) {
            if (!config.className && !config.ntype.startsWith('layout-')) {
                config.ntype = `layout-${config.ntype}`
            }
        } else {
            config = {
                ntype: config.startsWith('layout-') ? config : `layout-${config}`
            }
        }

        return config
    }

    /**
     * Removes a container item by reference
     * @param {Neo.component.Base} component
     * @param {Boolean} [destroyItem=true]
     * @param {Boolean} [silent=false]
     * @param {Boolean} [keepMounted=false]
     * @returns {Neo.component.Base|null}
     */
    remove(component, destroyItem=true, silent=false, keepMounted=false) {
        let items = [...this.items],
            i     = 0,
            len   = items.length;

        for (; i < len; i++) {
            if (items[i].id === component.id) {
                return this.removeAt(i, destroyItem, silent, keepMounted)
            }
        }
    }

    /**
     * Clears the item array
     * @param {Boolean} destroyItems=true
     * @param {Boolean} silent=false
     */
    removeAll(destroyItems=true, silent=false) {
        let me = this;

        me.items.forEach(item => {
            if (destroyItems) {
                item.destroy(true, true)
            } else {
                item.mounted = false
            }
        });

        me.#isInternalItemsWrite = true;

        try {
            me.items = []
        } finally {
            me.#isInternalItemsWrite = false
        }

        me.getVdomItemsRoot().cn = [];

        if (!silent || destroyItems) {
            me.update()
        }
    }

    /**
     * Removes a container item at a given index.
     * An unconstructed lazy-card config leaves without component lifecycle calls; no instance exists to destroy.
     *
     * @param {Number} index
     * @param {Boolean} destroyItem=true
     * @param {Boolean} silent=false
     * @param {Boolean} keepMounted=false Set to `true` to keep the item's `mounted` state as `true`.
     * This is critical for **Atomic Moves**, where the item is removed from one container and immediately added
     * to another, and we do not want to trigger unmount lifecycle hooks in between.
     * @returns {Neo.component.Base|Object|null}
     */
    removeAt(index, destroyItem=true, silent=false, keepMounted=false) {
        let me      = this,
            {items} = me,
            item;

        if (index >= items.length) {
            Neo.warn('Container.removeAt: index >= items.length. ' + me.id)
        } else {
            item = items[index];

            items.splice(index, 1);

            me.getVdomItemsRoot().cn.splice(index, 1);

            // the next update cycle needs to include direct children
            me.updateDepth = 2;

            !silent && me.update();

            // Mirror `insert`'s signal so structural listeners (e.g. Neo.tab.plugin.Overflow) can re-project
            // on a removal — removeAt was previously silent, stranding a cached projection with stale menu
            // indices. `items` is already spliced above, so a listener re-reads the post-removal set.
            !silent && me.fire('remove', {index, item});

            if (!(item instanceof Neo.core.Base)) {
                return destroyItem ? null : item
            }

            if (destroyItem) {
                item.destroy(true, silent);
                return null
            } else {
                if (!keepMounted) {
                    item.set({
                        appName    : null,
                        mounted    : false,
                        parentId   : null,
                        parentIndex: null
                    })
                }
                me.layout?.removeChildAttributes(item);
                return item
            }
        }
    }

    /**
     * Removes the container item at the last index
     * @param {Boolean} [destroyItem=true]
     * @param {Boolean} [silent=false]
     */
    removeLast(destroyItem=true, silent=false) {
        this.removeAt(this.items.length - 1, destroyItem, silent)
    }

    /**
     * Replaces a container item at a given index
     * @param {Number} index
     * @param {Neo.component.Base} item
     * @param {Boolean} destroyItem=true
     * @param {Boolean} silent=false
     */
    replaceAt(index, item, destroyItem=true, silent=false) {
        this.removeAt(index, destroyItem, true);
        this.insert(index, item, silent)
    }

    /**
     * @summary Resolves the target Neo className that a plain item config object would instantiate under this container's `itemDefaults`.
     * Returns `null` for lazy module loaders or unknown `ntype`s so callers fall back to fresh creation.
     * @param {Object} item Plain child config object
     * @returns {String|null}
     * @protected
     */
    resolveItemClassName(item) {
        let defaults = this.itemDefaults,
            module   = item.module;

        if (module) {
            return module.isClass ? module.prototype.className : null
        }

        if (item.className) {
            return item.className
        }

        if (item.ntype) {
            return Neo.ntypeMap[item.ntype] || null
        }

        if (defaults?.module) {
            return defaults.module.isClass ? defaults.module.prototype.className : null
        }

        if (defaults?.className) {
            return defaults.className
        }

        if (defaults?.ntype) {
            return Neo.ntypeMap[defaults.ntype] || null
        }

        return Component.prototype.className
    }

    /**
     * @summary Resolves the reset value for a config key omitted from a same-class item config takeover.
     * Precedence mirrors {@link #createItem}: container `itemDefaults` first, then the child class's merged
     * static config default (deep-cloned when mutable), and `null` otherwise (with `theme` falling back to
     * this container's theme).
     * @param {Neo.core.Base} child Existing child instance being updated in place
     * @param {String}        key   Config key to reset
     * @returns {*}
     * @protected
     */
    resolveItemDefault(child, key) {
        let me       = this,
            defaults = me.itemDefaults;

        if (key === 'theme') {
            let declared = defaults?.theme || child.constructor.config.theme;
            child.ownsTheme = Boolean(declared);
            return declared || me.theme
        }

        if (defaults && Object.hasOwn(defaults, key) && defaults[key] !== undefined) {
            return Neo.clone(defaults[key], true, true)
        }

        let classConfig = child.constructor.config;

        if (classConfig && Object.hasOwn(classConfig, key) && classConfig[key] !== undefined) {
            return Neo.clone(classConfig[key], true, true)
        }

        return null
    }

    /**
     * Switches the position of 2 direct child items
     * You can either pass an index (Number) or id (String)
     * @param {Number|String} item1id
     * @param {Number|String} item2id
     */
    switchItems(item1id, item2id) {
        let me         = this,
            item1Index = Neo.isNumber(item1id) ? item1id : me.indexOf(item1id),
            item2Index = Neo.isNumber(item2id) ? item2id : me.indexOf(item2id);

        me.moveExistingItem(item2Index, item1Index);
        me.update()
    }

    /**
     * @summary Synchronizes the rendered names of descendant fields after this container's form path changes.
     * @param {Neo.container.Base} container The container whose descendants should be synchronized
     * @protected
     */
    syncDescendantInputNames() {
        this.down({renderPath: true}, false)?.forEach(field => {
            field.syncInputName?.()
        })
    }

    /**
     * Serializes the container into a JSON-compatible object.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            dragResortable: me.dragResortable,
            itemCount     : me.items?.length || 0,
            itemDefaults  : me.itemDefaults,
            items         : me.items?.map(item => {
                let itemType = Neo.typeOf(item);

                if (itemType === 'NeoInstance') {
                    return item.id
                }

                if (itemType === 'Object') {
                    if (Neo.isFunction(item.module) && !item.module.isClass) {
                        return {
                            ...item,
                            module: item.module.toString()
                        }
                    }
                }

                return me.serializeConfig(item)
            }),
            layout: me.layout?.toJSON(),
            raised: me.raised
        }
    }

    /**
     * @summary Updates an existing same-class child instance silently in place from a new plain config object,
     * resetting keys omitted since its previous config back to `itemDefaults` or class defaults.
     * @param {Object}        data
     * @param {Neo.core.Base} data.child  Existing child instance at this slot
     * @param {Object}        data.config New plain config object for this slot
     * @param {Number}        data.index  Slot index inside `items`
     * @protected
     */
    updateItemInPlace({child, config, index}) {
        let me       = this,
            prevKeys = me.#appliedItemKeys.get(child),
            nextKeys = new Set(),
            patch    = {parentIndex: index};

        for (let key in config) {
            if (itemPatchExcludedKeys.has(key)) {
                continue
            }

            let val = config[key];

            if (val === undefined) {
                patch[key] = me.resolveItemDefault(child, key)
            } else {
                nextKeys.add(key);
                patch[key] = val
            }
        }

        if (prevKeys) {
            for (let key of prevKeys) {
                if (!nextKeys.has(key) && !Object.hasOwn(patch, key)) {
                    patch[key] = me.resolveItemDefault(child, key)
                }
            }
        }

        if (Object.hasOwn(patch, 'theme') && nextKeys.has('theme')) {
            child.ownsTheme = Boolean(patch.theme)
        }

        if (patch.handlerScope === 'this') {
            patch.handlerScope = me;

            if (Neo.typeOf(patch.handler) === 'String' && Neo.typeOf(me[patch.handler]) === 'Function') {
                patch.handler = me[patch.handler]
            }
        }

        let resetLayout = Object.hasOwn(patch, 'flex');

        me.#appliedItemKeys.set(child, nextKeys);
        child.set(patch, true);
        me.applyLayoutChildAttributes({child, index, resetFirst: resetLayout})
    }
}

/**
 * Fires when a card layout loaded the module of a lazy item and put the new instance in its place.
 * @event cardLoaded
 * @param {Object}             data
 * @param {Neo.component.Base} data.item The new instance
 */

/**
 * Fires after items were added or inserted and drawn. A silent insert does not fire it.
 * @event insert
 * @param {Object}                                  data
 * @param {Number}                                  data.index The index of the first new item
 * @param {Neo.component.Base|Neo.component.Base[]} data.item  An array when an array was added
 */

/**
 * Fires once, after the container created the items of its config.
 * @event itemsCreated
 * @param {Object}               data
 * @param {String}               data.id    The id of the container
 * @param {Neo.component.Base[]} data.items
 */

/**
 * Fires after an item was taken out, and before it gets destroyed. A silent removal does not fire it.
 * @event remove
 * @param {Object}             data
 * @param {Number}             data.index The index the item had
 * @param {Neo.component.Base} data.item
 */

export default Neo.setupClass(Container);
