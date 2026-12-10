import Base from '../core/Base.mjs';

/**
 * @summary Coordinates vertical and horizontal main-thread scroll addons and scroll-state mirroring for Neo.grid.Container.
 * @class Neo.grid.ScrollManager
 * @extends Neo.core.Base
 */
class ScrollManager extends Base {
    /**
     * @member {Object} delayable
     * @protected
     * @static
     */
    static delayable = {
        onScrollEnd : {type: 'buffer',   timer: 150},
        syncGridBody: {type: 'throttle', timer: 16}
    }

    static config = {
        /**
         * @member {String} className='Neo.grid.ScrollManager'
         * @protected
         */
        className: 'Neo.grid.ScrollManager',
        /**
         * @member {Boolean} dragScroll_=true
         * @reactive
         */
        dragScroll_: true,
        /**
         * @member {Boolean} mounted_=false
         * @protected
         * @reactive
         */
        mounted_: false,
        /**
         * Uses Neo.main.addon.GridRowHoverSync
         * @member {Boolean} rowHoverSync_=true
         * @reactive
         */
        rowHoverSync_: true,
        /**
         * Uses Neo.main.addon.GridRowScrollPinning
         * @member {Boolean} rowScrollPinning_=true
         * @reactive
         */
        rowScrollPinning_: true,
        /**
         * @member {Number} scrollLeft_=0
         * @protected
         * @reactive
         */
        scrollLeft_: 0,
        /**
         * @member {String|null} windowId_=null
         * @protected
         * @reactive
         */
        windowId_: null
    }

    /**
     * @member {Neo.grid.Body|null} gridBody=null
     * @protected
     */
    gridBody = null
    /**
     * @member {Neo.grid.Container|null} gridContainer=null
     * @protected
     */
    gridContainer = null
    /**
     * Element ids of follower rows mounted outside grid.body (e.g. summary or footer rows)
     * that should stay in sync with the horizontal scrollbar.
     * @member {Set<String>} horizontalScrollFollowerIds
     */
    horizontalScrollFollowerIds = new Set()

    /**
     * True while the grid needs the `GridRowHoverSync` addon: a row spans several bodies once columns are locked,
     * and CSS `:hover` reaches only the body under the pointer.
     * @member {Boolean} usesRowHoverSyncAddon
     */
    get usesRowHoverSyncAddon() {
        return this.rowHoverSync && !!this.gridContainer?.hasLockedColumns
    }

    /**
     * True while the grid needs the `GridRowScrollPinning` addon: to pin rows during thumb drags, or to apply the
     * scroll corrections of content-sized rows and of scroll pages, which it does with pinning off as well.
     * @member {Boolean} usesRowScrollAddon
     */
    get usesRowScrollAddon() {
        let me              = this,
            {gridContainer} = me;

        return me.rowScrollPinning || !!gridContainer?.contentSizedRows || !!gridContainer?.view?.rowGeometry || !!gridContainer?.view?.paged
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetDragScroll(value, oldValue) {
        let me  = this,
            cls = 'neo-mouse-drag-scroll';

        if (value) {
            me.gridBody.addCls(cls)
        } else if (oldValue) {
            me.gridBody.removeCls(cls)
        }

        if (me.mounted) {
            me.updateDragScrollAddon(value)
        }
    }

    /**
     * @summary Registers mount-owned addons in the current realm and retires them before unmount transfers.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetMounted(value, oldValue) {
        let me = this;

        if (value) {
            me.dragScroll && me.updateDragScrollAddon(true);
            me.usesRowScrollAddon && me.updateRowScrollPinningAddon(true);
            me.usesRowHoverSyncAddon && me.updateGridRowHoverSyncAddon(true);
            me.updateGridHorizontalScrollSyncAddon(true)
        } else if (oldValue && me.windowId) {
            me.dragScroll && me.updateDragScrollAddon(false);
            me.usesRowScrollAddon && me.updateRowScrollPinningAddon(false);
            me.usesRowHoverSyncAddon && me.updateGridRowHoverSyncAddon(false);
            me.updateGridHorizontalScrollSyncAddon(false)
        }
    }

    /**
     * Content-sized rows keep the addon registered without pinning, for their scroll corrections.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetRowScrollPinning(value, oldValue) {
        let me = this;

        if (me.mounted) {
            me.updateRowScrollPinningAddon(me.usesRowScrollAddon)
        }
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetWindowId(value, oldValue) {
        let me = this;

        if (oldValue && me.mounted) {
            me.dragScroll && me.updateDragScrollAddon(false, oldValue);
            me.usesRowScrollAddon && me.updateRowScrollPinningAddon(false, oldValue);
            me.usesRowHoverSyncAddon && me.updateGridRowHoverSyncAddon(false, oldValue);
            me.updateGridHorizontalScrollSyncAddon(false, oldValue);

            me.dragScroll && me.updateDragScrollAddon(true, value);
            me.usesRowScrollAddon && me.updateRowScrollPinningAddon(true, value);
            me.usesRowHoverSyncAddon && me.updateGridRowHoverSyncAddon(true, value);
            me.updateGridHorizontalScrollSyncAddon(true, value)
        }
    }

    /**
     * Calls one method of the row-hover-sync addon in the window this manager renders in. The
     * payload carries `windowId` because a remote method call is routed on it: without the key the
     * message falls back to the first connected port, which in a popup is the opener — an addon
     * that holds no registration for this grid, while the one that does is never told.
     * @param {String} method `'suspendHover'` | `'resumeHover'`
     * @param {String|null} windowId
     * @returns {Promise<void>}
     * @protected
     */
    async callGridRowHoverSyncAddon(method, windowId) {
        let me    = this,
            addon = await Neo.currentWorker.getAddon('GridRowHoverSync', windowId);

        addon[method]({
            id: me.id,
            windowId
        })
    }

    /**
     * @summary Retires every addon registration this manager can hold, whatever its flags say now.
     *
     * The grid destroys this manager directly, never through an unmount, so `afterSetMounted()` retires
     * nothing here, and a flag switched off after registering does not always unregister by itself. An
     * addon ignores an id it does not hold. An unregister needs only `id` and `windowId`, which outlive
     * destruction, while a register still awaiting its addon returns once it finds this manager destroyed.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.updateDragScrollAddon(false);
        me.updateGridRowHoverSyncAddon(false);
        me.updateRowScrollPinningAddon(false);
        me.updateGridHorizontalScrollSyncAddon(false);
        me.horizontalScrollFollowerIds.clear();
        super.destroy(...args)
    }

    /**
     * @param {Object} data
     * @param {Number} [data.gridScrollLeft] Centre scrollbar offset sampled on a registered view event
     * @param {Number} data.scrollLeft
     * @param {Number} data.scrollTop
     * @param {Object} data.target
     */
    onContainerScroll({gridScrollLeft, scrollLeft, scrollTop, target}) {
        let me        = this,
            container = me.gridContainer,
            isView    = target.id === container.view?.id;

        if (isView) {
            if (Number.isFinite(gridScrollLeft)) {
                me.scrollLeft = gridScrollLeft;
                container.headerToolbar && (container.headerToolbar.scrollLeft = gridScrollLeft)
            }

            container.view.scrollTop = container.view.reconcileScrollTop(target.scrollTop ?? scrollTop, target.data?.scrollEpoch);

            let startedScrolling = !container.body.isScrolling;

            me.setBodyScrolling(true);

            if (startedScrolling && me.rowHoverSync) {
                me.suspendGridRowHoverSyncAddon()
            }

            me.onScrollEnd();
            me.syncGridBody()
        } else if (target.id === container.horizontalScrollbar?.id || target.id.includes('grid-container')) {
            me.scrollLeft = target.scrollLeft ?? scrollLeft;

            // Mirror into the center header toolbar's reactive config. Its afterSetScrollLeft
            // feeds the drag SortZone's scroll-correction term — without this write the config
            // (and the term) never move, corrupting post-scroll drag math. The DOM-side header
            // sync happens main-thread in Neo.main.addon.GridHorizontalScrollSync; this is the
            // worker-side state mirror.
            container.headerToolbar && (container.headerToolbar.scrollLeft = me.scrollLeft);

            let startedScrolling = !container.body.isScrolling;

            me.setBodyScrolling(true);

            if (startedScrolling && me.rowHoverSync) {
                me.suspendGridRowHoverSyncAddon()
            }

            me.onScrollEnd();
            me.syncGridBody()
        }
    }

    /**
     * @protected
     */
    onScrollEnd() {
        let me = this;

        me.setBodyScrolling(false);
        me.syncGridBody();

        if (me.rowHoverSync) {
            me.resumeGridRowHoverSyncAddon()
        }
    }

    /**
     * @summary Registers an auxiliary follower row outside grid.body to receive horizontal scroll sync.
     *
     * The id joins {@link #horizontalScrollFollowerIds} before any addon call, so a window transfer or a later
     * re-registration picks it up whether or not the live attach below has run. The addon lookup suspends:
     * `windowId` is captured first, and the continuation returns early when this manager was destroyed, unmounted,
     * moved to another window or the id was unregistered again while awaiting, matching the post-`await` invariant
     * of the `update*Addon` methods.
     * @param {String} nodeId
     * @returns {Promise<void>}
     */
    async registerHorizontalScrollFollower(nodeId) {
        let me         = this,
            {windowId} = me;

        me.horizontalScrollFollowerIds.add(nodeId);

        if (me.mounted && windowId && !me.isDestroyed) {
            let addon = await Neo.currentWorker.getAddon('GridHorizontalScrollSync', windowId);

            if (me.isDestroyed || !me.mounted || me.windowId !== windowId || !me.horizontalScrollFollowerIds.has(nodeId)) {
                return
            }

            addon.registerFollower({
                followerId: nodeId,
                id        : me.id + '__h_scroll',
                windowId
            })
        }
    }

    /**
     * @param {String|null} [windowId=this.windowId]
     * @returns {Promise<void>}
     */
    resumeGridRowHoverSyncAddon(windowId=this.windowId) {
        return this.callGridRowHoverSyncAddon('resumeHover', windowId)
    }

    /**
     * Updates `isScrolling` on every grid body silently via {@link Neo.grid.View#setBodiesScrolling}
     * so `neo-is-scrolling` ships inside the immediately following `View#syncBodies` transaction.
     * @param {Boolean} isScrolling
     * @protected
     */
    setBodyScrolling(isScrolling) {
        this.gridContainer.view?.setBodiesScrolling(isScrolling)
    }

    /**
     * @param {String|null} [windowId=this.windowId]
     * @returns {Promise<void>}
     */
    suspendGridRowHoverSyncAddon(windowId=this.windowId) {
        return this.callGridRowHoverSyncAddon('suspendHover', windowId)
    }

    /**
     * @protected
     */
    syncGridBody() {
        let {view} = this.gridContainer;

        view?.syncBodies(view.scrollTop)
    }

    /**
     * @summary Re-syncs the horizontal header and followers from the live Main-thread scrollbar position.
     * @param {String|null} [windowId=this.windowId]
     * @returns {Promise<void>}
     */
    async syncHorizontalScroll(windowId=this.windowId) {
        let me = this;

        if (me.mounted && windowId && !me.isDestroyed) {
            let addon = await Neo.currentWorker.getAddon('GridHorizontalScrollSync', windowId);

            if (me.isDestroyed || !me.mounted || me.windowId !== windowId) {
                return
            }

            await addon.sync({
                id: me.id + '__h_scroll',
                windowId
            })
        }
    }

    /**
     * @summary Registers the current body IDs for row pinning and reconciles hover across the installed regions.
     */
    syncRowRegionAddons() {
        let me = this;

        if (me.usesRowScrollAddon) {
            me.updateRowScrollPinningAddon(true)
        }

        if (me.rowHoverSync) {
            me.updateGridRowHoverSyncAddon(me.usesRowHoverSyncAddon)
        }
    }

    /**
     * @returns {Object}
     */
    toJSON() {
        return {
            ...super.toJSON(),
            scrollLeft: this.scrollLeft
        }
    }

    /**
     * @summary Unregisters an auxiliary follower row from receiving horizontal scroll sync.
     *
     * The id leaves {@link #horizontalScrollFollowerIds} before any addon call, so a later re-registration no
     * longer carries it. The addon lookup suspends: the continuation returns early when this manager was destroyed
     * or the id was registered again while awaiting, matching the post-`await` invariant of the `update*Addon`
     * methods.
     * @param {String} nodeId
     * @returns {Promise<void>}
     */
    async unregisterHorizontalScrollFollower(nodeId) {
        let me         = this,
            {windowId} = me;

        me.horizontalScrollFollowerIds.delete(nodeId);

        if (me.mounted && windowId && !me.isDestroyed) {
            let addon = await Neo.currentWorker.getAddon('GridHorizontalScrollSync', windowId);

            if (me.isDestroyed || me.horizontalScrollFollowerIds.has(nodeId)) {
                return
            }

            addon.unregisterFollower({
                followerId: nodeId,
                id        : me.id + '__h_scroll',
                windowId
            })
        }
    }

    /**
     * @param {Boolean} active
     * @param {String|null} [windowId=this.windowId]
     * @returns {Promise<void>}
     */
    async updateDragScrollAddon(active, windowId=this.windowId) {
        let me    = this,
            addon = await Neo.currentWorker.getAddon('GridDragScroll', windowId);

        if (active && me.isDestroyed) {
            return
        }

        if (active) {
            let scrollerId = me.gridContainer.horizontalScrollbar?.id;

            addon.register({
                containerId: scrollerId || me.gridContainer.id,
                id         : me.id,
                viewId     : me.gridContainer.view.id,
                windowId
            })
        } else {
            addon.unregister({id: me.id, windowId})
        }
    }

    /**
     * @param {Boolean} active
     * @param {String|null} [windowId=this.windowId]
     * @returns {Promise<void>}
     */
    async updateGridHorizontalScrollSyncAddon(active, windowId=this.windowId) {
        let me    = this,
            addon = await Neo.currentWorker.getAddon('GridHorizontalScrollSync', windowId);

        if (active && me.isDestroyed) {
            return
        }

        if (active) {
            let bodyId     = me.gridContainer.body?.id,
                headerId   = me.gridContainer.headerToolbar?.id,
                scrollerId = me.gridContainer.horizontalScrollbar?.id,
                viewId     = me.gridContainer.view?.id;

            if (scrollerId && bodyId && headerId) {
                addon.register({
                    bodyId,
                    followerIds  : Array.from(me.horizontalScrollFollowerIds),
                    // One id for the grid's lifetime, so a group row that appears later needs no new registration
                    groupHeaderId: me.gridContainer.getGroupHeaderPartId('center'),
                    headerId,
                    id           : me.id + '__h_scroll',
                    scrollerId,
                    viewId,
                    windowId
                })
            }
        } else {
            addon.unregister({id: me.id + '__h_scroll', windowId})
        }
    }

    /**
     * @param {Boolean} active
     * @param {String|null} [windowId=this.windowId]
     * @returns {Promise<void>}
     */
    async updateGridRowHoverSyncAddon(active, windowId=this.windowId) {
        let me    = this,
            addon = await Neo.currentWorker.getAddon('GridRowHoverSync', windowId);

        if (active && me.isDestroyed) {
            return
        }

        if (active) {
            addon.register({
                id    : me.id,
                viewId: me.gridContainer.view.id,
                windowId
            })
        } else {
            addon.unregister({id: me.id, windowId})
        }
    }

    /**
     * @param {Boolean} active
     * @param {String|null} [windowId=this.windowId]
     * @returns {Promise<void>}
     */
    async updateRowScrollPinningAddon(active, windowId=this.windowId) {
        let me    = this,
            addon = await Neo.currentWorker.getAddon('GridRowScrollPinning', windowId);

        if (active && me.isDestroyed) {
            return
        }

        if (active) {
            addon.register({
                bodyIds            : [me.gridContainer.bodyStart?.id, me.gridContainer.body?.id, me.gridContainer.bodyEnd?.id].filter(Boolean),
                id                 : me.id,
                pin                : me.rowScrollPinning,
                verticalScrollbarId: me.gridContainer.verticalScrollbar?.id,
                viewId             : me.gridContainer.view.id,
                windowId
            })
        } else {
            addon.unregister({id: me.id, windowId})
        }
    }
}

export default Neo.setupClass(ScrollManager);
