import ClassSystemUtil           from '../util/ClassSystem.mjs';
import Component                 from './Base.mjs';
import GalleryModel              from '../selection/GalleryModel.mjs';
import NeoArray                  from '../util/Array.mjs';
import Store                     from '../data/Store.mjs';
import StoreLoading              from '../mixin/StoreLoading.mjs';
import {moveImage, resourcePath} from '../util/windowImage.mjs';

const catchClickMs = 1000, // A catching touch's own click follows its lift within this
      itemsMounted = Symbol.for('itemsMounted');

/**
 * @summary Displays selectable image records in a projected gallery with automatic Store loading feedback.
 * @class Neo.component.Gallery
 * @extends Neo.component.Base
 * @mixes Neo.mixin.StoreLoading
 */
class Gallery extends Component {
    /** @summary Invalidates measurements from an older mount or render window. */
    #mountGeneration = 0
    /** @summary Tracks the inherited lifecycle, independently of repeated Gallery measurements. */
    #lifecycleMounted = false
    /** @summary One mount's initial selection waits for a visible record, then retires. */
    #pendingInitialSelection = false
    /** @summary Only the latest selection may commit a measured camera turn. */
    #selectionGeneration = 0
    /** @summary The store built by this view and released on replacement or teardown. */
    #ownedStore = null

    static config = {
        /**
         * @member {String} className='Neo.component.Gallery'
         * @protected
         */
        className: 'Neo.component.Gallery',
        /**
         * @member {String} ntype='gallery'
         * @protected
         */
        ntype: 'gallery',
        /**
         * @member {Neo.core.Base[]} mixins=[StoreLoading]
         * @protected
         */
        mixins: [StoreLoading],
        /**
         * The amount of visible rows inside the gallery
         * @member {Number} amountRows_=3
         * @reactive
         */
        amountRows_: 3,
        /**
         * The background color of the gallery container
         * @member {String} backgroundColor_='#000000'
         * @reactive
         */
        backgroundColor_: '#000000',
        /**
         * @member {String[]} baseCls=['neo-gallery', 'page', 'view']
         */
        baseCls: ['neo-gallery', 'page', 'view'],
        /**
         * True disables selection of gallery items
         * @member {Boolean} disableSelection=false
         */
        disableSelection: false,
        /**
         * True will focus the gallery top level DOM node to enable the keyboard navigation right away
         * @member {Boolean} focusOnMount=true
         */
        focusOnMount: true,
        /**
         * The image height of the gallery
         * @member {Number} itemHeight=160
         */
        itemHeight: 160,
        /**
         * @member {Object} itemTpl_
         * @reactive
         */
        itemTpl_:
        {cls: ['neo-gallery-item', 'image-wrap', 'view', 'neo-transition-1000'], tabIndex: '-1', cn: [
            {cls: ['neo-item-wrapper'], cn: [
                {tag: 'img', cls: [], style: {}}
            ]}
        ]},
        /**
         * The image width of the gallery
         * @member {Number} itemWidth=120
         */
        itemWidth: 120,
        /**
         * The unique record field containing the id.
         * @member {String} keyProperty='id'
         */
        keyProperty: 'id',
        /**
         * Additional used keys for the selection model
         * @member {Object} keys
         */
        keys: {},
        /**
         * The max amount of store items to show
         * @member {Number} maxItems_=300
         * @reactive
         */
        maxItems_: 300,
        /**
         * The zooming factor which replaces the default wheelDelta.
         * @member {Number} mouseWheelDeltaX=10
         */
        mouseWheelDeltaX: 10,
        /**
         * The zooming factor which replaces the default wheelDelta.
         * @member {Number} mouseWheelDeltaY=10
         */
        mouseWheelDeltaY: 10,
        /**
         * Specifies whether the mouse wheel should change the translateZ value for zooming
         * @member {Boolean} mouseWheelEnabled_=true
         * @reactive
         */
        mouseWheelEnabled_: true,
        /**
         * The pending removal of `neo-gallery-moving` after the scene last moved
         * @member {Number|null} moveTimeout=null
         * @protected
         */
        moveTimeout: null,
        /**
         * The DOM element offsetHeight of the top level div.
         * Gets fetched after the gallery got mounted.
         * @member {Number|null} offsetHeight=null
         * @protected
         */
        offsetHeight: null,
        /**
         * The DOM element offsetWidth of the top level div.
         * Gets fetched after the gallery got mounted.
         * @member {Number|null} offsetWidth=null
         * @protected
         */
        offsetWidth: null,
        /**
         * Set this one to true to order the items by row instead of by column
         * @member {Boolean} orderByRow_=false
         * @reactive
         */
        orderByRow_: false,
        /**
         * Enables Gallery depth zoom by pinch when constructed. Use `gain` to scale depth changes and optional
         * `minimumZ` and `maximumZ` to bound them. The default gain matches the Gallery's 600px perspective.
         * @member {Object|null} pinchZoom=null
         */
        pinchZoom: null,
        /**
         * The name of the CSS rule for selected items
         * @member {String} selectedItemCls='neo-selected'
         */
        selectedItemCls: 'neo-selected',
        /**
         * Uses the selection.GalleryModel by default
         * @member {Neo.selection.GalleryModel|null} selectionModel_=null
         * @reactive
         */
        selectionModel_: null,
        /**
         * True to select the item inside the middle of the store items on mount
         * @member {Boolean} selectOnMount=true
         */
        selectOnMount: true,
        /**
         * The store instance or class containing the data for the gallery items.
         * Stores built by this gallery are destroyed on replacement or teardown. Supplied instances stay alive.
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null,
        /**
         * How fast a flick's momentum decays per millisecond. 0.998 is the normal iOS scroll deceleration:
         * a release at `v` px/ms travels `v · r / (1 − r)` px before it settles.
         * @member {Number} swipeDeceleration=0.998
         */
        swipeDeceleration: 0.998,
        /**
         * Scrolls the Gallery like a list, set when the Gallery is created: a horizontal drag moves the selection by
         * its distance, a flick carries it on with the release velocity, and both stop at the first and last column.
         * The surrounding scroll container keeps vertical scrolling. Without `pinchZoom`, browser pinch stays native.
         * @member {Boolean} swipeNavigation=false
         */
        swipeNavigation: false,
        /**
         * The setTimeout() ids for calls which can get cancelled
         * @member {Array} transitionTimeouts=[]
         * @protected
         */
        transitionTimeouts: [],
        /**
         * The translateX value of the view origin
         * @member {Number} translateX_=0
         * @reactive
         */
        translateX_: 0,
        /**
         * The translateX value of the view origin
         * @member {Number} translateY_=0
         * @reactive
         */
        translateY_: 0,
        /**
         * The translateX value of the view origin
         * @member {Number} translateZ_=0
         * @reactive
         */
        translateZ_: 0,
        /**
         * @member {Boolean} useInternalId=true
         */
        useInternalId: true,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cls: ['page', 'view'], style: {}, tabIndex: '-1', cn: [
            {cls: ['origin', 'view'], style: {}, cn: [
                {cls: ['camera', 'view'], style: {}, cn: [
                    {cls: ['dolly', 'view'], style: {}, cn: [
                        {cls: ['view'], style: {}, cn: []}
                    ]}
                ]}
            ]}
        ]}
    }

    /**
     * When the current contact stopped a running momentum (`Date.now()`), 0 otherwise: its click selects nothing.
     * @member {Number} #caughtMomentum=0
     * @private
     */
    #caughtMomentum = 0
    /**
     * The columns the current drag has moved the selection by.
     * @member {Number} #dragColumns=0
     * @private
     */
    #dragColumns = 0
    /**
     * True once the current pan has had a second contact: without `pinchZoom`, a pinch stays native and moves no column.
     * @member {Boolean} #dragPair=false
     * @private
     */
    #dragPair = false
    /**
     * Aborts the running flick momentum, `null` while none runs.
     * @member {AbortController|null} #momentum=null
     * @private
     */
    #momentum = null
    /**
     * The active pinch's gesture identity and starting depth.
     * @member {Object|null} #pinch=null
     * @private
     */
    #pinch = null
    /**
     * Whether the current contact sequence included a Gallery pinch: its pans and swipe move no column.
     * @member {Boolean} #pinchContact=false
     * @private
     */
    #pinchContact = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me              = this,
            swipeNavigation = me.swipeNavigation && !me.disableSelection;

        me[itemsMounted] = false;

        if (swipeNavigation) {
            me.addCls('neo-gallery-swipe-navigation')
        }
        if (me.pinchZoom) {
            me.addCls('neo-gallery-pinch-zoom')
        }

        me.addDomListeners({
            click: me.onClick,
            scope: me,
            ...((swipeNavigation || me.pinchZoom) && {
                touchcancel: me.onContactCancel,
                touchstart : me.onContactStart
            }),
            ...(swipeNavigation && {
                'pan:cancel': {bubble: false, fn: me.onPan,   local: true},
                'pan:end'   : {bubble: false, fn: me.onPan,   local: true},
                'pan:move'  : {bubble: false, fn: me.onPan,   local: true},
                'pan:start' : {bubble: false, fn: me.onPan,   local: true},
                swipe       : {bubble: false, fn: me.onSwipe, local: true}
            }),
            ...(me.pinchZoom && {
                'pinch:start' : {bubble: false, fn: me.onPinch, local: true},
                'pinch:move'  : {bubble: false, fn: me.onPinch, local: true},
                'pinch:end'   : {bubble: false, fn: me.onPinch, local: true},
                'pinch:cancel': {bubble: false, fn: me.onPinch, local: true}
            }),
            wheel: {
                bubble : false,
                fn     : me.onMouseWheel,
                local  : true,
                passive: false
            }
        })
    }

    /**
     * Triggered after the amountRows config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetAmountRows(value, oldValue) {
        if (Neo.isNumber(oldValue)) {
            let me = this;

            me.afterSetOrderByRow(me.orderByRow, !me.orderByRow)
        }
    }

    /**
     * @protected
     */
    ensureStableIds() {
        super.ensureStableIds();

        let me     = this,
            origin = me.vdom.cn[0],
            camera = origin.cn[0],
            dolly  = camera.cn[0],
            view   = dolly.cn[0],
            prefix = me.id + '__';

        camera.id = prefix + 'camera';
        dolly .id = prefix + 'dolly';
        origin.id = prefix + 'origin';
        view  .id = prefix + 'view'
    }

    /**
     * Triggered after the maxItem config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMaxItems(value, oldValue) {
        let me = this;

        if (value && me.vnodeInitialized) {
            if (oldValue > value) {
                me.destroyItems(value, oldValue - value)
            } else {
                me.createItems(oldValue)
            }
        }
    }

    /**
     * @summary Measures the current mount and keeps its initial selection pending until data exists.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @returns {Promise<void>}
     * @protected
     */
    afterSetMounted(value, oldValue) {
        if (oldValue !== undefined && value !== this.#lifecycleMounted) {
            this.#lifecycleMounted = value;
            super.afterSetMounted(value, oldValue)
        }

        return this.syncMountedGallery(value)
    }

    /**
     * @summary Refreshes Gallery measurements and selection after mounting or removing projected items.
     * @param {Boolean} value Whether the Gallery is mounted.
     * @returns {Promise<void>}
     * @protected
     */
    async syncMountedGallery(value) {
        let me         = this,
            worker     = Neo.currentWorker,
            windowId   = me.windowId,
            generation = ++me.#mountGeneration,
            current    = () => !me.isDestroying && !me.isDestroyed && me.mounted &&
                me.windowId === windowId && me.#mountGeneration === generation;

        me.#pendingInitialSelection = false;
        if (!value) {
            me.selectionModel.items = [];
            return
        }

        me.focusOnMount && me.focus(me.id);
        try {
            await me.timeout(300);
            if (!current()) {
                return
            }

            let data = await worker.promiseMessage(windowId, {
                action    : 'readDom',
                appName   : me.appName,
                attributes: ['offsetHeight', 'offsetWidth'],
                vnodeId   : me.id,
                windowId
            });
            if (!current()) {
                return
            }

            me.offsetHeight             = data.attributes.offsetHeight;
            me.offsetWidth              = data.attributes.offsetWidth;
            me.#pendingInitialSelection = true;
            me.#selectInitialItem()
        } catch (error) {
            if (error !== Neo.isDestroyed && !worker.isDeparture(error, windowId)) {
                console.error('Unable to initialize Gallery selection', error)
            }
        }
    }

    /**
     * @summary Consumes one mount's selection intent using current visible records, preserving key zero.
     * A requested key stays pending until its record arrives; a load finishing without it never substitutes a default.
     */
    #selectInitialItem() {
        let me = this,
            sm = me.selectionModel;

        if (!me.#pendingInitialSelection || !me.mounted) {
            return
        }

        let selection = sm.getSelection(),
            count     = Math.min(me.maxItems, me.store.getCount());
        if (!selection.length && !me.selectOnMount) {
            me.#pendingInitialSelection = false;
            return
        }
        if (count < 1 || (selection.length && !me.store.get(selection[0]))) {
            return
        }

        let index = Math.max(0, Math.min(count - 1, Math.floor(count / me.amountRows))),
            key   = selection.length ? selection[0] : me.getRecordId(me.store.getAt(index));
        me.#pendingInitialSelection = false;
        sm.select(key)
    }

    /**
     * Triggered after the orderByRow config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetOrderByRow(value, oldValue) {
        if (Neo.isBoolean(oldValue)) {
            let me   = this,
                i    = 0,
                len  = Math.min(me.maxItems, me.store.count),
                view = me.getItemsRoot();

            if (me.vnodeInitialized) {
                me.refreshImageReflection();

                me.timeout(50).then(() => {
                    for (; i < len; i++) {
                        view.cn[i].style.transform = me.getItemTransform(i)
                    }

                    me.update();

                    me.timeout(500).then(() => {
                        let sm = me.selectionModel;

                        sm.hasSelection() && me.onSelectionChange(sm.items)
                    })
                })
            }
        }
    }

    /**
     * Triggered after the selectionModel config got changed
     * @param {Neo.selection.Model} value
     * @param {Neo.selection.Model} oldValue
     * @protected
     */
    afterSetSelectionModel(value, oldValue) {
        this.isConstructed && value?.register(this)
    }

    afterSetTranslateX() {this.moveOrigin()}
    afterSetTranslateY() {this.moveOrigin()}
    afterSetTranslateZ() {this.moveOrigin()}

    /**
     * @summary Retires the old window's measurement and selection intent before forwarding the new realm.
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        let me = this;

        me.#mountGeneration++;
        me.#pendingInitialSelection = false;
        super.afterSetWindowId(value, oldValue);

        if (value && oldValue) {
            let from = resourcePath(oldValue) + 'examples/',
                to   = resourcePath(value) + 'examples/';

            if (from !== to) {
                me.getItemsRoot().cn.forEach(item => moveImage(item.cn?.[0]?.cn?.[0], from, to))
            }
        }
    }

    /**
     * @summary Normalizes a store config or class into an owned `Store` instance while preserving borrowed instances.
     * Triggered before the store config gets changed.
     * @param {Neo.data.Store|Object|null} value    Incoming store instance, config, class, or `null`
     * @param {Neo.data.Store|null}        oldValue Previously assigned store instance or `null`
     * @returns {Neo.collection.Base|Neo.data.Store}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        let me    = this,
            built = Neo.typeOf(value) !== 'NeoInstance',
            store = ClassSystemUtil.beforeSetInstance(value, Store);

        if (oldValue && oldValue !== store) {
            oldValue.un({load: me.onStoreLoad, scope: me});

            if (oldValue === me.#ownedStore && !oldValue.isDestroyed) {
                oldValue.destroy()
            }
        }

        if (store !== oldValue) {
            me.#ownedStore = built ? store : null;

            // No `sort` listener: `Store.onCollectionSort` re-fires a sort as a `load`, and `onStoreLoad`
            // rebuilds the items in the new order. A second handler could only ever see the corrected order.
            store?.on({load: me.onStoreLoad, scope: me})
        }

        return store
    }

    /**
     * @returns {Object}
     */
    beforeGetItemTpl() {
        return Neo.clone(this._itemTpl, true)
    }

    /**
     * Triggered before the selectionModel config gets changed.
     * @param {Neo.selection.Model} value
     * @param {Neo.selection.Model} oldValue
     * @protected
     */
    beforeSetSelectionModel(value, oldValue) {
        oldValue?.destroy();

        return ClassSystemUtil.beforeSetInstance(value, GalleryModel, {
            listeners: {
                selectionChange: this.onSelectionChange,
                scope          : this
            }
        })
    }

    /**
     * Override this method to get different item-markups
     * @param {Object} vdomItem
     * @param {Object} record
     * @param {Number} index
     * @returns {Object} vdomItem
     */
    createItem(vdomItem, record, index) {
        let me        = this,
            imageVdom = vdomItem.cn[0].cn[0];

        vdomItem.id = me.getItemVnodeId(me.getRecordId(record));

        imageVdom.src = resourcePath(me.windowId) + 'examples/' + record.image;

        imageVdom.style.height = me.itemHeight + 'px';
        imageVdom.style.width  = me.itemWidth  + 'px';

        return vdomItem
    }

    /**
     * @summary Projects records and refreshes loading feedback after the rendered population changes.
     * @param {Number} [startIndex] the start index for creating items,
     * e.g. increasing maxItems only needs to create the new ones
     * @protected
     */
    createItems(startIndex) {
        let me               = this,
            amountRows       = me.amountRows,
            orderByRow       = me.orderByRow,
            secondLastColumn = amountRows - 1,
            vdom             = me.vdom,
            itemsRoot        = me.getItemsRoot(),
            i                = startIndex || 0,
            len              = Math.min(me.maxItems, me.store.count),
            amountColumns, item, vdomItem;

        if (orderByRow) {
            amountColumns = Math.ceil(me.store.getCount() / amountRows)
        }

        for (; i < len; i++) {
            item      = me.store.getAt(i);
            vdomItem  = me.createItem(me.itemTpl, item, i);

            vdomItem. style = vdomItem.style || {};

            vdomItem.style['transform'] = me.getItemTransform(i);

            if (orderByRow) {
                if (i >= secondLastColumn * amountColumns) {
                    NeoArray.add(vdomItem.cls, 'neo-reflection')
                }
            } else {
                if (i % amountRows === secondLastColumn) {
                    NeoArray.add(vdomItem.cls, 'neo-reflection')
                }
            }

            itemsRoot.cn.push(vdomItem)
        }

        me.syncStoreLoading();
        me.promiseUpdate().then(() => {
            me[itemsMounted] = true
        })
    }

    /**
     * @summary Destroys the owned selection model and store before tearing down the Gallery component.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.selectionModel?.destroy?.();
        me.store?.un({load: me.onStoreLoad, scope: me});
        me.#ownedStore?.destroy();
        me.#ownedStore = null;

        super.destroy(...args)
    }

    /**
     * @summary Removes projected items and restores the empty-view indicator while loading remains pending.
     * @param {Number} [startIndex]
     * @param {Number} [amountItems]
     */
    destroyItems(startIndex, amountItems) {
        let me           = this,
            countItems   = amountItems || me.store.getCount(),
            selectedItem = me.selectionModel.items[0];

        me.getItemsRoot().cn.splice(startIndex || 0, countItems);
        me.syncStoreLoading();
        me.update();

        if (me.selectionModel.hasSelection() && selectedItem > startIndex && selectedItem < startIndex + countItems) {
            me.syncMountedGallery(true)
        }
    }

    /**
     * @summary The dolly translation that brings a cell's centre onto the perspective origin.
     * The centre comes from {@link Neo.component.Gallery#getItemTransform}'s layout, so the selected item rises on
     * its own slot at any gallery height.
     * @param {Number} index The cell's position in the store
     * @returns {Number[]} `[x, y, z]`
     */
    getCameraTransformForCell(index) {
        let me                                  = this,
            {amountRows, itemHeight, itemWidth} = me,
            x                                   = Math.floor(index / amountRows),
            y                                   = index - x * amountRows;

        if (me.orderByRow) {
            let amountColumns = Math.ceil(Math.min(me.maxItems, me.store.getCount()) / amountRows);

            x = index % amountColumns;
            y = Math.floor(index / amountColumns)
        }

        return [
            -x * (itemWidth  + 10),
            -(y * (itemHeight + 10) + 100 + itemHeight / 2),
            0
        ]
    }

    /**
     * @summary How many columns the selection can still move in its row, which may end before the last column.
     * @param {Number} step -1 for left, 1 for right
     * @returns {Number}
     * @protected
     */
    getColumnRoom(step) {
        let me                              = this,
            {amountRows, orderByRow, store} = me,
            count                           = Math.min(me.maxItems, store?.getCount() ?? 0),
            selected                        = me.selectionModel?.items[0],
            index                           = selected == null || !count ? -1 : store.indexOf(store.get(selected)),
            columns                         = Math.ceil(count / amountRows),
            column, roomToEnd;

        if (index < 0 || index >= count || !step) {
            return 0
        }

        column    = orderByRow ? index % columns : Math.floor(index / amountRows);
        roomToEnd = orderByRow
            ? Math.min(columns - 1 - column, count - 1 - index)
            : Math.floor((count - 1 - index) / amountRows);

        return step > 0 ? roomToEnd : column
    }

    /**
     * @summary The on-screen pitch of one column: the camera's tilt reads it, and a drag of it moves one column.
     * @returns {Number}
     * @protected
     */
    getColumnSpacing() {
        let me      = this,
            height  = me.offsetHeight / (me.amountRows + 2),
            spacing = Math.round(height * me.itemWidth / me.itemHeight) + 10;

        return spacing > 10 ? spacing : me.itemWidth + 10
    }

    /**
     * @param {String} vnodeId
     * @returns {Number} itemId
     */
    getItemId(vnodeId) {
        let itemId = vnodeId.split('__')[1];

        if (!this.useInternalId) {
            itemId = this.store.getCanonicalKey(itemId)
        }

        return itemId
    }

    /**
     * @param {Object} record
     * @returns {String|Number}
     */
    getRecordId(record) {
        return this.useInternalId ? this.store.getInternalId(record) : this.store.getKey(record)
    }

    /**
     * Returns the vdom node containing the gallery items
     * @returns {Object} vdom
     */
    getItemsRoot() {
        return this.vdom.cn[0].cn[0].cn[0].cn[0]
    }

    /**
     * @summary Lays item `index` out in its column and row, its horizontal centre on the column's line, so the camera
     * frames a cell by the column offset alone.
     * @param {Number} index The item's position in the store
     * @returns {String} A `translate3d()` value
     */
    getItemTransform(index) {
        let me           = this,
            {amountRows} = me,
            x, y;

        if (me.orderByRow) {
            amountRows = Math.ceil(Math.min(me.maxItems, me.store.getCount()) / amountRows);

            x = index % amountRows;
            y = Math.floor(index / amountRows)
        } else {
            x = Math.floor(index / amountRows);
            y = index % amountRows
        }

        return this.translate3d(
            x * (me.itemWidth  + 10) - me.itemWidth / 2,
            y * (me.itemHeight + 10) + 100,
            0
        )
    }

    /**
     * @param {String} id
     * @returns {String}
     */
    getItemVnodeId(id) {
        return this.id + '__' + id
    }

    /**
     * @summary Moves the scene to `translateX`, `translateY` and `translateZ`, and publishes the depth as
     * `--neo-gallery-depth`, which the selected item's lift reads to keep its raise the same size at any depth.
     * The variable sits on the origin node, which no `style` change of the component replaces, and the items inherit it.
     * While the scene moves, `neo-gallery-moving` on the origin keeps the selected item's lift from animating behind it.
     */
    moveOrigin() {
        let me     = this,
            origin = me.vdom.cn[0],
            {style} = origin;

        style.transform             = me.translate3d(me.translateX, me.translateY, me.translateZ);
        style['--neo-gallery-depth'] = me.translateZ + 'px';

        // While the scene moves, the selected item's lift follows at once: its transition belongs to selection changes
        NeoArray.add(origin.cls, 'neo-gallery-moving');
        clearTimeout(me.moveTimeout);

        me.moveTimeout = setTimeout(() => {
            if (!me.isDestroyed) {
                NeoArray.remove(origin.cls, 'neo-gallery-moving');
                me.update()
            }
        }, 150);

        me.update()
    }

    /**
     * @summary Selects one horizontal neighbor using the same rules as the Gallery arrow keys.
     * @param {Number} step -1 selects left and 1 selects right.
     */
    navigateHorizontal(step) {
        if (!this.disableSelection) {
            this.selectionModel.navigateHorizontal(step)
        }
    }

    /**
     * A contact that stopped a running momentum selects nothing, as a list does not open a row touched to stop it.
     * Only that touch's own click is swallowed, the one that follows its lift within a second. WebKit reports a tap's
     * click with `pointerType: 'mouse'`, so time tells it apart, not the pointer. A cancel or a drag clears the mark,
     * since neither dispatches a click, and a keyboard click (`detail` 0) always selects. A pinch needs no catch: it is
     * no tap, so the browser dispatches no click for it.
     * @param {Object} data The click event data
     */
    onClick(data) {
        let me       = this,
            caughtAt = me.#caughtMomentum;

        me.#caughtMomentum = 0;

        if (caughtAt && data.detail > 0 && Date.now() - caughtAt < catchClickMs) {
            return
        }

        me.fire(data.id === me.id ? 'containerClick' : 'itemClick', data)
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();
        this.selectionModel?.register(this);
    }

    /**
     * @summary A cancelled touch dispatches no click, so a momentum it caught leaves no mark for a later click.
     * @param {Object} data The `touchcancel` event data
     * @protected
     */
    onContactCancel(data) {
        this.#caughtMomentum = 0
    }

    /**
     * @summary A new touch stops a running momentum at once, before it moves far enough to pan. Only `touchstart`
     * marks a contact: the compatibility `mousedown` a touch dispatches after its lift would clear the mark.
     * @param {Object} data The `touchstart` event data
     * @protected
     */
    onContactStart(data) {
        let me = this;

        if (!me.#pinch) {
            me.#pinchContact = false
        }

        me.#caughtMomentum = me.#momentum ? Date.now() : 0;
        me.stopMomentum()
    }

    /**
     * @param {Object} data
     */
    onMouseWheel(data) {
        let me = this;

        if (me.mouseWheelEnabled) {
            me._translateX = me.translateX - (data.deltaX * me.mouseWheelDeltaX); // silent update
            me._translateZ = me.translateZ + (data.deltaY * me.mouseWheelDeltaY); // silent update

            me.moveOrigin();

            me.fire('changeTranslateX', me._translateX);
            me.fire('changeTranslateZ', me._translateZ)
        }
    }

    /**
     * @summary Moves the selection with a horizontal drag: one column per column of travel, and back when the finger
     * reverses. A new contact stops a running momentum.
     * The lift's `end` carries the final position, so its travel counts too; a `cancel` keeps the columns already moved.
     * A second contact makes the pan a pinch, native or, with `pinchZoom`, the Gallery's own: from then on, through its
     * trailing lift, no column moves.
     * @param {Object} data A `pan` phase
     * @protected
     */
    onPan({contacts, deltaX, phase}) {
        let me = this;

        if (me.pinchZoom && (me.#pinchContact || contacts?.length > 1)) {
            return
        }

        if (phase === 'start') {
            me.stopMomentum();
            me.#caughtMomentum = 0; // A drag dispatches no click
            me.#dragColumns    = 0;
            me.#dragPair       = false
        }

        if (contacts?.length > 1) {
            me.#dragPair = true
        }

        if (phase !== 'cancel' && !me.#dragPair) {
            me.#dragColumns += me.scrollColumns(Math.trunc(-deltaX / me.getColumnSpacing()) - me.#dragColumns)
        }
    }

    /**
     * @summary Applies the current pinch's cumulative scale to the Gallery's camera depth, within `pinchZoom`'s
     * `minimumZ` and `maximumZ`. The Gallery owns the pinch, so the page does not zoom, at either limit too.
     * @param {Object} data A pinch phase
     * @protected
     */
    onPinch({gestureId, phase, scale}) {
        let me = this,
            {gain=600, maximumZ=Infinity, minimumZ=-Infinity} = me.pinchZoom,
            depth, pinch;

        if (phase === 'start' && gestureId != null) {
            me.stopMomentum();
            me.#pinch        = {gestureId, depth: me.translateZ};
            me.#pinchContact = true
        }

        pinch = me.#pinch;

        if (!pinch || pinch.gestureId !== gestureId) {
            return
        }

        if ((phase === 'move' || phase === 'end') && Number.isFinite(scale) && scale > 0) {
            depth = Math.max(minimumZ, Math.min(maximumZ, pinch.depth + gain * Math.log(scale)));

            if (Number.isFinite(depth) && depth !== me.translateZ) {
                me.translateZ = depth;
                me.fire('changeTranslateZ', depth)
            }
        }

        if (phase === 'end' || phase === 'cancel') {
            me.#pinch = null
        }
    }

    /**
     * @summary Turns the camera from the current dolly position while the selection still owns its render window.
     * @param {Array} value
     * @returns {Promise<void>}
     */
    async onSelectionChange(value) {
        let me             = this,
            worker         = Neo.currentWorker,
            {id, windowId} = me,
            mount          = me.#mountGeneration,
            selection      = ++me.#selectionGeneration,
            current        = () => !me.isDestroying && !me.isDestroyed && me.windowId === windowId &&
                me.#mountGeneration === mount && me.#selectionGeneration === selection,
            record         = me.store.get(value?.[0] || 0),
            index          = Math.max(0, me.store.indexOf(record)),
            dolly          = id + '__dolly',
            dollyTransform = me.getCameraTransformForCell(index),
            spacing        = me.getColumnSpacing(),
            angle, cameraStyle, matrix3d, timeoutId, transform, translation;

        try {
            await Neo.applyDeltas(windowId, {
                id   : dolly,
                style: {transform: me.translate3d(...dollyTransform)}
            });

            if (!current()) {
                return
            }

            ({transform} = await Neo.main.DomAccess.getComputedStyle({id: dolly, style: 'transform', windowId}))
        } catch (error) {
            if (error !== Neo.isDestroyed && !worker.isDeparture(error, windowId)) {
                throw error
            }

            return
        }

        if (!current() || !transform?.startsWith('matrix')) {
            return
        }

        matrix3d    = transform.startsWith('matrix3d(');
        translation = parseFloat(transform.slice(matrix3d ? 9 : 7, -1).split(',')[matrix3d ? 12 : 4]);
        angle       = Math.min(Math.max((translation - dollyTransform[0]) / (spacing * 3), -1), 1) * 45;

        if (!Number.isFinite(angle)) {
            return
        }

        // A pending selection may lose its render window. Replace the reset only when its new turn can commit.
        me.transitionTimeouts.forEach(item => {
            clearTimeout(item)
        });

        me.transitionTimeouts.splice(0, me.transitionTimeouts.length);

        cameraStyle = me.vdom.cn[0].cn[0].style;

        cameraStyle.transform          = `rotateY(${angle}deg)`;
        cameraStyle.transitionDuration = '330ms';

        me.update();

        timeoutId = setTimeout(() => {
            if (me.isDestroying || me.isDestroyed) {
                return
            }

            NeoArray.remove(me.transitionTimeouts, timeoutId);

            cameraStyle.transform          = 'rotateY(0deg)';
            cameraStyle.transitionDuration = '5000ms';

            me.update()
        }, 330);

        me.transitionTimeouts.push(timeoutId)
    }

    /**
     * @summary Rebuilds every item vdom, then restores the state the rebuild destroys.
     *
     * `data.Store` re-fires a sort as a `load` ({@link Neo.data.Store#onCollectionSort}), so this is the
     * sort path too. It replaces every child of the items root with fresh {@link Neo.component.Gallery#createItem}
     * output built from `itemTpl`, which carries no selection state — while `selection.Model` tracks *ids* and
     * annotates the vdom *nodes* it resolves. The rebuilt nodes are new objects, so `neo-selected` and
     * `aria-selected` go with the old ones while `hasSelection()` still reports a selection, and the camera is
     * left pointing at the selected item's pre-sort cell.
     *
     * The repair is bound here, to the rebuild, rather than to a sort handler: every full rebuild destroys the
     * annotation, not only a sort-driven one.
     *
     * Reordering is NOT done here in the sense Helix means it — the rebuild emits items in the new store order
     * and the differ owns the DOM moves, exactly once. `onSort` used to run a second pass afterwards; it could
     * never observe stale order, so it was removed rather than fixed.
     *
     * @param {Object[]} items
     */
    onStoreLoad(items) {
        let me = this,
            sm = me.selectionModel;

        me.getItemsRoot().cn = []; // silent update
        me.createItems();

        if (sm?.hasSelection()) {
            sm.restoreSelection(true);
            me.onSelectionChange(sm.items)
        }

        me.#selectInitialItem()
    }

    /**
     * @summary Carries a flick on like a list: the distance a decelerating scroll travels at the release velocity
     * becomes columns, each stepped when that scroll would pass its middle. A drag that stops before lifting publishes
     * no swipe, so it moves only as far as the finger went.
     * @param {Object} data The terminal swipe, with `swipe`'s fitted release velocity
     * @protected
     */
    async onSwipe({direction, velocityX}) {
        let me         = this,
            rate       = me.swipeDeceleration,
            distance   = Math.abs(velocityX) * rate / (1 - rate),
            spacing    = me.getColumnSpacing(),
            columns    = Math.round(distance / spacing),
            step       = direction === 'left' ? 1 : -1,
            controller = new AbortController(),
            {signal}   = controller,
            elapsed    = 0,
            at, column;

        if (me.#dragPair || me.#pinchContact || (direction !== 'left' && direction !== 'right') || !(columns > 0)) {
            return
        }

        me.stopMomentum();
        me.#momentum = controller;

        try {
            for (column = 1; column <= columns && !signal.aborted; column++) {
                // A scroll decelerating by `rate` per ms has travelled distance * (1 - rate^t) after t ms
                at = Math.log(Math.max(1 - (column - 0.5) * spacing / distance, 0.05)) / Math.log(rate);

                await me.timeout(Math.max(at - elapsed, 0), {signal});
                elapsed = at;

                if (!me.scrollColumns(step)) break
            }
        } catch (error) {
            // An abort or destroy ends the momentum, any other error propagates
            if (!signal.aborted && error !== Neo.isDestroyed) {
                throw error
            }
        } finally {
            if (me.#momentum === controller) {
                me.#momentum = null
            }
        }
    }

    /**
     *
     */
    refreshImageReflection() {
        let me                       = this,
            {amountRows, orderByRow} = me,
            secondLastColumn         = amountRows - 1,
            view                     = me.getItemsRoot(),
            amountColumns;

        if (orderByRow) {
            amountColumns = Math.ceil(Math.min(me.maxItems, me.store.getCount()) / amountRows)
        }

        view.cn.forEach((item, index) => {
            if (orderByRow) {
                NeoArray[index >= secondLastColumn * amountColumns ? 'add' : 'remove'](item.cls, 'neo-reflection')
            } else {
                NeoArray[index % amountRows === secondLastColumn   ? 'add' : 'remove'](item.cls, 'neo-reflection')
            }
        });

        me.update()
    }

    /**
     * @summary Moves the selection by whole columns and stops at the first and last instead of wrapping.
     * @param {Number} columns Positive moves right
     * @returns {Number} The signed number of columns moved
     * @protected
     */
    scrollColumns(columns) {
        let me    = this,
            step  = Math.sign(columns),
            count = Math.min(Math.abs(columns), me.getColumnRoom(step)),
            i     = 0;

        for (; i < count; i++) {
            me.navigateHorizontal(step)
        }

        return count * step
    }

    /**
     * Stops a running flick momentum.
     * @protected
     */
    stopMomentum() {
        let me = this;

        me.#momentum?.abort();
        me.#momentum = null
    }

    /**
     * @param {Number} x
     * @param {Number} y
     * @param {Number} z
     * @returns {String}
     */
    translate3d(x, y, z) {
        return `translate3d(${x}px, ${y}px, ${z}px)`
    }
}

/**
 * Fires on every move of the mouse wheel, with `mouseWheelEnabled`, also when only the depth changed. Code which writes
 * `translateX` fires nothing. The argument is the value itself, not an object.
 * @event changeTranslateX
 * @param {Number} translateX
 */

/**
 * Fires on every move of the mouse wheel, with `mouseWheelEnabled`, and when a pinch changed the depth, with
 * `pinchZoom`. Code which writes `translateZ` fires nothing. The argument is the value itself, not an object.
 * @event changeTranslateZ
 * @param {Number} translateZ
 */

/**
 * Fires for every click in the gallery, also beside the items, but not for the tap which stopped a coasting swipe.
 * @event itemClick
 * @param {Object}                data           The data of the DOM click event
 * @param {Neo.component.Gallery} data.component
 * @param {Object[]}              data.path      The DOM nodes of the click, from the inside out
 */

/**
 * Fires when a click or an arrow key selects an item, also one which is selected already. Code which selects an item
 * fires only `selectionChange` on the {@link Neo.selection.GalleryModel selection model}.
 * @event select
 * @param {Object}          data
 * @param {Neo.data.Record} data.record
 */

export default Neo.setupClass(Gallery);
