import GestureClaimArbiter from './GestureClaimArbiter.mjs';
import Manager             from './Base.mjs';
import Rectangle           from '../util/Rectangle.mjs';
import Window              from './Window.mjs';
import {buffer}            from '../util/Function.mjs';

/**
 * @summary The register of sort zones by `sortGroup` and window, through which a drag moves into another window.
 *
 * {@link Neo.draggable.dashboard.SortZone}, {@link Neo.dashboard.dock.window.DragTarget} and
 * {@link Neo.desktop.NativeReturnTarget} register themselves here. During a drag it looks for a zone of the same group
 * in the window under the pointer.
 * @class Neo.manager.DragCoordinator
 * @extends Neo.manager.Base
 * @singleton
 */
class DragCoordinator extends Manager {
    static config = {
        /**
         * @member {String} className='Neo.manager.DragCoordinator'
         * @protected
         */
        className: 'Neo.manager.DragCoordinator',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * How long a native popup must rest over one remote dashboard target before the
         * geometry-only drop commits — the hold IS the gesture on this path, since no pointer event
         * and no release ever reach the page during an OS titlebar drag. The same clock is handed to
         * the target with every hover frame (`dwell` on the `onRemoteDragMove` payload), so the drop
         * area can paint the hold running out over exactly this duration.
         * @member {Number} nativeWindowDropDwellMs=1200
         */
        nativeWindowDropDwellMs: 1200,
        /**
         * Retained target-local embodiment interval after native settle and before semantic commit.
         * This guarantees at least one painted handoff frame without inventing a browser mouseup.
         * @member {Number} nativeWindowDropHandoffMs=180
         */
        nativeWindowDropHandoffMs: 180,
        /**
         * Base delay for retrying a strict physical source restore/retirement refusal. The target
         * semantic terminal runs once; only the retained native disposition is retried.
         * @member {Number} nativeWindowDispositionRetryMs=250
         */
        nativeWindowDispositionRetryMs: 250,
        /**
         * Fixed cadence for retrying the retirement (close) of a source popup after a COMMITTED
         * native drop. The pane is already home at that point; only the popup's close is outstanding,
         * and the platform may defer it while the OS still drags the window by its titlebar. The close
         * that finally succeeds is the release signal, so it is polled at a steady interval — backoff
         * would leave a released popup on screen for seconds.
         * @member {Number} nativeWindowRetireRetryMs=250
         */
        nativeWindowRetireRetryMs: 250,
        /**
         * How many retirement retries a committed native drop makes before giving up on the close.
         * Past it the pane stays home and the popup simply remains for the user to close.
         *
         * The budget is a RANGE, not `limit × cadence`, because each attempt also awaits the close
         * verification: `Neo.Main#windowNativeClose` polls `win.closed` up to 6 × 50 ms before
         * reporting failure, and the next attempt is scheduled only after that resolves. So a cycle
         * costs the cadence plus up to 300 ms — **20 s of holding when every close verifies at once,
         * up to ≈ 44 s when each attempt exhausts its poll**. Erring long is the safe direction here
         * (a released popup left on screen is the worse outcome), but the range is stated because
         * this is where someone goes to shorten the budget and `80 × 250 ms` is the wrong answer.
         * @member {Number} nativeWindowRetireRetryLimit=80
         */
        nativeWindowRetireRetryLimit: 80,
        /**
         * How many times a refused strict native park is retried before the gesture ends.
         *
         * A native-titlebar drop settles while the user may still hold the popup's titlebar, and a
         * window the OS is dragging can neither hand focus to the target nor be moved, so the first
         * park attempt legitimately fails. There is no release event on this path; a park that
         * succeeds IS the release signal. Each retry waits the disposition backoff (250 ms doubling,
         * capped at 5 s): the default six retries wait 250 + 500 + 1000 + 2000 + 4000 + 5000 ms, so a
         * popup may stay held for about 12.75 s after the terminal fires before the gesture ends.
         * @member {Number} nativeWindowParkRetryLimit=6
         */
        nativeWindowParkRetryLimit: 6,
        /**
         * Inset, in px, from the moving popup's outer top-left corner to the point that is
         * hit-tested against remote targets during a native-titlebar drag.
         *
         * No pointer event reaches the page while the OS drags a window, so the window's geometry
         * is the only signal. The centre of an opaque window is the one point the window itself is
         * guaranteed to cover, which hid every drop target under the popup; a corner exposes two
         * sides of the selected region and tracks the hand on the titlebar. The inset keeps the
         * point inside the popup's own frame rather than on its boundary pixel.
         * @member {Number} nativeWindowDropAnchorInset=8
         */
        nativeWindowDropAnchorInset: 8,
        /**
         * Quiescence delay after the last native window-position update before committing
         * a geometry-only drop. The browser has no mouseup during OS-titlebar drags.
         * @member {Number} nativeWindowDropSettleMs=250
         */
        nativeWindowDropSettleMs: 250,
        /**
         * @member {Map} sortZones=new Map()
         * @protected
         */
        sortZones: new Map()
    }

    /**
     * @member {Neo.draggable.container.SortZone|null} activeTargetZone=null
     * @protected
     */
    activeTargetZone = null

    /**
     * Source of the active remote hover: a departing source ends the hover it drives ({@link #unregister}).
     * @member {Neo.draggable.container.SortZone|null} activeSourceZone=null
     * @protected
     */
    activeSourceZone = null

    /**
     * Whether the source resolver (rather than the coordinator's legacy suspend/resume pair)
     * owns the active hover transition.
     * @member {Boolean} activeTransitionOwned=false
     * @protected
     */
    activeTransitionOwned = false

    /**
     * Per-moving-popup claim arbiters for native-titlebar gestures (windowId → arbiter). One
     * native drag IS one gesture, so each moving popup owns exactly one token (docking
     * design record §2.8.1).
     * @member {Map<String,Neo.manager.GestureClaimArbiter>} nativeClaimArbiters=new Map()
     * @protected
     */
    nativeClaimArbiters = new Map()

    /**
     * The target zone currently receiving continuous native-hover preview, per moving popup
     * (windowId → zone). Runtime-only hover bookkeeping; swept on every gesture terminal.
     * @member {Map<String,Object>} nativeHoverTargets=new Map()
     * @protected
     */
    nativeHoverTargets = new Map()

    /**
     * @member {Map<String,Object>} nativeWindowDropCandidates=new Map()
     * @protected
     */
    nativeWindowDropCandidates = new Map()

    /**
     * The origin each window last published, keyed by its `Neo.manager.Window` record, so a departed
     * window takes its baseline with it. See {@link #recordNativeWindowOrigin}.
     * @member {WeakMap<Object,Object>} nativeWindowOrigins=new WeakMap()
     * @protected
     */
    nativeWindowOrigins = new WeakMap()

    /**
     * The active pointer gesture's claim arbiter — minted lazily at the gesture's first move,
     * killed at every terminal (end or cancel), so its token's claims die with the gesture.
     * @member {Neo.manager.GestureClaimArbiter|null} pointerClaimArbiter=null
     * @protected
     */
    pointerClaimArbiter = null

    /**
     * Bounded ring of the most recent claim-resolution observations — what the resolver saw and
     * decided, per candidate, including the early return that has no candidates at all.
     *
     * The ring is a **session tail, not one gesture's tail**, and is deliberately never cleared at
     * gesture end: the cross-window failures this exists to diagnose are frequently about what the
     * PREVIOUS gesture decided, and clearing would destroy exactly that. Attribution is carried
     * instead — every entry stamps the `gestureToken` live when it was recorded, so a reader
     * separates retained gestures by filtering rather than by assuming the ring holds only one.
     * A read that does not filter is reading a mixture, by design.
     * @member {Object[]} claimTrace=[]
     * @protected
     */
    claimTrace = []

    /**
     * How many claim resolutions the ring retains across the worker's lifetime. A gesture emits one
     * per pointer move, so a long drag can fill this alone while several short ones coexist — which
     * is why `gestureToken` on each entry, not the bound, is what makes a read attributable.
     * @member {Number} claimTraceLimit=40
     * @protected
     */
    claimTraceLimit = 40

    /**
     * The last 20 gestures that ended without honoring the preview their window accepted, newest
     * last ({@link #reportAbandonedGesture}). A session tail, like {@link #claimTrace}.
     * @member {Object[]} abandonedGestures=[]
     * @protected
     */
    abandonedGestures = []

    /**
     * @summary Escape reached a window that owns no gesture: during a cross-window drag the vessel or the
     * target holds the keyboard focus. Every other window of the app is asked to cancel the drag it owns;
     * only the gesture's owner has one, and its cancel takes the ordinary path, `onDragCancel` included.
     * @param {Object} data
     * @param {String} data.windowId The window that heard Escape
     */
    cancelCrossWindowGesture({windowId}) {
        Object.keys(Neo.apps || {}).forEach(id => {
            id !== windowId && Neo.main.addon.DragDrop.cancelDrag({windowId: id})?.catch?.(Neo.emptyFn)
        })
    }

    /**
     * @summary Clears a pending geometry-only native window-drop candidate.
     *
     * Clears a pending geometry-only native window-drop candidate.
     * @param {String} windowId
     * @param {Object} [options]
     * @param {Boolean} [options.restoreSource=true] False only when the physical source already
     *     disconnected and therefore cannot be restored.
     */
    clearNativeWindowDropCandidate(windowId, {restoreSource=true}={}) {
        let me        = this,
            candidate = me.nativeWindowDropCandidates.get(windowId);

        if (candidate) {
            candidate.cancelled = true;
            candidate.registrationRefreshes?.clear();
            candidate.registrationRefreshes = null;
            clearTimeout(candidate.timeoutId);
            candidate.settle?.cancel();
            candidate.resolveHandoff?.();

            if (candidate.embodied) {
                candidate.embodied = false;

                if (me.nativeHoverTargets.get(windowId) === candidate.targetSortZone) {
                    candidate.targetSortZone?.onRemoteDragLeave?.();
                    me.nativeHoverTargets.delete(windowId)
                }
            }

            if (candidate.sourceSuspended && restoreSource) {
                candidate.phase = 'settling-rejected';
                me.endNativeGesture(windowId);
                me.settleNativeWindowDisposition(windowId, candidate, false).catch(error => {
                    (Neo.logError || console.error)('Native window restore failed', error)
                });
                return
            }

            candidate.sourceSuspended = false;
            me.nativeWindowDropCandidates.delete(windowId)
        }
    }

    /**
     * @summary Ends a native-titlebar gesture's claim/hover bookkeeping exact-once.
     *
     * Kills the moving popup's claim arbiter (its token's claims die with the gesture) and ends
     * any continuous-hover preview it was driving. Safe on every terminal — commit, source
     * retirement, vessel departure — and idempotent: a second invocation finds nothing.
     * @param {String} windowId The MOVING popup's window id (the native gesture key).
     */
    endNativeGesture(windowId) {
        let me      = this,
            arbiter = me.nativeClaimArbiters.get(windowId),
            hover   = me.nativeHoverTargets.get(windowId);

        if (arbiter) {
            arbiter.destroy();
            me.nativeClaimArbiters.delete(windowId)
        }

        if (hover) {
            hover.onRemoteDragLeave?.();
            me.nativeHoverTargets.delete(windowId)
        }
    }

    /**
     * @summary Settles only the physical source half of an already-decided native terminal.
     *
     * Workstation's embodied titlebar route is strict: `true` alone admits close or restore.
     * A refusal retains this candidate as exact retry authority and backs off without replaying
     * the target model operation. Legacy sources keep their historical fire-and-forget contract.
     * @param {String} windowId Moving popup identity.
     * @param {Object} candidate Retained native candidate.
     * @param {Boolean} committed Whether the target semantic operation committed.
     * @returns {Promise<Boolean>} Strict physical-settlement outcome.
     */
    async settleNativeWindowDisposition(windowId, candidate, committed) {
        let me = this;

        if (me.nativeWindowDropCandidates.get(windowId) !== candidate) {
            return false
        }

        clearTimeout(candidate.timeoutId);
        candidate.dispositionAttempts = (candidate.dispositionAttempts || 0) + 1;
        candidate.phase = committed ? 'settling-committed' : 'settling-rejected';

        let result,
            threw = false;

        try {
            result = await (committed
                ? candidate.sourceSortZone?.onRemoteDropOut?.(candidate.draggedItem, candidate)
                : candidate.sourceSortZone?.resumeWindowDrag?.(
                    candidate.widgetName,
                    candidate.proxyRect,
                    candidate
                ))
        } catch (error) {
            threw = true;
            (Neo.logError || console.error)(
                committed ? 'Native window retirement failed' : 'Native window restore failed',
                error
            )
        }

        // A successful physical close can synchronously trigger source disconnect cleanup while
        // the effect Promise is settling. That cleanup already consumed this generation.
        if (me.nativeWindowDropCandidates.get(windowId) !== candidate) {
            return result === true
        }

        const admitted = !threw && (candidate.embodyNativeHover === true
            ? result === true
            : true);

        if (admitted) {
            candidate.sourceSuspended = false;
            me.nativeWindowDropCandidates.delete(windowId);
            me.endNativeGesture(windowId);
            return true
        }

        // A committed drop retries its close at a fixed cadence, bounded: the pane is home, the popup
        // is all that is left, and a release is expected within seconds (see nativeWindowRetireRetryMs).
        // A rejected drop keeps the backoff for its restore.
        if (committed && candidate.dispositionAttempts > me.nativeWindowRetireRetryLimit) {
            me.nativeWindowDropCandidates.delete(windowId);
            me.endNativeGesture(windowId);
            return false
        }

        const delay = committed
            ? Math.max(1, me.nativeWindowRetireRetryMs)
            : Math.min(
                5000,
                Math.max(1, me.nativeWindowDispositionRetryMs) *
                    2 ** Math.min(candidate.dispositionAttempts - 1, 4)
            );

        candidate.timeoutId = setTimeout(() => {
            me.settleNativeWindowDisposition(windowId, candidate, committed).catch(error => {
                (Neo.logError || console.error)('Native window disposition retry failed', error)
            })
        }, delay);

        return false
    }

    /**
     * @summary Reports a gesture that ended without honoring the preview its window accepted.
     *
     * Its caller is the gesture's terminal, so a gesture reports once, never per retry. A cancel, a
     * remote commit, a release without an accepted preview and a refusal the operator sees never call
     * it. The error names the item, the preview and the terminal, so a run fails on the gesture itself
     * (the e2e `workerErrors` gate) rather than on a later assertion, or on nothing.
     * @param {Object}      gesture
     * @param {String}      gesture.itemId    The dragged item.
     * @param {String}      gesture.path      `pointer` or `native`.
     * @param {String|null} gesture.previewId The preview the window accepted.
     * @param {String}      gesture.terminal  What the gesture ended in instead, e.g. `park-refused`.
     */
    reportAbandonedGesture({itemId, path, previewId, terminal}) {
        const {abandonedGestures} = this;

        abandonedGestures.push({at: Date.now(), itemId, path, previewId, terminal});
        abandonedGestures.length > 20 && abandonedGestures.shift();

        console.error(`DragCoordinator: a ${path} drag of ${itemId} ended in ${terminal} although its window accepted ${previewId}`)
    }

    /**
     * @summary Ends a native drop its accepted preview did not land, and reports it.
     * @param {String} windowId  The moving popup's window id.
     * @param {Object} candidate The drop's native candidate.
     * @param {String} terminal  What the drop ended in.
     * @protected
     */
    abandonNativeDrop(windowId, candidate, terminal) {
        const me = this;

        me.reportDrop({draggedItem: candidate.draggedItem, path: 'native', previewId: candidate.dropPreviewId, terminal});
        me.clearNativeWindowDropCandidate(windowId);
        me.endNativeGesture(windowId)
    }

    /**
     * @summary Reports a drop that committed nothing although its window accepted a preview. A window
     * that accepted none promised no landing, so that drop ends quietly.
     * @param {Object}      drop
     * @param {Object}      drop.draggedItem The coordinator's drag payload item.
     * @param {String}      drop.path        `native` or `pointer`.
     * @param {String|null} drop.previewId   The preview the window accepted, if any.
     * @param {String}      drop.terminal    What the drop ended in.
     * @protected
     */
    reportDrop({draggedItem, path, previewId, terminal}) {
        previewId && this.reportAbandonedGesture({itemId: draggedItem?.dockItemId ?? draggedItem?.id ?? null, path, previewId, terminal})
    }

    /**
     * @summary Whether a target still holds the drop it was handed: alive, still registered, and not
     * moved on to a newer gesture. A target that lost the drop to a replacement refused nothing.
     * @param {Object} target  The drop's target zone.
     * @param {Object} payload The drag payload the target held at the release.
     * @returns {Boolean}
     * @protected
     */
    holdsDrop(target, payload) {
        return !target.isDestroyed &&
            this.sortZones.get(target.sortGroup)?.get(target.windowId) === target &&
            (target.currentDragPayload ?? payload) === payload
    }

    /**
     * @summary Retries a refused strict native park with the disposition backoff, bounded.
     *
     * The candidate stays retained in phase `park-retry` while it waits. It is NOT shielded from
     * geometry: a position update for the source means the user moved on, and the ordinary
     * {@link #onWindowPositionChange} path then replaces this candidate and clears the pending retry
     * with it. Only the `parking` / `embodied` / `settling-*` phases, whose geometry the app itself
     * publishes, are shielded. Past {@link #nativeWindowParkRetryLimit} the gesture ends exactly as
     * a refusal did before retries existed.
     * @param {String} windowId The moving popup's window id.
     * @param {Object} candidate The retained native candidate whose park was refused.
     * @returns {Boolean} `true` when a retry was scheduled, `false` when the gesture ended.
     * @protected
     */
    retryNativeWindowPark(windowId, candidate) {
        let me = this;

        if (me.nativeWindowDropCandidates.get(windowId) !== candidate || candidate.cancelled) {
            return false
        }

        // parkAttempts counts refusals; the limit counts RETRIES, so the last refusal admitted still
        // schedules one more attempt (six retries = seven park attempts).
        candidate.parkAttempts = (candidate.parkAttempts || 0) + 1;

        if (candidate.parkAttempts > me.nativeWindowParkRetryLimit) {
            me.abandonNativeDrop(windowId, candidate, 'park-refused');
            return false
        }

        const delay = Math.min(
            5000,
            Math.max(1, me.nativeWindowDispositionRetryMs) * 2 ** (candidate.parkAttempts - 1)
        );

        candidate.phase = 'park-retry';
        clearTimeout(candidate.timeoutId);
        candidate.timeoutId = setTimeout(() => {
            me.commitNativeWindowDrop(windowId, candidate).catch(error => {
                (Neo.logError || console.error)('Native window park retry failed', error)
            })
        }, delay);

        return true
    }

    /**
     * @summary Commits an inferred native-titlebar popup drop into the remote dashboard path.
     *
     * Commits a conservative geometry-only native titlebar drop into the existing remote
     * dashboard drop path. The popup is closed only after dwell/settle intent has been inferred.
     * @param {String} windowId
     * @param {Object} candidate
     * @returns {Promise<void>}
     */
    async commitNativeWindowDrop(windowId, candidate) {
        let me      = this,
            current = me.nativeWindowDropCandidates.get(windowId);

        if (!current || current !== candidate) {
            return
        }

        let {
            draggedItem,
            embodyNativeHover,
            localX,
            localY,
            offsetX,
            offsetY,
            proxyRect,
            sourceSortZone,
            targetSortZone,
            widgetName
        } = candidate;

        if (sourceSortZone.getNativeWindowDrag?.(windowId)?.draggedItem !== draggedItem) {
            me.clearNativeWindowDropCandidate(windowId);
            me.endNativeGesture(windowId);
            return
        }

        if (!targetSortZone.acceptsRemoteDrag(localX, localY)) {
            me.clearNativeWindowDropCandidate(windowId);
            me.endNativeGesture(windowId);
            return
        }

        candidate.phase = 'parking';

        let suspended;

        try {
            suspended = await sourceSortZone.suspendWindowDrag(widgetName, candidate);

            if (me.nativeWindowDropCandidates.get(windowId) !== candidate || candidate.cancelled) {
                if (suspended !== false) {
                    candidate.sourceSuspended = true;

                    if (!me.nativeWindowDropCandidates.has(windowId)) {
                        me.nativeWindowDropCandidates.set(windowId, candidate)
                    }
                    if (me.nativeWindowDropCandidates.get(windowId) === candidate) {
                        await me.settleNativeWindowDisposition(windowId, candidate, false)
                    }
                }
                return
            }

            if (embodyNativeHover === true && suspended !== true) {
                // The strict route refused to park. During a live OS titlebar drag that is the
                // expected first answer, not a verdict: the dragged window holds focus and the
                // window server owns its position until the user lets go. Keep the candidate and
                // try again; the release has no event, so a park that succeeds is how we learn of it.
                me.retryNativeWindowPark(windowId, candidate);
                return
            }

            candidate.sourceSuspended = suspended !== false;

            const frame = {
                draggedItem,
                embodyProxy   : true,
                localX,
                localY,
                offsetX,
                offsetY,
                proxyRect,
                sourceSortZone,
                sourceWindowId: candidate.sourceWindowId
            };

            let preview = await targetSortZone.onRemoteDragMove(frame);

            // A target still settling a previous return cannot answer yet, and the drop sends no later
            // frame: it waits for the target once instead of ending the gesture.
            if (embodyNativeHover === true && !preview) {
                preview = await targetSortZone.answerWhenPreviewable?.(frame);

                if (me.nativeWindowDropCandidates.get(windowId) !== candidate || candidate.cancelled) {
                    return
                }
            }

            // the target's answer at the drop is the latest preview it accepted, also when no hover frame resolved one
            preview?.previewId && (candidate.dropPreviewId = preview.previewId);

            if (embodyNativeHover === true && !preview) {
                me.abandonNativeDrop(windowId, candidate, 'no-preview');
                return
            }

            candidate.embodied = embodyNativeHover === true;

            if (embodyNativeHover === true) {
                const settled = await targetSortZone.awaitRemoteDragEmbodiment?.(draggedItem);

                if (
                    me.nativeWindowDropCandidates.get(windowId) !== candidate ||
                    candidate.cancelled
                ) {
                    return
                }

                if (settled !== true) {
                    me.abandonNativeDrop(windowId, candidate, 'embodiment-unsettled');
                    return
                }

                candidate.phase = 'embodied';

                await new Promise(resolve => {
                    candidate.resolveHandoff = resolve;
                    candidate.timeoutId       = setTimeout(resolve, me.nativeWindowDropHandoffMs)
                });

                candidate.resolveHandoff = null;

                if (me.nativeWindowDropCandidates.get(windowId) !== candidate || candidate.cancelled) {
                    return
                }
            }

            if (
                sourceSortZone.getNativeWindowDrag?.(windowId)?.draggedItem !== draggedItem ||
                !targetSortZone.acceptsRemoteDrag(localX, localY)
            ) {
                me.abandonNativeDrop(windowId, candidate, 'handoff-lost');
                return
            }

            clearTimeout(candidate.timeoutId);
            candidate.phase = 'settling-target';

            // The native-titlebar path answers the same question as the pointer path, so the
            // target's return IS the commit decision. Target settlement (promote or restore)
            // precedes the matching physical source disposition on both branches.
            const operation = await targetSortZone.onRemoteDrop(draggedItem);

            if (
                me.nativeWindowDropCandidates.get(windowId) !== candidate ||
                candidate.cancelled
            ) {
                return
            }

            candidate.embodied = false;

            if (me.nativeHoverTargets.get(windowId) === targetSortZone) {
                me.nativeHoverTargets.delete(windowId)
            }

            // Target semantic settlement is exact-once. The claim/hover generation dies now;
            // strict physical close/restore may remain as separately retained retry authority.
            me.endNativeGesture(windowId);

            if (me.activeTargetZone === targetSortZone) {
                me.activeTargetZone = null
            }

            // the restore below shows the popup again, but never why the target refused it
            operation || me.reportDrop({draggedItem, path: 'native', previewId: candidate.dropPreviewId, terminal: 'target-refused'});

            await me.settleNativeWindowDisposition(windowId, candidate, Boolean(operation))
        } catch (error) {
            if (me.nativeWindowDropCandidates.get(windowId) === candidate) {
                candidate.cancelled = true;

                if (
                    candidate.embodied &&
                    me.nativeHoverTargets.get(windowId) === targetSortZone
                ) {
                    targetSortZone.onRemoteDragLeave?.();
                    me.nativeHoverTargets.delete(windowId)
                }

                candidate.embodied = false;
                me.endNativeGesture(windowId);

                if (candidate.sourceSuspended) {
                    await me.settleNativeWindowDisposition(windowId, candidate, false)
                } else {
                    me.nativeWindowDropCandidates.delete(windowId)
                }
            }

            me.endNativeGesture(windowId);
            throw error
        }
    }

    /**
     * @summary Finds a native popup's detached item through a currently connected source window.
     * @param {String} windowId
     * @returns {Object|null}
     */
    getNativeWindowDragSource(windowId) {
        let me = this;

        for (const group of me.sortZones.values()) {
            for (const sortZone of group.values()) {
                if (!Window.get(sortZone.windowId)) continue;

                let drag = sortZone.getNativeWindowDrag?.(windowId);

                if (drag) {
                    return {
                        ...drag,
                        sourceSortZone: sortZone
                    }
                }
            }
        }

        return null
    }

    /**
     * @summary Resolves a window at a point while excluding invalid native-titlebar targets.
     *
     * Resolves the first window at a global point while ignoring window ids that
     * cannot be valid native-titlebar drop targets, especially the popup being moved.
     * @param {Number} x
     * @param {Number} y
     * @param {Set<String>} excludedWindowIds
     * @returns {String|null}
     */
    getWindowAtExcept(x, y, excludedWindowIds) {
        let item = Window.items?.find(item => !excludedWindowIds.has(item.id) &&
            item.outerRect?.containsPoint(x, y));

        return item ? item.id : null
    }

    /**
     * @summary Resolves native popup geometry to a remote dashboard drop candidate.
     *
     * Resolves a native popup's current geometry to a remote dashboard drop candidate.
     * @param {Object} data
     * @param {String} data.windowId
     * @param {Object} sourceDrag
     * @returns {Object|null}
     */
    getNativeWindowDropCandidate(data, sourceDrag) {
        let me               = this,
            {sourceSortZone} = sourceDrag,
            popupWindow      = Window.get(data.windowId),
            popupRect        = popupWindow?.innerRect,
            anchorRect       = popupWindow?.outerRect ?? popupRect,
            inset            = me.nativeWindowDropAnchorInset,
            {sortGroup}      = sourceSortZone,
            sourceWindowId   = sourceDrag.sourceWindowId ?? sourceSortZone.windowId,
            targetWindowId, targetSortZone, targetWindow, localX, localY, width, height, arbiter, claimed, excludedWindowIds;

        if (!popupRect || !sortGroup) {
            return null
        }

        // The popup's outer top-left corner (inset) is the drop anchor — see nativeWindowDropAnchorInset.
        localX = anchorRect.x + inset;
        localY = anchorRect.y + inset;

        excludedWindowIds = new Set([data.windowId, sourceWindowId]);
        arbiter           = me.nativeClaimArbiters.get(data.windowId);

        if (!arbiter) {
            arbiter = Neo.create(GestureClaimArbiter);
            me.nativeClaimArbiters.set(data.windowId, arbiter)
        }

        claimed = me.resolveClaimedTarget({
            arbiter,
            excludedWindowIds,
            screenX: localX,
            screenY: localY,
            sortGroup,
            sourceSortZone,
            sourceWindowId
        });

        if (claimed) {
            targetSortZone = claimed.zone;
            targetWindowId = targetSortZone.windowId
        } else {
            // The pinned legacy path, stable-identity-free zones only (see resolveClaimedTarget).
            targetWindowId = me.getWindowAtExcept(localX, localY, excludedWindowIds);

            if (!targetWindowId) {
                return null
            }

            targetSortZone = me.sortZones.get(sortGroup)?.get(targetWindowId);

            if (targetSortZone?.stableTargetId != null) {
                return null
            }

            // The legacy door obeys the same ownership admission as the claim pass.
            if (targetSortZone && !me.admitsOwnership(me.resolveSourceOwnership(sourceSortZone, sourceWindowId), targetSortZone.ownershipId)) {
                return null
            }
        }

        targetWindow = Window.get(targetWindowId);

        if (!targetSortZone || !targetWindow?.innerRect) {
            return null
        }

        localX = localX - targetWindow.innerRect.x;
        localY = localY - targetWindow.innerRect.y;

        if (!claimed && !targetSortZone.acceptsRemoteDrag(localX, localY)) {
            return null
        }

        width  = popupRect.width;
        height = popupRect.height;

        // The proxy stands where the popup's CONTENT is, in target-local coordinates; the offsets
        // locate the anchor inside that proxy so an embodiment keeps the popup's own placement.
        const proxyRect = new Rectangle(
            popupRect.x - targetWindow.innerRect.x,
            popupRect.y - targetWindow.innerRect.y,
            width,
            height
        );

        return {
            ...sourceDrag,
            localX,
            localY,
            offsetX: localX - proxyRect.x,
            offsetY: localY - proxyRect.y,
            proxyRect,
            targetSortZone,
            targetWindowId
        }
    }

    /**
     * @param {Neo.draggable.container.SortZone} sourceSortZone
     * @param {Neo.component.Base} draggedItem
     * @param {DOMRect} proxyRect
     */
    handleVoid(sourceSortZone, draggedItem, proxyRect) {
        let me              = this,
            transitionOwned = me.activeTransitionOwned;

        if (me.activeTargetZone) {
            me.activeTargetZone.onRemoteDragLeave();
            me.set({
                activeSourceZone     : null,
                activeTargetZone     : null,
                activeTransitionOwned: false
            });

            // Resume source drag (re-open popup)
            if (!transitionOwned) {
                sourceSortZone.resumeWindowDrag(draggedItem.reference || draggedItem.id, proxyRect)
            }
        }
    }

    /**
     * @summary The ownership admission of the docking design record's §2.3: may these two surfaces share one
     * commit authority?
     *
     * Two opaque strings the surfaces declared — the coordinator stays dock-blind. A source that declares
     * no ownership (`undefined`) is outside the Group world and meets only targets that declare none; a
     * declared `null` is participating but unresolved and matches nothing; two declared ids must be equal.
     * `sortGroup` answers a different question (protocol compatibility), and the two are never combined.
     * @param {String|null|undefined} sourceOwnershipId
     * @param {String|null|undefined} targetOwnershipId
     * @returns {Boolean}
     */
    admitsOwnership(sourceOwnershipId, targetOwnershipId) {
        if (sourceOwnershipId === undefined) {
            return targetOwnershipId === undefined
        }

        return sourceOwnershipId !== null && targetOwnershipId === sourceOwnershipId
    }

    /**
     * @summary The ownership a source drags under, read at gesture time.
     *
     * A source that declares `ownershipId` answers for itself. A source that does not — the header sort
     * zone of a dock window — drags under the surface registered for its own window in the same
     * `sortGroup`: registry identity, not dock semantics. A window with no registered surface drags as
     * undeclared.
     * @param {Object} sourceSortZone
     * @param {String|Number} [sourceWindowId=sourceSortZone.windowId]
     * @returns {String|null|undefined}
     */
    resolveSourceOwnership(sourceSortZone, sourceWindowId=sourceSortZone?.windowId) {
        if (!sourceSortZone || sourceSortZone.ownershipId !== undefined) {
            return sourceSortZone?.ownershipId
        }

        let registered = this.sortZones.get(sourceSortZone.sortGroup)?.get(sourceWindowId);

        return registered && registered !== sourceSortZone ? registered.ownershipId : undefined
    }

    /**
     * @summary Resolves the gesture's single claimed target among stable-identity zones.
     *
     * The claim pass of the §2.8.1 protocol (docking design record): every registered
     * zone in the gesture's `sortGroup` that declares a `stableTargetId`, renders in a window
     * other than the source's, geometrically contains the point (window `innerRect`) AND accepts
     * the window-local hit-test acquires-or-refreshes a claim; zones that stop matching release
     * theirs. The arbiter then answers deterministically — earliest valid claim, stable-id
     * lexicographic tiebreak — or `null`, and `null` means fail closed: no preview, no commit.
     *
     * Dock-blindness holds: this method consumes registered zone identity and the main-thread
     * window geometry only — never dock semantics. Zones WITHOUT a `stableTargetId` never claim;
     * they stay on the legacy first-intersecting resolution their callers pin.
     *
     * Ownership admission (§2.3) runs before the claim pass, and the winner is revalidated against it:
     * a zone whose ownership was admitted when it claimed and is not admitted now is released and never
     * returned, so a target that turns foreign or unresolved mid-gesture stops previewing at the next pass.
     *
     * A point inside `sourceFrame` is the source's for the whole gesture (§2.8.1): the press raised the source
     * above every window it overlaps, and nothing reorders windows mid-gesture, so no other zone claims there.
     * @param {Object} data
     * @param {Neo.manager.GestureClaimArbiter} data.arbiter The gesture's claim arbiter.
     * @param {Set<String>|null} [data.excludedWindowIds=null] Window ids that cannot host a valid
     *     target (e.g. the moving popup itself on the native path).
     * @param {Number} data.screenX Global screen-space x.
     * @param {Number} data.screenY Global screen-space y.
     * @param {String} data.sortGroup
     * @param {Neo.util.Rectangle|null} [data.sourceFrame=null] The screen frame of the window the press landed
     *     in. The native title-bar path passes none: its press lands in the moving window, excluded already.
     * @param {Neo.draggable.container.SortZone} data.sourceSortZone
     * @returns {Object|null} `{stableId, zone}` of the winning claim, or null (fail closed)
     */
    resolveClaimedTarget({
        arbiter,
        excludedWindowIds = null,
        screenX,
        screenY,
        sortGroup,
        sourceFrame = null,
        sourceSortZone,
        sourceWindowId=sourceSortZone.windowId
    }) {
        let group             = this.sortZones.get(sortGroup),
            sourceOwnershipId = this.resolveSourceOwnership(sourceSortZone, sourceWindowId);

        if (!group) {
            // The group being ABSENT and the group yielding no claim are different failures with
            // different repairs, and a resolver that returns `null` for both cannot say which.
            this.recordClaimResolution({sortGroup, groupSize: null, outcome: 'group-absent', sourceOwnershipId}, arbiter?.token ?? null);
            return null
        }

        const
            candidates = [],
            // The zones this pass admitted all the way to the hit-test: only one of these may be
            // returned, whatever the arbiter still holds from an earlier pass.
            eligible   = new Set(),
            retired    = [],
            inSourceFrame = sourceFrame?.containsPoint(screenX, screenY) === true,
            // ONE acquisition instant for the whole pass. Every zone below is evaluated against the
            // SAME pointer event, so none of them holds seniority over another — they must tie, so
            // that `resolve()` settles them on stable-identity lexicographic order. Sampling the
            // clock inside `claim()` instead would let a millisecond boundary falling between two
            // iterations invent an ordering, and the winner would degrade to this loop's iteration
            // order: the registration-order nondeterminism §2.8.1 replaces. Seniority ACROSS moves
            // is untouched — each pass samples anew.
            passInstant = arbiter.passInstant();

        for (const [windowId, zone] of group) {
            if (
                windowId === sourceWindowId ||
                excludedWindowIds?.has(windowId)
            ) {
                zone.stableTargetId != null && arbiter.release(zone.stableTargetId, zone);
                candidates.push({windowId, skipped: 'source-or-excluded'});
                continue
            }

            // §2.3 admission (docking design record): a target of another commit authority is outside this gesture's
            // claim set — it neither claims nor releases here, so two roots with equal stable identities
            // never meet in one arbiter.
            if (!this.admitsOwnership(sourceOwnershipId, zone.ownershipId)) {
                // Ownership is read live: a claim this zone won while it was admitted must not outlive
                // its admission. A same-identity claim another zone holds is not this zone's to release.
                const released = zone.stableTargetId != null && arbiter.release(zone.stableTargetId, zone);

                candidates.push({windowId, stableTargetId: zone.stableTargetId ?? null, ownershipId: zone.ownershipId, skipped: 'ownership', released});
                continue
            }

            // Two different causes, reported separately. Collapsing them labelled a zone that HAS a
            // stable identity as `no-stable-identity`, which sends a reader looking for a missing id
            // that is right there — the diagnostic would misdirect precisely when it is consulted.
            if (zone.stableTargetId == null) {
                candidates.push({windowId, skipped: 'no-stable-identity'});
                continue
            }

            if (typeof zone.acceptsRemoteDrag !== 'function') {
                candidates.push({windowId, stableTargetId: zone.stableTargetId, skipped: 'no-accepts-handler'});
                continue
            }

            if (inSourceFrame) {
                arbiter.release(zone.stableTargetId, zone);
                candidates.push({windowId, stableTargetId: zone.stableTargetId, skipped: 'source-frame'});
                continue
            }

            eligible.add(zone);

            let inner = Window.get(windowId)?.innerRect;

            // Each conjunct is observed SEPARATELY because `&&` short-circuits: a nullish `inner`
            // never calls `acceptsRemoteDrag`, so a diagnostic that records only the zone's answer
            // cannot distinguish "the zone refused" from "the zone was never asked".
            const
                intersects = inner ? inner.containsPoint(screenX, screenY) : null,
                accepts    = inner && intersects ? zone.acceptsRemoteDrag(screenX - inner.x, screenY - inner.y) : null;

            candidates.push({
                windowId,
                stableTargetId: zone.stableTargetId,
                innerResolved : Boolean(inner),
                intersects,
                accepts
            });

            if (intersects && accepts) {
                arbiter.claim({stableId: zone.stableTargetId, zone, timestamp: passInstant})
            } else {
                arbiter.release(zone.stableTargetId, zone)
            }
        }

        let claimed = arbiter.resolve();

        // The arbiter keeps a live claim for as long as it is refreshed or unexpired, and admission is
        // read live — so its winner can be a claim that survived from a pass in which the zone was still
        // admitted and registered. Only a zone this pass admitted is returned; anything else is released
        // and the arbiter asked again, until an eligible claim remains or none does (fail closed).
        while (claimed && !eligible.has(claimed.zone)) {
            retired.push(claimed.stableId);
            arbiter.release(claimed.stableId, claimed.zone);
            claimed = arbiter.resolve()
        }

        this.recordClaimResolution({
            sortGroup,
            sourceOwnershipId,
            groupSize       : group.size,
            outcome         : claimed ? 'claimed' : 'no-claim',
            claimedStableId : claimed?.stableId ?? null,
            retiredStableIds: retired,
            candidates
        }, arbiter.token);

        return claimed
    }

    /**
     * @summary Records one bounded claim-resolution observation on the coordinator's own ring.
     *
     * The coordinator's decisions were previously reconstructed by the WORKSPACE after the fact,
     * which can only report what the answer WOULD have been once readiness has already failed —
     * and a reconstruction cannot see an early return at all. This records what the resolver
     * actually did, when it did it; `toJSON` surfaces it through the existing drag-state route.
     *
     * `gestureToken` is stamped from the arbiter that was live at the moment of the decision, not
     * read back at serialization time. The ring outlives a gesture, so a token resolved later would
     * label every retained entry with whichever gesture happens to be current — attributing one
     * gesture's decisions to another, which is worse than no attribution at all.
     * @param {Object}      entry Resolution observation.
     * @param {String|null} [gestureToken=null] The arbiter token live when this decision was made.
     * @protected
     */
    recordClaimResolution(entry, gestureToken=null) {
        let me = this;

        me.claimTrace.push({...entry, gestureToken});

        while (me.claimTrace.length > me.claimTraceLimit) {
            me.claimTrace.shift()
        }
    }

    /**
     * @summary Pointer-path target resolution: the §2.8.1 claim protocol first, the pinned legacy
     * first-intersecting path for stable-identity-free zones only, fail closed otherwise.
     *
     * A source may own its frames through `resolveRemoteDragTransition({draggedItem, pointerInTarget})`:
     * `null` keeps the generic suspend/resume path, `{engage: false}` refuses the frame, and
     * `{engage: true, proxyRect}` hands a claiming target the source's own drag proxy.
     * @param {Object} data
     * @param {Neo.component.Base} data.draggedItem
     * @param {Number} data.offsetX
     * @param {Number} data.offsetY
     * @param {Object} data.proxyRect Pointer-follow proxy geometry in source-window coordinates.
     * @param {Number} data.screenX
     * @param {Number} data.screenY
     * @param {Neo.draggable.container.SortZone} data.sourceSortZone
     */
    onDragMove(data) {
        let me = this,
            {
                draggedItem,
                offsetX,
                offsetY,
                proxyRect,
                screenX,
                screenY,
                sourceSortZone
            } = data,
            {sortGroup}                                                                  = sourceSortZone,
            arbiter                                                                      = me.pointerClaimArbiter ??= Neo.create(GestureClaimArbiter),
            sourceFrame                                                                  = Window.get(sourceSortZone.windowId)?.outerRect ?? null,
            claimed                                                                      = me.resolveClaimedTarget({arbiter, screenX, screenY, sortGroup, sourceFrame, sourceSortZone}),
            targetSortZone                                                               = claimed?.zone,
            targetWindowId;

        // A point inside the source's frame is the source's on this door too
        if (!targetSortZone && !sourceFrame?.containsPoint(screenX, screenY)) {
            // The pinned legacy path: first-intersecting window by REGISTRATION ORDER. It survives
            // exclusively for zones without a stable identity — a zone that declares one rides the
            // claim protocol above and must never fall back here, otherwise overlap resolution
            // would silently regress to nondeterminism when its claim fails.
            targetWindowId = Window.getWindowAt(screenX, screenY);

            if (targetWindowId && targetWindowId !== sourceSortZone.windowId) {
                let zone = me.sortZones.get(sortGroup)?.get(targetWindowId);

                if (zone && zone.stableTargetId == null && me.admitsOwnership(me.resolveSourceOwnership(sourceSortZone), zone.ownershipId)) {
                    let targetWindow = Window.get(targetWindowId);

                    if (zone.acceptsRemoteDrag(screenX - targetWindow.innerRect.x, screenY - targetWindow.innerRect.y)) {
                        targetSortZone = zone
                    }
                }
            }
        }

        let transitionOwned     = false,
            transitionProxyRect = null,
            transition;

        if (typeof sourceSortZone.resolveRemoteDragTransition === 'function') {
            try {
                transition = sourceSortZone.resolveRemoteDragTransition({draggedItem, pointerInTarget: Boolean(claimed?.zone)})
            } catch (error) {
                transition = false
            }

            // The source's decision is synchronous and finite. A Promise or a malformed record fails
            // closed rather than smuggling a stale target through; `null` keeps the generic path.
            if (transition != null) {
                transitionOwned = true;

                if (typeof transition.then === 'function' || typeof transition !== 'object' || typeof transition.engage !== 'boolean') {
                    targetSortZone = null
                } else {
                    if (transition.proxyRect != null) {
                        const {height, offsetX: grabX, offsetY: grabY, width} = transition.proxyRect;

                        if (![grabX, grabY, height, width].every(Number.isFinite) || width <= 0 || height <= 0) {
                            targetSortZone = null
                        } else {
                            transitionProxyRect = transition.proxyRect
                        }
                    }

                    if (transition.engage !== true || !claimed?.zone) {
                        targetSortZone = null
                    }
                }
            }
        }

        if (targetSortZone) {
            // A source-owned drag enters the target as the source's own drag proxy: its extent, placed by
            // the grab offset inside it. Every other remote drag keeps the ordinary proxy rect.
            let header          = transitionProxyRect,
                targetWindow    = Window.get(targetSortZone.windowId),
                localX          = screenX - targetWindow.innerRect.x,
                localY          = screenY - targetWindow.innerRect.y,
                targetProxyRect = new Rectangle(
                    localX - (header ? header.offsetX : offsetX),
                    localY - (header ? header.offsetY : offsetY),
                    header ? header.width  : proxyRect.width,
                    header ? header.height : proxyRect.height
                );

            // Entering a new target zone
            if (me.activeTargetZone !== targetSortZone) {
                // Leaving previous target (if any)
                me.activeTargetZone?.onRemoteDragLeave();

                // Suspend source drag (close popup, etc)
                // We only do this once when leaving the void/source context
                if (!me.activeTargetZone && !transitionOwned) {
                    sourceSortZone.suspendWindowDrag(draggedItem.reference || draggedItem.id)
                }

                me.activeSourceZone = sourceSortZone;
                me.activeTargetZone = targetSortZone
            }

            me.activeTransitionOwned = transitionOwned;

            targetSortZone.onRemoteDragMove({
                draggedItem,
                embodyHeader: Boolean(header),
                embodyProxy : transitionOwned,
                localX,
                localY,
                offsetX,
                offsetY,
                proxyRect   : targetProxyRect,
                sourceSortZone
            });

            return
        }

        // In void or back in source window
        me.handleVoid(sourceSortZone, draggedItem, proxyRect)
    }

    /**
     * Cancels cross-window arbitration without committing either the active remote target or
     * the source's terminal-drop path. Target hover state is released before the source sort
     * zone restores its captured layout.
     * @param {Object} data
     * @param {Neo.component.Base} data.draggedItem
     * @param {Neo.draggable.container.SortZone} data.sourceSortZone
     */
    onDragCancel(data) {
        let me               = this,
            {sourceSortZone} = data;

        // The token's claims die with its gesture — cancel is a terminal like any other.
        me.pointerClaimArbiter?.destroy();
        me.pointerClaimArbiter = null;

        if (me.activeTargetZone) {
            me.activeTargetZone.onRemoteDragLeave();
            me.activeTargetZone = null
        }

        me.activeSourceZone      = null;
        me.activeTransitionOwned = false;

        for (const [windowId, candidate] of me.nativeWindowDropCandidates.entries()) {
            if (candidate.sourceSortZone === sourceSortZone || candidate.targetSortZone === sourceSortZone) {
                me.clearNativeWindowDropCandidate(windowId);
                me.endNativeGesture(windowId)
            }
        }
    }

    /**
     * @summary Drives continuous hover preview for a native-titlebar drag, per geometry event.
     *
     * The hover contract of §2.8.1's remote-preview requirement: the CURRENT candidate target
     * renders its own affordances through `onRemoteDragMove` on EVERY position update — per
     * frame, not only after the dwell timer — while the dwell/settle contract keeps gating the
     * COMMIT. Target switches and hover loss end the previous target's preview exact-once.
     * Returns the target's resolved preview so the caller can tell WHICH drop this frame landed on.
     * A sort zone is one object per window, so it cannot answer that — see `onWindowPositionChange`.
     * @param {String} windowId The MOVING popup's window id.
     * @param {Object|null} candidate The current drop candidate, or null when nothing claims.
     * @returns {Object|null} The owner-computed preview, or null when no target claims the drag.
     */
    updateNativeHover(windowId, candidate) {
        let me       = this,
            previous = me.nativeHoverTargets.get(windowId),
            next     = candidate?.targetSortZone || null;

        if (previous && previous !== next) {
            previous.onRemoteDragLeave?.()
        }

        if (next) {
            me.nativeHoverTargets.set(windowId, next);

            return next.onRemoteDragMove({
                draggedItem: candidate.draggedItem,
                // The hold is the gesture: the target receives the dwell clock the commit below is
                // scheduled from — same start, same duration — so it can paint the hold running out.
                dwell: {
                    armedAt   : candidate.firstSeenAt ?? Date.now(),
                    durationMs: me.nativeWindowDropDwellMs
                },
                // Native titlebar geometry does not ride the pointer transition resolver. Keep
                // its source popup visible during dwell; only commitNativeWindowDrop may stage
                // an embodiment, after suspendWindowDrag has strictly settled.
                embodyProxy   : false,
                localX        : candidate.localX,
                localY        : candidate.localY,
                offsetX       : candidate.offsetX,
                offsetY       : candidate.offsetY,
                proxyRect     : candidate.proxyRect,
                sourceSortZone: candidate.sourceSortZone
            })
        }

        me.nativeHoverTargets.delete(windowId);

        return null
    }

    /**
     * @summary Records the origin a window publishes and reports whether the window moved.
     *
     * Reads the `Neo.manager.Window` record, which takes each publication before this coordinator
     * does. A window's first publication only sets its baseline, since there is no earlier origin it
     * could have moved from; engine moves count too, so their echo is not a move either.
     * @param {String} windowId
     * @returns {Boolean} Whether the origin differs from the one this window last published.
     * @protected
     */
    recordNativeWindowOrigin(windowId) {
        const
            record = Window.get(windowId),
            rect   = record?.outerRect;

        if (!rect) return false;

        const last = this.nativeWindowOrigins.get(record);

        this.nativeWindowOrigins.set(record, {x: rect.x, y: rect.y});

        return !!last && (last.x !== rect.x || last.y !== rect.y)
    }

    /**
     * @summary Handles geometry updates for native OS-titlebar popup reintegration.
     *
     * Consumes high-frequency window geometry updates for native OS-titlebar popup drags,
     * where the browser does not emit pointer move/up events. The current candidate target
     * renders continuous hover preview per update; a terminal detached popup reintegrates
     * only after it remains over a remote dashboard target long enough to satisfy the
     * settle/dwell intent contract.
     *
     * Only a moved origin starts a gesture. A window also publishes when nothing moved it: its
     * first sample, the viewport offset its first pointer sample measures, a resize that keeps
     * its origin. A popped-out pane opens over main, where it was, so reading those as the OS
     * dragging it would dock the pane straight back. A running gesture keeps every frame.
     * @param {Object} data
     * @param {String} data.windowId
     */
    onWindowPositionChange(data) {
        let me         = this,
            {windowId} = data,
            current    = me.nativeWindowDropCandidates.get(windowId),
            moved      = me.recordNativeWindowOrigin(windowId),
            sourceDrag, candidate, dwellRemaining, firstSeenAt, delay, now, preview, previewId;

        if (data.nativeEffect) {
            if (!current?.phase) {
                me.updateNativeHover(windowId, null);
                me.clearNativeWindowDropCandidate(windowId);
                me.endNativeGesture(windowId)
            }
            return
        }

        // Parking, embodiment, target settlement, and strict source retry can all publish geometry
        // of their own. Their retained generation owns the terminal; never reinterpret those
        // effects as a fresh titlebar gesture.
        if (
            current?.phase === 'parking' ||
            current?.phase === 'embodied' ||
            current?.phase?.startsWith('settling-')
        ) {
            return
        }

        if (!current && !moved) {
            return
        }

        sourceDrag = me.getNativeWindowDragSource(windowId);

        if (!sourceDrag) {
            me.clearNativeWindowDropCandidate(windowId);
            me.endNativeGesture(windowId);
            return
        }

        candidate = me.getNativeWindowDropCandidate(data, sourceDrag);

        if (!candidate) {
            me.updateNativeHover(windowId, null);
            me.clearNativeWindowDropCandidate(windowId);
            return
        }

        now     = Date.now();
        current = me.nativeWindowDropCandidates.get(windowId);

        firstSeenAt = current?.targetSortZone === candidate.targetSortZone &&
            current?.draggedItem === candidate.draggedItem
                ? current.firstSeenAt
                : now;

        // The dwell clock is fixed before the hover frame goes out, so the target paints the hold
        // from the same start the commit below is scheduled from.
        candidate.firstSeenAt = firstSeenAt;

        preview = me.updateNativeHover(windowId, candidate);

        // A sort zone is ONE object per window, so the carry-over above cannot see the user moving
        // between zones INSIDE a window — every split child, edge band and tab strip shares it. A
        // main window always has a valid drop area, so the clock armed on entry and never restarted,
        // and the commit fired on whichever zone happened to resolve first while the user was still
        // choosing. The resolved preview is the identity that actually changes: `previewId` carries
        // node AND placement kind, so a tab-into → split-left switch over one node re-arms too,
        // because it is a different drop.
        previewId = preview?.previewId ?? null;

        // A frame that resolves NO preview is a momentary gap, not a new zone: re-arming there would
        // restart a hold the user is legitimately completing.
        if (previewId && current && previewId !== current.dropPreviewId && firstSeenAt !== now) {
            firstSeenAt = candidate.firstSeenAt = now;

            // Re-sent, not merely rescheduled: the target paints the ring from `armedAt`, so leaving
            // the stale clock in place would drain a ring whose commit has just been pushed out.
            me.updateNativeHover(windowId, candidate)
        }

        // The last zone that actually RESOLVED, carried across gaps. Storing the gap itself would
        // erase that memory and make the next resolving frame look like a change — re-arming a hold
        // the user never left.
        candidate.dropPreviewId = previewId ?? current?.dropPreviewId ?? null;

        me.clearNativeWindowDropCandidate(windowId);

        dwellRemaining = Math.max(0, me.nativeWindowDropDwellMs - (now - firstSeenAt));
        delay          = Math.max(me.nativeWindowDropSettleMs, dwellRemaining);

        candidate.settle = buffer(() => {
            me.commitNativeWindowDrop(windowId, candidate).catch(error => {
                (Neo.logError || console.error)('Native window drop failed', error)
            })
        }, me, delay);
        candidate.settle();

        me.nativeWindowDropCandidates.set(windowId, candidate)
    }

    /**
     * @summary Finalizes a dashboard window drag by either dropping into the active target
     * or leaving the source popup as the terminal drop state.
     * Synchronous targets retire the source on this call stack. Async targets return completion
     * for source cleanup to await; arbitration itself is released before another gesture starts.
     * @param {Object} data
     * @param {Neo.component.Base} data.draggedItem
     * @param {Neo.draggable.container.SortZone} data.sourceSortZone
     * @returns {Promise<*>|undefined} Async target outcome after source retirement, when applicable.
     */
    onDragEnd(data) {
        let me                            = this,
            {draggedItem, sourceSortZone} = data;

        // The gesture reaches a terminal on every branch below, so its token dies here — the
        // committed target already lives in `activeTargetZone`; claims are hover-time state only.
        me.pointerClaimArbiter?.destroy();
        me.pointerClaimArbiter = null;

        try {
            if (me.activeTargetZone) {
                const
                    target = me.activeTargetZone,
                    // read before the drop: the target clears both as it settles
                    {currentDragPayload: payload, currentPreview: shown} = target,
                    settle = operation => {
                        if (operation) {
                            !sourceSortZone.isDestroying && !sourceSortZone.isDestroyed && sourceSortZone.onRemoteDropOut(draggedItem)
                        } else if (me.holdsDrop(target, payload)) {
                            // the pointer twin of the native `target-refused`
                            me.reportDrop({draggedItem, path: 'pointer', previewId: shown?.previewId, terminal: 'target-refused'})
                        }

                        return operation
                    };

                // Engagement is not commitment: only the target's accepted outcome retires the source.
                try {
                    let result = target.onRemoteDrop(draggedItem);

                    if (typeof result?.then === 'function') {
                        return result.then(settle)
                    }

                    settle(result)
                } finally {
                    me.activeTargetZone = null
                }
            } else if (sourceSortZone.isWindowDragging) {
                sourceSortZone.onTerminalWindowDrop?.(draggedItem)
            }
        } finally {
            me.activeSourceZone      = null;
            me.activeTransitionOwned = false
        }
    }

    /**
     * @param {Neo.draggable.container.SortZone} sortZone
     */
    register(sortZone) {
        let me                    = this,
            {sortGroup, windowId} = sortZone;

        if (sortGroup) {
            if (!me.sortZones.has(sortGroup)) {
                me.sortZones.set(sortGroup, new Map())
            }

            me.sortZones.get(sortGroup).set(windowId, sortZone)
        }

        // A committed semantic terminal can outlive one projection generation while strict
        // physical popup retirement retries. Rebind that disposition-only authority to the
        // successor carrying the same stable registration identity; never replay the target drop.
        if (sortZone.stableTargetId != null) {
            const replaces = current =>
                current !== sortZone &&
                current?.stableTargetId === sortZone.stableTargetId &&
                current?.sortGroup === sortGroup &&
                current?.windowId === windowId;

            for (const candidate of me.nativeWindowDropCandidates.values()) {
                const refreshes = candidate.registrationRefreshes;

                if (refreshes) {
                    for (const departedZone of refreshes.keys()) {
                        if (departedZone === sortZone || replaces(departedZone)) {
                            refreshes.delete(departedZone);
                            candidate.sourceSortZone === departedZone && (candidate.sourceSortZone = sortZone);
                            candidate.targetSortZone === departedZone && (candidate.targetSortZone = sortZone)
                        }
                    }

                    refreshes.size === 0 && (candidate.registrationRefreshes = null)
                }

                if (candidate.phase === 'settling-committed') {
                    replaces(candidate.sourceSortZone) && (candidate.sourceSortZone = sortZone);
                    replaces(candidate.targetSortZone) && (candidate.targetSortZone = sortZone)
                }
            }
        }
    }

    /**
     * @param {Neo.draggable.container.SortZone} sortZone
     */
    unregister(sortZone) {
        let me                    = this,
            {sortGroup, windowId} = sortZone;

        if (sortGroup && me.sortZones.has(sortGroup)) {
            let group = me.sortZones.get(sortGroup);

            // Evict only THIS zone's own registration. The key is `[sortGroup, windowId]` and
            // `register` overwrites it, so a window whose zone is REPLACED briefly has two objects
            // contending for one key. That happens on a staged structural re-projection, which
            // builds the successor shell before retiring the predecessor — not on an in-place
            // geometry or retained-topology refresh, which reconciles the existing shell and
            // replaces no zone at all. An unconditional delete lets the retiring zone evict the
            // live successor, and then prune the whole group as empty, leaving
            // `resolveClaimedTarget` to return before its loop runs. Nothing throws and the
            // surviving zone still answers `acceptsRemoteDrag`, so an app-side reconstruction
            // reports a target the coordinator can no longer see.
            if (group.get(windowId) === sortZone) {
                group.delete(windowId);

                if (group.size === 0) {
                    me.sortZones.delete(sortGroup)
                }
            }
        }

        // A departing zone must not stay installed as the live target. Dropping it from the registry
        // while leaving it here kept a zone whose vessel is gone reachable as `activeTargetZone`, so
        // the next release would commit into a departed window — and re-registering the same identity
        // would inherit that residue instead of starting clean.
        //
        // The hover is ended BEFORE the pointer is dropped: nulling alone orphans whatever the target
        // is rendering, because `onRemoteDragLeave` is the only thing that clears its preview and the
        // owner's. Losing the reference first makes that unreachable — the zone keeps painting a hover
        // for a gesture that no longer exists.
        if (me.activeTargetZone === sortZone || me.activeSourceZone === sortZone) {
            me.activeTargetZone?.onRemoteDragLeave?.();
            me.set({
                activeSourceZone     : null,
                activeTargetZone     : null,
                activeTransitionOwned: false
            })
        }

        // Workstation projection refresh destroys and recreates one stable participation in the
        // same turn. During `onRemoteDrop()` that unregister can land after model mutation but
        // before the coordinator receives the synchronous commit receipt. Give the matching
        // identity one microtask to re-register; a genuine disconnect consumes the pending
        // departure and restores the suspended source before any async target can resolve.
        if (sortZone.stableTargetId != null) {
            for (const [windowId, candidate] of me.nativeWindowDropCandidates.entries()) {
                if (
                    candidate.phase === 'settling-target' &&
                    (candidate.sourceSortZone === sortZone || candidate.targetSortZone === sortZone)
                ) {
                    const
                        refreshes = candidate.registrationRefreshes ??= new Map(),
                        refresh   = {};

                    refreshes.set(sortZone, refresh);

                    queueMicrotask(() => {
                        if (candidate.registrationRefreshes?.get(sortZone) !== refresh) return;

                        candidate.registrationRefreshes.delete(sortZone);
                        candidate.registrationRefreshes.size === 0 &&
                            (candidate.registrationRefreshes = null);

                        if (
                            me.nativeWindowDropCandidates.get(windowId) === candidate &&
                            candidate.phase === 'settling-target'
                        ) {
                            me.clearNativeWindowDropCandidate(windowId);
                            me.endNativeGesture(windowId)
                        }
                    })
                }
            }
        }

        // Claim hygiene mirrors the activeTargetZone rule above: a departed zone must not stay
        // reachable as a WINNING CLAIM either — a later resolve would hand the gesture a commit
        // destination whose vessel is gone. Release is identity-scoped across every live arbiter.
        if (sortZone.stableTargetId != null) {
            me.pointerClaimArbiter?.release(sortZone.stableTargetId);

            for (const arbiter of me.nativeClaimArbiters.values()) {
                arbiter.release(sortZone.stableTargetId)
            }
        }

        // ...and a departing zone stops receiving continuous native hover, ending its preview
        // while the reference can still reach it (same reasoning as the activeTargetZone leave).
        for (const [windowId, hover] of me.nativeHoverTargets.entries()) {
            if (hover === sortZone) {
                const candidate = me.nativeWindowDropCandidates.get(windowId);

                if (candidate?.registrationRefreshes?.has(sortZone)) continue;

                hover.onRemoteDragLeave?.();
                me.nativeHoverTargets.delete(windowId)
            }
        }

        for (const [windowId, candidate] of me.nativeWindowDropCandidates.entries()) {
            if (candidate.sourceSortZone === sortZone || candidate.targetSortZone === sortZone) {
                if (candidate.registrationRefreshes?.has(sortZone)) {
                    continue
                }

                // The model has already committed and target hover is gone. A registration refresh
                // must not reinterpret the retained close-only retry as rejection and resume the
                // popup over committed truth; register() rebinds this authority to the successor.
                if (candidate.phase === 'settling-committed') {
                    continue
                }

                me.clearNativeWindowDropCandidate(windowId);
                me.endNativeGesture(windowId)
            }
        }
    }

    /**
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            className       : me.className,
            activeTargetZone: me.activeTargetZone ? {
                id       : me.activeTargetZone.id,
                sortGroup: me.activeTargetZone.sortGroup,
                windowId : me.activeTargetZone.windowId
            } : null,
            activeTransitionOwned: me.activeTransitionOwned,
            nativeGestures       : Array.from(me.nativeClaimArbiters.keys()),
            pointerGestureToken  : me.pointerClaimArbiter?.token ?? null,
            // The resolver's OWN record. `pointerGestureToken` above proves only that an arbiter is
            // live NOW — it says nothing about the collection loop, and nothing about which gesture
            // produced any given retained entry. Each entry carries its own `gestureToken` for that;
            // filter by it before reading, because the ring is a session tail and spans gestures.
            claimTrace       : [...me.claimTrace],
            abandonedGestures: [...me.abandonedGestures],
            sortZones        : Array.from(me.sortZones.entries()).map(([group, map]) => ({
                group,
                windows: Array.from(map.keys())
            }))
        }
    }
}

export default Neo.setupClass(DragCoordinator);
