import Base      from './Base.mjs';
import DomAccess from '../DomAccess.mjs';

/**
 * @summary Main Thread Addon for High-Performance Grid Row Scroll Pinning (Synchronous Engine).
 *
 * This addon uses a Synchronous Scroll Listener architecture to prevent visual
 * row tearing during rapid scrolling (e.g., dragging the scrollbar thumb).
 *
 * **The Synchronous Architecture:**
 * 1.  **Stateful Updates:** VDOM updates from the App Worker do NOT trigger DOM mutations.
 *     They merely update an internal `workerScrollTop` state variable.
 * 2.  **Scroll Driven:** Native `scroll` listeners on the Grid Wrapper and on the grid's scrollbar trigger the logic.
 *     A dragged thumb scrolls only the scrollbar, and `ScrollSync` moves the wrapper from inside that event. The
 *     wrapper's own event comes with the next frame, too late for the one that paints the move.
 * 3.  **Synchronous Injection:** The scroll event synchronously calculates `deltaY` and
 *     immediately applies a CSS `translateY` to the *entire Grid Body Content Node*.
 *     This ensures the optical pinning is injected perfectly in phase with the native
 *     scroll event, before the browser paints the next frame.
 *
 * @class Neo.main.addon.GridRowScrollPinning
 * @extends Neo.main.addon.Base
 */
class GridRowScrollPinning extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.addon.GridRowScrollPinning'
         * @protected
         */
        className: 'Neo.main.addon.GridRowScrollPinning',
        /**
         * Remote method access for other workers
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'register',
                'unregister'
            ]
        }
    }

    /**
     * Stores state per registered Grid Body.
     * Shape: { id, bodyId, wrapperNode, contentNode, workerScrollTop, isThumbDragging, scrollTimeoutId }
     * @member {Map<String, Object>} registrations=new Map()
     * @protected
     */
    registrations = new Map()

    /**
     * We bind the scroll handler once to avoid creating new functions per registration.
     * @member {Function} boundOnScroll
     * @protected
     */
    boundOnScroll = this.onScroll.bind(this)

    /**
     * @member {Function} boundOnMouseDown
     * @protected
     */
    boundOnMouseDown = this.onMouseDown.bind(this)

    /**
     * @member {Function} boundOnMouseUp
     * @protected
     */
    boundOnMouseUp = this.onMouseUp.bind(this)

    /**
     * Tracks which registration is currently being thumb-dragged.
     * @member {String|null} activeDragId=null
     * @protected
     */
    activeDragId = null



    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        Neo.main.DeltaUpdates.on('update',  this.onDeltaUpdate,  this);
        Neo.main.DeltaUpdates.on('updated', this.onDeltaUpdated, this)
    }

    /**
     * Re-calculates and applies pinning offsets based on the actual scroll position
     * minus the worker's last known scroll position.
     *
     * **Architectural Note (Chesterton's Fence):**
     * You might look at `wrapperNode.scrollTop` and think: "This forces a synchronous layout
     * during a hot update loop! We should cache it!" **DO NOT DO THIS.**
     *
     * The Grid has a fixed pool of DOM nodes. If a user drags the thumb in a 2.5 million pixel
     * high container, the native scroll position jumps massively in a single frame, pushing the
     * pooled DOM nodes entirely out of the viewport. This causes a "white flash" while the
     * App Worker asynchronously calculates the new VDOM deltas.
     *
     * This method applies a reverse CSS `transform` to artificially "pin" the stale rows
     * back into the viewport until the worker catches up. To make this optical illusion seamless,
     * `deltaY` must be calculated against the *exact, un-cached, physical* compositor state of the
     * scrollbar at the exact millisecond the worker's VDOM deltas are applied.
     * Caching `scrollTop` here would result in misaligned math and permanent optical jitter.
     * The forced layout is the required tax for 60fps visual stability.
     *
     * @param {String} id Registration ID
     * @protected
     */
    applyPinning(id) {
        let me    = this,
            state = me.registrations.get(id);

        if (!state || !state.wrapperNode) {
            return
        }

        let contentNodes = state.bodyIds.map(bodyId => DomAccess.getElement(bodyId)).filter(Boolean);

        if (contentNodes.length < 1) {
            return
        }

        // ONLY engage pinning if the user is explicitly dragging the scrollbar thumb.
        // We explicitly ignore Wheel, Trackpad, Keyboard, and Body Drag scrolling,
        // allowing their native/custom physics to operate perfectly.
        // A registration without `pin` only applies scroll corrections.
        if (state.isThumbDragging && state.pin) {
            state.isPinningActive = true
        }

        // Once pinning is engaged, we MUST KEEP pinning active until the worker physically catches up,
        // otherwise we will get a massive blank white screen if the user releases the mouse mid-lag.
        // Read the live uncached `wrapperNode.scrollTop` only while pinning is active so ordinary
        // View updates (wheel scrolls, live store feeds) never force a synchronous layout.
        if (state.isPinningActive) {
            let actualScrollTop = state.wrapperNode.scrollTop || 0,
                deltaY          = actualScrollTop - state.workerScrollTop;

            // Check if worker caught up. We use a 5px threshold for sub-pixel accuracy.
            if (!state.isThumbDragging && Math.abs(deltaY) < 5) {
                state.isPinningActive = false
            }

            if (state.isPinningActive) {
                contentNodes.forEach(node => {
                    node.style.setProperty('--neo-grid-row-pin-offset', `${deltaY}px`)
                });
                return
            }
        }

        if (contentNodes[0].style.getPropertyValue('--neo-grid-row-pin-offset') !== '0px') {
            contentNodes.forEach(node => {
                node.style.setProperty('--neo-grid-row-pin-offset', '0px')
            })
        }
    }

    /**
     * Intercepts VDOM delta updates to precisely track when the worker has generated DOM modifications
     * for the scroll events. We synchronize using the dedicated `scrollTop` meta property from the View.
     *
     * When the visible rows move without a scroll, because row heights above them changed or the view crossed into
     * another scroll page, the View's meta carries a `scrollCorrection`, the distance they move. The scroll offset
     * moves by the same distance in the same task as the deltas, so the visible rows hold still and the pin offset
     * stays `actual - worker`. The target is the offset before the deltas plus the correction, so scrolling done
     * while the worker computed survives. {@link #onDeltaUpdated} applies it once the deltas resized the bodies: a
     * grown extent admits it, and the clamp of a shrunk extent does not count twice. A correction that lands during a
     * thumb drag waits for its batch to commit ({@link #holdCorrection}): the thumb owns the scroll offset, and the
     * pin holds the moved rows in view. The release applies it ({@link #onMouseUp}). Each correction raises
     * `scrollEpoch`, and an acknowledgement with an older epoch describes the geometry before it: adopting its
     * `scrollTop` would displace the rows a second time, so it is ignored. The view node carries the last epoch as `data-scroll-epoch`, a dropped correction's too, so a
     * scroll event tells the worker which corrections its offset includes or no longer awaits
     * ({@link Neo.grid.View#reconcileScrollTop}).
     *
     * @param {Object} data The DeltaUpdates event payload
     * @param {Object[]} data.deltas
     * @param {Object} [data.meta]
     * @protected
     */
    onDeltaUpdate(data) {
        let me             = this,
            {deltas, meta} = data;

        // A target or a held correction left by a batch whose deltas failed must not move the view
        me.registrations.forEach(state => {state.heldBatch = state.scrollTarget = null});

        if (!meta || !deltas) return;

        me.registrations.forEach(state => {
            let viewMeta = meta[state.viewId];

            if (viewMeta && viewMeta.scrollTop !== undefined) {
                if (viewMeta.scrollEpoch < state.scrollEpoch) {
                    return
                }

                if (viewMeta.scrollEpoch > state.scrollEpoch) {
                    state.scrollEpoch = viewMeta.scrollEpoch;
                    // A scroll event carries its node's dataset: the worker reads off it which corrections the
                    // reported offset includes
                    state.wrapperNode.dataset.scrollEpoch = state.scrollEpoch
                }

                // We sync against the true scroll target the VDOM was generated for
                state.workerScrollTop = viewMeta.scrollTop;

                if (viewMeta.scrollCorrection && !state.isThumbDragging) {
                    state.scrollTarget = state.wrapperNode.scrollTop + viewMeta.scrollCorrection
                } else {
                    // The thumb owns the offset: what the batch does to the rows is held once it commits
                    state.isThumbDragging && (state.heldBatch = {
                        correction: viewMeta.scrollCorrection || 0,
                        scrollTop : viewMeta.scrollTop
                    });

                    me.applyPinning(state.id)
                }
            }
        })
    }

    /**
     * Applies the scroll correction {@link #onDeltaUpdate} read, now that the deltas resized the bodies, then pins
     * against the corrected offset. Both happen before the next paint.
     * @protected
     */
    onDeltaUpdated() {
        let me = this;

        me.registrations.forEach(state => {
            if (state.heldBatch) {
                me.holdCorrection(state, state.heldBatch);
                state.heldBatch = null
            }

            if (state.scrollTarget !== null) {
                state.wrapperNode.scrollTop = state.scrollTarget;
                state.scrollTarget          = null;
                me.applyPinning(state.id)
            }
        })
    }

    /**
     * Holds the correction of a batch that committed during a thumb drag, for the release. Corrections add up while each
     * batch continues from where the last one left the rows. A batch rendered for another place, the one the thumb
     * moved to, retires them: its rows already sit where the thumb is.
     * @param {Object} state The registration
     * @param {Object} batch
     * @param {Number} batch.correction The distance the batch moved the rows
     * @param {Number} batch.scrollTop  The offset the batch rendered the rows for
     * @protected
     */
    holdCorrection(state, {correction, scrollTop}) {
        let continues = state.heldScrollTop !== null && Math.abs(scrollTop - correction - state.heldScrollTop) < 1;

        state.heldCorrection = (continues ? state.heldCorrection : 0) + correction;
        state.heldScrollTop  = scrollTop
    }

    /**
     * @param {Event} event
     * @protected
     */
    onMouseDown(event) {
        let me        = this,
            scrollbar = event.currentTarget,
            state;

        for (const reg of me.registrations.values()) {
            if (reg.scrollbarNode === scrollbar) {
                state = reg;
                break
            }
        }

        if (state) {
            me.activeDragId = state.id;
            state.isThumbDragging = true;
            state.lastLoggedScrollTop = undefined;
            me.notifyThumbDrag(state, true);

            // Add a global mouseup listener to catch the release even if the cursor
            // leaves the scrollbar area.
            window.addEventListener('mouseup', me.boundOnMouseUp);
            window.addEventListener('touchend', me.boundOnMouseUp);
            window.addEventListener('blur', me.boundOnMouseUp);

            me.applyPinning(state.id);
        }
    }

    /**
     * @param {Event} event
     * @protected
     */
    onMouseUp(event) {
        let me    = this,
            state = me.activeDragId ? me.registrations.get(me.activeDragId) : null;

        if (state) {
            state.isThumbDragging = false;

            // A correction held since the thumb last moved: the worker still renders the place it described
            state.heldCorrection && (state.wrapperNode.scrollTop += state.heldCorrection);
            state.heldCorrection = 0;
            state.heldScrollTop  = null;

            me.applyPinning(state.id);
            me.activeDragId = null;
            me.notifyThumbDrag(state, false)
        }

        window.removeEventListener('mouseup', me.boundOnMouseUp);
        window.removeEventListener('touchend', me.boundOnMouseUp);
        window.removeEventListener('blur', me.boundOnMouseUp);
    }

    /**
     * Tells the grid view about a thumb drag. Content-sized rows hold height changes during it, so the extent
     * under the thumb holds still.
     * @param {Object} state The registration
     * @param {Boolean} dragging
     * @protected
     */
    notifyThumbDrag(state, dragging) {
        Neo.worker.App.setConfigs({id: state.viewId, isThumbDragging: dragging}).catch(reason => {
            console.error('GridRowScrollPinning: the thumb drag did not reach the view', {reason, viewId: state.viewId})
        })
    }

    /**
     * Triggered by native browser scroll of the wrapper or of the grid's scrollbar. Synchronous execution.
     * `ScrollSync` listens on the document while the event is captured, so for the scrollbar's event the wrapper
     * already stands where the thumb is.
     * @param {Event} event
     * @protected
     */
    onScroll(event) {
        let me   = this,
            node = event.target,
            state;

        // Find which registration this scroll event belongs to
        for (const reg of me.registrations.values()) {
            if (reg.wrapperNode === node || reg.scrollbarNode === node) {
                state = reg;
                break
            }
        }

        if (state) {
            // A moved thumb reports a new offset, and the worker pages for it: a held correction no longer applies
            if (state.isThumbDragging) {
                state.heldCorrection = 0;
                state.heldScrollTop  = null
            }

            me.applyPinning(state.id);
        }
    }

    /**
     * Registers a grid for row scroll pinning and attaches the native scroll listeners.
     * @param {Object} data
     * @param {String[]} data.bodyIds       The IDs of the grid body nodes
     * @param {String} data.verticalScrollbarId The ID of the vertical scrollbar dummy
     * @param {String} data.viewId          The ID of the vertical scroll wrapper
     * @param {String} data.id              Unique identifier for the registration (e.g. ScrollManager id)
     * @param {Boolean} [data.pin=true]     False only applies the scroll corrections of content-sized rows
     */
    register({bodyIds, verticalScrollbarId, viewId, id, pin=true}) {
        let me                    = this,
            wrapperNode           = DomAccess.getElement(viewId),
            verticalScrollbarNode = DomAccess.getElement(verticalScrollbarId);

        if (wrapperNode && verticalScrollbarNode && bodyIds.length > 0) {
            me.registrations.set(id, {
                id,
                bodyIds,
                scrollbarNode  : verticalScrollbarNode,
                viewId,
                wrapperNode,
                heldBatch      : null,
                heldCorrection : 0,
                heldScrollTop  : null,
                isPinningActive: false,
                isThumbDragging: false,
                pin,
                scrollEpoch    : 0,
                scrollTarget   : null,
                scrollTimeoutId: null,
                workerScrollTop: 0
            });

            wrapperNode.addEventListener('scroll', me.boundOnScroll, {passive: true});
            verticalScrollbarNode.addEventListener('scroll', me.boundOnScroll, {passive: true});
            verticalScrollbarNode.addEventListener('mousedown', me.boundOnMouseDown);
            verticalScrollbarNode.addEventListener('touchstart', me.boundOnMouseDown, {passive: true})
        }
    }

    /**
     * Unregisters a grid and cleans up listeners.
     * @param {Object} data
     * @param {String} data.id
     */
    unregister({id}) {
        let me    = this,
            state = me.registrations.get(id);

        if (state) {
            state.wrapperNode?.removeEventListener('scroll', me.boundOnScroll);
            state.scrollbarNode?.removeEventListener('scroll', me.boundOnScroll);

            // register() attached the drag listeners to the scrollbar, not to the wrapper
            state.scrollbarNode?.removeEventListener('mousedown', me.boundOnMouseDown);
            state.scrollbarNode?.removeEventListener('touchstart', me.boundOnMouseDown);

            // If we unregister while dragging, forcefully clean up global listeners
            if (me.activeDragId === id) {
                me.onMouseUp()
            }

            me.registrations.delete(id)
        }
    }
}

export default Neo.setupClass(GridRowScrollPinning);