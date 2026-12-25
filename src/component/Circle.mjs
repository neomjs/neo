import ClassSystemUtil           from '../util/ClassSystem.mjs';
import CircleModel               from '../selection/CircleModel.mjs';
import Collection                from '../collection/Base.mjs';
import Component                 from './Base.mjs';
import NeoArray                  from '../util/Array.mjs';
import VDomUtil                  from '../util/VDom.mjs';
import {moveImage, resourcePath} from '../util/windowImage.mjs';

let DragZone;

/**
 * @summary A highly interactive circular component for displaying and arranging items in a radial layout.
 *
 * This component renders a central circle that expands on mouse hover, or toggles with a long press on touch.
 * When expanded, it reveals a series of items arranged in an outer circle. The component is flippable, showing a backside
 * with additional actions. Items within the circle are draggable.
 *
 * This class is a sophisticated example of leveraging the Engine's VDOM manipulation for complex animations
 * and interactions. It demonstrates concepts like dynamic styling, event handling for custom drag-and-drop,
 * and managing a collection of items within a non-standard layout.
 *
 * @class Neo.component.Circle
 * @extends Neo.component.Base
 */
class Circle extends Component {
    static config = {
        /**
         * @member {String} className='Neo.component.Circle'
         * @protected
         */
        className: 'Neo.component.Circle',
        /**
         * @member {String} ntype='circle'
         * @protected
         */
        ntype: 'circle',
        /**
         * Defaults to the current window's resources. An explicit path stays the same across windows.
         * @member {String|null} backsideIconPath_=null
         * @reactive
         */
        backsideIconPath_: null,
        /**
         * @member {String[]} baseCls=['neo-circle-component']
         */
        baseCls: ['neo-circle-component'],
        /**
         * @member {Boolean} circleCenterHasTransitionCls=true
         * @protected
         */
        circleCenterHasTransitionCls: true,
        /**
         * @member {Boolean} collapsed=true
         */
        collapsed: true,
        /**
         * @member {Boolean} draggable_=true
         * @reactive
         */
        draggable_: true,
        /**
         * Additional used keys for the selection model
         * @member {Object} keys={}
         * @reactive
         */
        keys: {},
        /**
         * The radius of the inner circle in px, which the outer circle and the items follow
         * @member {Number} innerRadius_=100
         * @reactive
         */
        innerRadius_: 100,
        /**
         * @member {Boolean} isFlipped=false
         */
        isFlipped: false,
        /**
         * Defaults to the current window's resources. An explicit path stays the same across windows.
         * @member {String|null} itemImagePath_=null
         * @reactive
         */
        itemImagePath_: null,
        /**
         * The width and height of an item in px, whose image is 20 px larger while the mouse is over it
         * @member {Number} itemSize_=60
         * @reactive
         */
        itemSize_: 60,
        /**
         * The number of places on the ring, so the circle shows at most this many items of its store
         * @member {Number} maxItems_=12
         * @reactive
         */
        maxItems_: 12,
        /**
         * The amount in px which the outerRadius is bigger than the innerRadius
         * @member {Number} outerRadiusDelta_=10
         * @reactive
         */
        outerRadiusDelta_: 10,
        /**
         * The tilt of the circle around its horizontal axis in degrees, where 180 shows the back upside down
         * @member {Number} rotateX_=0
         * @reactive
         */
        rotateX_: 0,
        /**
         * The turn of the circle around its vertical axis in degrees, where 180 shows the back
         * @member {Number} rotateY_=0
         * @reactive
         */
        rotateY_: 0,
        /**
         * The clockwise turn of the circle in degrees, while the images of the items stay upright
         * @member {Number} rotateZ_=0
         * @reactive
         */
        rotateZ_: 0,
        /**
         * @member {Number} rotationIndex_=0
         * @reactive
         */
        rotationIndex_: 0,
        /**
         * @member {Neo.selection.Model|null} selectionModel_=null
         * @reactive
         */
        selectionModel_: null,
        /**
         * @member {Neo.collection.Base|null} store_=null
         * @reactive
         */
        store_: null,
        /**
         * @member {String} title_='Circle 1'
         * @reactive
         */
        title_: 'Circle 1',
        /**
         * The url for the store to load the data
         * @member {String} url_='../resources/examples/data/circles/group1.json'
         * @reactive
         */
        url_: '../../resources/examples/data/circles/group1.json',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tabIndex: -1, cn: [
            {cls: ['neo-circle-center'], style: {}, cn: [
                {cls: ['neo-circle-front'], cn: [
                    {cls: ['neo-circle'], style: {}, cn: [
                        {cls: ['neo-count-items']},
                        {cls: ['neo-circle-name']}
                    ]},
                    {cls: ['neo-outer-circle'], style: {}}
                ]},
                {cls: ['neo-circle-back'], cn: []}
            ]}
        ]}
    }

    /**
     * Cancels proxy setup if the item gesture ends before the zone is ready.
     * @member {AbortController|null} dragStartAbortController=null
     * @protected
     */
    dragStartAbortController = null;

    /** @member {Number|null} #itemDragGestureId The active item gesture ID from DragDrop. */
    #itemDragGestureId = null

    /** @member {Object|null} #rotationGesture The angle and item index before the admitted pair started. */
    #rotationGesture = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        Neo.main.DomEvents.registerPreventDefaultTargets({
            name    : 'contextmenu',
            cls     : ['neo-circle', 'neo-circle-back'],
            windowId: me.windowId
        });

        me.addDomListeners([{
            pointerenter: me.onHoverEnter,
            pointerleave: me.onHoverLeave,
            scope       : me
        }, {
            contextmenu: me.onContextMenu,
            delegate   : 'neo-circle-back',
            scope      : me
        }, {
            click   : me.onBacksideIconClick,
            delegate: 'neo-backside-icon',
            scope   : me
        }, {
            mouseenter: me.expandItem,
            mouseleave: me.collapseItem,
            delegate  : 'neo-circle-item',
            scope     : me
        }, {
            contextmenu: me.onContextMenu,
            delegate   : 'neo-circle',
            scope      : me,
            wheel      : {
                bubble : false,
                fn     : me.onMouseWheel,
                local  : true,
                passive: false
            }
        }, {
            'press:start': me.onGesturePress,
            delegate     : 'neo-circle',
            scope        : me
        }, {
            'rotate:start' : me.onGestureRotate,
            'rotate:move'  : me.onGestureRotate,
            'rotate:end'   : me.onGestureRotate,
            'rotate:cancel': me.onGestureRotate,
            scope          : me
        }]);

        me.store = Neo.create(Collection, {
            keyProperty: 'id'
        });

        // silent updates
        me.createBacksideItems(true);
        me.updateInnerCircle(true);
        me.updateOuterCircle(true);
        me.updateTitle(true);

        me.update()
    }

    /**
     * @summary Restores the last committed angle if the Circle detaches during a rotation.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        let me = this;

        super.afterSetMounted(value, oldValue);

        if (!value && me.#rotationGesture) {
            me.onGestureRotate({gestureId: me.#rotationGesture.gestureId, phase: 'cancel'})
        }
    }

    /**
     * @summary Moves only the window-relative sources already painted on the circle.
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        if (value && oldValue) {
            let me   = this,
                from = resourcePath(oldValue),
                to   = resourcePath(value);

            if (from === to) return;

            if (me._backsideIconPath == null) {
                me.getBackEl().cn.forEach(image => moveImage(image, from + 'images/circle/', to + 'images/circle/'))
            }
            if (me._itemImagePath == null) {
                me.getFrontEl().cn.slice(2).forEach(item => moveImage(item.cn[0], from + 'examples/', to + 'examples/'))
            }
        }
    }

    /**
     * Triggered after the draggable config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDraggable(value, oldValue) {
        let me           = this,
            domListeners = [];

        value && import('../draggable/DragZone.mjs').then(module => {
            DragZone = module.default;

            if (!me.isDestroying && !me.isDestroyed && me.draggable && !me.dragListenersAdded) {
                domListeners.push(
                    {'drag:end'  : me.onDragEnd,   scope: me, delegate: 'neo-circle-item'},
                    {'drag:start': me.onDragStart, scope: me, delegate: 'neo-circle-item'}
                );

                me.addDomListeners(domListeners);
                me.dragListenersAdded = true
            }
        })
    }

    /**
     * Triggered after the innerRadius config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetInnerRadius(value, oldValue) {
        if (oldValue) {
            let me = this;

            me.updateItemPositions(true);
            me.updateInnerCircle(true);
            me.updateOuterCircle(false)
        }
    }

    /**
     * Triggered after the maxItems config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMaxItems(value, oldValue) {
        if (oldValue && this.vnodeInitialized) {
            let me      = this,
                frontEl = me.getFrontEl();

            if (value < oldValue) {
                if (me.collapsed) {
                    frontEl.cn.splice(value + 2);
                } else {
                    me.updateItemOpacity(0, true, value);

                    me.timeout(300).then(() => {
                        frontEl.cn.splice(value + 2);
                        me.update()
                    })
                }

                me.updateItemPositions(true);
                me.update()
            } else {
                me.createItems(oldValue, true);
                me.updateItemPositions(true);

                me.promiseUpdate().then(() => {
                    if (!me.collapsed) {
                        me.updateItemOpacity(1, true, oldValue);
                        me.update()
                    }
                })
            }
        }
    }

    /**
     * Triggered after the itemSize config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetItemSize(value, oldValue) {
        let me = this;

        if (oldValue && me.vnodeInitialized) {
            !me.collapsed && me.updateOuterCircle(true);
            me.updateItemPositions()
        }
    }

    /**
     * Triggered after the rotateX config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetRotateX(value, oldValue) {
        // rotateX_ defaults to 0 — a truthy oldValue guard would skip every transition
        // away from 0, so the guard follows afterSetRotateZ instead.
        let me = this;

        if (oldValue !== undefined && me.vnodeInitialized && !me.isDestroying) {
            me.rotate()
        }
    }

    /**
     * Triggered after the rotateY config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetRotateY(value, oldValue) {
        // Same falsy-0 trap as afterSetRotateX.
        let me = this;

        if (oldValue !== undefined && me.vnodeInitialized && !me.isDestroying) {
            me.rotate()
        }
    }

    /**
     * Triggered after the rotateZ config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetRotateZ(value, oldValue) {
        if (oldValue !== undefined && this.vnodeInitialized && !this.isDestroying) {
            this.rotate()
        }
    }

    /**
     * Triggered after the rotationIndex config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetRotationIndex(value, oldValue) {
        if (Neo.isNumber(oldValue)) {
            console.log('afterSetRotationIndex', value)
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
     * Triggered after the title config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTitle(value, oldValue) {
        // title_ starts as '' — a truthy oldValue guard would skip the first real title
        // set, so any defined previous value triggers the update.
        oldValue !== undefined && this.updateTitle()
    }

    /**
     * @summary Uses the owning window's icons unless the app supplied a path.
     * @param {String|null} value Configured source, or null for the window default
     * @returns {String}
     * @protected
     */
    beforeGetBacksideIconPath(value) {
        return value ?? resourcePath(this.windowId) + 'images/circle/'
    }

    /**
     * @summary Resolves the portrait directory for both existing and newly loaded records.
     * @param {String|null} value Configured source, or null for the window default
     * @returns {String}
     * @protected
     */
    beforeGetItemImagePath(value) {
        return value ?? resourcePath(this.windowId) + 'examples/'
    }

    /**
     * Triggered before the selectionModel config gets changed.
     * @param {Neo.selection.Model} value
     * @param {Neo.selection.Model} oldValue
     * @protected
     */
    beforeSetSelectionModel(value, oldValue) {
        oldValue && oldValue.destroy();

        return ClassSystemUtil.beforeSetInstance(value, CircleModel)
    }

    /**
     * @returns {Object[]}
     */
    calculateItemPositions() {
        let me         = this,
            angle      = 360 / me.maxItems,
            circlePos  = [],
            {itemSize} = me,
            radius     = me.innerRadius + itemSize / 2 + 4,
            i          = 0,
            len        = me.maxItems,
            nr;

        for (; i < len; i++) {
            nr = (angle * i + 180) * Math.PI / 180;

            circlePos.push({
                left: -Math.round(radius * Math.sin(nr)) - itemSize / 2,
                top :  Math.round(radius * Math.cos(nr)) - itemSize / 2
            })
        }

        return circlePos
    }

    /**
     * @summary Collapses the ring and removes the portraits from rendering and hit testing.
     */
    collapse() {
        let me = this;

        if (!me.collapsed) {
            me.collapsed = true;
            me.updateOuterCircle(true);
            me.updateItemOpacity(0, false);
        }
    }

    /**
     * @param {Object} data
     */
    collapseItem(data) {
        let me    = this,
            item  = me.getItemEl(data.path[0].id),
            style = item.cn[0].style;

        delete style.marginLeft;
        delete style.marginTop;
        delete style.zIndex;

        style.height = me.itemSize + 'px';
        style.width  = me.itemSize + 'px';

        me.update()
    }

    /**
     * @param {Boolean} silent=false
     */
    createBacksideItems(silent=false) {
        let me         = this,
            backEl     = me.getBackEl(),
            itemCls    = ['neo-flip', 'neo-pencil', 'neo-trash'],
            itemFile   = ['flip.png', 'pencil.png', 'trash.png'],
            countItems = 3,
            i          = 0;

        backEl.cn.push(
            {cls: ['neo-count-items']},
            {cls: ['neo-circle-name']}
        );

        for (; i < countItems; i++) {
            backEl.cn.push({
                tag: 'img',
                cls: ['neo-backside-icon', itemCls[i]],
                src: me.backsideIconPath + itemFile[i]
            })
        }

        !silent && me.update()
    }

    /**
     * @param {Number} startIndex=0
     * @param {Boolean} silent=false
     */
    createItems(startIndex=0, silent=false) {
        let me            = this,
            frontEl       = me.getFrontEl(),
            itemCls       = ['neo-circle-item'],
            itemPositions = me.calculateItemPositions(),
            {itemSize}    = me,
            countItems    = Math.min(me.store.getCount(), me.maxItems),
            i             = startIndex;

        me.draggable && itemCls.push('neo-draggable');

        for (; i < countItems; i++) {
            frontEl.cn.push({
                id      : me.getItemId(i),
                cls     : [...itemCls],
                tabIndex: -1,
                style   : {
                    height: itemSize              + 'px',
                    left  : itemPositions[i].left + 'px',
                    top   : itemPositions[i].top  + 'px',
                    width : itemSize              + 'px'
                },
                cn: [{
                    tag  : 'img',
                    cls  : ['neo-circle-item-image'],
                    src  : me.itemImagePath + me.store.getAt(i).image,
                    style: {
                        height: itemSize + 'px',
                        width : itemSize + 'px'
                    }
                }]
            })
        }

        !silent && me.update()
    }

    /**
     * @summary Destroys the owned selection model before tearing down the Circle component.
     * @param {...*} args
     */
    destroy(...args) {
        this.selectionModel?.destroy?.();
        super.destroy(...args)
    }

    /**
     * @param {Object} data
     */
    expand(data) {
        let me = this;

        if (me.collapsed) {
            me.collapsed = false;
            me.updateOuterCircle(true);
            me.updateItemOpacity(1, false)
        }
    }

    /**
     * @param {Object} data
     */
    expandItem(data) {
        let me   = this,
            item = me.getItemEl(data.path[0].id);

        item.cn[0].style = {
            height    : (me.itemSize + 20) + 'px',
            marginLeft: -10 + 'px',
            marginTop : -10 + 'px',
            width     : (me.itemSize + 20) + 'px',
            zIndex    : 40
        };

        me.update()
    }

    flipCircle() {
        let me = this;

        NeoArray[me.isFlipped ? 'remove': 'add'](me.vdom.cn[0].cls, 'neo-flipped');

        me.isFlipped = !me.isFlipped;
        me.update()
    }

    /**
     *
     */
    getBackEl() {
        return this.vdom.cn[0].cn[1]
    }

    /**
     *
     */
    getFrontEl() {
        return this.vdom.cn[0].cn[0]
    }

    /**
     *
     */
    getInnerCircle() {
        return this.vdom.cn[0].cn[0].cn[0]
    }

    /**
     * @param {String} itemId
     * @returns {Object}
     */
    getItemEl(itemId) {
        return VDomUtil.find(this.getFrontEl(), itemId)?.vdom
    }

    /**
     * @param {Number} index
     * @returns {String}
     */
    getItemId(index) {
        let {store} = this;

        return this.id + '__' + store.getAt(index)[store.keyProperty]
    }

    /**
     * @param {String} vnodeId
     * @returns {String|Number} itemId
     */
    getItemRecordId(vnodeId) {
        let itemId   = vnodeId.split('__').pop(),
            model    = this.store.model,
            keyField = model?.getField(model.keyProperty);

        if (keyField?.type.toLowerCase() === 'number') {
            itemId = parseInt(itemId)
        }

        return itemId
    }

    /**
     *
     */
    getOuterCircle() {
        return this.vdom.cn[0].cn[0].cn[1]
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

        await me.timeout(100);

        me.updateTitle();
        me.createItems()
    }

    /**
     * @param {Object} data
     */
    onBacksideIconClick(data) {
        let me  = this,
            cls = data.path[0].cls;

             if (cls.includes('neo-flip'))   {me.flipCircle()}
        else if (cls.includes('neo-pencil')) {console.log('edit circle')}
        else if (cls.includes('neo-trash'))  {console.log('delete circle')}
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.selectionModel?.register(me);
        me.loadData()
    }

    /**
     * @param {Object} data
     */
    onContextMenu(data) {
        this.flipCircle()
    }

    /**
     * @summary Finishes the item gesture and lets the zone remove its drag proxy.
     * @param {Object} data
     */
    onDragEnd(data) {
        let me = this;

        if (!me.dragStartAbortController || (data.gestureId != null && data.gestureId !== me.#itemDragGestureId)) return;

        me.resetDragStart();
        me.dragZone?.dragEnd(data)
    }

    /**
     * @summary Starts an item drag using the VDOM of the delegated item and the gesture's abort signal.
     * @param {Object} data
     */
    onDragStart(data) {
        let me = this,
            dragElement;

        if (me.#rotationGesture) {
            me.cancelItemDrag(data.gestureId);
            return
        }

        dragElement = me.getItemEl(data.currentTarget);

        if (!dragElement) return;

        if (!me.dragZone) {
            me.dragZone = Neo.create({
                module         : DragZone,
                appName        : me.appName,
                bodyCursorStyle: 'move !important',
                dragElement,
                owner          : me,
                useProxyWrapper: false,
                windowId       : me.windowId,
                ...me.dragZoneConfig
            });

            me.dragZone.on('dragCancel', me.resetDragStart, me)
        }

        me.dragStartAbortController?.abort();
        me.dragStartAbortController = new AbortController();
        me.#itemDragGestureId       = data.gestureId ?? null;
        me.dragZone.dragElement     = dragElement;
        me.dragZone.dragStart(data, me.dragStartAbortController.signal)
    }

    /**
     * @summary Applies the same angle bounds and item index to wheel and touch input.
     * @param {Number} angle
     * @protected
     */
    applyInputRotation(angle) {
        let me         = this,
            {maxItems} = me,
            itemAngle,
            maxAngle,
            rotateZ;

        if (maxItems <= 0) return;

        itemAngle = 360 / maxItems;
        maxAngle  = Math.max(0, (me.store.getCount() - maxItems) * itemAngle);
        rotateZ   = Math.max(0, Math.min(maxAngle, angle));

        me.set({rotationIndex: Math.floor(rotateZ / itemAngle), rotateZ})
    }

    /**
     * @summary Toggles the presentation on a long press of the disc. Touch has no hover, so this is its gesture;
     * a tap leaves the presentation alone, so a stray touch never flips it.
     * @param {Object} data Gesture data from the owning Main window.
     * @protected
     */
    onGesturePress(data) {
        if (data.pointerType !== 'mouse') {
            this.collapsed ? this.expand() : this.collapse()
        }
    }

    /**
     * @summary Applies cumulative rotation from the admitted pair and rolls back on cancellation.
     * @param {Object} data Gesture data from the owning Main window.
     */
    onGestureRotate({gestureId, phase, rotation}) {
        let me      = this,
            gesture = me.#rotationGesture;

        if (phase === 'start') {
            if (gesture) return;

            me.#rotationGesture = {gestureId, angle: me.rotateZ, index: me.rotationIndex};
            me.cancelItemDrag(me.#itemDragGestureId, me.dragStartAbortController);
            return
        }

        if (!gesture || gesture.gestureId !== gestureId) return;

        if (phase === 'end' || phase === 'cancel') me.#rotationGesture = null;

        if (phase === 'cancel') {
            me.set({rotationIndex: gesture.index, rotateZ: gesture.angle})
        } else if (Number.isFinite(rotation)) {
            me.applyInputRotation(gesture.angle + rotation)
        }
    }

    /**
     * @summary Expands Circle when a mouse pointer enters its surface.
     * @param {Object} data
     * @protected
     */
    onHoverEnter(data) {
        if (data.pointerType === 'mouse') {
            this.expand()
        }
    }

    /**
     * @summary Collapses Circle when a mouse pointer leaves its surface.
     * @param {Object} data
     * @protected
     */
    onHoverLeave(data) {
        if (data.pointerType === 'mouse') {
            this.collapse()
        }
    }

    /**
     * @summary Keeps the normal local wheel action available outside an admitted pair.
     * @param {Object} data
     */
    onMouseWheel({deltaY}) {
        if (!this.#rotationGesture) {
            this.applyInputRotation(this.rotateZ + (Math.abs(deltaY) > 1 ? deltaY : 0))
        }
    }

    /**
     * @summary Cancels the matching DragDrop gesture and aborts pending proxy setup before rotating.
     * @param {Number|null} gestureId The DragDrop gesture ID, independent of the rotation ID.
     * @param {AbortController|null} [controller] Present when Circle already accepted the item drag.
     * @protected
     */
    cancelItemDrag(gestureId, controller) {
        let me         = this,
            {windowId} = me,
            finish     = () => {
                if (controller && me.dragStartAbortController === controller && !me.isDestroying && !me.isDestroyed) {
                    me.dragZone?.onDragCancel({gestureId, windowId})
                }
            };

        controller?.abort();

        if (gestureId == null) {
            finish();
            return
        }

        Neo.main.addon.DragDrop.cancelDrag({gestureId, windowId}).then(cancelled => {
            if (!cancelled) finish()
        }, error => {
            finish();

            if (error !== Neo.isDestroyed && error?.name !== 'PortDisconnectedError') {
                console.error('Circle: item drag cancellation failed', error)
            }
        })
    }

    /**
     * @summary Stops proxy setup when the item gesture is released or cancelled.
     * @protected
     */
    resetDragStart() {
        let me = this;

        me.dragStartAbortController?.abort();
        me.dragStartAbortController = null;
        me.#itemDragGestureId       = null
    }

    /**
     *
     */
    rotate() {
        let me             = this,
            circleCenterEl = me.vdom.cn[0],
            paint          = () => {
                if (me.isDestroying || me.isDestroyed) return;

                me.updateItemAngle(true);
                circleCenterEl.style.transform = `rotateX(${me.rotateX}deg) rotateY(${me.rotateY}deg) rotateZ(${me.rotateZ}deg)`;
                me.update()
            };

        if (me.circleCenterHasTransitionCls) {
            NeoArray.add(circleCenterEl.cls, 'no-transition');

            me.circleCenterHasTransitionCls = false;

            me.promiseUpdate().then(paint, error => {
                if (error !== Neo.isDestroyed) console.error('Circle: rotation update failed', error)
            })
        } else {
            paint()
        }
    }

    /**
     * @param {Boolean} silent=false
     */
    updateInnerCircle(silent=false) {
        let me            = this,
            innerCircle   = me.getInnerCircle(),
            {innerRadius} = me,
            innerSize     = innerRadius * 2;

        Object.assign(innerCircle.style, {
            height: innerSize + 'px',
            left  : '-' + innerRadius + 'px',
            top   : '-' + innerRadius + 'px',
            width : innerSize + 'px'
        });

        !silent && me.update()
    }

    /**
     * @param {Boolean} silent=false
     */
    updateItemAngle(silent=false) {
        let me      = this,
            frontEl = me.getFrontEl(),
            i       = 2,
            len     = frontEl.cn.length;

        for (; i < len; i++) {
            frontEl.cn[i].style.transform = 'rotateZ(' + (-me.rotateZ) + 'deg)'
        }

        !silent && me.update()
    }

    /**
     * @param {Number} value
     * @param {Boolean} silent=false
     * @param {Number} startIndex=0
     */
    updateItemOpacity(value, silent=false, startIndex=0) {
        let me      = this,
            i       = startIndex + 2,
            frontEl = me.getFrontEl(),
            len     = frontEl.cn.length;

        for (; i < len; i++) {
            frontEl.cn[i].style.opacity = value;
        }

        !silent && me.update()
    }

    /**
     * @param {Boolean} silent=false
     */
    updateItemPositions(silent=false) {
        let me            = this,
            frontEl       = me.getFrontEl(),
            itemPositions = me.calculateItemPositions(),
            {itemSize}    = me,
            i             = 2,
            len           = Math.min(frontEl.cn.length, itemPositions.length + 2);

        for (; i < len; i++) {
            Object.assign(frontEl.cn[i].style, {
                height: itemSize                + 'px',
                left  : itemPositions[i-2].left + 'px',
                top   : itemPositions[i-2].top  + 'px',
                width : itemSize                + 'px'
            });

            Object.assign(frontEl.cn[i].cn[0].style, {
                height: itemSize + 'px',
                width : itemSize + 'px'
            })
        }

        !silent && me.update()
    }

    /**
     * @summary Updates the visible ring and portrait presentation together.
     * @param {Boolean} silent=false
     */
    updateOuterCircle(silent=false) {
        let me           = this,
            {itemSize}   = me,
            outerCircle  = me.getOuterCircle(),
            outerRadius  = me.innerRadius + me.outerRadiusDelta,
            outerSize    = me.collapsed ? outerRadius * 2 : (outerRadius + itemSize) * 2,
            opts;

        if (me.collapsed) {
            opts = {
                height: outerSize + 'px',
                left  : '-' + outerRadius + 'px',
                top   : '-' + outerRadius + 'px',
                width : outerSize + 'px'
            }
        } else {
            opts = {
                height: outerSize + 'px',
                left  : '-' + (outerRadius + itemSize) + 'px',
                top   : '-' + (outerRadius + itemSize) + 'px',
                width : outerSize + 'px'
            }
        }

        NeoArray[me.collapsed ? 'add' : 'remove'](me.getFrontEl().cls, 'neo-circle-collapsed');
        Object.assign(outerCircle.style, opts);

        !silent && me.update()
    }

    /**
     * @param {Boolean} silent=false
     */
    updateTitle(silent=false) {
        let me          = this,
            innerCircle = me.getInnerCircle();

        innerCircle.cn[0].text = me.store?.getCount() || 0;
        innerCircle.cn[1].text = me.title;

        !silent && me.update()
    }
}

/**
 * Fires when an item gets selected, by a key or by code. It needs a `selectionModel`.
 * @event select
 * @param {Object}   data
 * @param {Array}    data.records   The new items, or their DOM ids again when the keys are numbers
 * @param {String[]} data.selection The DOM ids of all selected items
 */

export default Neo.setupClass(Circle);
