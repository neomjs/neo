import Base               from '../core/Base.mjs';
import Component          from '../component/Base.mjs';
import DragProxyComponent from './DragProxyComponent.mjs';
import DragProxyContainer from './DragProxyContainer.mjs';
import NeoArray           from '../util/Array.mjs';
import Observable         from '../core/Observable.mjs';
import VDomUtil           from '../util/VDom.mjs';
import {isThemeClass}     from '../util/Theme.mjs';

/**
 * @summary Runs the drag of an element, with a proxy of it under the pointer.
 *
 * {@link Neo.component.Splitter}, {@link Neo.component.Circle} and {@link Neo.dialog.Base} create one. The owner calls
 * {@link #dragStart} and {@link #dragEnd} from its `drag:start` and `drag:end` listeners, and the element needs the
 * class `neo-draggable`. It runs in the App worker and uses the `DragDrop` main thread addon, which is on by default.
 * `useProxy: false` shows no proxy.
 * @class Neo.draggable.DragZone
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 */
class DragZone extends Base {
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.draggable.DragZone'
         * @protected
         */
        className: 'Neo.draggable.DragZone',
        /**
         * @member {String} ntype='dragzone'
         * @protected
         */
        ntype: 'dragzone',
        /**
         * Adds this.dragProxyCls => 'neo-dragproxy' to the top level dragProxyEl node
         * @member {Boolean} addDragProxyCls=true
         */
        addDragProxyCls: true,
        /**
         * Allow the drag proxy to move outside of the boundaryContainerId.
         * @member {Boolean} allowOverdrag=false
         */
        allowOverdrag: false,
        /**
         * drag:move will by default only fire in case moveInMainThread === false.
         * In case you want to move the dragProxy inside main but still get the event,
         * set this config to true.
         * @member {Boolean} alwaysFireDragMove=false
         */
        alwaysFireDragMove: false,
        /**
         * The name of the App this instance belongs to
         * @member {String|null} appName_=null
         * @reactive
         */
        appName_: null,
        /**
         * Optionally set a fixed cursor style to the document.body during drag operations
         * @member {String|null} bodyCursorStyle=null
         */
        bodyCursorStyle: null,
        /**
         * Limit the zone in which you can drag an element.
         * You can pass a node id, or an array of 2 node ids, in case you need an intersection.
         * Example for 2 ids: grid.header.Toolbar => boundaryContainerId: [id, me.parent.id]
         * @member {String|String[]|null} boundaryContainerId=null
         */
        boundaryContainerId: null,
        /**
         * Stores the DOMRect matching this.boundaryContainerId. Lives for one gesture: dragStart() sets it, dragEnd()
         * clears it, so a zone that gates its moves on it waits for its own gesture's boundary.
         * @member {DOMRect|null} boundaryContainerRect=null
         * @protected
         */
        boundaryContainerRect: null,
        /**
         * Store data which you want to pass to drop related events here
         * @member {Object|null} data=null
         */
        data: null,
        /**
         * The vdom (tree) of the element you want to drag
         * @member {Object|null} dragElement=null
         */
        dragElement: null,
        /**
         * A copy of the drag element as the drag proxy first showed it, kept for the gesture: a sort zone
         * hides the element in place once its proxy exists, and a later proxy (a cross-window target's)
         * must still show what the drag showed.
         * @member {Object|null} dragElementSnapshot=null
         * @protected
         */
        dragElementSnapshot: null,
        /**
         * The bounding client rect of the dragElement
         * Will get set inside dragStart()
         * @member {Object|null} dragElementRect=null
         */
        dragElementRect: null,
        /**
         * @member {Neo.component.Base|null} dragPlaceholder=null
         * @protected
         */
        dragPlaceholder: null,
        /**
         * @member {Neo.component.Base|null} dragProxy=null
         * @protected
         */
        dragProxy: null,
        /**
         * @member {Object|null} dragProxyConfig_=null
         * @reactive
         */
        dragProxyConfig_: null,
        /**
         * @member {String} dragProxyCls='neo-dragproxy'
         */
        dragProxyCls: 'neo-dragproxy',
        /**
         * You can either pass an array of (dom) ids or cls rules or both
         * @example
         * dropZoneIdentifier: {
         *     ids: ['foo','bar']
         * }
         * @example
         * dropZoneIdentifier: {
         *     cls: ['my-class-1','my-class-2']
         * }
         * @example
         * dropZoneIdentifier: {
         *     cls: ['my-class-1','my-class-2'],
         *     ids: ['foo','bar']
         * }
         * @member {Object|null} dropZoneIdentifier=null
         */
        dropZoneIdentifier: null,
        /**
         * Where the 0,0 of a fixed proxy lies in client coordinates, as Main read it for the running drag. Not 0,0 while
         * iOS Safari has the page pinch-zoomed.
         * @member {{x: Number, y: Number}|null} fixedOrigin=null
         * @protected
         */
        fixedOrigin: null,
        /**
         * @member {Boolean} moveHorizontal=true
         */
        moveHorizontal: true,
        /**
         * @member {Boolean} moveInMainThread=true
         */
        moveInMainThread: true,
        /**
         * @member {Boolean} moveVertical=true
         */
        moveVertical: true,
        /**
         * @member {Number} offsetX=0
         */
        offsetX: 0,
        /**
         * @member {Number} offsetY=0
         */
        offsetY: 0,
        /**
         * @member {Neo.component.Base|null} owner=null
         */
        owner: null,
        /**
         * @member {String} proxyParentId_='document.body'
         * @reactive
         */
        proxyParentId_: 'document.body',
        /**
         * @member {String|null} scrollContainerId=null
         */
        scrollContainerId: null,
        /**
         * How far inside the scroll container's left and right edges, in px, a drag scrolls it. `0` disables
         * horizontal edge auto-scroll.
         * @member {Number} scrollEdgeGapLeft=250
         */
        scrollEdgeGapLeft: 250,
        /**
         * How far inside the scroll container's top and bottom edges, in px, a drag scrolls it. `0` disables
         * vertical edge auto-scroll.
         * @member {Number} scrollEdgeGapTop=250
         */
        scrollEdgeGapTop: 250,
        /**
         * @member {Number} scrollFactorLeft=1
         */
        scrollFactorLeft: 1,
        /**
         * @member {Number} scrollFactorTop=1
         */
        scrollFactorTop: 1,
        /**
         * Optional main-thread sibling-resize descriptor consumed by `Neo.main.addon.DragDrop`.
         * The App Worker receives only the terminal resolved size.
         * @member {Object|null} resizeConfig=null
         * @protected
         */
        resizeConfig: null,
        /**
         * True creates a drag proxy for the gesture. False keeps the gesture lifecycle without a
         * cloned embodiment; an optional resizeConfig can then keep pointer frames main-thread-only.
         * @member {Boolean} useProxy=true
         */
        useProxy: true,
        /**
         * True creates a position:absolute wrapper div which contains the cloned element
         * @member {Boolean} useProxyWrapper=true
         */
        useProxyWrapper: true,
        /**
         * @member {Number|null} windowId_=null
         * @reactive
         */
        windowId_: null
    }

    /**
     * Chains the zone's drag starts and ends, so they run one at a time in the order they arrive
     * @member {Promise<void>} dragQueue
     * @protected
     */
    dragQueue = Promise.resolve()

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        if (!Neo.main.addon.DragDrop) {
            console.error('You can not use Neo.draggable.DragZone without adding Neo.main.addon.DragDrop to the main thread addons', me.id)
        } else {
            // Eager registration: the main-thread addon resolves the owning zone synchronously
            // inside onDragStart, so the first drag:start of a boot already carries a zone id.
            // Best-effort: a zone whose drag element is only assigned later re-registers on its
            // first setConfigs handshake. Fire-and-forget — never block construction on the RPC.
            me.registerZone()
        }
    }

    /**
     * @summary Tears down any active drag visuals, drops main-thread zone registration, and destroys the zone.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.dragProxy && me.clearDragVisuals();

        // Drop the eager registration so a stale root id can never resolve to a dead zone —
        // a stale id is worse than a zoneless one: it silently misattributes a later gesture
        // to a destroyed zone. The key MUST come from the same expression as registration
        // (wrapping zones override getDragElementRoot, e.g. tree/DragZone), so both call
        // sites share getRegistrationRootId() — the pair is the invariant.
        // optional-chained: bare harnesses may stub the addon without the registry API
        if (Neo.main.addon.DragDrop) {
            Neo.main.addon.DragDrop.unregisterZone?.({
                appName          : me.appName,
                windowId         : me.windowId,
                dragElementRootId: me.getRegistrationRootId(),
                dragZoneId       : me.id
            })
        }

        super.destroy(...args)
    }

    /**
     * The registration key of this zone's drag element root — the SINGLE expression shared by
     * register (construct) and unregister (destroy). Resolved via getDragElementRoot() (which
     * wrapping zones override — tree/DragZone unwraps to `dragElement.cn[0]`), never via
     * `dragElement.id` directly: the wrapper and the root diverge by design.
     * @returns {String|null}
     * @protected
     */
    getRegistrationRootId() {
        let root = this.dragElement && this.getDragElementRoot();

        return root?.id ?? null
    }

    /**
     * Registers the gesture owner and optional main-thread behavior using one shared root key.
     * @returns {Promise<*>|undefined}
     * @protected
     */
    registerZone() {
        let me                = this,
            dragElementRootId = me.getRegistrationRootId();

        if (dragElementRootId) {
            return Neo.main.addon.DragDrop.registerZone?.({
                appName     : me.appName,
                windowId    : me.windowId,
                dragElementRootId,
                dragZoneId  : me.id,
                resizeConfig: me.resizeConfig
            })
        }
    }

    /**
     * Routes one semantic resize verdict back to the exact main-thread gesture owner.
     * @param {Object} data
     * @param {Number} data.resizeGeneration
     * @param {String} data.resizeTargetId
     * @param {Boolean} [data.restore=false]
     * @returns {Promise<Boolean>|undefined}
     */
    settleResize(data={}) {
        let me = this;

        return Neo.main.addon.DragDrop.settleResize?.({
            appName   : me.appName,
            dragZoneId: me.id,
            windowId  : me.windowId,
            ...data
        })
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        value && Neo.currentWorker.insertThemeFiles(value, this.__proto__)
    }

    /**
     * Triggered when accessing the dragProxyConfig config
     * We are re-using this config to create multiple dragProxies,
     * so it is important to work with a clone. see: createDragProxy()
     * @param {Object} value
     * @protected
     */
    beforeGetDragProxyConfig(value) {
        return Neo.clone(value, true, true)
    }

    /**
     * @summary The drag proxy's content: a fresh clone of the drag element (or of the configured proxy
     * vdom), wrapped unless `useProxyWrapper` is off. A cross-window target proxy renders the same
     * content as the local one: during a gesture the clone comes from the `dragElementSnapshot` the local
     * proxy was built from, not from the element the sort zone has hidden since. Cloned form controls lose their
     * `name`, so the copy never shares a radio group with its source.
     * @returns {Object|null} `null` while no drag element is known
     */
    getDragProxyVdom() {
        let me     = this,
            source = me.dragProxyConfig?.vdom || me.dragElementSnapshot || me.dragElement,
            clone  = source && VDomUtil.clone(source);

        clone && me.unnameFormControls(clone);

        return !clone ? null : me.useProxyWrapper ? {cn: [clone]} : clone
    }

    /**
     * @param {Object}      data
     * @param {Number|null} [data.boundaryGestureId] Physical gesture whose popup boundary depends on this particular proxy.
     * @param {AbortSignal} [data.signal]            Cancels setup of a proxy and its placeholder.
     * @param {Boolean}     [createComponent=true]
     * @param {AbortSignal} [signal]                 Released 14.1.0 positional abort signal; normalized with `data.signal`.
     * @returns {Object|Neo.draggable.DragProxyComponent}
     */
    async createDragProxy(data, createComponent=true, signal) {
        let {boundaryGestureId=null, signal: dataSignal} = data || {},
            effectiveSignal                              = signal && dataSignal && signal !== dataSignal
                ? AbortSignal.any([signal, dataSignal])
                : (signal || dataSignal);

        if (effectiveSignal?.aborted) return;
        let me          = this,
            component   = Neo.getComponent(me.getDragElementRoot().id) || me.owner,
            rect        = me.dragElementRect,
            proxyConfig = me.dragProxyConfig || {},
            isContainer = proxyConfig.module === DragProxyContainer,
            config, proxy;

        config = {
            module          : DragProxyComponent,
            appName         : me.appName,
            moveInMainThread: me.moveInMainThread,
            parentId        : me.proxyParentId,
            windowId        : me.windowId,

            ...proxyConfig,
            boundaryGestureId
        };

        if (isContainer) {
            // We use manual deltas to move the component, so the proxy VDOM starts empty
            config.height          = `${data.height}px`;
            config.items           = [];
            config.parentComponent = me.owner;
            config.width           = `${data.width}px`;

            config.cls = config.cls || [];
            config.cls.push('neo-draggable');
        } else {
            me.dragElementSnapshot = me.dragElement && VDomUtil.clone(me.dragElement);
            config.vdom            = me.getDragProxyVdom();

            if (config.vdom.cls && !me.useProxyWrapper) {
                config.cls = config.cls || [];
                config.cls.push(...config.vdom.cls)
            }
        }

        config.cls = config.cls || [];

        // An explicit theme in the proxy config wins: subclasses can resolve a NEAREST-ancestor
        // theme (see Neo.dashboard.dock.interaction.TabSortZone#getDragProxyConfig) — `getTheme()` resolves the
        // OUTER boot theme, which is wrong for apps that theme-swap an inner root while
        // `document.body` keeps the boot theme. Pushing both would leave the winner to stylesheet
        // load order.
        if (component && !config.cls.some(isThemeClass)) {
            config.cls.push(component.getTheme())
        }

        if (me.addDragProxyCls && config.cls) {
            NeoArray.add(config.cls, me.dragProxyCls)
        }

        config.style = config.style || {};

        Object.assign(config.style, {
            height: `${data.height}px`,
            left  : `${me.moveHorizontal ? data.x : rect.x}px`,
            top   : `${me.moveVertical   ? data.y : rect.y}px`,
            width : `${data.width}px`
        });

        // While iOS Safari has the page zoomed, client coordinates follow the view, but a fixed box the page
        if (me.fixedOrigin?.x || me.fixedOrigin?.y) {
            config.style.translate = `${-me.fixedOrigin.x}px ${-me.fixedOrigin.y}px`
        }

        if (createComponent) {
            if (isContainer) {
                config.autoInitVnode = true;
                config.autoMount     = true
            }

            me.dragProxy = proxy = Neo.create(config);

            if (isContainer) {
                await me.trap(proxy.mountedPromise);
                if (effectiveSignal?.aborted) return;
                if (me.isDestroyed || me.owner?.isDestroyed) throw Neo.isDestroyed;

                me.dragPlaceholder = Neo.create({
                    module: Component,
                    flex  : component.flex,
                    style : {height: `${data.height}px`, visibility: 'hidden', width: `${data.width}px`}
                });

                // Copy layout configs
                if (component.minHeight) me.dragPlaceholder.minHeight = component.minHeight;
                if (component.minWidth)  me.dragPlaceholder.minWidth  = component.minWidth;

                me.dragStartIndex = me.owner.items.indexOf(component);

                // Fetch the vnode from the vdom worker, without mounting it.
                let vnodeResult = Neo.vdom.Helper.create({vdom: me.dragPlaceholder.vdom}),
                    {vnode}     = vnodeResult?.then ? await me.trap(vnodeResult) : vnodeResult;
                if (effectiveSignal?.aborted) return;
                if (me.isDestroyed || me.owner?.isDestroyed) throw Neo.isDestroyed;

                // Manual DOM manipulation to preserve Component state (e.g., Canvas or Charts)
                await me.trap(Neo.applyDeltas(me.windowId, [{
                    action  : 'insertNode',
                    index   : me.dragStartIndex,
                    parentId: me.owner.getVdomItemsRoot().id,
                    vnode
                }, {
                    action  : 'moveNode',
                    id      : component.id,
                    index   : 0,
                    parentId: proxy.id
                }]));

                if (effectiveSignal?.aborted) return;
                if (me.isDestroyed || me.owner?.isDestroyed) throw Neo.isDestroyed;
                me.dragPlaceholder.set({
                    vnode,
                    mounted         : true,
                    vnodeInitialized: true
                })
            }

            return proxy
        }

        return config
    }

    /**
     * @summary Destroys the active drag proxy and schedules removal of its DOM node.
     * Override for using custom animations.
     */
    destroyDragProxy() {
        let me                    = this,
            {dragProxy, windowId} = me,
            // A node that is still on its way to the DOM would outlive a removal sent now
            arriving              = dragProxy.isVnodeInitializing,
            {id}                  = dragProxy;

        me.dragProxy = null;

        // The cleanup delta must outlive this zone: core.Base#destroy() clears and rejects
        // pending timeouts, and a zone torn down inside the deferral window (e.g. a closing
        // dock vessel's chrome un-projection racing a cross-window drop) would otherwise
        // orphan the proxy's DOM node in the source window with no owner left to remove it.
        (arriving ? dragProxy.mountedPromise : me.timeout(me.moveInMainThread ? 0 : 30))
            .catch(() => null)
            .then(() => {
                arriving && dragProxy.destroy();
                return Neo.applyDeltas(windowId, [{action: 'removeNode', id}])
            })
            .catch(reason => {
                // The dispatch owns its terminal outcome: if the destination window departed, the
                // node died with it and the cleanup is moot. Every other rejection is a delta failure,
                // and this detached chain has no caller to propagate to, so the console is the
                // honest terminal surface.
                Neo.currentWorker?.isDeparture?.(reason, windowId) ||
                    console.error('DragZone: proxy removal delta failed', {id, reason, windowId})
            });

        arriving || dragProxy.destroy()
    }

    /**
     * @summary Removes the gesture's visual state, including a proxy created during an unfinished start.
     * @protected
     */
    clearDragVisuals() {
        let me = this, {owner} = me;

        if (owner && !owner.isDestroyed) {
            owner.removeCls('neo-is-dragging')
        }

        if (me.dragProxy) {
            if (me.dragPlaceholder) {
                me.dragPlaceholder.destroy();
                me.dragPlaceholder = null
            }

            me.destroyDragProxy()
        }

        Object.assign(me, {
            boundaryContainerRect: null,
            dragElementRect      : null,
            dragElementSnapshot  : null,
            dragStartIndex       : null,
            fixedOrigin          : null,
            offsetX              : 0,
            offsetY              : 0,
            scrollContainerId    : null
        })
    }

    /** @param {Object} data */
    dragEnd(data) {
        this.clearDragVisuals();
        this.fire('dragEnd', data);
        this.resetData()
    }

    /**
     * @param {Object} data
     * @param {Boolean} force=false
     */
    dragMove(data, force=false) {
        let me = this,
            style;

        if ((!me.moveInMainThread || force) && me.dragProxy) {
            style = me.dragProxy.style;

            if (me.moveHorizontal) {
                style.left = `${data.clientX - me.offsetX}px`;
            }

            if (me.moveVertical) {
                style.top = `${data.clientY - me.offsetY}px`;
            }

            me.dragProxy.style = style;
        }

        me.fire('dragMove', data)
    }

    /**
     * @summary Runs the main-thread drag-start handshake, creates the drag proxy, and fires `dragStart`; aborts with `Neo.isDestroyed` if torn down while waiting on the handshake or proxy setup.
     * @param {Object} data
     * @param {AbortSignal} [signal] Stops an unfinished drag after an asynchronous setup step.
     * @param {Number} [gestureId] Require a live Main-thread gesture for an owner that cancels unfinished setup.
     */
    async dragStart(data, signal, gestureId) {
        let me                         = this,
            {appName, owner, windowId} = me;

        if (me.isDestroyed || !owner || owner.isDestroyed) throw Neo.isDestroyed;

        let {cls} = owner,
            rect  = me.getDragElementRect(data),
            mainData, offsetX, offsetY;

        me.setData();

        mainData = await me.trap(Neo.main.addon.DragDrop.setConfigs({
            appName,
            windowId,
            ...me.getMainThreadConfigs(data, rect),
            ...(gestureId != null && {gestureId})
        }));

        if (signal?.aborted) return;
        if (me.isDestroyed || owner.isDestroyed) throw Neo.isDestroyed;
        me.boundaryContainerRect = mainData.boundaryContainerRect;
        me.fixedOrigin           = mainData.fixedOrigin;

        NeoArray.add(cls, 'neo-is-dragging');
        owner.cls = cls;

        offsetX = data.clientX - rect.left;
        offsetY = data.clientY - rect.top;

        Object.assign(me, {
            dragElementRect: rect,
            offsetX,
            offsetY
        });

        if (me.useProxy) {
            let boundaryGestureId = me.enableProxyToPopup && data.gestureId != null ? data.gestureId : null,
                proxyData         = signal || boundaryGestureId !== null
                    ? {...rect, ...(signal ? {signal} : {}), ...(boundaryGestureId !== null ? {boundaryGestureId} : {})}
                    : rect;

            await me.createDragProxy(proxyData, true);
            if (signal?.aborted) return;
            if (me.isDestroyed || owner.isDestroyed) throw Neo.isDestroyed
        }

        me.fire('dragStart', {
            clientX        : data.clientX,
            clientY        : data.clientY,
            dragElementRect: rect,
            eventData      : data,
            id             : me.id,
            offsetX,
            offsetY
        })
    }

    /**
     * @param {Object} data
     * @returns {Object}
     */
    getDragElementRect(data) {
        let me = this,
            id = me.getDragElementRoot().id;

        for (let item of data.path) {
            if (item.id === id) {
                return item.rect
            }
        }

        for (let item of data.targetPath) {
            if (item.id === id) {
                return item.rect
            }
        }

        return null
    }

    /**
     * Override this method in case you want to wrap your dragElement.
     * See: draggable.tree.DragZone
     * @returns {Object}
     */
    getDragElementRoot() {
        return this.dragElement
    }

    /**
     * Override this method inside class extensions to add more configs
     * which get passed to main.addon.DragDrop onDragStart()
     * @param {Object} [data] The `drag:start` data of the gesture, when called from {@link #dragStart}
     * @param {Object} [rect] The drag element's rect, when called from {@link #dragStart}
     * @returns {Object}
     * @protected
     */
    getMainThreadConfigs(data, rect) {
        let me = this;

        return {
            allowOverdrag      : me.allowOverdrag,
            alwaysFireDragMove : me.alwaysFireDragMove,
            bodyCursorStyle    : me.bodyCursorStyle,
            boundaryContainerId: me.boundaryContainerId,
            dragElementRootId  : me.getDragElementRoot().id,
            dragProxyCls       : me.dragProxyCls,
            dragZoneId         : me.id,
            dropZoneIdentifier : me.dropZoneIdentifier,
            moveHorizontal     : me.moveHorizontal,
            moveVertical       : me.moveVertical,
            resizeConfig       : me.resizeConfig,
            scrollContainerId  : me.scrollContainerId,
            scrollEdgeGapLeft  : me.scrollEdgeGapLeft,
            scrollEdgeGapTop   : me.scrollEdgeGapTop,
            scrollFactorLeft   : me.scrollFactorLeft,
            scrollFactorTop    : me.scrollFactorTop
        }
    }

    /**
     * Handles the first-class gesture-cancel signal. Base drag zones have no semantic drop
     * work to undo, so cancellation fires its own observable event and tears down the proxy
     * immediately. Sort zones override this entry to restore their captured layout first.
     * @param {Object} data
     */
    onDragCancel(data) {
        this.fire('dragCancel', data);
        this.dragEnd({...data, cancelled: true})
    }

    /**
     * You can either extend this class and override the handler or listen to the event from the outside
     * @param {Object} data
     */
    onDrop(data) {
        this.fire('drop', data)
    }

    /**
     * You can either extend this class and override the handler or listen to the event from the outside
     * @param {Object} data
     */
    onDropEnter(data) {
        this.fire('drop:enter', data)
    }

    /**
     * You can either extend this class and override the handler or listen to the event from the outside
     * @param {Object} data
     */
    onDropLeave(data) {
        this.fire('drop:leave', data)
    }

    /**
     * @summary Queues a drag start or end behind every earlier one: a start never runs into the last drag's end, and an
     * end never tears down a start that is still building.
     * @param {Function} step
     * @returns {Promise<*>}
     * @protected
     */
    queueDragStep(step) {
        let me  = this,
            run = me.dragQueue.then(step);

        // A failed step must not stall the ones behind it
        me.dragQueue = run.catch(Neo.emptyFn);

        return run
    }

    /**
     * @summary Retires the ended gesture after its pending events without clearing a newer gesture.
     */
    resetData() {
        let data = this.data;

        this.timeout(50).then(() => {
            if (this.data === data) {
                this.data = null
            }
        })
    }

    /**
     * Extend this method for child classes to pass additional properties
     * @param {Object} data={}
     */
    setData(data={}) {
        let me = this;

        me.data = {
            dragElement: me.getDragElementRoot(),
            dragZoneId : me.id,
            ...data
        }
    }

    /**
     * @summary Drops `name` from every native form control in a proxy's vdom clone, so a cloned radio never joins its
     * source's group and unchecks the source when the proxy renders.
     * @param {Object} node A node of the proxy's vdom clone
     * @protected
     */
    unnameFormControls(node) {
        if (node.tag === 'input' || node.tag === 'select' || node.tag === 'textarea') {
            delete node.name
        }

        node.cn?.forEach(child => this.unnameFormControls(child))
    }
}

/**
 * Fires when the sensor or Escape cancels a drag, before `dragEnd` fires with `cancelled: true`.
 * @event dragCancel
 * @param {Object} data The `drag:cancel` event data
 */

/**
 * Fires after a drag ended and its visual state was cleared. Cancellation through `onDragCancel()` fires `dragCancel`
 * first.
 * @event dragEnd
 * @param {Object}  [data]          The `drag:end` event data, or the cancellation data, when available
 * @param {Boolean} [data.cancelled] True for a cancelled drag
 */

/**
 * Fires for a forwarded drag movement, after the drag proxy position was adjusted when this zone manages it.
 * @event dragMove
 * @param {Object} data The `drag:move` event data
 * @param {Number} data.clientX The horizontal pointer coordinate
 * @param {Number} data.clientY The vertical pointer coordinate
 */

/**
 * Fires after the main-thread setup and the optional drag proxy are ready.
 * @event dragStart
 * @param {Object} data
 * @param {Number} data.clientX         The horizontal pointer coordinate at the drag start
 * @param {Number} data.clientY         The vertical pointer coordinate at the drag start
 * @param {Object} data.dragElementRect The bounding rectangle of the dragged element
 * @param {Object} data.eventData       The original `drag:start` event data
 * @param {String} data.id              The id of this drag zone
 * @param {Number} data.offsetX         The horizontal pointer offset inside the dragged element
 * @param {Number} data.offsetY         The vertical pointer offset inside the dragged element
 */

/**
 * Fires when the dragged element gets dropped on a matching drop zone.
 * @event drop
 * @param {Object} data The `drop` event data
 */

/**
 * Fires when an active drag enters a matching drop zone.
 * @event drop:enter
 * @param {Object} data The `drop:enter` event data
 */

/**
 * Fires when an active drag leaves a matching drop zone.
 * @event drop:leave
 * @param {Object} data The `drop:leave` event data
 */

export default Neo.setupClass(DragZone);
