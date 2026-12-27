import Base             from '../core/Base.mjs';
import ComponentManager from '../manager/Component.mjs';
import TreeBuilder      from '../util/vdom/TreeBuilder.mjs';
import VDomUtil         from '../util/VDom.mjs';
import VDomUpdate       from '../manager/VDomUpdate.mjs';
import VNodeUtil        from '../util/VNode.mjs';
import {isDescriptor}   from '../core/ConfigSymbols.mjs';

// Load-time binding: may capture `undefined` — a spec file's static imports can evaluate this
// module BEFORE its top-level harness setup() assigns `Neo.currentWorker` (the assignment is
// `??=`, never a replacement, and a surviving SharedWorker realm keeps the SAME worker object
// on reconnect — no world is ever reassigned under a live binding). Safe here ONLY for
// optional-chained per-process environment constants (e.g. `isSharedWorker`); anything mutable
// (counters, event registration) must resolve `Neo.currentWorker` at call time.
const {currentWorker} = Neo;
/** @type {Symbol} Identity of the current initialization attempt on each component. */
const initializationAttempt = Symbol('vnodeInitializationAttempt');
/** @type {Symbol} Active theme-sheet wait (`{cancel, promise}`) in `initVnode()`. */
const themeWait = Symbol('vnodeThemeWait');

/**
 * @summary Mixin that renders a component: `initVnode()` for the first render, `update()` for later changes of its
 * `vdom`.
 *
 * {@link Neo.component.Abstract} mixes it in, so `update()`, `promiseUpdate()`, `silentVdomUpdate` and `updateDepth` of
 * a component come from here.
 * @class Neo.mixin.VdomLifecycle
 * @extends Neo.core.Base
 */
class VdomLifecycle extends Base {
    static config = {
        /**
         * @member {String} className='Neo.mixin.VdomLifecycle'
         * @protected
         */
        className: 'Neo.mixin.VdomLifecycle',
        /**
         * True automatically initializes the vnode of a component after being created inside the init call.
         * Recommended for dialogs & drag-proxies.
         * Top level views should definitely use false.
         * @member {Boolean} autoInitVnode=false
         */
        autoInitVnode: false,
        /**
         * True automatically mounts a component after being rendered.
         * Use this for the top level component of your app.
         * @member {Boolean} autoMount=false
         */
        autoMount: false,
        /**
         * True for one update cycle: the owner changed descendants silently within its `updateDepth`, so the
         * cycle ships that subtree whole instead of sparse, even when children merge into it. Reset at collection.
         * @member {Boolean} denseUpdate=false
         * @protected
         */
        denseUpdate: false,
        /**
         * Internal flag which will get set to true while an update request (worker messages) is in progress
         * @member {Boolean} isVdomUpdating_={[isDescriptor]: true, blueprint: false, value: false}
         * @protected
         * @reactive
         */
        isVdomUpdating_: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * True in case the component is initializing the vnode
         * @member {Boolean} isVnodeInitializing_={[isDescriptor]: true, blueprint: false, value: false}
         * @protected
         * @reactive
         */
        isVnodeInitializing_: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * True in case the component is mounted to the DOM
         * @member {Boolean} mounted_={[isDescriptor]: true, blueprint: false, value: false}
         * @protected
         * @reactive
         */
        mounted_: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * Internal flag set to true while a component has a pending or deferred VDOM update
         * @member {Boolean} needsVdomUpdate_={[isDescriptor]: true, blueprint: false, value: false}
         * @protected
         * @reactive
         */
        needsVdomUpdate_: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * Set this to true for bulk updates. Ensure to set it back to false afterwards.
         * Internally the value will get saved as a number to ensure that child methods won't stop the silent mode too early.
         * @member {Boolean} silentVdomUpdate_={[isDescriptor]: true, blueprint: false, value: false}
         * @reactive
         */
        silentVdomUpdate_: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * Defines the depth of the vdom tree for the next update cycle.
         * - The value 1 will only send the current vdom structure as it is
         * - The value of 2 will include the vdom of direct children
         * - The value of 3 will include the vdom of grandchildren
         * - The value of -1 will include the full tree of any depth
         * @member {Number} updateDepth_={[isDescriptor]: true, blueprint: false, value: 1}
         * @reactive
         */
        updateDepth_: {[isDescriptor]: true, blueprint: false, value: 1},
        /**
         * The component vnode tree. Available after the component got vnodeInitialized.
         * @member {Object|null} vnode_={[isDescriptor]: true, blueprint: false, clone: 'none', cloneOnGet: 'none', isEqual: (a, b) => a === b, value: null}
         * @protected
         * @reactive
         */
        vnode_: {
            [isDescriptor]: true,
            blueprint     : false,
            clone         : 'none',
            cloneOnGet    : 'none',
            isEqual       : (a, b) => a === b, // vnode trees can be huge, and will get compared by the vdom worker.
            value         : null,
        },
        /**
         * True after the component initVnode() method was called. Also fires the vnodeInitialized event.
         * @member {Boolean} vnodeInitialized_={[isDescriptor]: true, blueprint: false, value: false}
         * @protected
         * @reactive
         */
        vnodeInitialized_: {[isDescriptor]: true, blueprint: false, value: false}
    }

    /**
     * Triggered after the vdom pseudo-config got changed
     * @param {Object} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetVdom(value, oldValue) {
        this.updateVdom()
    }

    /**
     * Triggered after the vnode config got changed
     * @param {Object} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetVnode(value, oldValue) {
        value && this.syncVnodeTree()
    }

    /**
     * Triggered after the vnodeInitialized config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetVnodeInitialized(value, oldValue) {
        let me = this;

        if (value) {
            me.fire('vnodeInitialized', me.id);

            if (me.needsVdomUpdate) {
                me.update()
            }
        }
    }

    /**
     * Runs when a render has given this component a new vnode: its own render, or an ancestor's that covered it
     * (see {@link #syncVnodeTree}). The vnode is the one that render diffed against, so a component whose DOM
     * changed after the render collected its payload corrects the vnode here, unless `deltas` show the render
     * wrote that DOM state itself.
     * @param {Object[]|null} deltas What the render wrote, null for a first render, which built the DOM from the vnode
     * @protected
     */
    afterVnodeSync(deltas) {}

    /**
     * @summary Whether the next payload of this component shows one whose theme sheets are still on their way.
     * @param {Number} [depth=this.updateDepth]
     * @returns {Boolean}
     */
    awaitsThemeFiles(depth=this.updateDepth) {
        let me                           = this,
            {isMiddleware, unitTestMode} = Neo.config,
            // Resolved at call time, see the module-load binding above
            worker                       = Neo.currentWorker,
            mergedChildIds;

        if (isMiddleware || unitTestMode || !worker.countLoadingThemeFiles) {
            return false
        }

        mergedChildIds = depth !== 1 && !me.denseUpdate ? VDomUpdate.getMergedChildIds(me.id) : null;

        return worker.awaitsThemeFiles(me.windowId, TreeBuilder.getShownComponents({
            boundaryIds: VDomUpdate.getWaitingScopes(me), component: me, depth, mergedChildIds
        }))
    }

    /**
     * @summary Cancels a theme-deferred or in-flight `initVnode()` attempt before its DOM insert lands,
     * releasing its `VDomUpdate` registry state so a subsequent mount starts cleanly.
     * @protected
     */
    cancelInitVnode() {
        let me = this;

        me[themeWait]?.cancel();

        if (!me[initializationAttempt]) {
            return
        }

        delete me[initializationAttempt];
        me.releaseInitVnode(() => VDomUpdate.executePromiseCallbacks(me.id, {deltas: []}))
    }

    /**
     * @summary Creates a VNode tree via `Neo.vdom.Helper.create` and, when `autoMount` runs without a VDom worker,
     * awaits a confirmed `insertNode` on Main before invoking `afterCreate` so vnode adoption never runs ahead of the DOM.
     * @param {Object} config
     * @param {String} [config.appName=this.appName]
     * @param {Boolean} [config.autoMount]
     * @param {String} [config.parentId]
     * @param {Number} [config.parentIndex]
     * @param {Object} config.vdom
     * @param {Number|String} [config.windowId=this.windowId]
     * @param {Function} [afterCreate] Invoked with `data` after DOM insertion is acknowledged (or after `Helper.create` when `!autoMount`)
     * @returns {Promise<Object|null>}
     */
    async createVnodeTree(config, afterCreate) {
        const me            = this,
              attempt       = me[initializationAttempt],
              registered    = Boolean(me.id && Neo.getComponent(me.id) === me),
              isLiveAttempt = () => !me.isDestroyed
                  && (registered ? Neo.getComponent(me.id) === me : !me.id || !Neo.getComponent(me.id))
                  && me[initializationAttempt] === attempt,
              windowId      = config.windowId ?? me.windowId,
              createOpts    = {
                  ...config,
                  appName: config.appName ?? me.appName,
                  windowId
              };

        if (!Neo.config.useVdomWorker) {
            let helper = Neo.vdom?.Helper;

            if (Neo.currentWorker?.vdomHelperPromise) {
                await Neo.currentWorker.vdomHelperPromise;
                helper = Neo.vdom?.Helper
            } else if (!helper) {
                ({default: helper} = await import('../vdom/Helper.mjs'))
            }

            if (helper?.isReady === false && typeof helper.ready === 'function') {
                await helper.ready()
            }

            if (typeof helper?.importUtil === 'function' && (
                Neo.config.useDomApiRenderer ? !Neo.vdom?.util?.DomApiVnodeCreator : !Neo.vdom?.util?.StringFromVnode
            )) {
                await helper.importUtil()
            }

            if (!isLiveAttempt()) {
                return null
            }
        }

        const data = await Promise.resolve(Neo.vdom.Helper.create(createOpts));

        if (!isLiveAttempt()) {
            return null
        }

        if (createOpts.autoMount && !Neo.config.useVdomWorker) {
            const insertId = data.vnode?.id ?? createOpts.vdom?.id,
                  deltas   = [{
                      action   : 'insertNode',
                      id       : insertId,
                      index    : createOpts.parentIndex ?? Number.MAX_SAFE_INTEGER,
                      outerHTML: data.outerHTML,
                      parentId : createOpts.parentId,
                      vnode    : data.vnode
                  }];

            data.deltas = deltas;

            const ack = await Neo.applyDeltas(windowId, deltas);

            if (!isLiveAttempt()) {
                return null
            }

            if (ack?.inserted === false || ack?.skippedInserts > 0) {
                throw new Error(`Initial mount insertNode skipped for "${insertId}" (parentId: "${createOpts.parentId}")`)
            }
        }

        afterCreate?.(data);

        return data
    }

    /**
     * Creates a lightweight, serializable placeholder for this component, intended for injection
     * into the VDOM of other components.
     *
     * This is the **only recommended way** to nest a component within another component's VDOM tree.
     * Directly embedding one component's full `vdom` object into another's is an anti-pattern
     * that violates the principle of scoped VDOM, leading to unpredictable rendering behavior
     * and making updates inefficient.
     *
     * At its core, the returned object contains a `componentId` that uniquely identifies the
     * component instance. In cases where a component's structure is wrapped by another element
     * (e.g., a Button in a Table Header being wrapped by a `<td>`), the reference will also
     * include the wrapper's `id`. This happens when a component uses `getVdomRoot()` to
     * designate a deeper node as its logical root, causing the component's `id` and its
     * VDOM root's `id` to differ. The Engine uses this dual-ID reference to correctly
     * assemble the final VDOM tree.
     *
     * @returns {{componentId: String, id: String|undefined}} The VDOM reference object.
     */
    createVdomReference() {
        let me        = this,
            reference = {componentId: me.id},
            vdomId    = me.vdom.id;

        if (vdomId && me.id !== vdomId) {
            reference.id = vdomId
        }

        return reference
    }

    /**
     * Ensures that the root VDOM node and its wrapper (if any) have stable, unique IDs
     * derived from the component instance ID. This prevents auto-generated ID collisions
     * in `ComponentManager.wrapperNodes`.
     * @protected
     */
    ensureStableIds() {
        const
            me       = this,
            vdom     = me.vdom,
            vdomRoot = me.getVdomRoot();

        if (vdomRoot) {
            vdomRoot.id = me.id;

            if (vdom !== vdomRoot) {
                vdom.id = me.id + '__wrapper'
            }
        }
    }

    /**
     * @summary Publishes a disjoint VDOM batch with per-root protection and all-root adoption before settlement.
     *
     * **Teleportation / Batched Disjoint Updates:**
     * This method implements the core logic for "Teleportation". Instead of merging child updates
     * into the parent's VDOM tree (which requires expanding the parent's tree to reach the child),
     * we collect all merged child updates and send them as a **batch of disjoint payloads**.
     *
     * 1. **Recursive Collection:** We recursively collect all `mergedChildIds` from the component
     *    and its descendants.
     * 2. **Disjoint Payloads:** Each component retains its configured update depth. The VDOM
     *    engine updates additional roots directly without requiring the initiator to bridge to them.
     * 3. **Boundary Planning:** A root is absorbed only when its nearest emitted ancestor's payload
     *    carries its whole scope ({@link #carriesScope}); every other root is emitted. Each payload stops at
     *    the other emitted roots, leaving them as references in both trees, so every subtree is diffed
     *    by exactly one payload.
     * 4. **Flight Ownership:** Protect emitted and sparse-absorbed roots at their captured depths until
     *    all returned trees are adopted. Each protected root owns its settlement; a dead carrier cancels live
     *    co-roots with an error, never their destroy sentinel. Outcomes release deferred updates.
     * 5. **Window Routing:** The deltas go to the window the payload was collected in, even when the
     *    component moves windows before they are sent.
     *
     * @param {function} [resolve] used by promiseUpdate()
     * @param {function} [reject] used by promiseUpdate()
     * @private
     */
    async executeVdomUpdate(resolve, reject) {
        let me                      = this,
            inFlightScopes          = new Map([[me.id, me]]),
            componentMergedChildren = new Map();

        /** @summary Removes only retired flight participants and the exact merge entries this batch collected. */
        const discardReplacedScopes = () => {
            for (const [id, component] of inFlightScopes) {
                if (Neo.getComponent(id) !== component) {
                    inFlightScopes.delete(id);

                    for (const [ownerId, collected] of componentMergedChildren) {
                        const entry    = collected.get(id),
                              children = VDomUpdate.mergedCallbackMap.get(ownerId)?.children;

                        collected.delete(id);
                        if (entry && children?.get(id) === entry) children.delete(id)
                    }
                }
            }
        };

        (resolve || reject) && VDomUpdate.addPromiseCallback(me.id, resolve, reject);

        me.isVdomUpdating = true;
        // Centralize in-flight state
        VDomUpdate.registerInFlightUpdate(me.id, me.updateDepth);

        try {
            // We need to ensure that the task queue is empty before collecting payloads.
            // This is critical for cases where a component state change (triggering update)
            // is followed immediately by a structural change (e.g. remove) in the same tick.
            // The owned timeout preserves that task boundary and cancels if this component is destroyed.
            VDomUpdate.awaitingCollectionSet.add(me.id);
            await me.timeout(1);
            VDomUpdate.awaitingCollectionSet.delete(me.id);

            // IMPORTANT: In a multi-window SharedWorker environment, we must NOT batch updates from components that
            // have moved to a different window. Doing so would cause deltas meant for Window B to be sent to Window A.
            // They leave the batch and run a flight of their own.
            const isApart = child => VDomUpdate.canFlyAlone(child),
                  leaving = VDomUpdate.detachMerged(me.id, child => child.windowId !== me.windowId),
                  release = () => leaving.forEach(child => {
                      !child.isDestroyed && !child.isVdomUpdating && child.needsVdomUpdate && child.update()
                  });

            // A scope that waits for theme sheets leaves the batch as well, if it can draw itself. What joined it
            // doesn't wait with it.
            for (const {id} of VDomUpdate.detachMerged(me.id, child => child.awaitsThemeFiles() && isApart(child))) {
                VDomUpdate.awaitThemeFiles(id);
                leaving.push(...VDomUpdate.detachMerged(id, isApart))
            }

            const merged = me.mergeIntoParentUpdate(me.parentId, 1, me.id),
                  waits  = !merged && me.awaitsThemeFiles();

            waits && leaving.push(...VDomUpdate.detachMerged(me.id, isApart));

            if (merged || waits || me.isParentUpdating(me.parentId)) {
                const id          = me.id,
                      postUpdates = VDomUpdate.postUpdateQueueMap.get(id) ?? null,
                      preUpdate   = VDomUpdate.preUpdateMap.get(id) ?? null;
                let failure;

                postUpdates && VDomUpdate.postUpdateQueueMap.remove(postUpdates);
                preUpdate   && VDomUpdate.preUpdateMap.delete(id);
                inFlightScopes.clear();
                VDomUpdate.unregisterInFlightUpdate(id);
                me.isVdomUpdating  = false;
                me.needsVdomUpdate = true;

                waits && VDomUpdate.awaitThemeFiles(id);
                release();

                if (Neo.getComponent(id) === me && !me.isDestroyed) {
                    try {
                        VDomUpdate.triggerPostUpdates(id, postUpdates)
                    } catch (error) {
                        failure = {error}
                    }
                }

                if (Neo.getComponent(id) === me && !me.isDestroyed) {
                    try {
                        VDomUpdate.executePreUpdates(id, preUpdate)
                    } catch (error) {
                        failure ||= {error}
                    }
                }

                if (failure) {
                    let reported = false;

                    if (Neo.getComponent(id) === me && !me.isDestroyed && !me.isVdomUpdating) {
                        reported = VDomUpdate.promiseCallbackMap.get(id)?.some(entry => typeof entry.reject === 'function');
                        try {
                            VDomUpdate.rejectPromiseCallbacks(id, failure.error)
                        } catch (error) {
                            console.error('vdom callback rejection failed', id, error)
                        }
                    }

                    reported || console.error('vdom settlement failed', id, failure.error)
                }

                // Refresh merge depth if a silent preUpdate widened updateDepth without calling update()
                if (preUpdate && merged && Neo.getComponent(id) === me && !me.isDestroyed && !me.isVdomUpdating) {
                    if (!me.mergeIntoParentUpdate(me.parentId) && !me.silentVdomUpdate && me.needsVdomUpdate) {
                        me.update()
                    }
                }

                return
            }

            const
                updates    = {},
                scopes     = new Map(), // collected id → the merged ids its payload expands, in collection order
                waitingIds = VDomUpdate.getWaitingScopes(me),
                depths     = new Map([...waitingIds].map(id => [id, 0])), // they have no payload here
                processed  = new Set(waitingIds); // Prevent duplicates and cycles

            let absorbedMeta, sparseScopes, absorbedScopes;

            const collectScopes = (componentId) => {
                if (processed.has(componentId)) return;
                processed.add(componentId);

                const component = Neo.getComponent(componentId);
                if (!component || component.isDestroyed) return;

                // Skip unmounted components. They will be expanded by the Parent's TreeBuilder
                // and handled via the Parent's resolveVdomUpdate -> syncVnodeTree.
                if (!component.vnode) return;

                // For every component, we check its own merged children
                const mergedChildIds = VDomUpdate.getMergedChildIds(componentId);

                // The path to a merged child can lead through a scope that waits
                mergedChildIds && waitingIds.forEach(id => mergedChildIds.delete(id));

                // Track depth for collision filtering
                depths.set(componentId, component.updateDepth);
                VDomUpdate.awaitingThemeSet.delete(componentId);

                // Snapshot the merged children we are about to process.
                // This prevents race conditions where a child merges *after* collection but *before* resolution,
                // causing it to be acknowledged/cleared without actually being updated.
                // The same rule for promises: what is parked NOW is what this payload carries, so this flight settles
                // exactly that. A promiseUpdate() arriving afterwards describes a change this payload does not hold,
                // and waits for the flight that does — the one `needsVdomUpdate` triggers. A merged child is claimed
                // where it is marked collected, because a child skipped below for having no vnode yet is still expanded
                // into this payload.
                VDomUpdate.claimPromiseCallbacks(componentId);

                if (mergedChildIds) {
                    const entries = VDomUpdate.mergedCallbackMap.get(componentId).children;
                    componentMergedChildren.set(componentId, new Map(
                        [...mergedChildIds].map(childId => [childId, entries.get(childId)])
                    ));
                    VDomUpdate.markMergedCollected(componentId, mergedChildIds);
                    mergedChildIds.forEach(childId => VDomUpdate.claimPromiseCallbacks(childId))
                }

                // Generate payload for this component.
                // - Depth 1 (Teleportation): Pass ids=null to force disjoint/pruned payload.
                // - Depth > 1 (Hybrid): Pass ids=mergedChildIds to enable Sparse Tree generation (pruning clean siblings).
                //   Note: Depth -1 (Full Tree) ignores ids and is always Dense.
                // - `denseUpdate`: the owner changed descendants silently, so nothing within its depth is clean.
                const ids = component.updateDepth !== 1 && !component.denseUpdate ? mergedChildIds : null;

                // Capture the actual sparse scope before payload creation resets depth and denseUpdate.
                if (ids && component.updateDepth !== -1) {
                    (sparseScopes ||= new Map()).set(componentId, ids)
                }

                scopes.set(componentId, ids);

                // Recursively collect merged children
                if (mergedChildIds) {
                    for (const childId of mergedChildIds) {
                        collectScopes(childId)
                    }
                }

                VDomUpdate.collectMoves({owner: component, ids, waitingIds})?.forEach(collectScopes)
            };

            // Start collection from the root of the update (me)
            collectScopes(me.id);

            // Boundary Planning: a root is absorbed only when its nearest emitted ancestor's payload carries its
            // whole scope, so ancestors decide first. Every emitted root then bounds the other payloads.
            // A scope that waits for sheets bounds them as well: it has no payload yet, and draws its subtree alone.
            const emitted = new Set(waitingIds),
                  levelOf = id => {let level = 0, item = Neo.getComponent(id); while ((item = item.parent)) level++; return level},
                  levels  = new Map([...scopes.keys()].map(id => [id, levelOf(id)]));

            for (const id of [...scopes.keys()].sort((a, b) => levels.get(a) - levels.get(b))) {
                let ancestor = Neo.getComponent(id).parent,
                    distance = 1;

                while (ancestor && !emitted.has(ancestor.id)) {
                    ancestor = ancestor.parent;
                    distance++
                }

                const ancestorDepth = ancestor && depths.get(ancestor.id);

                if (ancestor?.carriesScope(ancestorDepth, sparseScopes?.get(ancestor.id), distance, id, depths.get(id), sparseScopes?.has(id))) {
                    // A leapfrogged root still needs its own protection beyond the ancestor's depth.
                    if ((ancestorDepth !== -1 && ancestorDepth <= distance) || componentMergedChildren.has(id)) {
                        (absorbedScopes ||= []).push(id)
                    }
                } else {
                    emitted.add(id)
                }
            }

            // Collection order: a container clears its descendants' needsVdomUpdate as its payload is built.
            for (const [id, ids] of scopes) {
                // We pass null as the second arg to respect the component's configured updateDepth.
                const payload = Neo.getComponent(id).getVdomUpdatePayload(ids, null, emitted.size > 1 ? emitted : null);

                if (emitted.has(id)) {
                    updates[id] = payload
                } else if (payload.meta) {
                    // An absorbed root's changes travel in its carrier's payload, so its meta travels with the batch
                    (absorbedMeta ||= {})[id] = payload.meta
                }
            }

            // What these payloads would have drawn of a scope that waits goes over to its own
            for (const id of waitingIds) {
                const component = Neo.getComponent(id);
                let   ancestor  = component,
                      distance  = 0;

                component._needsVdomUpdate = true;

                while ((ancestor = ancestor.parent)) {
                    const depth = depths.get(ancestor.id);

                    distance++;

                    if (scopes.has(ancestor.id) && ancestor.carriesScope(depth, sparseScopes?.get(ancestor.id), distance, id, 1, false)) {
                        component.updateDepth = depth === -1 ? -1 : depth - distance;
                        component.denseUpdate = true
                    }
                }
            }

            // Absorbing a payload must not retire the scope that owns late writes and callbacks.
            const emittedRoots   = Object.keys(updates),
                  protectedRoots = [...emittedRoots];
            if (absorbedScopes) {
                for (const id of absorbedScopes) protectedRoots.push(id)
            }

            for (const id of protectedRoots) {
                const component = Neo.getComponent(id);

                component.isVdomUpdating = true;
                VDomUpdate.registerInFlightUpdate(id, depths.get(id));
                inFlightScopes.set(id, component)
            }

            // A protected root owns its callbacks; carrier destruction must not settle it as a child.
            for (const [ownerId, collected] of componentMergedChildren) {
                const children = VDomUpdate.mergedCallbackMap.get(ownerId)?.children;

                for (const [childId, entry] of collected) {
                    if (childId !== ownerId && inFlightScopes.has(childId)) {
                        collected.delete(childId);
                        if (entry && children?.get(childId) === entry) children.delete(childId)
                    }
                }
            }

            release();

            const {windowId} = me,
                  batchData  = {updates};

            if (absorbedMeta) {
                batchData.meta = absorbedMeta
            }

            // CRITICAL: SharedWorker Context Injection
            // This block MUST NOT be removed or simplified.
            // In a SharedWorker environment, the VDOM worker needs to know WHICH window
            // initiated the update to route the reply and DOM deltas correctly.
            // Without `windowId` and `appName`, `RemoteMethodAccess` cannot determine the target,
            // causing cross-window operations (like dragging a component to a new window) to fail silently.
            if (currentWorker?.isSharedWorker) {
                batchData.appName  = me.appName;
                batchData.windowId = windowId
            }

            /**
             * Optional hook that fires immediately before the VDOM payload is sent to the VDOM worker.
             * This is useful for telemetry (e.g., Performance tracking) as it excludes the synchronous
             * queue wait time of the App worker and strictly measures the cross-thread roundtrip.
             */
            for (const id of emittedRoots) {
                inFlightScopes.get(id)?.beforeExecuteVdomUpdate?.()
            }

            const response = await Promise.resolve(Neo.vdom.Helper.updateBatch(batchData));

            if (me.isDestroyed) throw Neo.isDestroyed;

            discardReplacedScopes();

            for (const id of emittedRoots) {
                if (inFlightScopes.has(id) && !Object.hasOwn(response.vnodes, id)) {
                    throw new Error('VDOM batch reply omitted an emitted root')
                }
            }

            const hasMeta = Object.keys(response.meta || {}).length > 0;

            if (!Neo.config.useVdomWorker && me.id && !me.isDestroyed && (response.deltas?.length > 0 || hasMeta)) {
                await Neo.applyDeltas(windowId, response.deltas || [], hasMeta ? response.meta : undefined);

                if (me.isDestroyed) throw Neo.isDestroyed;

                discardReplacedScopes()
            }

            /**
             * Optional hook invoked for each live emitted root after Main Thread DOM delta paint,
             * initiator/replaced-scope destruction checks, and reply-completeness validation.
             */
            for (const id of emittedRoots) {
                const root = inFlightScopes.get(id);
                if (root && !root.isDestroyed) {
                    root.afterExecuteVdomUpdate?.()
                }
            }

            // Component could be destroyed while the update is running: a stale success payload
            // from a destroyed flight must never apply deltas or distribute vnodes.
            if (me.id && !me.isDestroyed) {

                // Adopt every root before any callback or post-update can start another flight.
                const completed = new Map();
                for (const id in response.vnodes) {
                    if (Object.hasOwn(response.vnodes, id)) {
                        const vnode     = response.vnodes[id];
                        const component = inFlightScopes.get(id);

                        if (component && !component.isDestroyed) {
                            // A sibling root may have unmounted this component while its flight
                            // was in the air: adopting a non-null late tree would leave an
                            // unmounted component owning a vnode, so the next insert sends a
                            // neoIgnore placeholder. A null removeDom landing must not skip, or
                            // the parked old tree emits a placeholder on re-expand; both settle.
                            if (vnode && !component.mounted) {
                                completed.set(id, component);
                                continue
                            }

                            // Silent, since afterSetVnode() cannot pass the deltas the sync hands to every
                            // component this vnode carries (see afterVnodeSync())
                            const previousVnode = component._vnode;
                            component._vnode = vnode;
                            component.syncVnodeTree(vnode, response.deltas || [], previousVnode);

                            completed.set(id, component)
                        }
                    }
                }

                // Absorbed scopes adopt through the covering root; they still own their settlement.
                // A skipped initiator also retires here, leaving callbacks never claimed by a payload parked.
                for (const [id, component] of inFlightScopes) {
                    if (!Object.hasOwn(updates, id) && !component.isDestroyed) {
                        completed.set(id, component)
                    }
                }

                discardReplacedScopes();
                for (const [id, component] of completed) {
                    if (Neo.getComponent(id) !== component) discardReplacedScopes();
                    if (!inFlightScopes.has(id)) continue;
                    inFlightScopes.delete(id);
                    component.resolveVdomUpdate({
                        deltas: response.deltas,
                        vnode : Object.hasOwn(response.vnodes, id) ? response.vnodes[id] : component.vnode
                    }, componentMergedChildren.has(id) ? new Set(componentMergedChildren.get(id).keys()) : null)
                }
            }
        } catch (err) {
            VDomUpdate.awaitingCollectionSet.delete(me.id);
            discardReplacedScopes();
            const failedScopes = [...inFlightScopes];
            inFlightScopes.clear();

            for (const [id, component] of failedScopes) {
                component.isVdomUpdating = false;
                VDomUpdate.unregisterInFlightUpdate(id)
            }

            // Only the destroyed instance receives its sentinel; live roots receive a batch cancellation.
            const failureReason = err === Neo.isDestroyed
                ? new Error('VDOM batch canceled by a destroyed component') : err;

            // Rejection releases every root without acknowledging a vnode it did not receive.
            (failedScopes.length === 0 && err === Neo.isDestroyed) || Neo.currentWorker?.isDeparture?.(err)
                || failedScopes.some(([id]) => VDomUpdate.hasPromiseCallbacks(id))
                || console.error('vdom update failed', me.id, failureReason);

            for (const [id] of failedScopes) {
                VDomUpdate.rejectCallbacks(id, failureReason);
                VDomUpdate.triggerPostUpdates(id)
            }

            // A write queued during this flight still needs a fresh payload after either outcome.
            for (const [, component] of failedScopes) {
                if (!component.isDestroyed && component.needsVdomUpdate) {
                    component.update()
                }
            }
        }
    }

    /**
     * Honors different item roots for mount / render OPs
     * @returns {String}
     */
    getMountedParentId() {
        let parentId  = this.parentId,
            parent    = Neo.getComponent(parentId),
            itemsRoot = parent?.getVdomItemsRoot?.();

        return itemsRoot ? itemsRoot.id : parentId
    }

    /**
     * Calculate the real parentIndex inside the DOM
     * @returns {Number|undefined}
     */
    getMountedParentIndex() {
        let parent = this.parent,
            items  = parent?.items || [],
            i      = 0,
            index  = 0,
            len    = items.length,
            item;

        for (; i < len; i++) {
            item = items[i];

            if (item === this) {
                return index
            }

            if (!item.hidden && item.hideMode === 'removeDom') {
                index++
            }
        }
    }

    /**
     * Generates the update payload for this component.
     *
     * **Meta Payload Concept:**
     * If a component implements a `getVdomUpdateMeta()` method, its returned object will be
     * attached to the update payload as `meta`. This allows the App Worker to send contextual state
     * (e.g., the specific `scrollTop` value the VDOM was calculated against) alongside the VDOM deltas
     * to the Main Thread. The Main Thread's `DeltaUpdates` singleton fires an `update` event before
     * applying deltas, allowing addons (like optical pinning) to read this `meta` data and dynamically
     * adjust the deltas (like `translate3d` transforms) based on the *current* Main Thread state
     * before they are painted, and an `updated` event after them. The meta is read once per payload: when
     * another root's payload absorbs this one, the meta still travels with the batch.
     *
     * @param {Set<String>|null} mergedChildIds
     * @param {Number} [depth] Override the update depth
     * @param {Set<String>|null} [boundaryIds=null] Roots of the same batch, left as references in both trees
     * @returns {Object} opts
     */
    getVdomUpdatePayload(mergedChildIds, depth, boundaryIds=null) {
        let me            = this,
            updateDepth   = depth ?? me.updateDepth,
            {vdom, vnode} = me,
            opts          = {
                vdom : TreeBuilder.getVdomTree(vdom,   updateDepth, mergedChildIds, boundaryIds, me),
                vnode: TreeBuilder.getVnodeTree(vnode, updateDepth, mergedChildIds, boundaryIds)
            };

        if (currentWorker?.isSharedWorker) {
            opts.appName  = me.appName;
            opts.windowId = me.windowId
        }

        if (me.getVdomUpdateMeta) {
            opts.meta = me.getVdomUpdateMeta()
        }

        // We cannot set the config directly => it could already be false, and we still want to pass it into subtrees.
        // Only what this payload carries is up to date: descendants within its depth, and the merged children it
        // expands at their own depth. A deeper descendant keeps its flag, the wake of an update still owed to it
        me._needsVdomUpdate = false;
        me.afterSetNeedsVdomUpdate?.(false, true, updateDepth);

        mergedChildIds?.forEach(childId => {
            const child = Neo.getComponent(childId);

            if (child) {
                child._needsVdomUpdate = false;
                child.afterSetNeedsVdomUpdate?.(false, true, child.updateDepth)
            }
        });

        // Reset the updateDepth and denseUpdate to their defaults for the next update cycle
        me._updateDepth = me.constructor.config.updateDepth;
        me.denseUpdate  = false;

        return opts
    }

    /**
     * Search a vdom child node by id for a given vdom tree
     * @param {String} id
     * @param {Object} vdom=this.vdom
     * @returns {Object}
     */
    getVdomChild(id, vdom=this.vdom) {
        return VDomUtil.find(vdom, id)?.vdom
    }

    /**
     * Specify a different vdom root if needed to apply the top level style attributes on a different level.
     * Make sure to use getVnodeRoot() as well, to keep the vdom & vnode trees in sync.
     * @returns {Object} The new vdom root
     */
    getVdomRoot() {
        return this.vdom
    }

    /**
     * Specify a different vnode root if needed to apply the top level style attributes on a different level.
     * Make sure to use getVdomRoot() as well, to keep the vdom & vnode trees in sync.
     * @returns {Object} The new vnode root
     */
    getVnodeRoot() {
        return this.vnode
    }

    /**
     * Triggered after the updateDepth config got changed.
     *
     * A depth escalation that arrives while this component's own update is already in flight must
     * reach the collision check, not only the payload. `Component#show()` is the canonical case: it
     * sets `parent.updateDepth = -1` because a floating widget mounting into its parent needs the
     * full tree, and it can land inside the parent's collection yield. The payload then widens while
     * {@link Neo.manager.VDomUpdate#getInFlightUpdateDepth} still reports the depth the cycle
     * started with — so `isParentUpdating` and `hasUpdateCollision`, which both read the registry,
     * answer every caller from a scope the payload no longer has.
     *
     * Widening only — see {@link Neo.manager.VDomUpdate#escalateInFlightUpdate}. The escalation
     * itself is left completely alone; the payload keeps the scope `show()` asked for.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetUpdateDepth(value, oldValue) {
        // `getVdomUpdatePayload` resets the depth by writing `_updateDepth` directly, which does not
        // reach this hook — so a collection reset can never narrow a flight that is still open.
        this.isVdomUpdating && VDomUpdate.escalateInFlightUpdate(this.id, value)
    }

    /**
     * Checks if a child update can be merged into a parent update.
     *
     * **Merge Strategy (Optimization):**
     * We allow merging regardless of distance (Teleportation).
     * The `executeVdomUpdate` logic will distinguish between Connected (merged into tree)
     * and Disjoint (batched separately) updates.
     *
     * @param {Number} updateDepth
     * @param {Number} distance
     * @returns {Boolean}
     */
    canMergeUpdate(updateDepth, distance) {
        return true
    }

    /**
     * @summary Whether this component's payload, as captured for a batch, carries a collected root's whole scope.
     *
     * A full-depth payload carries everything. A sparse payload expands only its allowlist, and a dense one
     * every component above its depth. Reaching a root carries the root's own nodes, which is all a depth-1
     * or sparse root holds: a sparse root's allowlist members are collected and decided on their own. A dense
     * root of depth c at distance k fits a dense depth-d payload only when k + c <= d.
     * @param {Number} depth This component's captured update depth
     * @param {Set<String>|undefined} ids This component's allowlist, when its payload is sparse
     * @param {Number} distance The root's distance below this component
     * @param {String} rootId
     * @param {Number} rootDepth
     * @param {Boolean} rootSparse
     * @returns {Boolean}
     */
    carriesScope(depth, ids, distance, rootId, rootDepth, rootSparse) {
        if (depth === -1) return true;
        if (ids ? !ids.has(rootId) : depth <= distance) return false;

        return rootDepth === 1 || rootSparse || (!ids && rootDepth !== -1 && distance + rootDepth <= depth)
    }

    /**
     * Checks if a given updateDepth & distance would result in an update collision.
     * The check must use `<` because `updateDepth` is 1-based.
     *
     * **Scoped VDOM Update Rationale:**
     * - `updateDepth: 1` means the update is scoped to the component itself.
     * - The Parent's VDOM payload naturally contains only its own structure and **reference nodes**
     *   (placeholders) for its children (e.g. `{componentId: '...'}`).
     * - At Depth 1, these references are **not expanded** into the children's full VDOM trees.
     * - Therefore, a Parent (Depth 1) update and a Child update operate on **disjoint** sets of DOM nodes.
     * - They **do not collide** and **should not merge**. They should run as independent, parallel updates.
     *
     * - A direct child is at `distance: 1`.
     * Therefore, an update with depth 1 should NOT collide with a child at distance 1 (1 < 1 is false).
     *
     * @param {Number} updateDepth
     * @param {Number} distance
     * @returns {Boolean}
     */
    hasUpdateCollision(updateDepth, distance) {
        return updateDepth === -1 ? true : distance < updateDepth
    }

    /**
     * Creates the vnode tree for this component and mounts the component in case
     * - you pass true for the mount param
     * - or the autoMount config is set to true
     *
     * Lifecycle contract for awaiting callers: the returned promise settles when the REAL
     * attempt settles. A theme-file deferral chains through the re-entered attempt instead of
     * resolving early. Failure retires only this attempt, rejects its parked requests and retries
     * dirty mounted work; a newer initialization or flight retains its state and callbacks.
     * A retired owner settles a theme-deferred attempt without starting a render.
     * @param {Boolean} [mount] Mount the DOM after the vnode got created
     * @returns {Promise<any>} If getting there, we return the data from vdom.Helper: create(), containing the vnode.
     */
    async initVnode(mount) {
        let me                                      = this,
            autoMount                               = mount || me.autoMount,
            {app, id}                               = me,
            {allowVdomUpdatesInTests, unitTestMode} = Neo.config;

        if (unitTestMode && !allowVdomUpdatesInTests) return;

        // Verify that the critical rendering path => CSS files for the new tree is in place.
        // Deferred is not done: the returned promise settles only when the re-entered attempt
        // settles (chained recursively across repeated deferrals), so an awaiting caller — and
        // any caller-side single-flight latch — tracks the REAL mount attempt instead of a
        // wrapper that resolves before the work begins. Rejections propagate through the chain
        // for the same reason.
        // Resolve `Neo.currentWorker` at CALL time, never via the module-load binding: import
        // order can evaluate this module before the harness setup() assigns the worker, so the
        // load-time capture may be `undefined` — a binding-read here then throws through the
        // caller's catch and presents as a silently skipped deferral. One method-local read also
        // keeps the count consult and the listener registration on one coherent owner.
        const worker = Neo.currentWorker;

        if (me.isDestroying || me.isDestroyed || (!app && worker?.isWindowDeparted?.(me.windowId))) return;

        if (autoMount && me.awaitsThemeFiles(-1)) {
            if (me[themeWait]) {
                return me[themeWait].promise
            }

            const wait = {};

            wait.promise = new Promise((resolve, reject) => {
                const waitId  = Symbol(),
                      cleanup = () => {
                          if (me[themeWait] === wait) {
                              delete me[themeWait]
                          }

                          me.unregisterAsync(waitId);
                          worker.un('themeFilesArrived', resume, me)
                      },
                      cancel  = () => {
                          cleanup();
                          resolve()
                      },
                      resume  = () => {
                          cleanup();
                          // The owner can move to a live app, but an app that has departed is not a render target.
                          if (me.mounted || me.isDestroying || me.isDestroyed || (app && !me.app)) {
                              resolve()
                          } else {
                              me.initVnode(mount).then(resolve, reject)
                          }
                      };

                wait.cancel   = cancel;
                me[themeWait] = wait;

                // Base destroys registered async work synchronously. An Observable skips a destroyed scope,
                // so without cancellation its one-shot listener could never settle this mount's promise.
                me.registerAsync(waitId, cancel);
                worker.on('themeFilesArrived', resume, me, {once: true})
            });

            return wait.promise
        }

        const attempt          = me[initializationAttempt] = Symbol(),
              registered       = Boolean(id && Neo.getComponent(id) === me),
              isCurrent        = () => !me.isDestroyed && (registered ? Neo.getComponent(id) === me : !id || !Neo.getComponent(id)),
              isCurrentAttempt = () => isCurrent() && me[initializationAttempt] === attempt;
        me.isVnodeInitializing = true;

        if (!app.vnodeInitialized) {
            app.isVnodeInitializing = true
        }

        try {
            if (me.vdom) {
                me.isVdomUpdating = true;

                me.ensureStableIds();

                me.syncModalPortalOwner();

                // Ensure child components do not trigger updates while the vnode generation is in progress
                VDomUpdate.registerInFlightUpdate(me.id, -1);

                delete me.vdom.removeDom;

                me._needsVdomUpdate = false;
                me.afterSetNeedsVdomUpdate?.(false, true);

                // The first render collects here, exactly as a flight does in collectScopes()
                VDomUpdate.claimPromiseCallbacks(me.id);
                VDomUpdate.collectMoves({owner: me, updateDepth: -1});

                const data = await me.createVnodeTree({
                    appName    : me.appName,
                    autoMount,
                    parentId   : autoMount ? me.getMountedParentId()    : undefined,
                    parentIndex: autoMount ? me.getMountedParentIndex() : undefined,
                    vdom       : TreeBuilder.getVdomTree(me.vdom, -1, null, null, me),
                    windowId   : me.windowId
                }, ({vnode}) => {
                    isCurrentAttempt() && me.onInitVnode(vnode, autoMount)
                });

                if (!data || !isCurrentAttempt()) {
                    return data
                }

                if (!data.deltas) {
                    data.deltas = []
                }

                me.resolveVdomUpdate(data);

                return data
            }
        } catch (err) {
            if (isCurrentAttempt()) {
                me.releaseInitVnode(() => VDomUpdate.rejectPromiseCallbacks(id, err), isCurrent);

                if (isCurrent() && !me.isVdomUpdating && me.needsVdomUpdate) {
                    me.update()
                }
            }

            // A window that departs mid-render rejects the render as its departure: an outcome, not a defect
            worker?.isDeparture?.(err, me.windowId) || console.error('initVnode error', err, id);
            throw err
        } finally {
            if (me[initializationAttempt] === attempt) {
                delete me[initializationAttempt]
            }
        }
    }

    /**
     * Synchronization Guard: Checks if any descendant component is currently updating its VDOM.
     *
     * If a descendant is in-flight, this method registers a post-update callback on the
     * blocking descendant and returns `true`, signaling the caller (`updateVdom`) to yield.
     * This prevents the Parent from starting an update that might overwrite or conflict
     * with the Child's concurrent work, effectively serializing the updates.
     *
     * @param {Function} [resolve] Gets passed by updateVdom() to be called after the blocking update finishes.
     * @returns {Boolean} True if a child update conflict exists (Parent should yield).
     */
    isChildUpdating(resolve) {
        let me = this;

        if (VDomUpdate.hasInFlightDescendants(me.id)) {
            let map          = VDomUpdate.descendantInFlightMap.get(me.id),
                descendantId = map.keys().next().value;

            if (Neo.config.logVdomUpdateCollisions) {
                console.warn('vdom child update conflict with:', descendantId, 'for:', me)
            }

            VDomUpdate.registerPostUpdate(descendantId, me.id, resolve);
            return true
        }

        return false
    }

    /**
     * @summary Traverses the full ancestor chain for colliding in-flight VDOM updates, continuing past non-colliding
     * intermediate scopes so covering higher ancestors still defer this update via `postUpdateQueueMap`.
     * @param {String|null} parentId=this.parentId
     * @param {Function} [resolve] Gets passed by updateVdom()
     * @param {Number} distance=1 Distance inside the component tree
     * @returns {Boolean}
     */
    isParentUpdating(parentId=this.parentId, resolve, distance=1) {
        if (parentId !== 'document.body') {
            let me     = this,
                parent = Neo.getComponent(parentId);

            if (parent) {
                if (parent.isVdomUpdating) {
                    // Get the in-flight update depth from the central manager
                    const parentUpdateDepth = VDomUpdate.getInFlightUpdateDepth(parent.id);

                    if (me.hasUpdateCollision(parentUpdateDepth, distance)) {
                        if (Neo.config.logVdomUpdateCollisions) {
                            console.warn('vdom parent update conflict with:', parent, 'for:', me)
                        }

                        VDomUpdate.registerPostUpdate(parent.id, me.id, resolve);
                        return true
                    }
                }

                // null, not undefined: an undefined argument takes the default and restarts the walk from this component
                return me.isParentUpdating(parent.parentId ?? null, resolve, distance+1)
            }
        }

        return false
    }

    /**
     * @summary Traverses the parent chain to merge this update into a same-window ancestor pending a VDOM update.
     *
     * If found, and if the update scope allows (see `canMergeUpdate`), this component's
     * update is merged into the ancestor's cycle.
     *
     * **Recursive Traversal:**
     * This method recursively walks up the component tree (`distance + 1`). This enables
     * transitive merging (Grandchild -> Child -> Parent) and merging into ancestors even
     * if intermediate parents are not updating.
     * A pending ancestor retains a waking scope that holds a single end of a move, while earlier replies settle. This
     * keeps a move's two parents in one diff without absorbing independent payloads.
     * An ancestor that waits on a wedged flight refuses a scope that flight doesn't reach.
     *
     * @param {String} parentId=this.parentId
     * @param {Number} distance=1 Distance inside the component tree
     * @param {String|null} [wakingChildId=null] Waking initiator ID when re-checking after `timeout(1)`
     * @returns {Boolean} True if the update was successfully merged.
     */
    mergeIntoParentUpdate(parentId=this.parentId, distance=1, wakingChildId=null) {
        if (parentId !== 'document.body') {
            let me     = this,
                parent = Neo.getComponent(parentId);

            if (parent) {
                // We are checking for parent.updateDepth, since we care about the depth of the next update cycle
                if (
                    (parent.needsVdomUpdate || VDomUpdate.isAwaitingCollection(parent.id))
                    && (
                        !wakingChildId || VDomUpdate.isAwaitingCollection(parent.id)
                        || VDomUpdate.splitsMove(me.id)
                        || !VDomUpdate.hasDispatchedDescendants(parent.id, wakingChildId)
                    )
                    && parent.windowId === me.windowId
                    && me.canMergeUpdate(parent.updateDepth, distance)
                    && !VDomUpdate.refusesMerge(parent.id, me.id)
                ) {
                    VDomUpdate.registerMerged(parent.id, me.id, me.updateDepth, distance);
                    return true
                }

                // null, not undefined: see isParentUpdating()
                return me.mergeIntoParentUpdate(parent.parentId ?? null, distance+1, wakingChildId)
            }
        }

        return false
    }

    /**
     * Gets called from the initVnode() promise success handler
     * @param {Object} vnode
     * @param {Boolean} autoMount Mount the DOM after the vnode got created
     * @protected
     */
    onInitVnode(vnode, autoMount) {
        let me    = this,
            {app} = me;

        me.isVnodeInitializing = false;

        // if app is a check to see if the Component got destroyed while vnodeInitialising => before onInitVnode got triggered
        if (app) {
            if (!app.vnodeInitialized) {
                app.isVnodeInitializing = false;
                app.vnodeInitialized = true;
                app.fire('vnodeInitialized')
            }

            me.vnode = vnode;

            let childIds = ComponentManager.getChildIds(vnode),
                i        = 0,
                len      = childIds.length,
                child;

            for (; i < len; i++) {
                child = Neo.getComponent(childIds[i]);

                if (child) {
                    child.vnodeInitialized = true
                }
            }

            me.vnodeInitialized = true;

            if (autoMount) {
                me.mounted = true;

                if (!app.mounted) {
                    app.mounted = true;
                    app.fire('mounted')
                }
            }
        }
    }

    /**
     * Renders this component's current vdom and settles once that render has landed in the DOM.
     *
     * The guarantee is about the caller's own change: a render already in the air has collected its payload, so a
     * change made after that point — and this promise with it — belongs to the next one, and the promise settles
     * with that. A component that is not mounted yet is the exception: the render that mounts it settles every
     * promise parked on it, including one asked for after that render collected.
     *
     * The guarantee is a success-path one. A failing flight rejects every promise parked on the components it
     * covers, including one asked for after its payload was collected, whose change it did not carry. Destroying
     * the component rejects whatever is still parked.
     * @returns {Promise<any>}
     */
    promiseUpdate() {
        let me = this;

        return new Promise((resolve, reject) => {
            const id = Symbol();

            me.registerAsync(id, reject);

            me.updateVdom(
                (val) => {me.unregisterAsync(id); resolve(val)},
                (err) => {me.unregisterAsync(id); reject(err)}
            )
        })
    }

    /**
     * @summary Releases an in-flight `initVnode()` attempt on failure or cancellation, retiring its registry entry,
     * settling claimed promise callbacks, and triggering queued post-updates.
     * @param {Function} settle Settles claimed callbacks on `VDomUpdate` (resolve on cancel, reject on failure).
     * @param {Function} [isCurrent] Optional predicate guarding post-update dispatch when the owner was replaced.
     * @protected
     */
    releaseInitVnode(settle, isCurrent) {
        let me          = this,
            {app, id}   = me,
            postUpdates = VDomUpdate.postUpdateQueueMap.get(id) ?? null;

        postUpdates && VDomUpdate.postUpdateQueueMap.remove(postUpdates);

        me.isVdomUpdating      = false;
        me.isVnodeInitializing = false;

        if (app && !app.vnodeInitialized) {
            app.isVnodeInitializing = false
        }

        // Retire this attempt before settlement callbacks can start a newer flight.
        VDomUpdate.unregisterInFlightUpdate(id);

        try {
            settle()
        } catch (error) {
            console.error('initVnode callback settlement failed', id, error)
        }

        if (isCurrent ? isCurrent() : (!me.isDestroyed && (!id || !Neo.getComponent(id) || Neo.getComponent(id) === me))) {
            try {
                VDomUpdate.triggerPostUpdates(id, postUpdates)
            } catch (error) {
                console.error('initVnode deferred update failed', id, error)
            }
        }
    }

    /**
     * @summary Settles an adopted root without letting callback failures strand work or retire a newer flight.
     * Releases this flight before callbacks can start another one. Settlement errors belong to this root;
     * other adopted roots still settle, and an already-started newer flight keeps its callbacks and registry.
     * @see #initVnode Initial mount attempts own their earlier callback-failure cleanup.
     * @param {Object} [data] The return value of vdom.Helper.update()
     * @param {Set<String>|null} [mergedChildIds] IDs of children included in this update
     * @protected
     */
    resolveVdomUpdate(data, mergedChildIds) {
        const me = this,
              id = me.id;

        if (me.isDestroyed || (id && Neo.getComponent(id) && Neo.getComponent(id) !== me)) {
            me.isVdomUpdating = false;
            return
        }

        const postUpdates = VDomUpdate.postUpdateQueueMap.get(id) ?? null,
              preUpdate   = VDomUpdate.preUpdateMap.get(id) ?? null;
        let failure;

        // Work registered by callbacks belongs to a subsequent flight, not these captured phases.
        postUpdates && VDomUpdate.postUpdateQueueMap.remove(postUpdates);
        preUpdate && VDomUpdate.preUpdateMap.delete(id);

        // Retire the old registry entry before a callback can register a new flight under the same id.
        VDomUpdate.unregisterInFlightUpdate(id);
        me.isVdomUpdating = false;

        try {
            VDomUpdate.executeCallbacks(id, data, mergedChildIds)
        } catch (error) {
            failure = {error}
        }

        if (Neo.getComponent(id) === me && !me.isDestroyed) {
            try {
                VDomUpdate.triggerPostUpdates(id, postUpdates)
            } catch (error) {
                failure ||= {error}
            }
        }

        if (Neo.getComponent(id) === me && !me.isDestroyed) {
            try {
                VDomUpdate.executePreUpdates(id, preUpdate)
            } catch (error) {
                failure ||= {error}
            }
        }

        if (failure) {
            let reported = false;

            if (Neo.getComponent(id) === me && !me.isDestroyed && !me.isVdomUpdating) {
                reported = VDomUpdate.promiseCallbackMap.get(id)?.some(entry => typeof entry.reject === 'function');
                try {
                    VDomUpdate.rejectPromiseCallbacks(id, failure.error)
                } catch (error) {
                    console.error('vdom callback rejection failed', id, error)
                }
            }

            reported || console.error('vdom settlement failed', id, failure.error)
        }

        if (Neo.getComponent(id) === me && !me.isDestroyed && !me.isVdomUpdating && me.needsVdomUpdate) {
            me.update()
        }
    }

    /**
     * @summary Projects the logical dialog owner on a physically detached floating root before DOM insertion.
     * @description The main thread can admit the portal into the modal scope without allowing unrelated
     * body children. The ownership is recalculated on a retained component's owner or render-parent change.
     * @param {Boolean} [update=false] Render the changed owner on an already mounted root
     */
    syncModalPortalOwner(update=false) {
        let me   = this,
            root = me.vdom;

        if (root && (root.data?.neoDialogOwner || me.floating && me.parentId === 'document.body')) {
            let dialog = me.floating && me.parentId === 'document.body' && me.parentComponent
                ? ComponentManager.up(me.id, 'dialog')
                : null;

            if (dialog?.id !== root.data?.neoDialogOwner) {
                if (dialog) {
                    root.data = {...root.data, neoDialogOwner: dialog.id}
                } else if (root.data) {
                    delete root.data.neoDialogOwner
                }

                update && me.mounted && me.update()
            }
        }
    }

    /**
     * Placeholder method for util.VDom.syncVdomState to allow overriding (disabling) it
     * @param {Neo.vdom.VNode} [vnode=this.vnode]
     * @param {Object} [vdom=this.vdom]
     * @param {Boolean} force=false
     */
    syncVdomState(vnode=this.vnode, vdom=this.vdom, force=false) {
        VDomUtil.syncVdomState(vnode, vdom, force)
    }

    /**
     * In case a component receives a new vnode, we want to do:
     * - sync the vdom ids
     * - setting vnodeInitialized to true for child components
     * - updating the parent component to ensure that the vnode tree stays persistent
     *
     * **Implementation Detail:**
     * This method uses a two-pass strategy to handle child updates:
     * 1. **Update Visible Children:** We iterate over children found directly in the new VNode structure
     *    (via `ComponentManager.getChildren`). This preserves the baseline behavior where fully expanded
     *    VNode trees (e.g., from `Helper.create`) are synced without unnecessary "downgrading" to references.
     * 2. **Unmount Removed Children:** {@link #unmountRemovedChildren} runs for this component AND
     *    for every component pass 1 synced: each direct logical child (via
     *    `ComponentManager.getDirectChildren`) that is neither in the new VNode tree nor in its node
     *    map (e.g., `removeDom: true`, or list rows that left) is unmounted, and the same test runs
     *    on its own children. A pruned branch keeps its previous subtree in the returned vnode and a
     *    moved node stays in the map, so only genuinely removed nodes are missing: that is the
     *    "Placeholder" (valid, keep) vs "Removal" (unmount) distinction.
     *
     * Every component that receives a vnode here, this one included, then gets {@link #afterVnodeSync} with the
     * deltas of the render that produced it.
     *
     * An update that lands while this component is unmounted, by its own `unmount()` or an ancestor's, still hands out
     * its vnodes, but mounts no child: their DOM is gone, and the next mount mounts them, so their mount hooks run again.
     *
     * A child's mount runs subclass and app code (`afterSetMounted()`). One that throws is logged and the sync goes
     * on: the later children still get their vnodes, the unmount pass runs and this component adopts its own. After
     * an update, whose deltas are already in the DOM, stopping would make the next update insert those nodes again.
     *
     * @param {Neo.vdom.VNode} [vnode=this.vnode]
     * @param {Object[]|null} [deltas=null] What the render that produced the vnode wrote, null for a first render
     * @param {Object|null} [previousVnode=null] Prior vnode before adopting this flight's reply
     */
    syncVnodeTree(vnode=this.vnode, deltas=null, previousVnode=null) {
        let me              = this,
            childComponents = ComponentManager.getChildren(me),
            debug           = false,
            map             = {},
            prevChildVnodes = previousVnode ? {} : null,
            childVnode, previousOwnedIds, start;

        if (debug) {
            start = performance.now()
        }

        me.syncVdomState();

        if (vnode && me.id !== vnode.id) {
            ComponentManager.registerWrapperNode(vnode.id, me)
        }

        // A flight collected before a child retired lands naming it by reference, over the DOM node
        // it left in place. Unlinked here, so the strict walkers below never resolve the name (which
        // fails the flight and every transaction awaiting it), while the node stays for the next
        // update to remove.
        VNodeUtil.unlinkRetiredReferences(me.vnode);

        let vnodeMap           = VNodeUtil.createMap(me.vnode),
            childComponentsSet = new Set(childComponents),
            mountsChildren     = me.mounted || !deltas;

        // we need one separate iteration first to ensure all wrapper nodes get registered
        for (let i = 0, len = childComponents.length; i < len; i++) {
            let component = childComponents[i];
            childVnode = vnodeMap.get(component.vdom.id);

            if (childVnode) {
                map[component.id] = childVnode;

                if (component.id !== childVnode.id) {
                    ComponentManager.registerWrapperNode(childVnode.id, component)
                }
            }
        }

        // delegate the latest node updates to all possible child components found inside the vnode tree
        for (let i = 0, len = childComponents.length; i < len; i++) {
            let component = childComponents[i];
            childVnode = map[component.id];

            if (childVnode) {
                if (prevChildVnodes) {
                    prevChildVnodes[component.id] = component._vnode
                }

                // silent update
                component._vnode = ComponentManager.addVnodeComponentReferences(childVnode, component.id);

                component.vnodeInitialized = true;

                try {
                    if (mountsChildren) component.mounted = true;
                    component.afterVnodeSync(deltas)
                } catch (error) {
                    console.error('syncVnodeTree: a mount hook failed', component.id, error)
                }
            } else {
                console.warn('syncVnodeTree: Could not replace the child vnode for', component.id)
            }
        }

        const wasOwnedByFlight = previousVnode ? child => {
            if (!previousOwnedIds) {
                const visited = new Set(),
                      walk    = node => {
                          if (!node || typeof node !== 'object' || visited.has(node)) return;
                          visited.add(node);
                          if (node.id) previousOwnedIds.add(node.id);
                          if (node.componentId) {
                              previousOwnedIds.add(node.componentId);
                              walk(
                                  Object.hasOwn(prevChildVnodes, node.componentId)
                                      ? prevChildVnodes[node.componentId]
                                      : Neo.getComponent(node.componentId)?._vnode
                              )
                          }
                          const ch = node.childNodes;
                          if (ch) {
                              for (let i = 0, len = ch.length; i < len; i++) {
                                  walk(ch[i])
                              }
                          }
                      };

                previousOwnedIds = new Set();
                walk(previousVnode)
            }

            return previousOwnedIds.has(child.id) || previousOwnedIds.has(child.vdom.id)
        } : null;

        // Unmount pass: every component whose node left the synced tree must know — at every depth
        // the new vnode carries in full, not only one level below `me`. Pass 1 set `_vnode` silently
        // for the components it found, so their own syncVnodeTree never runs; and a child whose
        // payload a covering ancestor flight absorbed never receives a vnode at all. Without this,
        // a pooled instance re-seated by reference after its rows left renders as a placeholder for
        // a node the DOM no longer has.
        me.unmountRemovedChildren(vnodeMap, childComponentsSet, wasOwnedByFlight);

        for (let i = 0, len = childComponents.length; i < len; i++) {
            childComponents[i].unmountRemovedChildren(vnodeMap, childComponentsSet, wasOwnedByFlight)
        }

        // silent update
        me._vnode = vnode ? ComponentManager.addVnodeComponentReferences(vnode, me.id) : null;

        if (vnode) {
            me.afterVnodeSync(deltas)
        } else {
            // This flight rendered the component's own root away (`removeDom`), so its node left the DOM: it
            // unmounts, as the children a parent's flight removes do in unmountRemovedChildren()
            me.mounted = false
        }

        debug && console.log('syncVnodeTree', me.id, performance.now() - start)
    }

    /**
     * Unmounts every direct logical child whose node is absent from a freshly synced vnode tree, and
     * runs the same test on each removed child's own children — the removal half of
     * {@link #syncVnodeTree}, which calls it for the receiver and for every component pass 1 synced.
     *
     * A child counts as present when pass 1 found it inside the tree, or when the tree's node map
     * holds its root node (wrapper nodes included). Two cases keep a node in that map on purpose:
     * a pruned branch, whose previous subtree the vdom worker keeps inside the returned vnode, and
     * a node MOVED out of a removed parent in the same update — the worker emits its `removeNode`
     * deltas after every `moveNode` for exactly that reuse, and here the test runs at every depth,
     * so a moved descendant keeps its vnode and its mounted flag. Floating children (dialogs,
     * popups) render outside their parent's node and are not tested, unless their own vdom carries
     * `removeDom`: a hidden floating item rendered inside this node left with this update.
     *
     * `mounted` is state tracking, not a DOM operation: the node is already gone, this records it.
     * A class whose children track their own presence can override this to narrow or skip the pass.
     * @param {Map<String, Object>} vnodeMap The node map of the synced vnode tree
     * @param {Set<Neo.component.Base>} presentSet The components pass 1 found inside the tree
     * @param {Function|null} [wasOwnedByFlight=null] Predicate confirming a missing child belonged to the prior vnode tree
     * @protected
     */
    unmountRemovedChildren(vnodeMap, presentSet, wasOwnedByFlight=null) {
        let children = ComponentManager.getDirectChildren(this.id),
            i        = 0,
            len      = children.length,
            child;

        for (; i < len; i++) {
            child = children[i];

            // cheapest test first: a present child (the common case) costs one Set lookup
            if (
                !presentSet.has(child)
                && !vnodeMap.get(child.vdom.id)
                && (!wasOwnedByFlight || wasOwnedByFlight(child))
                && (!child.floating || child.vdom.removeDom)
            ) {
                child._vnode  = null;
                child.mounted = false;

                child.unmountRemovedChildren(vnodeMap, presentSet)
            }
        }
    }

    /**
     *
     */
    update() {
        this.afterSetVdom(this.vdom, null)
    }

    /**
     * @summary Flags pending updates when busy, merged, or deferred; otherwise starts the component's next render.
     * Gets called after the vdom config gets changed in case the component is already mounted (delta updates).
     * @param {function} [resolve] used by promiseUpdate()
     * @param {function} [reject] used by promiseUpdate()
     * @protected
     */
    updateVdom(resolve, reject) {
        if (!this.isConstructed) {
            resolve?.();
            return
        }

        let me                         = this,
            {mounted, parentId, vnode} = me,
            {config}                   = Neo;

        if (config.unitTestMode && !config.allowVdomUpdatesInTests) {
            // Unit-test mode deliberately skips vdom updates — a skipped update is a SUCCESSFUL
            // no-op, not a failure. Rejecting here turned every naked promiseUpdate().then() chain
            // (container insert/remove and friends) into an unhandled `undefined` rejection the
            // moment a spec structurally mutated an unmounted container.
            resolve?.();
            return
        }

        me.ensureStableIds();

        // If there's a promise, register its {resolve, reject} pair against this component's ID
        // immediately — BEFORE the merge / in-flight / initiator branching below. The manager
        // settles it when the owning cycle completes: resolve on success (executeCallbacks),
        // reject when the flight it parks on fails (rejectCallbacks). Registering the pair here —
        // rather than carrying reject as a lone param on the initiator path — is what lets a
        // promiseUpdate() queued onto an already-in-flight or parent-merged cycle reject honestly
        // if that cycle fails, instead of stranding resolve-only.
        (resolve || reject) && VDomUpdate.addPromiseCallback(me.id, resolve, reject);

        // An active root owns late callbacks until its flight settles, even when its carrier has another write.
        if (me.isVdomUpdating) {
            me.needsVdomUpdate = true;
            return
        }

        // Attempt to merge into a parent's update cycle.
        // We do this even if silent, to ensure we catch the bus if a parent is departing.
        if (me.mergeIntoParentUpdate(parentId)) {
            me.needsVdomUpdate = true;
            return
        }

        if (!me.vnodeInitialized || me.silentVdomUpdate) {
            me.needsVdomUpdate = true
        } else {
            // If an update is triggered on an unmounted component, we must wait for it to be mounted.
            if (!mounted) {
                // Use a flag to prevent setting up multiple `then` listeners for subsequent updates
                // that might arrive before the component is mounted.
                if (!me.isAwaitingMount) {
                    me.isAwaitingMount = true;
                    me.mountedPromise.then(() => {
                        me.isAwaitingMount = false;
                        // After mounting, re-trigger the update cycle. The cached callbacks will be picked up.
                        me.vnode && me.update();
                    });
                }
            }
            else if (!vnode) {
                // Every engine path that drops a vnode unmounts in the same step: this state is a breach to report
                if (me.isParentUpdating(parentId, resolve) || me.isChildUpdating(resolve)) {
                    me.needsVdomUpdate = true
                } else {
                    console.error(`vdom update parked: "${me.id}" is mounted without a vnode, a state the engine should not leave. Nothing renders it from here, so this update and its promiseUpdate() wait for a render that reaches it. See https://github.com/neomjs/neo/issues/20043`)
                }
            }
            else if (me.isParentUpdating(parentId, resolve) || me.isChildUpdating(resolve)) {
                me.needsVdomUpdate = true
            }
            // Asked again, since this change can have taken away what the sheets are for
            else if (VDomUpdate.awaitingThemeSet.has(me.id) && me.awaitsThemeFiles()) {
                me.needsVdomUpdate = true
            }
            else {
                // The {resolve, reject} pair is already parked under me.id above; the catch
                // settles it via VDomUpdate.rejectCallbacks, so no reject param is threaded here.
                me.executeVdomUpdate()
            }
        }
    }
}

/**
 * Fires once the vdom worker created the component's vnode tree. The DOM node follows later.
 * @event vnodeInitialized
 * @param {String} id The id of the component
 */

export default Neo.setupClass(VdomLifecycle);
