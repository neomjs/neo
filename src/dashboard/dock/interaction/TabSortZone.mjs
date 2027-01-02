import TabHeaderSortZone from '../../../draggable/tab/header/toolbar/SortZone.mjs';
import {isThemeClass}    from '../../../util/Theme.mjs';

/**
 * @summary Dock-aware tab-header SortZone: routes a cross-zone tab drop to a semantic moveItem.
 *
 * @class Neo.dashboard.dock.interaction.TabSortZone
 * @extends Neo.draggable.tab.header.toolbar.SortZone
 *
 * @summary Dock-aware tab-header SortZone — routes a cross-zone tab drop to a semantic `moveItem`.
 *
 * The base tab-header SortZone reorders tab buttons WITHIN their own toolbar (the within-container
 * gesture). This subclass adds the *cross-zone* half without a parallel drag system: on every drop it
 * reports the release point + the dragged item's dock id to the owner-provided {@link #onDockCrossZoneDrop}
 * handler. The handler hit-tests which dock zone is under the pointer — the SAME zone is a no-op (the
 * within-toolbar reorder already committed), a DIFFERENT zone commits a `moveItem` through the dock model.
 *
 * It reuses the existing drag lifecycle end-to-end: the base SortZone owns the proxy, the sort math, and
 * the drag data ({@link Neo.draggable.container.SortZone#onDragMove} threads `clientX`/`clientY`); this
 * class only reads the outcome and forwards it.
 *
 * **Tear-out (dock semantics over the landed boundary grammar).** With {@link #enableProxyToPopup}
 * enabled by the composition, the INHERITED window-boundary hysteresis (direction-aware
 * intersection-ratio detection in the base container SortZone) fires its boundary events during a
 * tab drag. This class re-fires them as dock gesture events on the owner tab.Container —
 * `dockTearOutExit` / `dockTearOutEntry` — plus the two gesture terminals the dock model cares
 * about: `dockTearOutTerminal` (released while detached — the ONLY signal a host may commit a
 * `detachItem` on) and `dockTearOutCancel` (cancelled while detached — the host closes its vessel
 * with ZERO model mutation). The zone itself never opens windows and never mutates documents: the
 * host owns vessel acquisition + the model commit, and the commit happens at the terminal, never at
 * the boundary — a gesture that re-enters or cancels leaves the committed document untouched.
 *
 * **Cross-WINDOW participation (the docking design record, §2.3 source side).** The base tab-header
 * chain carries NO `Neo.manager.DragCoordinator` delegation (that lives only in the dashboard sort
 * zone, which dock surfaces must not inherit per the §2.3 OQ2 constraint: implement the CONTRACT,
 * not the class) — so THIS class feeds the coordinator explicitly from its own lifecycle:
 * {@link #onDragMove} reports every move in screen space and {@link #processDragEnd} closes the
 * gesture through the coordinator BEFORE deciding the local drop. Both feeds are gated on
 * {@link #sortGroup} (the §2.3 registry identity) — a dock composition that never sets one stays
 * fully in-window with zero coordinator traffic. This class also implements the contract's three
 * mandatory source hooks per that same constraint and stamps the cross-window payload
 * identity at drag start: `dragComponent.dockItemId` + `dragComponent.dockSourceWorkspaceId` +
 * `dragComponent.dockSourceOwnershipId` (the commit authority, docking design record §2.3) — what a
 * receiving {@link Neo.dashboard.dock.window.Participation} needs to discriminate foreign drops
 * and compose `transferItem`. The source NEVER mutates documents on a remote drop: the target side
 * owns the atomic two-document commit (both workspace documents live on the one App-Worker heap);
 * this side only suppresses its own in-window drop event so the transfer cannot double-commit.
 */
class TabSortZone extends TabHeaderSortZone {
    static config = {
        /**
         * Dock header buttons leave normal flow during a gesture, so their measured viewport rects
         * must be rebased onto the toolbar before becoming absolute `left` / `top` values. Keeping
         * viewport coordinates made the Audit button resolve against an ancestor and paint inside
         * the card body at the flagship 1280x800 capture profile.
         * @member {Boolean} adjustItemRectsToParent=true
         */
        adjustItemRectsToParent: true,
        /**
         * @member {String} className='Neo.dashboard.dock.interaction.TabSortZone'
         * @protected
         */
        className: 'Neo.dashboard.dock.interaction.TabSortZone',
        /**
         * @member {String} ntype='dock-tab-sortzone'
         * @protected
         */
        ntype: 'dock-tab-sortzone',
        /**
         * The dock item ids this toolbar projects, in tab-button order. `startIndex` indexes the
         * overflow-filtered `sortableItems` snapshot rather than full tab-button order, so
         * {@link #resolveDraggedItemId} resolves the dragged button's id by its position in
         * `owner.getTabButtons()`.
         * @member {String[]|null} dockItemIds=null
         */
        dockItemIds: null,
        /**
         * The model-resolved transferable stack root this toolbar's grip represents. `null` keeps
         * the toolbar item-only. A non-null value is runtime projection state: it stamps the drag
         * payload but never enters the committed dock document.
         * @member {String|null} dockGroupNodeId=null
         */
        dockGroupNodeId: null,
        /**
         * The dock-zone (tabs node) id this toolbar renders — the source of a cross-zone move.
         * @member {String|null} dockSourceNodeId=null
         */
        dockSourceNodeId: null,
        /**
         * The workspace document id this toolbar's items belong to — stamped onto the drag payload
         * as `dockSourceWorkspaceId`, the receiving window's `transferItem` source-resolution key.
         * @member {String|null} dockWorkspaceId=null
         */
        dockWorkspaceId: null,
        /**
         * Dock tab toolbars are parent-sized projection surfaces. Pinning their live width to the
         * draggable button span would SHRINK a wide header during the gesture, causing Overflow to
         * misclassify the dragged tab as space-hidden and create a phantom menu control.
         * @member {Boolean} expandOwnerOnDrag=false
         */
        expandOwnerOnDrag: false,
        /**
         * Establishes the toolbar as the containing block for the owner-relative drag coordinates.
         * This is the rendering half of {@link #adjustItemRectsToParent}; either setting alone
         * leaves the absolute tab headers offset by a positioned ancestor's origin.
         * @member {Boolean} positionOwnerRelative=true
         */
        positionOwnerRelative: true,
        /**
         * Slack in px around the source toolbar's REAL bounds inside which a release still counts
         * as a within-toolbar gesture (the base reorder applies). A release farther out than this
         * on any side is dock-gesture territory: the tracked reorder is voided so the cross-zone
         * drop owns the outcome. Orientation-independent — it pads the measured toolbar rect, not
         * an axis-derived span. Per-app / per-instance tunable like any Neo config. The hover parks
         * the reorder on the same band ({@link #updateReorderPark}).
         * @member {Number} dockReleaseTolerance=32
         */
        dockReleaseTolerance: 32,
        /**
         * §2.3 registry identity for the SOURCE side: {@link Neo.manager.DragCoordinator} resolves
         * remote-target candidates from the source zone's `sortGroup` + the pointer's screen-space
         * window, so a `null` group short-circuits both coordinator feeds — the dock stays fully
         * in-window. Threaded by {@link Neo.dashboard.dock.projection.LayoutAdapter} (`crossWindowSortGroup`).
         * @member {String|null} sortGroup=null
         */
        sortGroup: null,
        /**
         * Enables dock cross-zone targeting and cross-window coordinator feeds for drags starting here.
         * @member {Boolean} enableCrossZoneDrag=true
         */
        enableCrossZoneDrag: true,
        /**
         * Opts this source into handing a claimed frame to the claiming window
         * ({@link #resolveRemoteDragTransition}): that window embodies the drag as this source's
         * tab-header proxy, and a vessel riding the hand retires. The coordinator remains dock-blind:
         * it offers stable-claim frames, this zone decides. Disabled keeps the generic coordinator path.
         * @member {Boolean} enableVesselConversion=false
         */
        enableVesselConversion: false
    }

    /**
     * Set by {@link #onRemoteDropOut} when a remote target committed this drag's item transfer;
     * consumed exactly once by {@link #processDragEnd} to suppress the in-window cross-zone drop
     * event (the item already left this document — firing it would double-commit).
     * @member {Boolean} remoteDropCommitted=false
     */
    remoteDropCommitted = false

    /**
     * True only while the projected stack grip owns the active gesture. The flag bypasses the
     * base tab-reorder machinery while retaining its drag proxy + coordinator lifecycle.
     * @member {Boolean} stackDragActive=false
     * @protected
     */
    stackDragActive = false

    /**
     * The source toolbar's PRISTINE viewport rect, measured once per gesture at
     * {@link #onDragStart}. The base keeps its full `ownerRect` for outer drag/tear-out authority
     * and snapshots the draggable tab span separately in `sortBoundaryRect`; this pristine copy
     * remains the release boundary {@link #releaseVoidsReorder} decides against.
     * @member {Object|null} dockSourceToolbarRect=null
     * @protected
     */
    dockSourceToolbarRect = null

    /**
     * The resolved {@link Neo.manager.DragCoordinator} singleton, bound at {@link #construct} for a
     * cross-window ({@link #sortGroup}) zone — synchronously when `Neo.manager.DragCoordinator` is
     * already instantiated in the worker, or via a cached dynamic import otherwise (with
     * {@link #onDragStart} awaiting that import if a drag begins before warm-up settles) — so drag
     * move and end handlers read it synchronously. `null` for an in-window-only dock or before a
     * lazy dynamic import resolves.
     * @member {Neo.manager.DragCoordinator|null} dragCoordinator=null
     * @protected
     */
    dragCoordinator = null

    /**
     * Warms the cross-window {@link Neo.manager.DragCoordinator} OFF the drag hot path: a `sortGroup`
     * zone calls {@link #resolveDragCoordinator} at construction — binding synchronously when the
     * singleton is already instantiated or starting the cached dynamic import otherwise — so
     * {@link #onDragMove} / {@link #processDragEnd} read {@link #dragCoordinator} synchronously during
     * a gesture instead of awaiting a module load while `Neo.manager.DomEvent.fire` events are in
     * flight (it does not await the drag handlers, so a drag-time async boundary would let a fast
     * release finalize before the move engages the coordinator). The import stays out of module scope —
     * the adapter's static import of this class never pulls the `manager.Window` chain into a
     * non-dragging environment — and never fires for an in-window-only dock.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.sortGroup && me.resolveDragCoordinator();

        // Tear-out re-fire seam: the inherited boundary hysteresis fires these on the ZONE; the
        // adapter's closure-captured handlers live on the tab.Container listeners block (the
        // clone-safe home its cross-zone events already use), so the zone re-fires there. Wired
        // unconditionally — without `enableProxyToPopup` the base never fires either event, so
        // an in-window dock pays nothing.
        me.on({
            dragBoundaryEntry: me.onDockBoundaryEntry,
            dragBoundaryExit : me.onDockBoundaryExit,
            scope            : me
        })
    }

    /**
     * @summary Resolves the dock catalog item id for the active tab drag across overflow-filtered `sortableItems`.
     * @returns {String|null}
     * @protected
     */
    resolveDraggedItemId() {
        let me       = this,
            tabIndex = me.owner?.getTabButtons?.()?.indexOf(me.dragComponent) ?? -1;

        return (tabIndex > -1 ? me.dockItemIds?.[tabIndex] : null)
            ?? me.dragComponent?.dockItemId
            ?? me.dockItemIds?.[me.startIndex]
            ?? null
    }

    /**
     * Re-fires the inherited `dragBoundaryEntry` (the drag re-entered the source window past the
     * reattach threshold — the base already restored the in-window proxy state) as
     * `dockTearOutEntry` on the owner tab.Container. The host's handler closes its vessel and
     * clears transient tear-out state — with ZERO model mutation: re-entry is a resumed in-window
     * gesture, not an outcome.
     * @param {Object} data
     */
    onDockBoundaryEntry(data) {
        let me     = this,
            itemId = me.resolveDraggedItemId();

        me.owner?.up?.()?.fire('dockTearOutEntry', {
            ...data, itemId, sortZone: me, sourceNodeId: me.dockSourceNodeId
        })
    }

    /**
     * Re-fires the inherited `dragBoundaryExit` (the drag left the source window past the detach
     * threshold) as `dockTearOutExit` on the owner tab.Container. The host's handler owns what
     * happens next — vessel acquisition per the admission contract (`windowOpen` returns a
     * Boolean; `false` degrades the gesture to its in-window fallback) and, on success, engaging
     * {@link #startWindowDrag}. No model mutation happens here or in the host's exit handler: the
     * detach commits only at {@link #processDragEnd}'s `dockTearOutTerminal`.
     * @param {Object} data
     */
    onDockBoundaryExit(data) {
        let me     = this,
            itemId = me.resolveDraggedItemId();

        me.owner?.up?.()?.fire('dockTearOutExit', {
            ...data, itemId, sortZone: me, sourceNodeId: me.dockSourceNodeId, sourceRect: me.dockSourceCardRect ?? null
        })
    }

    /**
     * Resumes the in-window embodiment after a detached phase ends without an outcome — the
     * symmetric close of {@link #startWindowDrag}: the proxy becomes visible again and the base
     * reorder un-parks. Two callers, both host-choreographed: a boundary re-entry (the gesture
     * continues in-window) and a FAILED vessel admission (the base arms `isWindowDragging` BEFORE
     * firing the exit event, so a blocked popup must actively restore the in-window gesture or the
     * zone stays parked with a dead detached state). Worker and main movement ownership must close
     * together; otherwise the next pointer frame still routes through the retired native vessel.
     */
    endWindowDrag() {
        let me = this;

        me.dragProxy && (me.dragProxy.style = {opacity: 1});
        me.isWindowDragging = false;

        Neo.main.addon.DragDrop.setConfigs({isWindowDragging: false, windowId: me.windowId})
    }

    /**
     * @summary A frame another window of the group claims is no boundary crossing of this source.
     *
     * The coordinator resolves claims before the base boundary sampler runs, and a claimed frame
     * belongs to that window ({@link #resolveRemoteDragTransition}): it neither re-enters this window
     * nor exits it, so no vessel is born over a window. The sampler re-arms as if the drag were
     * inside, which makes leaving that window for the desktop an ordinary exit; returning into this
     * window stays an in-window drag.
     * @param {Object} data
     * @returns {Boolean}
     * @protected
     */
    checkWindowBoundary(data) {
        let me          = this,
            remoteClaim = me.dragCoordinator?.pointerClaimArbiter?.resolve?.() ?? null;

        if (remoteClaim) {
            me.isWindowDragging || (me.lastIntersectionRatio = 1);
            return true
        }

        return super.checkWindowBoundary(data)
    }

    /**
     * @summary Stamps ordinary tab-drag payload identity before delegating to {@link Neo.draggable.DragZone#dragStart}.
     *
     * Runs before the main-thread `setConfigs` handshake and `dragStart` event so listeners and early
     * cross-window move frames observe `dockItemId`, `dockSourceOwnershipId`, and `dockSourceWorkspaceId`
     * without waiting for {@link Neo.draggable.container.SortZone#onDragStart} to return. Whole-stack
     * drags stamp their own payload (including `dockGroupNodeId`) before invoking this method.
     * @param {Object} data Drag-start event payload
     * @param {...*}   args Additional arguments forwarded to `super.dragStart`
     * @returns {Promise<void>}
     */
    dragStart(data, ...args) {
        let me   = this,
            item = me.dragComponent;

        if (!me.stackDragActive && item) {
            delete item.dockGroupNodeId;
            delete item.dockItemId;
            item.dockItemId            = me.resolveDraggedItemId();
            item.dockSourceOwnershipId = me.resolveSourceOwnershipId();
            item.dockSourceWorkspaceId = me.dockWorkspaceId
        }

        return super.dragStart(data, ...args)
    }

    /**
     * @summary The target proxy's extent: the dragged tab header's size and the grab offset inside it,
     * so a converted drag enters the target as the same tab-header proxy it showed in its own window.
     * @returns {{height: Number, offsetX: Number, offsetY: Number, width: Number}|null} `null` before
     * the drag element was measured
     * @protected
     */
    getVesselConversionProxyRect() {
        let me   = this,
            rect = me.dragElementRect;

        return rect ? {height: rect.height, offsetX: me.offsetX, offsetY: me.offsetY, width: rect.width} : null
    }

    /**
     * @summary Hands a frame whose pointer another window of the group claims to that window, which
     * carries the drag as this source's own tab-header proxy.
     *
     * A drag shows no window the user did not drag: a vessel riding the hand retires the moment
     * another window takes the pointer, exactly as it does when the drag re-enters the source window
     * (the tear-out re-entry contract: zero model mutation, the pane back home). Nothing is parked —
     * a script can neither hide a window nor move it off the visible work area. Leaving that window
     * for the desktop is a boundary exit again ({@link #checkWindowBoundary}), which acquires a vessel
     * through the ordinary fail-closed admission.
     * @param {Object} frame
     * @param {Object} frame.draggedItem
     * @param {Boolean} frame.pointerInTarget
     * @returns {{engage: Boolean, proxyRect: (Object|undefined)}|null} An engaged record carries the
     *     target proxy's extent ({@link #getVesselConversionProxyRect}); `null` leaves a claim-free frame
     *     to the source or the void, and keeps the generic coordinator path for a source that did not opt in
     *     and for a whole-stack drag, which never rides a vessel and so has nothing to convert.
     */
    resolveRemoteDragTransition({draggedItem, pointerInTarget} = {}) {
        let me = this;

        if (!me.enableVesselConversion || me.stackDragActive || pointerInTarget !== true) {
            return null
        }

        let proxyRect = draggedItem && me.getVesselConversionProxyRect();

        if (!proxyRect) {
            return {engage: false}
        }

        me.isWindowDragging && me.fire('dragBoundaryEntry', {draggedItem: me.dragComponent, proxyRect: null, sortZone: me});

        return {engage: true, proxyRect}
    }

    /**
     * Engages the OS-window pointer-follow embodiment after the host acquired a vessel for a
     * tear-out: the in-window proxy stays alive to capture pointer events but turns invisible,
     * {@link Neo.draggable.container.SortZone#isWindowDragging} arms (which parks the base
     * reorder commit), and the DragDrop main-thread addon takes over moving the popup window with
     * the pointer. The dock-tier mirror of the dashboard SortZone's method — implemented here per
     * the docking design record's contract-not-class constraint (dock surfaces do not inherit the
     * dashboard sort zone). No dashboard layout re-flow: a tab strip's geometry is owned by the
     * committed model projection, which this gesture has not touched.
     * @param {Object} data
     * @param {Number} data.popupHeight
     * @param {Number} data.popupWidth
     * @param {String} data.windowName
     */
    startWindowDrag(data) {
        let me                                    = this,
            {popupHeight, popupWidth, windowName} = data;

        me.dragProxy && (me.dragProxy.style = {opacity: 0});
        me.isWindowDragging = true;

        Neo.main.addon.DragDrop.startWindowDrag({
            popupHeight,
            popupName: windowName,
            popupWidth,
            windowId : me.windowId
        })
    }

    /**
     * Extends the base proxy config (which copies the owner's cls): the dock proxy is a
     * BODY-mounted embodiment (`DragZone#proxyParentId` defaults to `document.body`), so
     * descendant scoping from the dock host cannot reach it — ownership, theme, and the host's
     * active preview language must travel WITH the embodiment instead:
     * - `neo-dock-dragproxy` — the dock-ownership marker. Shared dock skins scope to this,
     *   never to the generic `.neo-dragproxy` every drag system (grid, list, tree) shares.
     * - the NEAREST ancestor theme cls — app theme files project the `--agent-dock-preview-*`
     *   palette aliases onto the theme class, so carrying it makes the aliases resolve ON the
     *   proxy at its body mount. Nearest-first matters: an app can theme-swap an inner root
     *   while `document.body` keeps the boot theme (the Workstation toggle does exactly this),
     *   so `getTheme()` — which resolves the outer boot theme — is only the no-ancestor
     *   fallback. Nearest-ancestor mirrors what the CSS cascade gave the drag source itself.
     * - the host's `neo-preview-lang-*` modifier — the language gate, read off the same
     *   parent chain (the modifier lives on the dock host, an ancestor; the open-selector
     *   contract mirrors `Workstation.view.Workspace#previewLanguage`).
     * @returns {Object}
     */
    getDragProxyConfig() {
        let me       = this,
            config   = super.getDragProxyConfig(),
            cls      = [...config.cls, 'neo-dock-dragproxy'],
            language = null,
            theme    = null,
            parent   = me.owner;

        while (parent && !(language && theme)) {
            let parentCls = parent.cls || [];

            language ??= parentCls.find(item => item.startsWith('neo-preview-lang-'));
            theme    ??= parentCls.find(isThemeClass);

            parent = parent.parent
        }

        theme ??= me.owner.getTheme();

        language                          && cls.push(language);
        theme && !cls.includes(theme) && cls.push(theme);

        return {...config, cls}
    }

    /**
     * Extends the base drag-start: resolves the cross-window coordinator when `sortGroup` is set and
     * `dragCoordinator` is not yet bound, then stamps the cross-window payload identity onto the
     * dragged tab button — `dockItemId` (the dock catalog id), `dockSourceOwnershipId` (the commit
     * authority resolved from the coordinator), and `dockSourceWorkspaceId` (this document's
     * workspace-set key). The coordinator hands exactly this component to a remote target's hooks, so
     * the stamp is what lets the receiving workspace discriminate a foreign drop and compose
     * `transferItem` without any dock knowledge entering the coordinator (§2.3 dock-blind invariant).
     * @param {Object} data Drag-start event payload
     */
    async onDragStart(data) {
        let me = this;

        // A terminal restore/retirement may still be settling after the base has restored layout.
        // Starting a successor in that interval would let the predecessor's exact-window effect
        // mutate the successor generation. Fail shut until the inherited end latch releases.
        if (me.dragEndActive) return;

        if (me.isStackHandleDrag?.(data)) {
            let pathIds     = new Set((data.path || []).map(node => node.id).filter(Boolean)),
                tabButtons  = me.owner.getTabButtons(),
                draggedItem = tabButtons.find(item => pathIds.has(item.id)),
                index       = tabButtons.indexOf(draggedItem);

            if (!draggedItem || index < 0 || !me.dockWorkspaceId) {
                return
            }

            let [toolbarRect] = await Promise.all([
                me.owner?.getDomRect() ?? null,
                me.sortGroup && !me.dragCoordinator ? me.resolveDragCoordinator?.() : null
            ]);

            if (me.isDestroying || me.isDestroyed) return;

            me.set({
                currentIndex         : index,
                dockSourceToolbarRect: toolbarRect ?? null,
                dragComponent        : draggedItem,
                dragElement          : draggedItem.vdom,
                stackDragActive      : true,
                startIndex           : index
            });

            draggedItem.dockGroupNodeId       = me.dockGroupNodeId;
            draggedItem.dockItemId            = me.dockItemIds?.[index] ?? me.dockItemIds?.[0] ?? null;
            draggedItem.dockSourceOwnershipId = me.resolveSourceOwnershipId();
            draggedItem.dockSourceWorkspaceId = me.dockWorkspaceId;

            await me.dragStart(data);

            return
        }

        me.stackDragActive = false;

        // The real toolbar boundary, distinct from the base's tab-only sortBoundaryRect, and the
        // card body the dragged pane fills — the size its vessel opens at, measured now, while
        // the pane is still laid out (the exit admission comes after the host stages it). One
        // pre-gesture measure, off the per-frame hot path.
        let [toolbarRect, cardRect] = await Promise.all([
            me.owner?.getDomRect() ?? null,
            me.owner?.up?.()?.getCardContainer?.()?.getDomRect?.() ?? null,
            me.sortGroup && !me.dragCoordinator ? me.resolveDragCoordinator?.() : null
        ]);

        if (me.isDestroying || me.isDestroyed) return;

        me.dockSourceToolbarRect = toolbarRect;
        me.dockSourceCardRect    = cardRect;

        await super.onDragStart(data);

        if (me.isDestroying || me.isDestroyed) return;

        let item = me.dragComponent;

        if (item) {
            delete item.dockGroupNodeId;
            delete item.dockItemId;
            item.dockItemId            = me.resolveDraggedItemId();
            item.dockSourceOwnershipId = me.resolveSourceOwnershipId();
            item.dockSourceWorkspaceId = me.dockWorkspaceId
        }
    }

    /**
     * @summary Whether this drag originated on the opt-in whole-stack grip.
     *
     * `main.addon.DragDrop#getEventData` preserves the native mousedown element as `target` and
     * its original composed path as `targetPath`, but replaces `path` with the custom `drag:start`
     * event path. That path begins at the draggable tab button, so a nested grip cannot be inferred
     * from it in the production mouse pipeline. Keep all three scans for direct/native callers
     * while treating the preserved target surfaces as the authoritative origin.
     * @param {Object} data drag-start payload with the main-thread DOM path
     * @returns {Boolean}
     * @protected
     */
    isStackHandleDrag(data) {
        let hasMarker = node =>
            Array.isArray(node?.cls) && node.cls.includes('neo-dock-stack-handle');

        return !!this.dockGroupNodeId && (
            hasMarker(data?.target) ||
            (data?.targetPath || []).some(hasMarker) ||
            (data?.path || []).some(hasMarker)
        )
    }

    /**
     * The release-boundary decision {@link #processDragEnd} consumes and {@link #updateReorderPark}
     * previews per move: a release farther than {@link #dockReleaseTolerance} beyond the source toolbar's REAL bounds (any side, any
     * orientation) is dock-gesture territory — the within-toolbar reorder the pointer's PATH
     * recorded while crossing sibling buttons is geometrically void there. Left unvoided, the
     * base commit re-adds the item to its source zone and silently reverts the cross-zone commit
     * (last write wins). Near / in-toolbar releases return false — the base reorder applies.
     * Pure over instance state (no measuring, no side effects) so witnesses can drive it with
     * explicit rects.
     * @param {Object} data
     * @param {Number} data.clientX release viewport x
     * @param {Number} data.clientY release viewport y
     * @returns {Boolean} true = void the tracked reorder (cross-zone territory)
     */
    releaseVoidsReorder({clientX, clientY}) {
        let me                     = this,
            rect                   = me.dockSourceToolbarRect,
            {dockReleaseTolerance} = me;

        if (!rect || !Neo.isNumber(clientX) || !Neo.isNumber(clientY)) return false;

        return clientX < rect.x - dockReleaseTolerance || clientX > rect.x + rect.width  + dockReleaseTolerance
            || clientY < rect.y - dockReleaseTolerance || clientY > rect.y + rect.height + dockReleaseTolerance
    }

    /**
     * §2.3 mandatory source hook: a remote target committed the drop — release the item on the
     * source side. For a dock source that means embodiment cleanup ONLY: the atomic two-document
     * `transferItem` already removed the item from this document (target-side commit), so this
     * hook just arms the one-shot suppression flag {@link #processDragEnd} consumes. No document
     * writes here — the source must never race the executor's commit-or-neither contract.
     * @param {Neo.component.Base} draggedItem
     */
    onRemoteDropOut(draggedItem) {
        this.remoteDropCommitted = true
    }

    /**
     * §2.3 mandatory source hook: a remote target engaged — the source's drag embodiment yields
     * while the target window hosts the hover. On the coordinator path the dock's embodiment is
     * the in-window drag proxy, so suspension is hiding it. (The tear-out popup embodiment closes
     * through its own gesture terminals, never through this remote-target hook.)
     * @param {String} widgetName
     */
    suspendWindowDrag(widgetName) {
        let proxy = this.dragProxy;

        proxy && (proxy.hidden = true)
    }

    /**
     * §2.3 mandatory source hook: the drag left every remote target back into the void — the
     * source embodiment resumes. The in-window proxy un-hides; its position keeps riding the base
     * drag-move stream (the supplied rect matters only for the popup embodiment class).
     * @param {String} widgetName
     * @param {Object} proxyRect
     */
    resumeWindowDrag(widgetName, proxyRect) {
        let proxy = this.dragProxy;

        proxy && (proxy.hidden = false)
    }

    /**
     * @summary Routes a detached dock cancel while its window-drag state is still observable,
     * then delegates to the generic sort-zone cancellation which clears that state and restores
     * the source DOM. The order is load-bearing: the base must reset `isWindowDragging` for its
     * ordinary cancel cleanup, while the host needs the pre-reset fact to retire its live vessel.
     * @param {Object} [data={}]
     * @returns {Promise<void>}
     */
    async onDragCancel(data={}) {
        let me     = this,
            itemId = me.resolveDraggedItemId();

        if (me.isWindowDragging && itemId) {
            me.owner?.up?.()?.fire('dockTearOutCancel', {itemId, sortZone: me, sourceNodeId: me.dockSourceNodeId})
        }

        await super.onDragCancel(data)
    }

    /**
     * @summary Extends the base drag-end: fires a `dockCrossZoneDrop` event on the owner tab.Container (`owner.up()`)
     * carrying the release point + dragged item id. The adapter wires the listener for it — the same
     * tab.Container node whose `moveTo` listener handles the within-container reorder — and its closure holds
     * the dock reducer (the reliable seam: a closure captured at projection time, not a cloned config nor a
     * component-tree walk). Fires BEFORE `super`: the base drag-end resets `startIndex` and its within-reorder
     * commit can trigger a deferred re-projection that destroys this tab container, so firing after would
     * land on a dead component.
     *
     * A drag a remote window committed ({@link #remoteDropCommitted}) suppresses the event for
     * exactly one drag-end: the item already transferred out of this document, so the in-window
     * cross-zone commit path must not fire a second, now-invalid operation. Base cleanup still runs.
     *
     * A drag released while DETACHED ({@link Neo.draggable.container.SortZone#isWindowDragging})
     * outside this window fires `dockTearOutTerminal` instead of the in-window drop — the one signal
     * a host may commit a `detachItem` on. Released inside it, the drag re-enters and drops where the
     * in-window preview showed ({@link #isReleasedInside}). A cancel while detached routes `dockTearOutCancel` from
     * {@link #onDragCancel} BEFORE the generic base clears `isWindowDragging`; this method then
     * emits the regular cancel event after that vessel-cleanup signal.
     *
     * Cross-window gestures close through {@link Neo.manager.DragCoordinator#onDragEnd} FIRST: a
     * release over an engaged remote target commits there, and the coordinator arms
     * {@link #remoteDropCommitted} via {@link #onRemoteDropOut}. Async targets settle before this
     * source chooses its terminal; synchronous targets keep their same-stack continuation.
     * @param {Object} data
     */
    async processDragEnd(data) {
        let me     = this,
            itemId = me.resolveDraggedItemId(),
            // Resolve the tab.Container + fire BEFORE super: the base drag-end tears down the owner linkage
            // AND its within-reorder commit can trigger a deferred re-projection that destroys this tab
            // container — firing after super would land on a dead component. Same node whose `moveTo`
            // listener the adapter wires.
            tabContainer = me.owner?.up?.(),
            {clientX, clientY} = data || {};

        let commitError = null;

        try {
            if (me.enableCrossZoneDrag !== false && me.sortGroup && me.dragComponent) {
                let completion = me.dragCoordinator?.[data.cancelled ? 'onDragCancel' : 'onDragEnd']({
                    draggedItem   : me.dragComponent,
                    sourceSortZone: me
                });

                if (typeof completion?.then === 'function') {
                    await completion
                }
            }
        } catch (error) {
            commitError = error
        }

        if (me.isDestroying || me.isDestroyed) {
            if (commitError) throw commitError;
            return
        }

        if (me.stackDragActive) {
            let terminalItemId = me.dragComponent?.dockItemId ?? itemId ?? null;

            let committed = !data.cancelled && !commitError && me.remoteDropCommitted,
                outcome   = committed ? 'committed' : data.cancelled ? 'cancelled' : 'rejected';

            try {
                tabContainer?.fire('dockStackDragTerminal', {
                    cancelled        : data.cancelled === true,
                    committed,
                    errors           : commitError ? [commitError?.message || String(commitError)] : [],
                    groupNodeId      : me.dockGroupNodeId,
                    itemId           : terminalItemId,
                    outcome,
                    sortZone         : me,
                    sourceWorkspaceId: me.dockWorkspaceId
                })
            } finally {
                me.remoteDropCommitted = false;
                me.dragEnd(data);
                me.set({
                    dragComponent  : null,
                    dragElement    : null,
                    stackDragActive: false,
                    startIndex     : -1
                })
            }

            if (commitError) {
                throw commitError
            }

            return
        }

        if (!data.cancelled && me.enableCrossZoneDrag !== false && me.releaseVoidsReorder(data || {})) {
            me.currentIndex = me.startIndex
        }

        if (data.cancelled) {
            me.remoteDropCommitted = false;
            me.enableCrossZoneDrag !== false && itemId && tabContainer?.fire('dockCrossZoneDragCancel', {itemId, sourceNodeId: me.dockSourceNodeId})
        } else if (!commitError && me.remoteDropCommitted) {
            me.remoteDropCommitted = false
        } else if (me.isWindowDragging && !me.isReleasedInside(data)) {
            // Released while detached — THE terminal a dock host may commit a `detachItem` on
            // (model commit precedes any window close per the choreography contract). The zone
            // itself never mutates documents; deterministic outcome order is cancel → remote
            // transfer → tear-out terminal → in-window cross-zone drop.
            itemId && tabContainer?.fire('dockTearOutTerminal', {clientX, clientY, itemId, sortZone: me, sourceNodeId: me.dockSourceNodeId})
        } else {
            // Released over this window while still detached: the proxy overlap never registered the
            // re-entry, but the host painted its in-window preview under this pointer (onDragMove fires
            // detached too), so that preview is the drop. The vessel retires first, as on any re-entry.
            me.isWindowDragging && me.fire('dragBoundaryEntry', {draggedItem: me.dragComponent, proxyRect: null, sortZone: me});

            if (me.enableCrossZoneDrag !== false && itemId && tabContainer && Neo.isNumber(clientX) && Neo.isNumber(clientY)) {
                tabContainer.fire('dockCrossZoneDrop', {clientX, clientY, itemId, sourceNodeId: me.dockSourceNodeId})
            }
        }

        await super.processDragEnd(data);

        if (commitError) {
            throw commitError
        }
    }

    /**
     * Extends the base drag-move: after the base updates the proxy + sort state, fires a
     * `dockCrossZoneDragMove` event on the owner tab.Container carrying the live pointer + dragged item
     * id, so the owner can compute + render the transient dock-preview affordance under the pointer each
     * frame. Purely additive + reactive — the base owns the proxy and the sort math; the affordance is a
     * consumer of this hover signal, never a parallel drag system. Mirrors the {@link #processDragEnd} drop seam.
     *
     * Cross-window gestures additionally feed {@link Neo.manager.DragCoordinator#onDragMove} in
     * screen space (the base chain has no coordinator delegation of its own): the coordinator
     * arbitrates registered remote targets from this signal and drives the suspend / resume /
     * remote-hover hooks back into this zone. Gated on {@link #enableCrossZoneDrag} and {@link #sortGroup}; the `proxyRect` gate
     * matters too — the move payload carries one exactly while a live drag proxy exists.
     * @param {Object} data
     */
    async onDragMove(data) {
        let me = this;

        // Engage the cross-window coordinator SYNCHRONOUSLY on entry — BEFORE the base sort's awaits
        // (the edge auto-scroll branch awaits `timeout(30)`) — so a release arriving mid-move still
        // finds the engaged remote target: `Neo.manager.DomEvent.fire` does not await drag handlers,
        // and {@link #processDragEnd}'s coordinator-end is likewise synchronous, so the two stay
        // ordered move-before-end regardless of the base suspension. Screen-space engagement is
        // independent of the base's local sort result. `dragCoordinator` is preloaded at
        // {@link #construct}, so this is a synchronous field read, never a drag-time import.
        if (me.enableCrossZoneDrag !== false && me.sortGroup && me.dragComponent && data?.proxyRect && Neo.isNumber(data.screenX)) {
            let coordinatorFrame = {
                draggedItem: me.dragComponent,
                offsetX    : data.offsetX,
                offsetY    : data.offsetY,
                proxyRect  : {
                    height: data.proxyRect.height,
                    width : data.proxyRect.width,
                    x     : data.proxyRect.x,
                    y     : data.proxyRect.y
                },
                screenX       : data.screenX,
                screenY       : data.screenY,
                sourceSortZone: me
            };

            me.dragCoordinator?.onDragMove(coordinatorFrame)
        }

        if (me.stackDragActive) {
            me.dragMove(data);
            return
        }

        me.updateReorderPark(data);

        await super.onDragMove(data);

        let itemId             = me.resolveDraggedItemId(),
            tabContainer       = me.owner?.up?.(),
            {clientX, clientY} = data || {};

        if (me.enableCrossZoneDrag !== false && itemId && tabContainer && Neo.isNumber(clientX) && Neo.isNumber(clientY)) {
            tabContainer.fire('dockCrossZoneDragMove', {clientX, clientY, itemId, sourceNodeId: me.dockSourceNodeId})
        }
    }

    /**
     * @summary Parks the reorder while the pointer is beyond the release band, so the hover shows what the release will do.
     *
     * Entering dock-gesture territory ({@link #releaseVoidsReorder}) walks the tracked switches back to the resting
     * order and arms {@link Neo.draggable.container.SortZone#isReorderParked}; back inside the band the reorder
     * resumes from the live pointer. A strip without dock participation ({@link #enableCrossZoneDrag} `false`)
     * never parks: like a plain tab strip, it follows a loose hand.
     * @param {Object} data The drag-move payload
     * @protected
     */
    updateReorderPark(data) {
        let me = this;

        me.setReorderParked(me.enableCrossZoneDrag !== false && Boolean(me.itemRects) && me.releaseVoidsReorder(data), data)
    }

    /**
     * @summary Whether a release landed inside this window's drag boundary, the area whose drop
     * previews {@link #onDragMove} paints whether the drag is detached or not.
     * @param {Object} data The drag-end payload.
     * @returns {Boolean}
     * @protected
     */
    isReleasedInside({clientX, clientY} = {}) {
        let rect = this.boundaryContainerRect;

        return Boolean(rect) && Neo.isNumber(clientX) && Neo.isNumber(clientY) &&
            clientX >= rect.x && clientX <= (rect.right  ?? rect.x + rect.width) &&
            clientY >= rect.y && clientY <= (rect.bottom ?? rect.y + rect.height)
    }

    /**
     * Resolves the `Neo.manager.DragCoordinator` singleton onto the synchronous {@link #dragCoordinator}
     * handle. When `Neo.manager.DragCoordinator` is already instantiated in the worker (`NeoInstance`),
     * it binds synchronously with zero async tick lag; otherwise it falls back to a cached dynamic
     * import so repeat calls share one load. Kept OUT of module scope so the adapter's static import
     * of this SortZone (for its projected `sortZoneConfig`) does NOT pull the
     * `DragCoordinator → manager.Window` import-time chain (Window's `construct()` touches
     * `Neo.currentWorker.on` at `setupClass`) into environments that never drag, e.g. the unit test
     * loader (which stubs the worker only inside its setup call, after ESM hoists the imports).
     * {@link #construct} warms it for a cross-window zone so drag handlers read it synchronously;
     * {@link #onDragStart} awaits it as a safety net whenever a drag begins before an async load settles.
     * @returns {Promise<Neo.manager.DragCoordinator>}
     */
    resolveDragCoordinator() {
        let me = this;

        if (me.dragCoordinator) {
            return Promise.resolve(me.dragCoordinator)
        }

        if (Neo.typeOf(Neo.manager?.DragCoordinator) === 'NeoInstance') {
            me.dragCoordinator = Neo.manager.DragCoordinator;
            return Promise.resolve(me.dragCoordinator)
        }

        return me._dragCoordinatorPromise ??= import('../../../manager/DragCoordinator.mjs').then(module => {
            if (!me.isDestroying && !me.isDestroyed) {
                me.dragCoordinator = module.default
            }

            return module.default
        })
    }

    /**
     * The commit authority this zone's drags depart from: the ownership the coordinator resolves for this
     * window's registered surface (docking design record §2.3), `null` until the coordinator has loaded or while the
     * host's Group is unresolved. Stamped on the payload at drag start beside `dockSourceWorkspaceId`;
     * the receiving participation re-checks it at commit.
     * @returns {String|null}
     * @protected
     */
    resolveSourceOwnershipId() {
        return this.dragCoordinator?.resolveSourceOwnership?.(this) ?? null
    }
}

/**
 * Fires when this zone ends its own window-drag embodiment for a remote-window handoff or a release back inside the
 * source window.
 * @event dragBoundaryEntry
 * @param {Object}                                       data
 * @param {Neo.component.Base}                           data.draggedItem The dragged tab component
 * @param {null}                                         data.proxyRect   Always null for these transitions
 * @param {Neo.dashboard.dock.interaction.TabSortZone}  data.sortZone    This sort zone
 */

export default Neo.setupClass(TabSortZone);
