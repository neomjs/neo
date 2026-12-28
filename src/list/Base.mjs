import ClassSystemUtil from '../util/ClassSystem.mjs';
import Component       from '../component/Base.mjs';
import DomEventManager from '../manager/DomEvent.mjs';
import ListModel       from '../selection/ListModel.mjs';
import NeoArray        from '../util/Array.mjs';
import Store           from '../data/Store.mjs';
import StringUtil      from '../util/String.mjs';
import VDomUpdate      from '../manager/VDomUpdate.mjs';
import {isDescriptor}  from '../core/ConfigSymbols.mjs';

/**
 * @summary Shows the records of a store as a list, with selection, keyboard navigation and drag and drop.
 *
 * Each record becomes one item. {@link #displayField} names the field to show; override {@link #createItemContent} to
 * draw more. The items follow the store when it loads, filters or sorts, or when a record changes. For long lists,
 * {@link Neo.list.Buffered} draws only the visible part.
 *
 * @class Neo.list.Base
 * @extends Neo.component.Base
 */
class List extends Component {
    static config = {
        /**
         * @member {String} className='Neo.list.Base'
         * @protected
         */
        className: 'Neo.list.Base',
        /**
         * @member {String} ntype='list'
         * @protected
         */
        ntype: 'list',
        /**
         * @member {Boolean} animate_=false
         * @reactive
         */
        animate_: false,
        /**
         * @member {String[]} baseCls=['neo-list']
         */
        baseCls: ['neo-list'],
        /**
         * Record field name to link the item's checked state when `useCheckBoxes` is `true`.
         *
         * The link activates when `useCheckBoxes` is `true` and the bound store's model declares
         * this field (`store.model.getField(checkedField)`) or a raw record carries the property
         * (`checkedField in record`). When active, explicit item selection and deselection
         * (`selectionModel.select()` / `selectionModel.deselect()`) write `true` / `false` back
         * into `record[checkedField]`, while view-initiated resets (`disableSelection`,
         * `selectedIndex = null`, `deselectAll()`) leave record data untouched. In `singleSelect`
         * mode, only the first initially checked record seeds `selectionModel.items`, and selecting
         * a new item unchecks any previously checked record.
         * @member {String} checkedField='checked'
         */
        checkedField: 'checked',
        /**
         * An optional record field to make items non-clickable and visually greyed out.
         * The field expects the Boolean type.
         * @member {String} disabledField='disabled'
         */
        disabledField: 'disabled',
        /**
         * True clears the selection and keeps items from getting selected, while a click still fires `itemClick`
         * @member {Boolean} disableSelection_=false
         * @reactive
         */
        disableSelection_: false,
        /**
         * @member {String} displayField='name'
         */
        displayField: 'name',
        /**
         * Items other than headers render `neo-draggable`, the delegate the drag zone starts on
         * @member {Boolean} draggable_=false
         * @reactive
         */
        draggable_: false,
        /**
         * @member {Neo.draggable.list.DragZone|null} dragZone=null
         */
        dragZone: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Configs for the drag zone; `{module: Neo.draggable.list.SortZone}` reorders the records
         * @member {Object} dragZoneConfig=null
         */
        dragZoneConfig: null,
        /**
         * Keeps track of the focussed item index and allows bindings and programmatic changes.
         * You can either pass the index or the related record.
         * The focus belongs to the person who is there now, so the data of a list does not say it.
         * A `bind` on `focusIndex` stays in the data.
         * @member {Number|Object|null} focusIndex_={[isDescriptor]: true, blueprint: false, value: null}
         * @reactive
         */
        focusIndex_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * In case we are using list item headers and want to bind list item indexes to e.g. a card layout
         * for e.g. a sidenav, this config comes in handy.
         * @member {Number|null} headerlessSelectedIndex_=null
         * @reactive
         */
        headerlessSelectedIndex_: null,
        /**
         * @member {Boolean} highlightFilterValue=true
         */
        highlightFilterValue: true,
        /**
         * @member {String} itemCls='neo-list-item'
         */
        itemCls: 'neo-list-item',
        /**
         * Defaults to px
         * @member {Number|null} itemHeight_=null
         * @reactive
         */
        itemHeight_: null,
        /**
         * @member {Boolean} itemsFocusable=true
         */
        itemsFocusable: true,
        /**
         * The type of the node / tag for each list item
         * @member {String} itemTagName='li'
         */
        itemTagName: 'li',
        /**
         * Defaults to px
         * @member {Number|null} itemWidth_=null
         * @reactive
         */
        itemWidth_: null,
        /**
         * The config will get passed to the navigator main thread addon.
         * E.g. for ComboBoxes, which shall preserve their focussed list item when filtering the store, use true.
         * @member {Boolean} keepFocusIndex=false
         */
        keepFocusIndex: false,
        /**
         * Additional used keys for the selection model
         * @member {Object} keys
         */
        keys: {},
        /**
         * Class names that mark a rendered item as non-interactive: excluded from the click delegate
         * and from arrow-key navigation alike.
         *
         * The rule needs a single source because it is consumed twice — as a CSS `:not()` selector
         * handed to `Neo.main.addon.Navigator` (see `afterSetMounted`), and as the string delegate
         * the selection model and menus register for pointer events, which
         * `getInteractiveItemIndex()` evaluates against the serialized event path. Both were
         * hardcoded literals until a third concept needed adding and revealed that
         * editing one and missing the other yields a row that is unclickable but still arrow-navigable.
         *
         * **Read at construct time.** The navigator selector is built once, behind `hasNavigator`, and
         * frozen at subscribe time — so a later change would leave the subscribed selector disagreeing
         * with the per-event delegate, which is the same drift in a harder-to-see form. Extend it as a
         * class config on a subclass, not per instance after mount. An instance may still override the
         * navigator's `selector` outright via the `navigator` config; that escape hatch is preserved.
         * @member {String[]} nonInteractiveItemCls=['neo-disabled','neo-list-header']
         */
        nonInteractiveItemCls: ['neo-disabled', 'neo-list-header'],
        /**
         * config values for Neo.list.plugin.Animate
         * @member {Object} pluginAnimateConfig=null
         */
        pluginAnimateConfig: null,
        /**
         * Keeps track of the selected item index and allows bindings and programmatic changes
         * @member {Number|null} selectedIndex_=null
         * @reactive
         */
        selectedIndex_: null,
        /**
         * Either pass a selection.Model module, an instance or a config object
         * @member {Object|Neo.selection.Model} selectionModel_=null
         * @reactive
         */
        selectionModel_: null,
        /**
         * Set this to true in case a keyboard navigation should immediately select the focussed item
         * @member {Boolean} selectOnFocus=false
         */
        selectOnFocus: false,
        /**
         * Set this to true in case a select event should only update _vdom (e.g. when used inside a form.field.ComboBox
         * @member {Boolean} silentSelect=false
         */
        silentSelect: false,
        /**
         * Stores built by this list are destroyed on replacement or teardown. Supplied instances stay alive.
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null,
        /**
         * True will add a checkbox in front of each list item
         * @member {Boolean} stacked_=true
         * @reactive
         */
        useCheckBoxes_: false,
        /**
         * Setting this config to true will switch to dl, dt & dd tags instead of using ul & li.
         * Use the {Boolean} model field isHeader.
         * @member {Boolean} useHeaders_=false
         * @reactive
         */
        useHeaders_: false,
        /**
         * @member {Boolean} useInternalId=true
         */
        useInternalId: true,
        /**
         * @member {Boolean} useWrapperNode_=false
         * @reactive
         */
        useWrapperNode_: false,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'ul', cn: []}
    }

    /**
     * Tracks whether the incoming store was built by this list.
     * @member {Boolean} #buildsStore=false
     * @private
     */
    #buildsStore = false
    /**
     * The store built by this list and released on replacement or teardown.
     * @member {Neo.data.Store|null} #ownedStore=null
     * @private
     */
    #ownedStore = null
    /**
     * The listeners attached to the current store.
     * @member {Object} #storeListeners
     * @private
     */
    #storeListeners = {
        filter      : 'onStoreFilter',
        load        : 'onStoreLoad',
        recordChange: 'onStoreRecordChange',
        sort        : 'onStoreSort',
        scope       : this
    }

    /**
     * Tracks the parked unclaimed `VDomUpdate.promiseCallbackMap` entry queued by {@link #createItems}
     * while unmounted so repeated pre-collection refreshes coalesce without dropping subsequent flights.
     * @member {Object|null} createItemsUpdateEntry=null
     * @protected
     */
    createItemsUpdateEntry = null
    /**
     * Tracks whether {@link #onStoreLoad} already attached a one-shot `mounted` listener while `isVnodeInitializing`.
     * @member {Boolean} pendingCreateItemsOnMount=false
     * @protected
     */
    pendingCreateItemsOnMount = false
    /**
     * True while {@link #selectedIndex} still waits for its selection model or its Store row.
     * @member {Boolean} pendingSelectedIndex=false
     * @protected
     */
    pendingSelectedIndex = false
    /**
     * @member {String|null} itemRole=null
     */
    itemRole = null
    /**
     * An object to help configure the navigation. Used to pass to {@link Neo.main.addon.Navigator#subscribe}.
     * @member {Object} navigator={}
     */
    navigator = {}
    /**
     * Defaults to false in case useHeaders is set to true
     * @member {Boolean} scrollIntoViewOnFocus=true
     */
    scrollIntoViewOnFocus = true

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        if (me.useHeaders) {
            me.scrollIntoViewOnFocus = false
        }

        me.addDomListeners({
            click: me.onClick,
            scope: me
        })
    }

    /**
     * Triggered after the animate config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetAnimate(value, oldValue) {
        let me = this;

        if (value && !me.getPlugin('list-animate')) {
            import('./plugin/Animate.mjs').then(module => {
                if (me.isDestroyed || !me.animate || me.getPlugin('list-animate')) return;

                me.installPlugin({
                    module: module.default,
                    ...me.pluginAnimateConfig
                })
            })
        }
    }

    /**
     * @summary Restores checked-record selection and its annotations when selection is re-enabled.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDisableSelection(value, oldValue) {
        let me = this;

        if (me.vnodeInitialized) {
            value ? me.selectionModel?.deselectAll() : me.seedCheckedSelection(true)
        }
    }

    /**
     * @summary Lazily creates the list's DragZone once `draggable` is enabled, skipping creation if torn down or toggled off.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDraggable(value, oldValue) {
        let me = this;

        if (value && !me.dragZone) {
            import('../draggable/list/DragZone.mjs').then(module => {
                if (me.isDestroying || me.isDestroyed || !me.draggable || me.dragZone) return;

                me.dragZone = Neo.create({
                    module  : module.default,
                    appName : me.appName,
                    owner   : me,
                    windowId: me.windowId,
                    ...me.dragZoneConfig
                })
            })
        }

        // The items render the affordance, so a runtime change renders them again
        oldValue !== undefined && me.store?.getCount() > 0 && me.createItems()
    }

    /**
     * Triggered after the focusIndex config got changed
     * @param {Number|Object|null} value
     * @param {Number|Object|null} oldValue
     * @protected
     */
    afterSetFocusIndex(value, oldValue) {
        value !== null && this.updateItemFocus(value)
    }

    /**
     * @summary Selects an index for which no row exists yet by leaving it to {@link #createItems}.
     * A `selectedIndex` that was configured next to it names the row directly, so it stays in place.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetHeaderlessSelectedIndex(value, oldValue) {
        let me = this;

        if (Neo.isNumber(value)) {
            if (me.store.getCount()) {
                me.selectedIndex = me.getSelectedIndex(value)
            } else if (me.isConstructed || !Neo.isNumber(me.selectedIndex)) {
                me.selectedIndex            = null;
                me._headerlessSelectedIndex = value // silent update, clearing selectedIndex resets it
            }
        } else if (Neo.isNumber(oldValue)) {
            me.selectedIndex = null
        }
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        let me = this;

        // Tear down navigation before we lose the element
        if (!value && me.hasNavigator) {
            Neo.main.addon.Navigator.unsubscribe(me.navigator);

            me.hasNavigator  = false;
            me.selectedIndex = null
        }

        if (value) {
            // Set up item navigation in the list
            if (!me.hasNavigator) {
                me.navigator = Neo.merge({
                    appName       : me.appName,
                    autoClick     : me.selectOnFocus,
                    id            : me.id,
                    keepFocusIndex: me.keepFocusIndex,
                    selector      : me.getNavigableItemSelector(),
                    windowId      : me.windowId
                }, me.navigator);

                me.hasNavigator = true
            }

            Neo.main.addon.Navigator.subscribe(me.navigator)
        }

        super.afterSetMounted(value, oldValue)
    }

    /**
     * @summary Selects the item at the new index, or keeps the request until its model and row exist.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetSelectedIndex(value, oldValue) {
        let me               = this,
            {selectionModel} = me;

        if (Neo.isNumber(value)) {
            me.pendingSelectedIndex = true;

            if (me.store?.getAt(value)) {
                me.headerlessSelectedIndex = me.getHeaderlessIndex(value)
            } else {
                me._headerlessSelectedIndex = null // silent update, there is no row to map yet
            }

            me.applySelectedIndex()
        } else if (Neo.isNumber(oldValue)) {
            me.pendingSelectedIndex = false;
            selectionModel?.deselectAll();
            me.headerlessSelectedIndex = null
        }
    }

    /**
     * Triggered after the selectionModel config got changed
     * @param {Neo.selection.Model} value
     * @param {Neo.selection.Model} oldValue
     * @protected
     */
    afterSetSelectionModel(value, oldValue) {
        let me = this;

        oldValue?.un('selectionChange', me.onSelectionChange, me);
        value?.on('selectionChange', me.onSelectionChange, me);
        me.isConstructed && value?.register(me)
    }

    /**
     * Triggered after the store config got changed
     * @param {Neo.data.Store} value
     * @param {Neo.data.Store} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me = this;

        oldValue?.un({...me.#storeListeners});
        oldValue && oldValue === me.#ownedStore && oldValue.destroy();
        me.#ownedStore = me.#buildsStore ? value : null;
        value?.on({...me.#storeListeners});

        value?.getCount() > 0 && me.onStoreLoad()
    }

    /**
     * Triggered after the useCheckBoxes config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseCheckBoxes(value, oldValue) {
        let me    = this,
            {cls} = me;

        NeoArray.toggle(cls, 'neo-use-checkicons', !!value);
        me.cls = cls
    }

    /**
     * Triggered after the useHeaders config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseHeaders(value, oldValue) {
        if (value) {
            let me = this;

            me.vdom.tag = 'dl';
            me.itemTagName = 'dd'
        }
    }

    /**
     * Triggered after the useWrapperNode config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseWrapperNode(value, oldValue) {
        let me                = this,
            {cls, wrapperCls} = me;

        NeoArray[value ? 'add' : 'remove'](cls, 'neo-use-wrapper-node');
        NeoArray[value ? 'add' : 'remove'](wrapperCls, 'neo-list-wrapper');

        me.wrapperCls = wrapperCls;
        me.cls        = cls
    }

    /**
     * Triggered after the windowId config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let {dragZone, navigator} = this;

        if (value) {
            if (dragZone) {
                dragZone.windowId = value
            }

            if (navigator) {
                navigator.windowId = value
            }
        }
    }

    /**
     * @summary Maps a waiting {@link #headerlessSelectedIndex} to {@link #selectedIndex}.
     * In case it was set before the store was loaded, selectedIndex can be null and the wanted selection is not
     * initially there.
     * @protected
     */
    applyHeaderlessSelectedIndex() {
        let me                        = this,
            {headerlessSelectedIndex} = me;

        if (Neo.isNumber(headerlessSelectedIndex) && !Neo.isNumber(me.selectedIndex)) {
            me.afterSetHeaderlessSelectedIndex(headerlessSelectedIndex, null)
        }
    }

    /**
     * @summary Hands a waiting {@link #selectedIndex} to the selection model, once.
     * Does nothing until the model is registered and the Store has the row.
     * @protected
     */
    applySelectedIndex() {
        let me                                     = this,
            {selectedIndex, selectionModel, store} = me;

        if (me.pendingSelectedIndex && selectionModel?.view && store?.getAt(selectedIndex)) {
            // A header row moves selectedIndex to the item below it, which applies that index instead.
            me.headerlessSelectedIndex = me.getHeaderlessIndex(selectedIndex);

            if (me.pendingSelectedIndex) {
                me.pendingSelectedIndex = false;
                selectionModel.selectAt(selectedIndex)
            }
        }
    }

    /**
     * Triggered before the selectionModel config gets changed.
     * @param {Neo.selection.Model} value
     * @param {Neo.selection.Model} oldValue
     * @returns {Neo.selection.Model}
     * @protected
     */
    beforeSetSelectionModel(value, oldValue) {
        oldValue?.destroy();
        return ClassSystemUtil.beforeSetInstance(value, ListModel)
    }

    /**
     * Triggered before the store config gets changed.
     * @param {Object|Neo.data.Store} value
     * @param {Object|Neo.data.Store} oldValue
     * @returns {Neo.data.Store}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        return this.normalizeStore(value)
    }

    /**
     * Override this method for custom list items
     * @param {Object} record
     * @param {Number} index Logical index in the bound store.
     * @param {Number} [poolIndex=index] Physical render-slot index. Ordinary lists keep this equal
     * to `index`; buffered list subclasses pass a bounded slot so component instances can recycle
     * without confusing their physical identity with the record's logical position.
     * @returns {Object} The list item vdom object
     */
    createItem(record, index, poolIndex=index) {
        let me               = this,
            cls              = [me.itemCls],
            hasItemHeight    = me.itemHeight !== null,
            hasItemWidth     = me.itemWidth !== null,
            isHeader         = me.useHeaders && record.isHeader,
            itemContent      = me.createItemContent(record, index, poolIndex),
            itemId           = me.getItemId(me.getRecordId(record)),
            {selectionModel} = me,
            isSelected       = (!me.disableSelection && selectionModel?.isSelected(itemId))
                            || (me.hasCheckedField(record) && Boolean(record[me.checkedField])),
            item, removeDom;

        isHeader && cls.push('neo-list-header');
        me.draggable && !isHeader && cls.push('neo-draggable');

        if (isSelected) {
            cls.push(selectionModel?.selectedCls || 'neo-selected')
        }

        if (record.cls) {
            NeoArray.add(cls, record.cls)
        }

        item = {
            id             : itemId,
            tag            : isHeader ? 'dt' : me.itemTagName,
            'aria-selected': isSelected,
            cls
        };

        if (record[me.disabledField]) {
            item['aria-disabled'] = true;
            cls.push('neo-disabled')
        }

        if (me.itemsFocusable) {
            item.tabIndex = -1
        }

        if (record.hidden || itemContent.removeDom) {
            item.removeDom = true
        }

        if (me.itemRole) {
            item.role = me.itemRole
        }

        switch (Neo.typeOf(itemContent)) {
            case null: {
                return null
            }

            case 'Array': {
                item.cn = itemContent;

                removeDom = true;

                itemContent.forEach(item => {
                    if (!item.removeDom) {
                        removeDom = false
                    }
                })

                if (removeDom) {
                    item.removeDom = true
                }

                break
            }

            case 'Object': {
                // We want a merge for custom cls rules
                if (itemContent.cls) {
                    NeoArray.add(item.cls, itemContent.cls);
                    delete itemContent.cls
                }

                Object.assign(item, itemContent);
                break
            }

            case 'Number':
            case 'String': {
                item.html = itemContent;
                break
            }
        }

        if (hasItemHeight || hasItemWidth) {
            item.style = item.style || {};

            if (hasItemHeight && !Object.hasOwn(item, 'height')) {
                item.style.height = `${me.itemHeight}px`
            }

            if (hasItemWidth && !Object.hasOwn(item, 'width')) {
                item.style.width = `${me.itemWidth}px`
            }
        }

        return item
    }

    /**
     * Override this method for custom renderers
     * @summary Renders the content for a single list item, highlighting literal store filter matches when enabled.
     * @param {Object} record
     * @param {Number} index Logical index in the bound store.
     * @param {Number} [poolIndex=index] Physical render-slot index for buffered subclasses.
     * @returns {Object|Object[]|String} Either a config object to assign to the item, a vdom cn array or a html string
     */
    createItemContent(record, index, poolIndex=index) {
        let me       = this,
            itemText = record[me.displayField],
            filter;

        if (me.highlightFilterValue && itemText != null) {
            filter = me.store.getFilter(me.displayField, null);

            if (filter && filter.value !== null && filter.value !== '') {
                itemText = String(itemText).replace(new RegExp(StringUtil.escapeRegExp(String(filter.value)), 'gi'), (match) => {
                    return '<span class="neo-highlight-search">' + match + '</span>'
                })
            }
        }

        return itemText
    }

    /**
     * @summary Rebuilds list VDOM items from the bound store and emits `createItems` once the update settles.
     * Coalesces repeated unmounted calls onto one pending `promiseUpdate()` so `VDomUpdate.promiseCallbackMap`
     * stays O(1) while the list is off-DOM.
     * @param {Boolean} silent=false
     */
    createItems(silent=false) {
        let me   = this,
            vdom = me.getVdomRoot(),
            listItem;

        me.applyHeaderlessSelectedIndex();

        if (!(me.animate && !me.getPlugin('list-animate'))) {
            vdom.cn = [];

            me.seedCheckedSelection();

            me.store.forEach((item, index) => {
                listItem = me.createItem(item, index);
                listItem && vdom.cn.push(listItem)
            });

            me.applySelectedIndex();

            if (!silent) {
                if (me.isConstructed && (!me.vnodeInitialized || !me.mounted)) {
                    let callbacks = VDomUpdate.promiseCallbackMap.get(me.id),
                        pending   = me.createItemsUpdateEntry;

                    if (pending && callbacks?.includes(pending) && !pending.claimed) {
                        me.update()
                    } else {
                        let promise = me.promiseUpdate(),
                            entries = VDomUpdate.promiseCallbackMap.get(me.id),
                            entry   = entries?.[entries.length - 1] ?? null;

                        me.createItemsUpdateEntry = entry;
                        promise.then(
                            () => {
                                if (me.createItemsUpdateEntry === entry) {
                                    me.createItemsUpdateEntry = null
                                }
                                me.fire('createItems')
                            },
                            () => {
                                if (me.createItemsUpdateEntry === entry) {
                                    me.createItemsUpdateEntry = null
                                }
                            }
                        )
                    }
                } else {
                    me.promiseUpdate().then(
                        () => {
                            me.fire('createItems')
                        },
                        () => {}
                    )
                }
            }
        }
    }

    /**
     * @summary Destroys the list's selection model, drag zone, and owned store before component teardown.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.selectionModel?.destroy();
        me.dragZone?.destroy();

        me.store?.un({...me.#storeListeners});
        me.#ownedStore?.destroy();
        me.#ownedStore = null;

        super.destroy(...args)
    }

    /**
     * Calls focus() on the top level DOM node of this component or on a given node via id
     * @param {Object|String} [data=this.id] Target DOM node id or focus options object
     * @returns {Promise<void>|false} Navigator's acknowledgement, or false when unmounted
     */
    focus(data=this.id) {
        let me     = this,
            target = (Neo.isObject(data) ? data.id : data) ?? me.id;

        return me.mounted && Neo.main.addon.Navigator.navigateTo({
            data    : me.navigator,
            target,
            windowId: me.windowId
        })
    }

    /**
     * @summary The width somebody chose for the items. The one that the Animate plugin derives from the width of this
     * list, see {@link Neo.list.plugin.Animate#minItemWidth}, is `null`.
     * @param {Number|null} value
     * @returns {Number|null}
     * @protected
     */
    getAuthoredItemWidth(value) {
        let plugin = this.getPlugin('list-animate');

        return plugin?.minItemWidth && !plugin.hasFixedItemWidth ? null : value
    }

    /**
     * Returns the index of a list item excluding item headers
     * @param {Number} index
     * @returns {Number}
     */
    getHeaderlessIndex(index) {
        let headerlessIndex = 0,
            i               = 0,
            records         = this.store.items;

        for (; i < index; i++) {
            if (!records[i].isHeader) {
                headerlessIndex++
            }
        }

        return headerlessIndex
    }

    /**
     * @summary Returns the event-path index of the first item a pointer may act on.
     *
     * The check is `getNavigableItemSelector()` evaluated against the serialized event path by the
     * DomEvent manager — the same rule the Navigator addon receives as a CSS selector, so clicks and
     * arrow navigation cannot drift apart. The manager parses the selector once and caches the parsed
     * form, so the per-event cost here is the match, not a parse. Every pointer consumer — the
     * selection model's click, a menu's hover — calls it, so all of them exclude the same items.
     * @param {Object[]} path The DOM event path
     * @returns {Number|undefined}
     */
    getInteractiveItemIndex(path) {
        let selector = DomEventManager.parseDelegateSelector(this.getNavigableItemSelector()).tokens[0];

        for (let i = 0, {length} = path; i < length; i++) {
            if (DomEventManager.matchesCompoundSelector(path[i], selector)) {
                return i
            }
        }
    }

    /**
     * @param {Number|String|object} recordOrId
     * @returns {String}
     */
    getItemId(recordOrId) {
        let id = recordOrId;

        if (recordOrId.isRecord) {
            id = this.getRecordId(recordOrId)
        }

        return `${this.id}__${id}`
    }

    /**
     * @summary The inverse of `getItemId()`: strips the `${this.id}__` prefix, since the list id itself may contain `__`.
     * @param {String} vnodeId
     * @returns {String|Number} itemId
     */
    getItemRecordId(vnodeId) {
        let me     = this,
            prefix = `${me.id}__`,
            itemId = vnodeId.startsWith(prefix) ? vnodeId.slice(prefix.length) : vnodeId.split('__')[1];

        if (!me.useInternalId) {
            itemId = me.store.getCanonicalKey(itemId)
        }

        return itemId
    }

    /**
     * Support collections & stores
     * @returns {String}
     */
    getKeyProperty() {
        return this.store.keyProperty || this.store.model.keyProperty
    }

    /**
     * Builds the CSS selector matching every item a pointer or an arrow key may land on.
     *
     * The one source of the navigability rule: the Navigator addon consumes it as a CSS selector on
     * the main thread, and `getInteractiveItemIndex()` evaluates it against the serialized event path
     * for pointer consumers. Both derive from `nonInteractiveItemCls`, so a subclass adding a
     * non-interactive concept — a menu separator, say — is excluded from clicking and navigation by
     * one declaration instead of two hand-kept copies.
     * @returns {String}
     */
    getNavigableItemSelector() {
        let me        = this,
            {itemCls} = me,
            excluded  = me.nonInteractiveItemCls;

        // An empty list must degrade to "every item is navigable", not to `:not(.)` — that is invalid
        // CSS and throws inside the addon's querySelectorAll, taking navigation down entirely rather
        // than widening it.
        return excluded?.length > 0 ? `.${itemCls}:not(.${excluded.join(',.')})` : `.${itemCls}`
    }

    /**
     * @param {Object} record
     * @returns {String|Number}
     */
    getRecordId(record) {
        let me = this;

        return me.useInternalId ? me.store.getInternalId(record) : me.store.getKey(record)
    }

    /**
     * Transforms an index excluding list item headers into the real store index
     * @param {Number} headerlessSelectedIndex
     * @returns {Number}
     */
    getSelectedIndex(headerlessSelectedIndex) {
        let delta   = 0,
            i       = 0,
            records = this.store.items,
            len     = headerlessSelectedIndex;

        if (records.length < 1 || headerlessSelectedIndex < 0) {
            return null
        }

        for (; i <= len && i < records.length; i++) {
            if (records[i].isHeader) {
                delta++;
                len++
            }
        }

        let index = headerlessSelectedIndex + delta;

        return index < records.length ? index : null
    }

    /**
     * @summary Checks whether `useCheckBoxes` is enabled and `record` defines {@link #checkedField}.
     * @param {Object} record
     * @returns {Boolean}
     */
    hasCheckedField(record) {
        let me             = this,
            {checkedField} = me;

        if (!me.useCheckBoxes || !checkedField || !record) {
            return false
        }

        return Boolean(me.store?.model?.getField?.(checkedField)) || checkedField in record
    }

    /**
     * Normalizes a store and records whether the list built it.
     * @param {Object|Neo.data.Store} value
     * @param {Boolean} [built] True when a subclass already built the incoming store.
     * @returns {Neo.data.Store}
     * @protected
     */
    normalizeStore(value, built=Neo.typeOf(value) !== 'NeoInstance') {
        this.#buildsStore = built;
        return ClassSystemUtil.beforeSetInstance(value, Store)
    }

    /**
     * @param {Object} data
     */
    onClick(data) {
        let me = this,
            item;

        if (data.path[0].id === me.id) {
            me.onContainerClick(data)
        } else {
            for (item of data.path) {
                if (item.cls.includes(me.itemCls)) {
                    me.onItemClick(item, data);
                    break
                }
            }
        }
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.selectionModel?.register(me);
        me.applySelectedIndex()
    }

    /**
     * @param {Object} data
     */
    onContainerClick(data) {
        /**
         * The containerClick event fires when a click occurs on the component, but not on a list item
         * @event containerClick
         * @param {String[]} cls the classList of the target node (converted to an array)
         * @param {String} id the target dom id
         * @param {String[]} path the event path
         * @returns {Object}
         */
        this.fire('containerClick', data)
    }

    /**
     * @param {Object} node
     * @param {Object} data
     */
    onItemClick(node, data) {
        let me     = this,
            record = me.store.get(me.getItemRecordId(node.id));

        // pass the record to class extensions
        data.record = record;

        /**
         * Fires when an item gets clicked.
         * @event itemClick
         * @param {Object}          data
         * @param {Neo.data.Record} data.record The record of the item
         */
        me.fire('itemClick', {
            record
        })
    }

    /**
     * @summary Synchronizes each record's {@link #checkedField} on explicit item `select` / `deselect` while skipping view-level `deselectAll` resets.
     * @param {Object} data
     * @param {String[]} [data.deselected]
     * @param {Object[]} [data.records]
     * @param {String[]} data.selection
     */
    onSelectionChange({deselected, records, selection}) {
        let me = this;

        me.pendingSelectedIndex = false; // a newer selection wins over a waiting selectedIndex

        if (!me.useCheckBoxes || !me.checkedField || !me.store || me.disableSelection) {
            return
        }

        if (Array.isArray(records)) {
            let selectedSet = new Set(selection || []);

            if (me.selectionModel?.singleSelect) {
                me.store.forEach(record => {
                    if (me.hasCheckedField(record)) {
                        let itemId          = me.getItemId(me.getRecordId(record)),
                            shouldBeChecked = selectedSet.has(itemId);

                        if (Boolean(record[me.checkedField]) !== shouldBeChecked) {
                            record[me.checkedField] = shouldBeChecked
                        }
                    }
                })
            } else {
                for (let itemId of selectedSet) {
                    let record = me.store.get(me.getItemRecordId(itemId));

                    if (me.hasCheckedField(record) && !record[me.checkedField]) {
                        record[me.checkedField] = true
                    }
                }
            }
        } else if (Array.isArray(deselected)) {
            for (let itemId of deselected) {
                let record = me.store.get(me.getItemRecordId(itemId));

                if (me.hasCheckedField(record) && record[me.checkedField]) {
                    record[me.checkedField] = false
                }
            }
        }
    }

    /**
     *
     */
    onStoreFilter() {
        this.createItems()
    }

    /**
     * @summary Rebuilds list items on store load, deferring behind a single one-shot `mounted` listener while `isVnodeInitializing`.
     */
    onStoreLoad() {
        let me = this;

        if (!me.mounted && me.isVnodeInitializing) {
            if (!me.pendingCreateItemsOnMount) {
                me.pendingCreateItemsOnMount = true;
                me.on('mounted', () => {
                    me.pendingCreateItemsOnMount = false;
                    me.createItems()
                }, me, {once: true})
            }
        } else {
            me.createItems()
        }
    }

    /**
     * @summary Re-renders the changed record's item at its current index: `data.index` predates the
     * listeners, and one of them may have re-sorted the Store on the same edit.
     * @param {Object} data
     * @param {Object[]} data.fields Each field object contains the keys: name, oldValue, value
     * @param {Neo.data.Model} data.model
     * @param {Object} data.record
     */
    onStoreRecordChange(data) {
        let me               = this,
            {fields, record} = data,
            index            = me.store.indexOf(record);

        // ignore changes for records which have not been added to the list yet
        if (index > -1) {
            if (me.hasCheckedField(record) && fields?.some(field => field.name === me.checkedField)) {
                let itemId           = me.getItemId(me.getRecordId(record)),
                    isChecked        = Boolean(record[me.checkedField]),
                    {selectionModel} = me;

                if (!me.disableSelection && selectionModel) {
                    if (isChecked && !selectionModel.isSelected(itemId)) {
                        selectionModel.select(itemId)
                    } else if (!isChecked && selectionModel.isSelected(itemId)) {
                        selectionModel.deselect(itemId)
                    }
                }
            }

            me.vdom.cn[index] = me.createItem(record, index);
            me.update()
        }
    }

    /**
     * @param {Object} data
     * @param {Object[]} data.items
     * @param {Object[]} data.previousItems
     * @param {Neo.data.Store} data.scope
     */
    onStoreSort(data) {
        this.createItems()
    }

    /**
     * @summary Seeds selection from checked records without selection events or record writes.
     * @param {Boolean} [restore=false] Restore annotations on existing items through the normal update path.
     * @protected
     */
    seedCheckedSelection(restore=false) {
        let me                      = this,
            {selectionModel, store} = me;

        if (!me.useCheckBoxes || !me.checkedField || me.disableSelection || !selectionModel || !store) return;

        store.forEach(item => {
            if (me.hasCheckedField(item) && item[me.checkedField]) {
                let itemId = me.getItemId(me.getRecordId(item));

                if (!selectionModel.isSelected(itemId) && (!selectionModel.singleSelect || selectionModel.items.length === 0)) {
                    NeoArray.add(selectionModel.items, itemId)
                }
            }
        });

        restore && selectionModel.restoreSelection()
    }

    /**
     * Convenience shortcut
     * @param {Number|String} item
     */
    selectItem(item) {
        let me = this;

        if (!me.disableSelection) {
            // Selecting index
            if (Neo.isNumber(item)) {
                me.selectionModel?.selectAt(item)
            }
            // Selecting record
            else if (item) {
                me.selectionModel?.selectAt(me.store.indexOf(item))
            }
        }
    }

    /**
     *
     * @param {Number|Object} value
     * @returns {Promise<void>}
     */
    async updateItemFocus(value) {
        let me           = this,
            {navigateTo} = Neo.main.addon.Navigator;

        if (me.mounted) {
            if (Neo.isNumber(value)) {
                navigateTo({
                    data    : me.navigator,
                    target  : me.getHeaderlessIndex(value),
                    windowId: me.windowId
                })
            } else if (value) {
                navigateTo({
                    data    : me.navigator,
                    target  : me.getItemId(me.getRecordId(value)),
                    windowId: me.windowId
                })
            }
        } else {
            me.on('mounted', () => {
                // We could subscribe multiple times before getting mounted,
                // so only trigger the callback for the last focusIndex
                if (value === me.focusIndex) {
                    me.updateItemFocus(me.focusIndex)
                }
            }, me, {once: true})
        }
    }
}

/**
 * Fires after the list drew all its items again, such as after a load, a filter or a sort. Carries no data.
 * @event createItems
 */

/**
 * Fires when a key moves the focus to another item. The selection does not have to follow, see {@link #selectOnFocus}.
 * @event itemNavigate
 * @param {Object}          data
 * @param {Number}          data.activeIndex The index of the item among the drawn items
 * @param {Neo.data.Record} data.record      The record of the item
 */

/**
 * Fires when the user pulls the list down, or when `refresh()` of the plugin gets called. Needs
 * {@link Neo.list.plugin.PullToRefresh}.
 * @event refresh
 * @param {Object}   data
 * @param {Function} data.waitUntil Call it at once with a promise; the plugin counts as refreshing until it settles
 */

/**
 * Fires when an item gets selected, by the user or by code.
 * @event select
 * @param {Object}            data
 * @param {Neo.data.Record[]} data.records   The records of the new items
 * @param {String[]}          data.selection The DOM ids of all selected items
 */

export default Neo.setupClass(List);
