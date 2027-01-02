import ClassSystemUtil           from '../util/ClassSystem.mjs';
import Component                 from './Base.mjs';
import HelixModel                from '../selection/HelixModel.mjs';
import Matrix                    from '../util/Matrix.mjs';
import NeoArray                  from '../util/Array.mjs';
import Store                     from '../data/Store.mjs';
import StoreLoading              from '../mixin/StoreLoading.mjs';
import {moveImage, resourcePath} from '../util/windowImage.mjs';

const itemsMounted = Symbol.for('itemsMounted');
const lockWheel    = Symbol.for('lockWheel'); // we can not use itemsMounted, since it is connected to onSort()

/**
 * @summary Displays selectable image records on a helix with automatic Store loading feedback.
 * @class Neo.component.Helix
 * @extends Neo.component.Base
 * @mixes Neo.mixin.StoreLoading
 */
class Helix extends Component {
    /** @member {Object|null} #gestureFrame The outstanding frame request in the owning window. */
    #gestureFrame = null
    /** @member {Object} #gestureMotion Pending and ended motion before the next frame. */
    #gestureMotion = {
        rotation: {active: null, ended: 0},
        depth   : {active: null, ended: 0}
    }
    /** @summary The store built by this view and released on replacement or teardown. */
    #ownedStore = null

    static config = {
        /**
         * @member {String} className='Neo.component.Helix'
         * @protected
         */
        className: 'Neo.component.Helix',
        /**
         * @member {String} ntype='helix'
         * @protected
         */
        ntype: 'helix',
        /**
         * @member {Neo.core.Base[]} mixins=[StoreLoading]
         * @protected
         */
        mixins: [StoreLoading],
        /**
         * The background color of the helix container
         * @member {String} backgroundColor_='#000000'
         * @reactive
         */
        backgroundColor_: '#000000',
        /**
         * The background image of the helix container
         * @member {String} backgroundImage_=''
         * @reactive
         */
        backgroundImage_: '',
        /**
         * @member {String[]} baseCls=['neo-helix']
         */
        baseCls: ['neo-helix'],
        /**
         * The ids of expanded items will get stored here
         * @member {Array} clonedItems=[]
         * @protected
         */
        clonedItems: [],
        /**
         * The vertical delta between each helix item (increasing this value will create a spiral)
         * @member {Number} deltaY_=1.5
         * @reactive
         */
        deltaY_: 1.5,
        /**
         * Multiselections will reduce the opacity and set this flag to true
         * @member {Boolean} dimmed_=false
         * @reactive
         */
        dimmed_: false,
        /**
         * Multiselections will reduce the opacity and set this flag to true
         * @member {Number} dimmedMaxOpacity_=0.3
         * @reactive
         */
        dimmedMaxOpacity_: 0.3,
        /**
         * Multiselections will reduce the opacity and set this flag to true
         * @member {Number} dimmedMinOpacity_=0.2
         * @reactive
         */
        dimmedMinOpacity_: 0.2,
        /**
         * False will prevent items from getting selected.
         * @member {Boolean} disableSelection=false
         */
        disableSelection : false,
        /**
         * Flip images by 180° for a not mirrored inner view
         * @member {Boolean} flipped_=false
         * @reactive
         */
        flipped_: false,
        /**
         * True to rotate the helix when using keynav, so that the selected items stays in front
         * @member {Boolean} followSelection_=false
         * @reactive
         */
        followSelection_: false,
        /**
         * Optional inclusive ranges for semantic gesture input, using `[min, max]` per axis.
         * @member {Object|null} gestureBounds=null
         */
        gestureBounds: null,
        /**
         * The record field containing the image data.
         * Nested fields are supported (e.g. author.image)
         * @member {String} imageField='image'
         */
        imageField: 'image',
        /**
         * The path to the images folder
         * Defaults to the owning window's resources when no custom source is set.
         * @member {String|null} imageSource_=null
         * @reactive
         */
        imageSource_: null,
        /**
         * Amount of items per row (circle) -> 360° / 10 = 36
         * @member {Number} itemAngle_=8
         * @reactive
         */
        itemAngle_: 8,
        /**
         * @member {Object} itemTpl_
         * @reactive
         */
        itemTpl_:
        {cls: ['surface', 'neo-helix-item'], style: {}, tabIndex: '-1', cn: [
            {tag: 'img', cls: ['contact-item']}
        ]},
        /**
         * The unique record field containing the id.
         * @member {String} keyProperty='id'
         */
        keyProperty: 'id',
        /**
         * Additional used keys for the selection model
         * @member {Object} keys
         */
        keys: {
            'Enter': 'onKeyDownEnter',
            'Space': 'onKeyDownSpace'
        },
        /**
         * We store one instance of the matrix here to avoid creating new ones on each refresh operation
         * @member {Neo.util.Matrix|null} matrix=null
         * @protected
         */
        matrix: null,
        /**
         * The max amount of store items to show
         * @member {Number} maxItems_=300
         * @reactive
         */
        maxItems_: 300,
        /**
         * The max opacity for items inside the foreground
         * @member {Number} maxOpacity_=0.8
         * @reactive
         */
        maxOpacity_: 0.8,
        /**
         * The max opacity for items inside the background
         * @member {Number} minOpacity_=0.3
         * @reactive
         */
        minOpacity_: 0.3,
        /**
         * The zooming factor which replaces the default wheelDelta.
         * @member {Number} mouseWheelDeltaX=5
         */
        mouseWheelDeltaX: 5,
        /**
         * The zooming factor which replaces the default wheelDelta.
         * @member {Number} mouseWheelDeltaY=50
         */
        mouseWheelDeltaY: 50,
        /**
         * Specifies whether the mouse wheel should change the translateZ value for zooming
         * @member {Boolean} mouseWheelEnabled_=true
         * @reactive
         */
        mouseWheelEnabled_: true,
        /**
         * The DOM element offsetHeight of the top level div.
         * Gets fetched on resize.
         * @member {Number|null} offsetHeight=null
         * @protected
         */
        offsetHeight: null,
        /**
         * The DOM element offsetWidth of the top level div.
         * Gets fetched on resize.
         * @member {Number|null} offsetWidth=null
         * @protected
         */
        offsetWidth: null,
        /**
         * The perspective of the Helix view in px
         * @member {Number} perspective_=800
         * @reactive
         */
        perspective_: 800,
        /**
         * The radius of the Helix in px
         * @member {Number} radius_=1500
         * @reactive
         */
        radius_: 1500,
        /**
         * The rotationAngle of the Helix in degrees
         * @member {Number} rotationAngle_=780
         * @reactive
         */
        rotationAngle_: 780,
        /**
         * We store one instance of the rotation matrix here to avoid creating new ones on each refresh operation
         * @member {Neo.util.Matrix|null} rotationMatrix=null
         * @protected
         */
        rotationMatrix: null,
        /**
         * True displays the first & last name record fields below an expanded item
         * @member {Boolean} showCloneInfo=true
         */
        showCloneInfo: true,
        /**
         * The name of the CSS rule for selected items
         * @member {String} selectedItemCls='neo-selected'
         */
        selectedItemCls: 'neo-selected',
        /**
         * uses the selection.HelixModel by default
         * @member {Neo.selection.HelixModel|null} selectionModel_=null
         * @reactive
         */
        selectionModel_: null,
        /**
         * The store instance or class containing the data for the helix items.
         * Stores built by this helix are destroyed on replacement or teardown. Supplied instances stay alive.
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null, // todo: use a store once collections are integrated
        /**
         * The setTimeout() ids for calls which can get cancelled
         * @member {Array} transitionTimeouts=[]
         * @protected
         */
        transitionTimeouts: [],
        /**
         * The translateX gets included into each helix item
         * @member {Number} translateX_=400
         * @reactive
         */
        translateX_: 400,
        /**
         * The translateX value gets included into each helix item
         * @member {Number} translateY_=-350
         * @reactive
         */
        translateY_: -350,
        /**
         * The translateX value gets included into each helix item
         * @member {Number} translateZ_=-5000
         * @reactive
         */
        translateZ_: -5000,
        /**
         * The url for the store to load the data
         * @member {String} url_='../resources/examples/data/ai_contacts.json'
         * @reactive
         */
        url_: '../../resources/examples/data/ai_contacts.json',
        /**
         * @member {Boolean} useInternalId=true
         */
        useInternalId: true,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {style: {}, tabIndex: '-1', cn: [
            {cls: ['container'], style: {}, cn: [
                {cls: ['group'], cn: [], style: {
                    opacity: 1, transform: 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 461, 452.5, -100700, 1)'}
                }
            ]}
        ]}
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me    = this,
            pan   = {bubble: false, fn: me.onGesturePan, local: true},
            pinch = {bubble: false, fn: me.onGesturePinch, local: true};

        me[itemsMounted] = false;
        me[lockWheel]    = true;

        me.addDomListeners({
            click         : me.onClick,
            'pan:start'   : {...pan},
            'pan:move'    : {...pan},
            'pan:end'     : {...pan},
            'pan:cancel'  : {...pan},
            'pinch:start' : {...pinch},
            'pinch:move'  : {...pinch},
            'pinch:end'   : {...pinch},
            'pinch:cancel': {...pinch},
            resize        : me.onResize,
            scope         : me,
            wheel         : {
                bubble : false,
                fn     : me.onMouseWheel,
                local  : true,
                passive: false
            }
        })
    }

    /**
     * @param {Boolean} mounted
     * @protected
     */
    async addResizeObserver(mounted) {
        let {id, windowId} = this,
            ResizeObserver = await Neo.currentWorker.getAddon('ResizeObserver', windowId);

        ResizeObserver[mounted ? 'register' : 'unregister']({id, windowId})
    }

    /**
     * Triggered after the followSelection config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetFollowSelection(value, oldValue) {
        let {cls} = this;

        NeoArray[value ? 'add' : 'remove'](cls, 'neo-follow-selection');
        this.cls = cls
    }

    /**
     * Triggered after the flipped config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetFlipped(value, oldValue) {
        this.applyItemTransitions(this.refresh, 1000)
    }

    /**
     * Triggered after the imageSource config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetImageSource(value, oldValue) {
        let me = this;

        if (me.vnodeInitialized && me.store) {
            me.getItemsRoot().cn = [];
            me.createItems()
        }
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
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (!value) me.resetGestureMotion();

        if (oldValue !== undefined) {
            me.addResizeObserver(value)
        }

        if (value && me.selectionModel?.hasSelection()) {
            if (me[itemsMounted]) {
                me.applyItemTransitions(me.moveToSelectedItem, 1000, me.selectionModel.items[0])
            } else {
                me.on('itemsMounted', () => {
                    me.applyItemTransitions(me.moveToSelectedItem, 1000, me.selectionModel.items[0])
                }, me, {once: true})
            }
        }
    }

    /**
     * Triggered after the perspective config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetPerspective(value, oldValue) {
        let me = this;

        if (me.mounted) {
            Neo.applyDeltas(me.windowId, {
                id   : me.vdom.id,
                style: {
                    perspective: value + 'px'
                }
            });

            me.updateCloneTranslate()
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

    /**
     * Triggered after the url config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetUrl(value, oldValue) {
        let me = this;

        if (me.vnodeInitialized) {
            me.destroyItems();
            me.loadData()
        }
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        let me = this;

        super.afterSetWindowId(value, oldValue);
        me.resetGestureMotion();

        if (value && oldValue && me._imageSource == null) {
            let from = resourcePath(oldValue) + 'examples/',
                to   = resourcePath(value) + 'examples/';

            if (from !== to) {
                me.getItemsRoot().cn.forEach(item => moveImage(item.cn?.[0], from, to))
            }
        }
    }

    /**
     * @param callback
     * @param animationTime
     * @param callbackParam
     * @protected
     */
    applyItemTransitions(callback, animationTime, callbackParam) {
        let me   = this,
            {id} = me,
            cls  = 'neo-transition-' + animationTime,
            timeoutId;

        me.transitionTimeouts.forEach(item => {
            clearTimeout(item)
        });

        me.transitionTimeouts.splice(0, me.transitionTimeouts.length);

        if (me.mounted) {
            Neo.applyDeltas(me.windowId, {
                id,
                cls: {
                    add   : [cls],
                    remove: []
                }
            }).then(() => {
                // Awaited, not fire-and-forget. A transition can only START once the transform is
                // applied, and the callback's work is unbounded — so a timer started here measures
                // from the wrong event. Anchoring the window to the callback's completion means the
                // class outlives the transform by construction rather than by winning a race: before
                // the per-move layout heal was batched, the transform landed at 6780ms and the class
                // was removed 13ms later, so the animation never ran.
                return Promise.resolve(callback.apply(me, [callbackParam]))
            }).then(() => {
                timeoutId = setTimeout(() => {
                    NeoArray.remove(me.transitionTimeouts, timeoutId);

                    Neo.applyDeltas(me.windowId, {
                        id,
                        cls: {
                            add   : [],
                            remove: [cls]
                        }
                    })
                }, animationTime + 200);

                me.transitionTimeouts.push(timeoutId)
            })
        }
    }

    /**
     * @summary Keeps an explicit image source fixed and resolves the default per window.
     * @param {String|null} value Configured source, or null for the window default
     * @returns {String}
     * @protected
     */
    beforeGetImageSource(value) {
        return value ?? resourcePath(this.windowId) + 'examples/'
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

        return ClassSystemUtil.beforeSetInstance(value, HelixModel, {
            listeners: {
                selectionChange: this.onSelectionChange,
                scope          : this
            }
        })
    }

    /**
     * @summary Normalizes a store config or class into an owned `Store` instance while preserving borrowed instances.
     * Triggered before the store config gets changed.
     * @param {Neo.data.Store|Object|null} value    Incoming store instance, config, class, or `null`
     * @param {Neo.data.Store|null}        oldValue Previously assigned store instance or `null`
     * @returns {Neo.data.Store|null}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        let me    = this,
            built = Neo.typeOf(value) !== 'NeoInstance',
            store = ClassSystemUtil.beforeSetInstance(value, Store);

        if (oldValue && oldValue !== store) {
            oldValue.un({load: me.onStoreLoad, sort: me.onSort, scope: me});

            if (oldValue === me.#ownedStore && !oldValue.isDestroyed) {
                oldValue.destroy()
            }
        }

        if (store !== oldValue) {
            me.#ownedStore = built ? store : null;
            store?.on({load: me.onStoreLoad, sort: me.onSort, scope: me})
        }

        return store
    }

    /**
     * Calculate an opacity gradient based on the item rotation angle
     * @param {Object} item
     * @returns {Number}
     */
    calculateOpacity(item) {
        let me                       = this,
            {maxOpacity, minOpacity} = me,
            deltaOpacity             = maxOpacity - minOpacity,
            angle, opacity, opacityFactor;

        if (deltaOpacity === 0) {
            opacity = maxOpacity;
        } else {
            angle = item.rotationAngle % 360;

            while (angle < 0) {
                angle += 360
            }

            while (angle > 180) {
                angle = 360 - angle
            }

            // non-linear distribution, since the angle does not match delta translateZ
            opacityFactor = 1 - Math.sin(angle * Math.PI / 360);

            opacity = minOpacity + deltaOpacity * opacityFactor
        }

        return opacity
    }

    /**
     * Override this method to get different item-markups
     * @param {Object} vdomItem
     * @param {Object} record
     * @param {Number} index
     * @returns {Object} vdomItem
     */
    createItem(vdomItem, record, index) {
        let me = this;

        vdomItem.id = me.getItemVnodeId(me.getRecordId(record));

        vdomItem.cn[0].id  = me.getItemVnodeId(me.getRecordId(record)) + '_img';
        vdomItem.cn[0].src = me.imageSource + Neo.ns(me.imageField, false, record);

        return vdomItem
    }

    /**
     * @summary Projects records after mounting and refreshes loading feedback for the rendered population.
     * @param {Number} [startIndex] the start index for creating items,
     * e.g. increasing maxItems only needs to create the new ones
     * @protected
     */
    createItems(startIndex) {
        let me                                                                                           = this,
            {deltaY, itemAngle, matrix, radius, rotationAngle, translateX, translateY, translateZ, vdom} = me,
            group                                                                                        = me.getItemsRoot(),
            i                                                                                            = startIndex || 0,
            len                                                                                          = Math.min(me.maxItems, me.store.count),
            angle, item, matrixItems, transformStyle, vdomItem, c, s, x, y, z;

        if (!me.mounted) {
            me.syncStoreLoading();
            me.on('mounted', () => {
                me.timeout(100).then(() => {
                    me.createItems(startIndex)
                })
            }, me, {once: true})
        } else {
            for (; i < len; i++) {
                item = me.store.getAt(i);

                angle = -rotationAngle + i * itemAngle;

                s = Math.sin(angle * Math.PI / 180);
                c = Math.cos(angle * Math.PI / 180);

                x = radius * s - 300 + translateX;
                y = -400 + angle * deltaY + translateY;
                z = 99800 + radius * c + translateZ;

                matrixItems = [
                    [c, 0, -s, 0],
                    [0, 1,  0, 0],
                    [s, 0,  c, 0],
                    [x, y,  z, 1]
                ];

                if (!matrix) {
                    me.matrix = matrix = Neo.create(Matrix, {
                        items: matrixItems
                    })
                } else {
                    matrix.items = matrixItems
                }

                transformStyle = matrix.getTransformStyle();

                vdomItem = me.createItem(me.itemTpl, item, i);

                item.rotationAngle  = angle;
                item.transformStyle = transformStyle;

                vdomItem. style = vdomItem.style || {};

                vdomItem.style.opacity   = me.calculateOpacity(item);
                vdomItem.style.transform = transformStyle;

                group.cn.push(vdomItem)
            }

            me[lockWheel] = true;

            me.syncStoreLoading();
            me.promiseUpdate().then(() => {
                me[itemsMounted] = true;
                me.fire('itemsMounted');

                me.timeout(200).then(() => {
                    me[lockWheel] = false
                })
            })
        }
    }

    /**
     * @summary Destroys the owned selection model and store before tearing down the Helix component.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.selectionModel?.destroy?.();
        me.store?.un({load: me.onStoreLoad, sort: me.onSort, scope: me});
        me.#ownedStore?.destroy();
        me.#ownedStore = null;

        super.destroy(...args)
    }

    /**
     * @protected
     */
    destroyClones() {
        let me           = this,
            {store}      = me,
            deltas       = [],
            removeDeltas = [],
            id, record;

        if (me.clonedItems.length > 0) {
            me.clonedItems.forEach(item => {
                id     = me.getItemId(item.id);
                record = store.get(id);

                if (record) {
                    record.expanded = false;

                    deltas.push({
                        id   : item.id,
                        style: {
                            opacity  : record.opacity,
                            transform: record.transformStyle
                        }
                    })
                }

                removeDeltas.push({
                    id    : item.id,
                    action: 'removeNode'
                })
            });

            me.clonedItems = [];

            Neo.applyDeltas(me.windowId, deltas).then(data => {
                me.timeout(650).then(() => {
                    Neo.applyDeltas(me.windowId, removeDeltas)
                })
            })
        }
    }

    /**
     * @summary Removes projected items and restores the empty-view indicator while loading remains pending.
     * @param {Number} [startIndex]
     * @param {Number} [amountItems]
     */
    destroyItems(startIndex, amountItems) {
        let me = this;

        me.getItemsRoot().cn.splice(startIndex || 0, amountItems || me.store.getCount());
        me.syncStoreLoading();
        me.update()
    }

    /**
     * @summary Clones and mounts an expanded Helix item into the items root, then animates it into the foreground.
     * @param {String} itemId
     */
    expandItem(itemId) {
        let me               = this,
            {appName, store} = me,
            record           = store.get(itemId),
            index, isExpanded, group, itemVdom;

        index      = store.indexOf(record);
        isExpanded = !!record.expanded;
        group      = me.getItemsRoot();
        itemVdom   = Neo.clone(group.cn[index], true);

        me.destroyClones();

        if (isExpanded !== true) {
            record.expanded = true;

            itemVdom.id = itemVdom.id + '__clone';
            itemVdom.style.transform = record.transformStyle;
            NeoArray.add(itemVdom.cls, 'neo-transition-600');
            delete itemVdom.tabIndex;

            itemVdom.cn[0].id = itemVdom.cn[0].id + '__clone';

            if (me.showCloneInfo) {
                itemVdom.cn.push({
                    id  : me.getItemVnodeId(me.getRecordId(record)) + '__clone-info',
                    cls : ['contact-name'],
                    text: record.firstname + ' ' + record.lastname
                })
            }

            me.createVnodeTree({
                appName,
                autoMount  : true,
                parentId   : group.id,
                parentIndex: store.getCount(),
                vdom       : itemVdom,
                windowId   : me.windowId
            }).then(data => {
                if (!data || me.isDestroyed) {
                    return
                }

                me.clonedItems.push(itemVdom);

                me.timeout(50).then(() => {
                    if (!me.isDestroyed) {
                        Neo.applyDeltas(me.windowId, {
                            id   : itemVdom.id,
                            style: {
                                opacity  : 1,
                                transform: me.getCloneTransform()
                            }
                        })
                    }
                })
            })
        }
    }

    /**
     * @returns {String}
     */
    getCloneTransform() {
        let me         = this,
            translateX = (me.offsetWidth  - 1350) / 3,
            translateY = (me.offsetHeight - 1320) / 3,
            translateZ = 100700 + me.perspective / 1.5;

        return `matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,${translateX},${translateY},${translateZ},1`
    }

    /**
     * @param {Object} record
     * @returns {String|Number}
     */
    getRecordId(record) {
        return this.useInternalId ? this.store.getInternalId(record) : this.store.getKey(record)
    }

    /**
     * @param {String} vnodeId
     * @returns {Number}
     */
    getItemId(vnodeId) {
        let itemId = vnodeId.split('__')[1];

        if (!this.useInternalId) {
            itemId = this.store.getCanonicalKey(itemId)
        }

        return itemId
    }

    /**
     * Returns the vdom node containing the helix items
     * @returns {Object} vdom
     */
    getItemsRoot() {
        return this.vdom.cn[0].cn[0]
    }

    /**
     * @param {Number|String} id
     * @returns {String}
     */
    getItemVnodeId(id) {
        return this.id + '__' + id
    }

    /**
     *
     */
    async loadData() {
        let me = this,
            data;

        data = await me.trap(Neo.Xhr.promiseJson({
            insideNeo: true,
            url      : me.url
        }));

        me.store.items = data.json.data;
        me.createItems()
    }

    /**
     * @param {String} itemId
     */
    moveToSelectedItem(itemId) {
        let me     = this,
            record = me.store.get(itemId);

        me.rotationAngle = record.rotationAngle + me.rotationAngle
    }

    /**
     * @param {Object} data
     */
    onClick(data) {
        this.fire(data.id === this.id ? 'containerClick' : 'itemClick', data)
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();
        this.selectionModel?.register(this)
    }

    /**
     * @param {Object} data
     */
    onKeyDownEnter(data) {
        let item = this.selectionModel.items[0];
        item && this.expandItem(item)
    }

    /**
     * @param {Object} data
     */
    onKeyDownSpace(data) {
        this.applyItemTransitions(this.moveToSelectedItem, 1000, this.selectionModel.items[0] || 0)
    }

    /**
     * @param {Object} data
     */
    onMouseWheel(data) {
        let me = this;

        if (me.mouseWheelEnabled && !me[lockWheel]) {
            me._rotationAngle = me.rotationAngle + (data.deltaX * me.mouseWheelDeltaX); // silent update
            me._translateZ    = me.translateZ    + (data.deltaY * me.mouseWheelDeltaY); // silent update

            me.refresh();

            me.fire('changeRotation',   me._rotationAngle);
            me.fire('changeTranslateZ', me._translateZ)
        }
    }

    /**
     * @param {Object} data
     * @protected
     */
    async onResize(data) {
        let me                     = this,
            {appName, clonedItems} = me,
            id;

        me.offsetHeight = data.rect.height;
        me.offsetWidth  = data.rect.width;

        if (clonedItems.length > 0) {
            id = clonedItems[0].id;

            await Neo.applyDeltas(me.windowId, {
                id,
                cls  : {remove: ['neo-transition-600']},
                style: {transform: me.getCloneTransform()}
            });

            await me.timeout(10);

            await Neo.applyDeltas(me.windowId, {id, cls: {add: ['neo-transition-600']}})
        }
    }

    /**
     * @param {String[]} value
     * @param {String[]} oldValue
     */
    onSelectionChange(value, oldValue) {
        let me = this;

        if (me.followSelection && value?.[0]) {
            me.applyItemTransitions(me.moveToSelectedItem, 100, value[0])
        }
    }

    /**
     * @protected
     */
    onSort() {
        let me = this;

        if (me[itemsMounted] === true) {
            me.applyItemTransitions(me.sortItems, 1000)
        }
    }

    /**
     * @summary Rebuilds every item vdom, then restores the selection annotation the rebuild destroys.
     *
     * `createItems` rebuilds each item from `itemTpl`, which carries no selection state, while
     * `selection.Model` tracks *ids* and annotates the vdom *nodes* it resolved earlier. Those nodes are
     * discarded here, so without the restore `hasSelection()` keeps reporting a selection that nothing
     * renders, and `aria-selected` is dropped with it.
     *
     * Only the annotation is restored. Unlike {@link Neo.component.Gallery#onStoreLoad}, the post-sort
     * visual pass is already owned by {@link Neo.component.Helix#onSort} → {@link Neo.component.Helix#sortItems}.
     *
     * @param {Array} items
     */
    onStoreLoad(items) {
        let me = this,
            sm = me.selectionModel;

        me.getItemsRoot().cn = []; // silent update
        me.createItems();

        sm?.hasSelection() && sm.restoreSelection(true)
    }

    /**
     * @summary Converts accepted horizontal travel into rotation at Helix's existing touch gain.
     * A pinch in progress holds the rotation, so two fingers zoom without turning the Helix.
     * @param {Object} data A pan phase.
     * @protected
     */
    onGesturePan(data) {
        this.recordGestureMotion(this.#gestureMotion.rotation, data, () =>
            this.#gestureMotion.depth.active ? 0 : data.stepX * 1.5 * this.mouseWheelDeltaX)
    }

    /**
     * @summary Converts the change in cumulative pinch scale into a depth step that grows or shrinks the Helix's
     * apparent size by the same ratio: the step closes that share of the camera's remaining distance. That distance
     * never counts as less than the perspective, so a pinch keeps a steady pace into and through the Helix.
     * @param {Object} data A pinch phase.
     * @protected
     */
    onGesturePinch(data) {
        this.recordGestureMotion(this.#gestureMotion.depth, data, gesture => {
            let {scale} = data;

            if (!Number.isFinite(scale) || scale <= 0) return 0;

            let distance = Math.max(this.perspective - (this.translateZ + gesture.pending), this.perspective),
                delta    = distance * (1 - gesture.scale / scale);

            gesture.scale = scale;
            return delta
        })
    }

    /**
     * @summary Tracks the accepted motion of one recognizer and retains pending motion on a normal release.
     * Cancel drops the current gesture's unpainted motion. Completed gestures keep their pending final steps.
     * @param {Object} motion The axis being updated.
     * @param {Object} data A semantic gesture phase.
     * @param {Function} getStep Reads the step for the active gesture.
     * @protected
     */
    recordGestureMotion(motion, {gestureId, phase}, getStep) {
        if (phase === 'start' && gestureId != null && this.mouseWheelEnabled && !this[lockWheel]) {
            motion.active = {id: gestureId, pending: 0, scale: 1}
        }

        let {active} = motion;
        if (!active || active.id !== gestureId) return;

        if (phase === 'cancel' || !this.mouseWheelEnabled || this[lockWheel]) {
            motion.active = null;
            return
        }

        let delta = getStep(active);
        if (delta && Number.isFinite(delta)) {
            active.pending += delta;
            this.scheduleGestureFrame()
        }

        if (phase === 'end') {
            motion.ended += active.pending;
            motion.active = null
        }
    }

    /**
     * @summary Coalesces pan and pinch into one App-side update on an actual owning-window animation frame.
     * @returns {Promise<void>}
     * @protected
     */
    async scheduleGestureFrame() {
        if (!this.mounted || this.#gestureFrame) return;

        let {windowId} = this,
            frame      = this.#gestureFrame = {windowId};

        try {
            await Neo.Main.nextAnimationFrame({windowId});

            if (this.#gestureFrame !== frame || !this.mounted || this.isDestroying || this.isDestroyed) return;
            this.#gestureFrame = null;

            let takeDelta = motion => {
                let {active, ended} = motion,
                    delta           = ended + (active?.pending ?? 0);

                if (active) active.pending = 0;
                motion.ended = 0;
                return delta
            };

            let {depth, rotation} = this.#gestureMotion,
                rotationDelta     = takeDelta(rotation),
                depthDelta        = takeDelta(depth);

            if (this.mouseWheelEnabled && !this[lockWheel]) {
                await this.applyGestureMotion(rotationDelta, depthDelta)
            }
        } catch (error) {
            if (this.#gestureFrame === frame) this.resetGestureMotion();

            if (!this.isDestroyed && error !== Neo.isDestroyed && !Neo.currentWorker.isDeparture(error, windowId)) {
                console.error('Unable to apply Helix gesture motion', error)
            }
        }
    }

    /**
     * @summary Applies both axes in one refresh and reflects the resulting values to the controls.
     * @param {Number} rotationDelta
     * @param {Number} depthDelta
     * @returns {Promise<*>|undefined}
     * @protected
     */
    applyGestureMotion(rotationDelta, depthDelta) {
        let next = (key, delta) => {
                let value = this[key] + delta;

                if (!delta || !Number.isFinite(value)) return this[key];

                let [min, max] = this.gestureBounds?.[key] ?? [];
                return Number.isFinite(min) && Number.isFinite(max) && min <= max
                    ? Math.max(min, Math.min(max, value))
                    : value
            },
            rotation        = next('rotationAngle', rotationDelta),
            depth           = next('translateZ', depthDelta),
            rotationChanged = rotation !== this.rotationAngle,
            depthChanged    = depth !== this.translateZ;

        if (rotationChanged || depthChanged) {
            this._rotationAngle = rotation;
            this._translateZ    = depth;

            let rendered = this.refresh();

            if (rotationChanged) this.fire('changeRotation', rotation);
            if (depthChanged) this.fire('changeTranslateZ', depth);
            return rendered
        }
    }

    /**
     * @summary Discards motion and any outstanding frame from a retired render mounting.
     * @protected
     */
    resetGestureMotion() {
        this.#gestureFrame = null;

        for (const motion of Object.values(this.#gestureMotion)) {
            motion.active = null;
            motion.ended  = 0
        }
    }

    /**
     * @protected
     */
    refresh() {
        let me                                                                                                              = this,
            deltas                                                                                                          = [],
            {deltaY, flipped, itemAngle, matrix, radius, rotationAngle, rotationMatrix, translateX, translateY, translateZ} = me,
            index                                                                                                           = 0,
            len                                                                                                             = Math.min(me.maxItems, me.store.getCount()),
            angle, item, opacity, rotateY, transformStyle, c, s, x, y, z;

        if (flipped) {
            rotateY = Matrix.rotateY(180 * Math.PI / 180);

            if (!rotationMatrix) {
                me.rotationMatrix = rotationMatrix = Neo.create(Matrix, {
                    items: rotateY
                })
            } else {
                rotationMatrix.items = rotateY
            }
        }

        for (; index < len; index++) {
            item = me.store.getAt(index);

            angle = -rotationAngle + index * itemAngle;

            s = Math.sin(angle * Math.PI / 180);
            c = Math.cos(angle * Math.PI / 180);

            x =  -300 + radius * s      + translateX;
            y =  -400 + angle  * deltaY + translateY;
            z = 99800 + radius * c      + translateZ;

            matrix.items = [
                [c, 0, -s, 0],
                [0, 1,  0, 0],
                [s, 0,  c, 0],
                [x, y,  z, 1]
            ];

            if (flipped) {
                matrix = rotationMatrix.x(matrix)
            }

            transformStyle = matrix.getTransformStyle();

            Object.assign(item, {
                rotationAngle: angle,
                transformStyle
            });

            opacity = me.calculateOpacity(item);
            item.opacity = opacity;

            Object.assign(item, {
                opacity,
                rotationAngle: angle,
                transformStyle
            });

            deltas.push({
                id   : me.getItemVnodeId(me.getRecordId(item)),
                style: {
                    opacity,
                    transform: transformStyle
                }
            })
        }

        // Returned so callers can anchor work to the transform actually being applied. `sortItems`
        // relies on this to hold the transition window open past the transform rather than past a
        // wall-clock timer started before it.
        return Neo.applyDeltas(me.windowId, deltas)
    }

    /**
     * @protected
     */
    refreshIfMounted() {
        this.mounted && this.refresh()
    }

    /**
     * @summary Applies the post-sort transforms. Reordering is NOT done here.
     *
     * `data.Store` re-fires a sort as a `load` (`Store.onCollectionSort`), and this component binds
     * both events — so a single sort already drives {@link #onStoreLoad}, which rebuilds the item
     * vdom in the new order and lets the differ reorder the DOM. This method used to hand-write one
     * `moveNode` delta per item on top of that, giving every sort two independent reorder passes over
     * the same nodes: ~1176 moves where 590 suffice, on 590 items. Node reordering is the expensive
     * operation in this component; the transform updates below are not.
     *
     * The manual pass was also the reason the vdom and the real DOM diverged across a sort — it moved
     * nodes through `Neo.applyDeltas`, which the differ never sees.
     *
     * @returns {Promise<*>} Resolves once the transform deltas have been applied — the caller uses this
     * to anchor the transition window to the transform, not to a wall-clock guess.
     */
    sortItems() {
        return this.refresh()
    }

    /**
     * @protected
     */
    updateCloneTranslate() {
        let me          = this,
            afterDeltas = [],
            deltas      = [],
            timeoutId, transform;

        if (me.clonedItems.length > 0) {
            transform = me.getCloneTransform(true);

            me.transitionTimeouts.forEach(item => {
                clearTimeout(item)
            });

            me.clonedItems.forEach(item => {
                deltas.push({
                    id : item.id,
                    cls: {
                        add   : [],
                        remove: ['neo-transition-600']
                    },
                    style: {
                        transform: transform
                    }
                });

                afterDeltas.push({
                    id : item.id,
                    cls: {
                        add   : ['neo-transition-600'],
                        remove: []
                    }
                });
            });

            Neo.applyDeltas(me.windowId, deltas).then(() => {
                timeoutId = setTimeout(() => {
                    NeoArray.remove(me.transitionTimeouts, timeoutId);
                    Neo.applyDeltas(me.windowId, afterDeltas)
                }, 200);

                me.transitionTimeouts.push(timeoutId)
            })
        }
    }
}

const cfg = {enumerable: false, value: Helix.prototype.refreshIfMounted};

Object.defineProperties(Helix.prototype, {
    afterSetDeltaY       : cfg,
    afterSetItemAngle    : cfg,
    afterSetMaxOpacity   : cfg,
    afterSetMinOpacity   : cfg,
    afterSetRadius       : cfg,
    afterSetRotationAngle: cfg,
    afterSetTranslateX   : cfg,
    afterSetTranslateY   : cfg,
    afterSetTranslateZ   : cfg
});

/**
 * Fires on every move of the mouse wheel, with `mouseWheelEnabled`, even when the angle stays, and when a gesture
 * turned the helix. Code which writes `rotationAngle` fires nothing. The argument is the angle itself, not an object.
 * @event changeRotation
 * @param {Number} rotationAngle
 */

/**
 * Fires on every move of the mouse wheel, with `mouseWheelEnabled`, even when the depth stays, and when a gesture moved
 * the helix in depth. Code which writes `translateZ` fires nothing. The argument is the value itself, not an object.
 * @event changeTranslateZ
 * @param {Number} translateZ
 */

/**
 * Fires for every click in the helix, also beside the items.
 * @event itemClick
 * @param {Object}              data           The data of the DOM click event
 * @param {Neo.component.Helix} data.component
 * @param {Object[]}            data.path      The DOM nodes of the click, from the inside out
 */

/**
 * Fires after the items got rendered. It fires again each time they get rebuilt, for example after a store load or
 * sort, and can fire before there is any item. Carries no data.
 * @event itemsMounted
 */

/**
 * Fires when a click or an arrow key selects an item, also one which is selected already. Code which selects an item
 * fires only `selectionChange` on the {@link Neo.selection.HelixModel selection model}.
 * @event select
 * @param {Object}          data
 * @param {Neo.data.Record} data.record
 */

export default Neo.setupClass(Helix);
