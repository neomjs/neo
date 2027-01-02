import Collection from '../collection/Base.mjs';

/**
 * @summary Singleton orchestrating component VDOM updates by aggregating them into a single, optimized VDOM tree.
 *
 * The VDomUpdate manager is a singleton responsible for orchestrating and optimizing
 * component VDOM updates within the Engine. It acts as a central coordinator
 * to optimize the VDOM update process. Its primary goal is to reduce the amount of
 * message roundtrips between the application and VDOM workers by aggregating multiple
 * component updates into a single, optimized VDOM tree.
 *
 * Key Responsibilities:
 * 1. **Update Merging & Aggregation:** Allows a parent component to absorb the update
 *    requests of its children. Instead of each child triggering a separate VDOM update
 *    message to the VDOM worker, the parent sends a single, aggregated VDOM tree. This
 *    significantly reduces the overhead of worker communication and can result in smaller,
 *    more focused data for the VDOM worker to process. While the amount of final DOM
 *    modifications remains the same, this aggregation is key to performance.
 *
 *    **Teleportation (Disjoint Updates):** The manager now supports processing multiple
 *    disjoint components in a single "Teleportation" batch. This allows deep descendants
 *    to update in parallel with their ancestors without requiring the ancestor to "bridge"
 *    the gap, eliminating O(N) overhead for deep updates.
 *
 * 2. **Asynchronous Flow Control:** Manages the asynchronous nature of VDOM updates, which
 *    are often processed in a worker thread. It ensures that code awaiting an update
 *    (e.g., via a returned Promise) is correctly notified upon completion.
 *
 * 3. **Dependency Chaining:** Provides a "post-update" queue, allowing one component's
 *    update to be declaratively chained to another's, ensuring a predictable order of
 *    operations.
 *
 * 4. **State Tracking:** Keeps track of updates that are "in-flight" (i.e., currently
 *    being processed), which helps to avoid race conditions and redundant work.
 *
 * By centralizing these concerns, VDomUpdate plays a critical role in the Engine's
 * performance and rendering efficiency.
 *
 * @class Neo.manager.VDomUpdate
 * @extends Neo.collection.Base
 * @singleton
 */
class VDomUpdate extends Collection {
    static config = {
        /**
         * @member {String} className='Neo.manager.VDomUpdate'
         * @protected
         */
        className: 'Neo.manager.VDomUpdate',
        /**
         * A collection that maps a parent component's ID (`ownerId`) to the set of child
         * components whose VDOM updates have been merged into that parent's update cycle.
         *
         * The structure for each entry is:
         * `{ ownerId: 'parent-id', children: Map<'child-id', {childUpdateDepth, distance}> }`
         *
         * - `ownerId`: The `id` of the parent component taking responsibility for the update.
         * - `children`: A Map where keys are the `id`s of the merged children and values
         *   are objects containing metadata needed to calculate the total update scope.
         *
         * @member {Neo.collection.Base|null} mergedCallbackMap=null
         * @protected
         */
        mergedCallbackMap: null,
        /**
         * A collection that queues components that need to be updated immediately after
         * another component's update cycle completes. This is used to handle rendering
         * dependencies.
         *
         * The structure for each entry is:
         * `{ ownerId: 'component-id', children: [{childId, resolve}] }`
         *
         * - `ownerId`: The `id` of the component whose update completion will trigger the queued updates.
         * - `children`: An array of objects, where `childId` is the component to update and
         *   `resolve` is the Promise resolver to call after that subsequent update is done.
         *
         * @member {Neo.collection.Base|null} postUpdateQueueMap=null
         * @protected
         */
        postUpdateQueueMap: null,
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @summary Component IDs paused in the pre-collection macrotask yield of `executeVdomUpdate`.
     * @member {Set<String>} awaitingCollectionSet=new Set()
     * @protected
     */
    awaitingCollectionSet = new Set()
    /**
     * @summary Component IDs whose update waits for theme sheets of what it shows. They stay pending, no other update
     * joins them but one that can't draw itself ({@link #canFlyAlone}), and no other payload draws them
     * ({@link #getWaitingScopes}).
     * @member {Set<String>} awaitingThemeSet=new Set()
     * @protected
     */
    awaitingThemeSet = new Set()
    /**
     * A Map that tracks the in-flight update status of descendants for each component.
     * This "Reverse Lookup" map allows ancestor components to check if any of their
     * descendants are currently updating in O(1) time, without walking the tree downwards.
     *
     * Key: ancestorId, Value: Map<descendantId, true>
     *
     * This is crucial for the `VdomLifecycle.isChildUpdating` guard, which prevents
     * race conditions where a parent update might clobber a concurrent child update.
     *
     * @member {Map<String, Map<String, Boolean>>} descendantInFlightMap=new Map()
     * @protected
     */
    descendantInFlightMap = new Map()
    /**
     * A Map that tracks VDOM updates that have been dispatched to the VDOM worker but
     * have not yet completed. This prevents redundant updates for the same component.
     *
     * The structure is: `Map<'component-id', updateDepth>`
     *
     * @member {Map|null} inFlightUpdateMap=null
     * @protected
     */
    inFlightUpdateMap = null;
    /**
     * The components which moved to another container, until a payload that draws it is collected. Key: the component's
     * `id`, value: the `id`s of the components whose DOM holds its node, from the container it left up to the root.
     * @member {Map<String, String[]>} pendingMoveMap=new Map()
     * @protected
     */
    pendingMoveMap = new Map()
    /**
     * A Map that stores callbacks to be executed immediately after a component's VDOM update
     * finishes, but BEFORE the `needsVdomUpdate` check for the next cycle.
     *
     * Key: componentId, Value: callback Function
     *
     * @member {Map<String, Function>} preUpdateMap=new Map()
     * @protected
     */
    preUpdateMap = new Map()
    /**
     * The wedge-watchdog threshold in milliseconds: an in-flight update older than this is
     * reported as wedged via `console.error`. Updates settle in milliseconds; the
     * generous default avoids false positives on heavily loaded sessions. Mutable for tests.
     * @member {Number} watchdogThreshold=5000
     * @protected
     */
    watchdogThreshold = 5000
    /**
     * Maps an in-flight component id to its armed watchdog timer id; see
     * {@link #registerInFlightUpdate} / {@link #unregisterInFlightUpdate}.
     *
     * Key: componentId, Value: setTimeout timer id
     *
     * @member {Map<String, Number>} watchdogTimerMap=new Map()
     * @protected
     */
    watchdogTimerMap = new Map()
    /**
     * @summary In-flight component IDs the watchdog reported as wedged. An entry leaves when its flight settles.
     * @member {Set<String>} wedgedFlightSet
     * @protected
     */
    wedgedFlightSet = new Set()
    /**
     * A Map that stores Promise `resolve` functions associated with a component's update.
     * When a component's VDOM update is finalized, the callbacks for its ID are executed,
     * resolving the Promise returned by the component's `update()` method.
     *
     * The structure is: `Map<'component-id', [{resolve, reject}, ...]>`
     *
     * @member {Map|null} promiseCallbackMap=null
     * @protected
     */
    promiseCallbackMap = null;

    /**
     * Initializes the manager's internal collections and maps.
     * This is called automatically when the singleton instance is created.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        const me = this;

        me.inFlightUpdateMap  = new Map();
        me.mergedCallbackMap  = Neo.create(Collection, {keyProperty: 'ownerId'});
        me.postUpdateQueueMap = Neo.create(Collection, {keyProperty: 'ownerId'});
        me.promiseCallbackMap = new Map();
    }

    /**
     * Registers a `{resolve, reject}` settlement pair to be settled when a specific
     * component's VDOM update completes. This is the mechanism that settles the Promise
     * returned by `Component#promiseUpdate()`: `resolve` fires from `executeCallbacks`
     * (success), `reject` from `rejectCallbacks` (a failed flight). Either side may be
     * `undefined` (fire-and-forget `update()` registers neither; a legacy resolve-only
     * post-update entry registers a `reject`-less pair).
     * @param {String}    ownerId  The `id` of the component owning the update.
     * @param {Function} [resolve] Settles the promise on update success.
     * @param {Function} [reject]  Settles the promise when the flight it is parked on fails.
     */
    addPromiseCallback(ownerId, resolve, reject) {
        let me = this;

        if (!me.promiseCallbackMap.has(ownerId)) {
            me.promiseCallbackMap.set(ownerId, [])
        }

        me.promiseCallbackMap.get(ownerId).push({resolve, reject})
    }

    /**
     * @summary Lets a pending update run again when more theme sheets have arrived. It asks for its own then.
     * @param {String} ownerId
     */
    awaitThemeFiles(ownerId) {
        let me              = this,
            {currentWorker} = Neo;

        // A wait can end before the sheets arrive, and its listener is still there then
        currentWorker.un('themeFilesArrived', me.onThemeFilesArrived, me);
        currentWorker.on('themeFilesArrived', me.onThemeFilesArrived, me, {once: true});

        me.awaitingThemeSet.add(ownerId)
    }

    /**
     * @summary Whether a component can draw itself where it stands. It and all its parents are in the DOM there, and it
     * holds no single end of a move ({@link #splitsMove}).
     * @param {Neo.component.Base|null} component null without an `id`, as the items of a list while it sorts them
     * @returns {Boolean}
     */
    canFlyAlone(component) {
        return !!component && !this.splitsMove(component.id)
            && [component, ...component.getParents()].every(item => this.isDrawn(item))
    }

    /**
     * Marks the promise callbacks parked for a component as claimed by the flight that just collected its payload —
     * the rule {@link #markMergedCollected} applies to merged children, applied to promises. A success settles only
     * claimed entries, because a request parked after this point describes a change the payload does not carry.
     * The entries stay in {@link #promiseCallbackMap}, so every rejection path still reaches all of them.
     * @param {String} ownerId The `id` of the component whose payload was collected.
     */
    claimPromiseCallbacks(ownerId) {
        this.promiseCallbackMap.get(ownerId)?.forEach(entry => {
            entry.claimed = true
        })
    }

    /**
     * @summary Forgets each move that a payload draws, as that payload gets collected. One that draws a single place of a
     * move and stops above the other needs the lowest common ancestor of both beside it, to carry the node there.
     * @param {Object}             data
     * @param {Neo.component.Base} data.owner
     * @param {Set<String>|null}   [data.ids=null]                     The allowlist of the payload, when it is sparse
     * @param {Number}             [data.updateDepth=owner.updateDepth]
     * @param {Set<String>}        [data.waitingIds]                   The scopes it leaves out ({@link #getWaitingScopes})
     * @returns {String[]|undefined} The `id`s of the ancestors to collect too
     */
    collectMoves({owner, ids=null, updateDepth=owner.updateDepth, waitingIds}) {
        // Whether the payload draws the container at the start of a path to the root
        let draws = path => {
                let distance = path.indexOf(owner.id);

                return distance === 0 || distance > 0 && owner.carriesScope(updateDepth, ids, distance, path[0], 1, false)
                    && !path.slice(0, distance).some(id => waitingIds?.has(id))
            },
            carrierIds;

        for (let [movedId, holders] of this.pendingMoveMap) {
            let parentIds = Neo.manager.Component.getParentIds(Neo.getComponent(movedId)),
                drawsOld  = draws(holders),
                drawsNew  = draws(parentIds);

            if (drawsOld || drawsNew) {
                this.pendingMoveMap.delete(movedId);

                if (drawsOld !== drawsNew && holders.includes(owner.id) && parentIds.includes(owner.id)) {
                    (carrierIds ||= []).push(holders.find(id => parentIds.includes(id)))
                }
            }
        }

        return carrierIds
    }

    /**
     * @summary Detaches collected merge membership and drains each callback owner before surfacing a settlement error.
     * Executes all callbacks associated with a completed VDOM update for a given `ownerId`.
     * This method first processes callbacks for any children that were merged into this
     * update cycle, then executes the callbacks for the `ownerId` itself.
     *
     * **Teleportation / Batch Support:**
     * The `processedChildIds` argument is crucial for Disjoint Updates. It ensures we only
     * execute callbacks for children that were *actually* included in the VDOM payload.
     * Children that were filtered out (e.g. due to collisions with a parent update) will
     * NOT have their callbacks executed here; they will be handled by the covering parent's callback.
     *
     * @param {String} ownerId The `id` of the component whose update has just completed.
     * @param {Object} [data]  Optional data to pass to the callbacks.
     * @param {Set<String>|null} [processedChildIds] IDs of children actually included in this update.
     */
    executeCallbacks(ownerId, data, processedChildIds) {
        const me        = this,
              item      = me.mergedCallbackMap.get(ownerId),
              callbacks = [];

        if (item && processedChildIds) {
            for (const childId of processedChildIds) {
                // Only the entry this flight collected: a child that merged again in the air holds a newer one
                if (item.children.get(childId)?.collected) {
                    item.children.delete(childId);
                    me.#detachClaimedCallbacks(childId, callbacks)
                }
            }

            // Callbacks may create a new merge entry for this owner or one of these children.
            if (item.children.size === 0) {
                me.mergedCallbackMap.remove(ownerId)
            }
        }

        me.#detachClaimedCallbacks(ownerId, callbacks);
        me.#settlePromiseCallbacks(callbacks, data)
    }

    /**
     * @summary Runs the captured pre-update hook without consuming a newer hook registered for the same component.
     * Retrieves and executes the registered Pre-Update callback for a component.
     * This is called by VdomLifecycle just before checking `needsVdomUpdate`.
     * @param {String} id The component ID.
     * @param {Function|null} [callback] Already-detached phase hook. Omitted takes the live hook;
     *     an explicit null or undefined runs none. Supplying this argument never changes the live hook map.
     */
    executePreUpdates(id, callback) {
        if (arguments.length === 1) {
            callback = this.preUpdateMap.get(id);
            callback && this.preUpdateMap.delete(id)
        }

        callback && callback()
    }

    /**
     * @summary Drains a detached claimed callback snapshot, preserving later requests and reporting its first error.
     * Resolves the promise callbacks a successful flight claimed at payload collection and clears them. A callback
     * parked after the claim stays parked: it describes a change this flight did not carry, and settles with the
     * flight that does.
     * @param {String} ownerId The `id` of the component.
     * @param {Object} [data]  Optional data to pass to the callbacks.
     */
    executePromiseCallbacks(ownerId, data) {
        this.#settlePromiseCallbacks(this.#detachClaimedCallbacks(ownerId), data)
    }

    /**
     * @summary Detaches the collected callbacks, retaining later requests and optionally joining a batch's callback list.
     * @param {String} ownerId
     * @param {Object[]} [target] Combined child-before-owner settlement list.
     * @returns {Object[]|undefined} The old queue, compacted in place to its claimed entries.
     * @private
     */
    #detachClaimedCallbacks(ownerId, target) {
        const callbacks = this.promiseCallbackMap.get(ownerId);

        if (callbacks) {
            const unclaimed     = [];
            let   claimedLength = 0;

            for (const entry of callbacks) {
                if (entry.claimed) {
                    callbacks[claimedLength++] = entry;
                    target && target.push(entry)
                } else {
                    unclaimed.push(entry)
                }
            }
            callbacks.length = claimedLength;

            // The map is updated before anything settles, so a request made while settling parks on the new list
            unclaimed.length ? this.promiseCallbackMap.set(ownerId, unclaimed) : this.promiseCallbackMap.delete(ownerId)
        }

        return callbacks
    }

    /**
     * @summary Settles a detached callback list completely before surfacing its first resolver error.
     * @param {Object[]|undefined} callbacks
     * @param {Object} [data]
     * @private
     */
    #settlePromiseCallbacks(callbacks, data) {
        if (callbacks) {
            let failure;

            for (const entry of callbacks) {
                try {
                    entry.resolve?.(data)
                } catch (error) {
                    failure ||= {error};

                    // A resolver may throw before settling its promise; a rejecting callback must not stop the tail either.
                    try {
                        entry.reject?.(error)
                    } catch {}
                }
            }

            if (failure) throw failure.error
        }
    }

    /**
     * @summary Detaches and drains rejected callbacks without erasing requests registered during their settlement.
     * Rejects all registered promise callbacks for a given `ownerId` — the error-path twin
     * of {@link #executePromiseCallbacks}. Fires each parked `reject` (resolve-only / legacy
     * entries are skipped via optional chaining) and clears the queue.
     * @param {String} ownerId The `id` of the component whose flight failed.
     * @param {*}       error   The error to reject the parked promises with.
     */
    rejectPromiseCallbacks(ownerId, error) {
        let me        = this,
            callbacks = me.promiseCallbackMap.get(ownerId);

        if (callbacks) {
            let failure;

            me.promiseCallbackMap.delete(ownerId);

            for (let i = 0, len = callbacks.length; i < len; i++) {
                try {
                    callbacks[i].reject?.(error)
                } catch (caught) {
                    failure ||= {error: caught}
                }
            }

            if (failure) throw failure.error
        }
    }

    /**
     * Rejects the promise callbacks for a failed update flight — the error-path twin of
     * {@link #executeCallbacks}. A failed flight has no `processedChildIds` (nothing was
     * applied), so every child merged into `ownerId` is rejected alongside the owner.
     * @param {String} ownerId The `id` of the component whose update flight failed.
     * @param {*}       error   The error to reject the parked promises with.
     */
    rejectCallbacks(ownerId, error) {
        let me   = this,
            item = me.mergedCallbackMap.get(ownerId);

        if (item) {
            for (const childId of item.children.keys()) {
                me.rejectPromiseCallbacks(childId, error)
            }
            me.mergedCallbackMap.remove(ownerId)
        }

        me.rejectPromiseCallbacks(ownerId, error)
    }

    /**
     * Whether any promise callbacks are currently parked for the given `ownerId`. Used by the
     * update catch to distinguish a genuinely fire-and-forget failure (which must log, since
     * nothing else surfaces it) from one whose attached promise will reject.
     * @param {String}  ownerId The component `id`.
     * @returns {Boolean}
     */
    hasPromiseCallbacks(ownerId) {
        return this.promiseCallbackMap.has(ownerId)
    }

    /**
     * @summary Whether an update initiator is still in its pre-collection yield and can accept merged descendants.
     * @param {String} ownerId The component `id`.
     * @returns {Boolean}
     */
    isAwaitingCollection(ownerId) {
        return this.awaitingCollectionSet.has(ownerId)
    }

    /**
     * @summary Whether the DOM holds a component where it stands now. One its parent has yet to insert can be mounted
     * and bring a vnode, but both are from the place it left.
     * @param {Neo.component.Base} component
     * @returns {Boolean}
     */
    isDrawn({id, mounted, parent, vdom, vnode}) {
        let holds = node => node?.componentId === id || !!(node?.cn || node?.childNodes)?.some(holds);

        // A floating component has a parent whose vdom doesn't hold it
        return !!(mounted && vnode && !vdom.removeDom) && (!parent || holds(parent.vnode) || !holds(parent.vdom))
    }

    /**
     * @summary Whether a queued scope may leave the owner that waits on a wedged flight.
     * The scope is the component and every merge entry its flight would collect. It passes three gates when none of
     * them has an in-flight descendant (the strict upward gate), reaches the wedged flight (the emitted-scope
     * overlap check), or holds a single end of a pending move. The component must be live and in the flight's window.
     * @param {String} componentId
     * @param {String} flightId The `id` of the wedged component
     * @returns {Boolean}
     * @protected
     */
    isReleasable(componentId, flightId) {
        const me        = this,
              component = Neo.getComponent(componentId),
              flight    = Neo.getComponent(flightId);

        if (!component || component.isDestroyed || !flight || component.windowId !== flight.windowId) return false;

        const scope = new Set([componentId]);

        for (const id of scope) {
            if (me.hasInFlightDescendants(id) || me.reachesFlight(id, flightId) || me.splitsMove(id)) return false;

            for (const childId of me.mergedCallbackMap.get(id)?.children.keys() ?? []) {
                scope.add(childId)
            }
        }

        return true
    }

    /**
     * @summary Whether a component's own scope reaches an in-flight scope.
     * It does when it is that flight, an ancestor of it at any depth (the strict upward rule), or a descendant
     * within the flight's registered depth.
     * @param {String} componentId
     * @param {String} flightId The `id` of the in-flight component
     * @returns {Boolean}
     * @protected
     */
    reachesFlight(componentId, flightId) {
        if (componentId === flightId || this.descendantInFlightMap.get(componentId)?.has(flightId)) return true;

        const depth     = this.inFlightUpdateMap.get(flightId);
        let   component = Neo.getComponent(componentId),
            distance  = 0;

        while (component && component.id !== flightId) {
            component = Neo.getComponent(component.parentId);
            distance++
        }

        return !!component && (depth === -1 || distance < depth)
    }

    /**
     * @summary Whether a pending owner refuses a requester. One that waits for theme sheets takes along only what can't
     * draw itself ({@link #canFlyAlone}). One that waits on a wedged flight refuses a scope that passes the gates
     * against that flight ({@link #isReleasable}), until the reply lands.
     * @param {String} ownerId     The `id` of the pending ancestor
     * @param {String} requesterId The `id` of the component asking to merge
     * @returns {Boolean}
     * @protected
     */
    refusesMerge(ownerId, requesterId) {
        if (this.awaitingThemeSet.has(ownerId)) {
            return this.canFlyAlone(Neo.getComponent(requesterId))
        }

        for (const flightId of this.wedgedFlightSet) {
            if (this.reachesFlight(ownerId, flightId) && this.isReleasable(requesterId, flightId)) return true
        }

        return false
    }

    /**
     * Retrieves the `updateDepth` for a component's update that is currently in-flight.
     * @param {String} ownerId The `id` of the component owning the update.
     * @returns {Number|undefined} The update depth, or `undefined` if no update is in-flight.
     */
    getInFlightUpdateDepth(ownerId) {
        return this.inFlightUpdateMap.get(ownerId)
    }

    /**
     * Returns a Set of child component IDs that have been merged into a parent's update cycle,
     * PLUS all intermediate "Bridge" components (ancestors) required to reach them.
     *
     * This set serves as an "AllowList" for TreeBuilder. When a parent updates with depth > 1,
     * TreeBuilder will use this set to perform **Sparse Tree Generation**:
     * 1. Components in this set are expanded (traversed).
     * 2. Components NOT in this set are pruned (sent as placeholders), even if the depth allows expansion.
     *
     * This optimization allows clean siblings to be skipped, reducing payload size and enabling parallelism.
     *
     * @param {String} ownerId The `id` of the parent component.
     * @returns {Set<String>|null} A Set containing IDs of merged children AND bridge ancestors, or `null`.
     */
    getMergedChildIds(ownerId) {
        const item = this.mergedCallbackMap.get(ownerId);

        if (item) {
            const ids = new Set(item.children.keys());

            // Add Bridge Paths: Walk up from each merged child to the owner. A child moved out of the owner's subtree
            // since it merged has none, since its walk would climb past the owner to the root, and it goes out as its
            // own payload.
            for (const [childId, meta] of item.children) {
                if (meta.distance > 1) {
                    let component = Neo.getComponent(childId),
                        bridge    = [];

                    while (component && component.parentId && component.parentId !== ownerId) {
                        component = Neo.getComponent(component.parentId);
                        component && bridge.push(component.id)
                    }

                    component?.parentId === ownerId && bridge.forEach(id => ids.add(id))
                }
            }

            return ids
        }

        return null
    }

    /**
     * @summary The component whose update draws a change inside the given one: itself, or the lowest parent which splits
     * no pending move ({@link #splitsMove}).
     * @param {Neo.component.Base} component
     * @returns {Neo.component.Base}
     */
    getMoveCarrier(component) {
        return this.splitsMove(component.id) && component.getParents().find(parent => !this.splitsMove(parent.id)) || component
    }

    /**
     * @summary The scopes below a component which wait for theme sheets and draw what is in them alone. Every other
     * payload leaves them out as a reference. One that can't draw itself ({@link #canFlyAlone}) is not among them.
     * @param {Neo.component.Base} owner
     * @returns {Set<String>}
     */
    getWaitingScopes(owner) {
        return new Set([...this.awaitingThemeSet].filter(id => {
            let component = Neo.getComponent(id);

            return component?.needsVdomUpdate && component.windowId === owner.windowId
                && component.getParents().includes(owner) && this.canFlyAlone(component)
        }))
    }

    /**
     * @summary Whether any in-flight descendant of `ownerId` (excluding `excludeId`) has already passed collection.
     * @param {String} ownerId The ancestor component `id`.
     * @param {String} [excludeId] Waking descendant `id` to ignore.
     * @returns {Boolean}
     */
    hasDispatchedDescendants(ownerId, excludeId) {
        const map = this.descendantInFlightMap.get(ownerId);

        if (map) {
            for (const descendantId of map.keys()) {
                if (descendantId !== excludeId && !this.awaitingCollectionSet.has(descendantId)) {
                    return true
                }
            }
        }

        return false
    }

    /**
     * Checks if a component has any descendants currently undergoing a VDOM update.
     * This method is used by `VdomLifecycle` to detect potential race conditions
     * before starting a parent update.
     * @param {String} ownerId The component ID to check.
     * @returns {Boolean} True if any descendant is in-flight.
     */
    hasInFlightDescendants(ownerId) {
        return this.descendantInFlightMap.has(ownerId)
    }

    /**
     * Widens the recorded depth of an update that is ALREADY in flight.
     *
     * `registerInFlightUpdate` records the depth once, when the cycle starts. The payload is built
     * later, from `component.updateDepth` read live after a macrotask yield — and `Component#show()`
     * sets `parent.updateDepth = -1` in exactly that window, because a floating widget mounting into
     * its parent needs the full tree. The escalation is correct and must not be undone.
     *
     * What was wrong is that only the payload learned about it. {@link
     * Neo.mixin.VdomLifecycle#isParentUpdating} and `hasUpdateCollision` both read the registry, so
     * every consumer of the collision contract is answered from a scope the payload no longer has.
     *
     * What that incoherence goes on to cause is deliberately NOT asserted anywhere in this lane: a
     * second overlapping flight was hypothesised and measured NOT to occur, because something further
     * down still queues the sibling write. That absorber is unidentified.
     *
     * **This only ever widens.** It mirrors `beforeSetUpdateDepth`'s monotonic contract (-1 absorbs,
     * otherwise `Math.max`), so the recorded scope can never shrink below what the collision check
     * has already promised, and a payload can never lose a subtree because of it. The sole effect of
     * being wrong here is more serialization, never a missing node.
     *
     * A component with no entry is not in flight and is left alone — this must not create one.
     * @param {String} ownerId     The `id` of the component owning the update.
     * @param {Number} updateDepth The escalated depth.
     */
    escalateInFlightUpdate(ownerId, updateDepth) {
        const current = this.inFlightUpdateMap.get(ownerId);

        if (current === undefined) return;

        // No watchdog re-arm and no descendant re-registration: the flight is the same flight, and
        // re-arming would hand a wedged component a fresh timeout on every escalation.
        this.inFlightUpdateMap.set(
            ownerId,
            current === -1 || updateDepth === -1 ? -1 : Math.max(updateDepth, current)
        )
    }

    /**
     * Marks a component's VDOM update as "in-flight," meaning it has been sent to the
     * worker for processing.
     * @param {String} ownerId     The `id` of the component owning the update.
     * @param {Number} updateDepth The depth of the in-flight update.
     */
    registerInFlightUpdate(ownerId, updateDepth) {
        this.inFlightUpdateMap.set(ownerId, updateDepth);

        // Watchdog: an in-flight update resolves in milliseconds. One that does not is a wedged
        // component — its flag blocks every own update and its registry entry yields every ancestor
        // update, while nothing ever errors (a lost reply once froze a component for 25 minutes,
        // silently). A permanently wedged component must scream; the timer is cleared on unregister,
        // so a healthy update never pays more than one (cancelled) setTimeout.
        this.#armWatchdog(ownerId);

        // Register this component as an in-flight descendant for all its parents
        const parentIds = Neo.manager.Component.getParentIds(Neo.getComponent(ownerId));

        for (let i = 0, len = parentIds.length; i < len; i++) {
            let parentId = parentIds[i],
                map      = this.descendantInFlightMap.get(parentId);

            if (!map) {
                map = new Map();
                this.descendantInFlightMap.set(parentId, map)
            }

            map.set(ownerId, true)
        }
    }

    /**
     * Arms the wedge watchdog for one in-flight update; see {@link #registerInFlightUpdate}.
     * Extracted for testability — specs can shrink {@link #watchdogThreshold}.
     * @param {String} ownerId The `id` of the component owning the update.
     * @private
     */
    #armWatchdog(ownerId) {
        let me = this;

        clearTimeout(me.watchdogTimerMap.get(ownerId));

        me.watchdogTimerMap.set(ownerId, setTimeout(() => {
            me.watchdogTimerMap.delete(ownerId);
            me.wedgedFlightSet.add(ownerId);
            console.error(
                `vdom update wedged: "${ownerId}" has been in-flight for over ${me.watchdogThreshold}ms. ` +
                'Its reply was likely lost. Updates that reach its scope, its ancestors included, wait for that reply; ' +
                'queued updates outside it now fly on their own. See https://github.com/neomjs/neo/issues/12946'
            );

            me.releaseWedgedMerges()
        }, me.watchdogThreshold))
    }

    /**
     * @summary Detaches the queued scopes a wedged flight does not reach from the owners that wait on it, so each
     * flies alone.
     *
     * Only an exact uncollected merge entry moves: an entry a flight collected keeps its owner. A detached component
     * keeps its dirty state and unclaimed promise callbacks, which its own flight claims and settles on its own
     * acknowledgement. The wedged flight keeps its captured work: expiry rejects nothing and adopts nothing, and
     * colliding scopes keep waiting for the reply.
     * @param {String} flightId The `id` of the wedged component
     * @protected
     */
    detachDisjointMerges(flightId) {
        const me       = this,
              detached = [];
        let failure;

        for (const item of [...me.mergedCallbackMap.items]) {
            if (me.reachesFlight(item.ownerId, flightId)) {
                for (const [childId, entry] of item.children) {
                    if (!entry.collected && me.isReleasable(childId, flightId)) {
                        item.children.delete(childId);
                        detached.push(Neo.getComponent(childId))
                    }
                }

                item.children.size === 0 && me.mergedCallbackMap.remove(item.ownerId)
            }
        }

        // Each update runs admission again, where the waiting owners refuse it, and checks every other flight
        for (const component of detached) {
            try {
                component.isDestroyed || component.update()
            } catch (error) {
                failure ||= {error}
            }
        }

        if (failure) throw failure.error
    }

    /**
     * @summary Takes the joined scopes that pass a test out of an owner's batch, at any depth. Each keeps its dirty state
     * and its promise callbacks, and the caller lets it fly alone. An entry a flight has collected keeps its owner.
     * @param {String}   ownerId
     * @param {Function} test `(component) => Boolean`
     * @returns {Neo.component.Base[]} The components that left
     */
    detachMerged(ownerId, test) {
        let me       = this,
            detached = [],
            owners   = new Set([ownerId]),
            child, item;

        // The set grows while it is read, and holds each owner once
        for (const id of owners) {
            item = me.mergedCallbackMap.get(id);

            for (const [childId, entry] of item?.children || []) {
                child = Neo.getComponent(childId);

                if (child && !child.isDestroyed && !entry.collected && test(child)) {
                    item.children.delete(childId);
                    detached.push(child)
                } else {
                    owners.add(childId)
                }
            }

            item?.children.size === 0 && me.mergedCallbackMap.remove(id)
        }

        return detached
    }

    /**
     * @summary Detaches, for every flight still reported as wedged, the queued scopes it doesn't reach.
     * Runs when the watchdog reports a flight, and after every later settlement while a wedge remains: a scope that
     * failed the strict upward gate at the report passes it once its last in-flight descendant lands.
     * @protected
     */
    releaseWedgedMerges() {
        for (const flightId of [...this.wedgedFlightSet]) {
            try {
                this.detachDisjointMerges(flightId)
            } catch (error) {
                console.error('vdom wedge release failed', flightId, error)
            }
        }
    }

    /**
     * Marks the merge registrations a flight collected, so its landing clears exactly those.
     * A child that merges again while the flight is in the air replaces its entry with an
     * unmarked one, which the next cycle collects.
     * @param {String}      ownerId  The `id` of the component owning the flight.
     * @param {Set<String>} childIds The merged children (and bridges) the flight collected.
     */
    markMergedCollected(ownerId, childIds) {
        const children = this.mergedCallbackMap.get(ownerId)?.children;

        children && childIds.forEach(childId => {
            const entry = children.get(childId);

            if (entry) {
                entry.collected = true
            }
        })
    }

    /**
     * @summary Runs the updates that waited for theme sheets.
     * @protected
     */
    onThemeFilesArrived() {
        let ids = [...this.awaitingThemeSet];

        this.awaitingThemeSet.clear();

        for (let id of ids) {
            let component = Neo.getComponent(id);

            component?.needsVdomUpdate && component.update()
        }
    }

    /**
     * Registers a child's update request to be merged into its parent's update cycle.
     * This is called by a child component when it determines it can delegate its update
     * to an ancestor (see `VdomLifecycle.mergeIntoParentUpdate`).
     *
     * **Merging Logic:**
     * Merging reduces VDOM worker traffic by bundling multiple component updates into
     * a single message. The child effectively "cancels" its own standalone update and
     * piggybacks on the parent's pending update.
     *
     * @param {String} ownerId          The `id` of the parent component that will own the merged update.
     * @param {String} childId          The `id` of the child component requesting the merge.
     * @param {Number} childUpdateDepth The update depth required by the child.
     * @param {Number} distance         The component tree distance (number of levels) between the parent and child.
     */
    registerMerged(ownerId, childId, childUpdateDepth, distance) {
        let me   = this,
            item = me.mergedCallbackMap.get(ownerId);

        if (!item) {
            item = {ownerId, children: new Map()};
            me.mergedCallbackMap.add(item)
        }

        item.children.set(childId, {childUpdateDepth, distance})
    }

    /**
     * @summary Records a move between two containers. A second move before the first is drawn changes nothing here, since
     * the node still stands at its first place.
     * @param {String}               movedId
     * @param {Neo.component.Base[]} holders The container it leaves and all parents of that
     */
    registerMove(movedId, holders) {
        this.pendingMoveMap.has(movedId) || this.pendingMoveMap.set(movedId, holders.map(holder => holder.id))
    }

    /**
     * Queues a component update to be executed after another component's update is complete.
     * @param {String} ownerId     The `id` of the component to wait for.
     * @param {String} childId     The `id` of the component to update afterward.
     * @param {Function} [resolve] The Promise resolver to be called when the `childId`'s subsequent update finishes.
     */
    registerPostUpdate(ownerId, childId, resolve) {
        let me   = this,
            item = me.postUpdateQueueMap.get(ownerId);

        if (!item) {
            item = {ownerId, children: []};
            me.postUpdateQueueMap.add(item)
        }

        item.children.push({childId, resolve})
    }

    /**
     * Registers a callback to be executed for a component immediately after its current
     * VDOM update finishes, but before the next update cycle begins.
     * @param {String} id The component ID.
     * @param {Function} callback
     */
    registerPreUpdate(id, callback) {
        this.preUpdateMap.set(id, callback)
    }

    /**
     * @summary Whether a component holds one end of a pending move and not the other. Its own payload would remove the
     * node or insert a second one, so a parent which holds both ends has to carry it.
     * @param {String} ownerId
     * @returns {Boolean}
     */
    splitsMove(ownerId) {
        for (let [movedId, holders] of this.pendingMoveMap) {
            let moved = Neo.getComponent(movedId);

            if (!moved) {
                this.pendingMoveMap.delete(movedId)
            } else if (holders.includes(ownerId) !== Neo.manager.Component.getParentIds(moved).includes(ownerId)) {
                return true
            }
        }

        return false
    }

    /**
     * @summary Detaches the finished flight's waiters before releasing them, retaining reentrant queues and draining failures.
     * Triggers all pending updates that were queued to run after the specified `ownerId`'s
     * update has settled — resolved or rejected. A waiter runs its own flight either way, so a
     * failure upstream never leaves it suspended on a completion that will not come.
     * Only an ancestor which is being destroyed together with the owner runs none: it destroys its children one by one,
     * so some are gone already, and its own `destroy()` settles its promises. A descendant does: one which draws its way
     * out, as a toast does, goes only after that.
     * @param {String} ownerId The `id` of the component whose update has just settled.
     * @param {Object|null} [item] Already-detached phase queue. Omitted takes the live queue;
     *     an explicit null or undefined releases none. Supplying this argument never changes the live queue collection.
     */
    triggerPostUpdates(ownerId, item) {
        let me = this,
            component;

        if (arguments.length === 1) {
            item = me.postUpdateQueueMap.get(ownerId);
            item && me.postUpdateQueueMap.remove(item)
        }

        if (item) {
            let owner     = Neo.getComponent(ownerId),
                ancestors = owner?.isDestroying ? Neo.manager.Component.getParentIds(owner) : [],
                failure;

            for (let i = 0, len = item.children.length; i < len; i++) {
                let entry = item.children[i];
                component = Neo.getComponent(entry.childId);

                if (component) {
                    try {
                        (entry.resolve || entry.reject) && me.addPromiseCallback(component.id, entry.resolve, entry.reject);
                        component.isDestroying && ancestors.includes(component.id) || component.update()
                    } catch (error) {
                        failure ||= {error}
                    }
                }
            }

            if (failure) throw failure.error
        }
    }

    /**
     * Removes a component's update from the "in-flight" registry. This is called after
     * the VDOM worker confirms the update has been processed.
     * @param {String} ownerId The `id` of the component owning the update.
     */
    unregisterInFlightUpdate(ownerId) {
        this.awaitingCollectionSet.delete(ownerId);
        this.inFlightUpdateMap.delete(ownerId);
        this.wedgedFlightSet.delete(ownerId);

        // Disarm the wedge watchdog — the update settled (resolve OR reject), so it is not wedged.
        clearTimeout(this.watchdogTimerMap.get(ownerId));
        this.watchdogTimerMap.delete(ownerId);

        // Remove this component from the in-flight descendant maps of all its parents
        // We need to iterate all registered ancestors to ensure we catch cases where
        // the component moved (re-parented) during the update.
        for (const [parentId, map] of this.descendantInFlightMap) {
            if (map.has(ownerId)) {
                map.delete(ownerId);

                if (map.size === 0) {
                    this.descendantInFlightMap.delete(parentId)
                }
            }
        }

        // This flight may have been the last one holding a queued scope on a wedged owner. The release waits until
        // the settlement, its callbacks and post-updates included, has finished.
        this.wedgedFlightSet.size > 0 && queueMicrotask(() => this.releaseWedgedMerges())
    }
}

export default Neo.setupClass(VDomUpdate);
