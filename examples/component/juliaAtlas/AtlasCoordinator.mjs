import Base            from '../../../src/core/Base.mjs';
import ComplexDynamics from './ComplexDynamics.mjs';

const BLOCKED_HINT = 'Popup blocked — allow popups for this page to detach the Julia plane.';

/**
 * @summary SharedWorker App-Worker coordinator coupling each Julia Atlas window with its detached Julia plane.
 *
 * Keyed by `ownerWindowId` so multiple independent `juliaAtlas` tabs never collide. Opens Window B beside
 * Window A via `Neo.Main.windowOpen`, transitions Window A's `AtlasCanvas` cleanly between `'split'` and
 * `'mandelbrot'` modes without unmounting the canvas, synchronizes theme and HUD telemetry between windows,
 * provides a transparent cross-`CanvasGroup` state mirror when windows land on separate CanvasWorkers, and
 * restores Window A automatically when Window B re-docks or disconnects abruptly.
 *
 * @class Neo.examples.component.juliaAtlas.AtlasCoordinator
 * @extends Neo.core.Base
 * @singleton
 */
class AtlasCoordinator extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.juliaAtlas.AtlasCoordinator'
         * @protected
         */
        className: 'Neo.examples.component.juliaAtlas.AtlasCoordinator',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Per-owner session records keyed by `ownerWindowId`.
     * @member {Map<String, Object>} sessions
     */
    sessions = new Map()
    /**
     * Registered owner and companion windows keyed by `windowId`.
     * @member {Map<String, Object>} windows
     */
    windows = new Map()

    /**
     * @summary Subscribes once to worker disconnect notices for abrupt popup or opener teardown.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        Neo.currentWorker?.on?.('disconnect', this.onDisconnect, this)
    }

    /**
     * @summary Projects a worker telemetry snapshot onto Window B's reactive `StateProvider`.
     * @param {Neo.examples.component.juliaAtlas.JuliaViewport} companion Detached Julia viewport
     * @param {Object}                                          snap      Telemetry snapshot
     * @protected
     */
    applySnapshotToCompanion(companion, snap) {
        let provider = companion?.getStateProvider?.(),
            probeTag;

        if (!provider || !snap || companion.isDestroyed) {
            return
        }

        probeTag = snap.probeBounded
            ? 'bounded'
            : `escapes n = ${snap.probeEscapeStep}`;

        provider.setData({
            cLabel        : ComplexDynamics.formatComplex({im: snap.ci, prefix: 'c', re: snap.cr}),
            classification: snap.classification,
            connected     : snap.connected,
            juliaZoomLabel: `J ${(snap.juliaZoom ?? 1).toFixed(1)}×`,
            probeLabel    : `${ComplexDynamics.formatComplex({decimals: 2, im: snap.probeZi, prefix: 'z₀', re: snap.probeZr})} · ${probeTag}`,
            walking       : Boolean(snap.walking)
        })
    }

    /**
     * @summary Extracts only Julia-plane and probe fields owned by Window B for syncing back to Window A.
     * @param {Object|null} snap Telemetry snapshot from Window B
     * @returns {Object}
     * @protected
     */
    buildCompanionFeedback(snap) {
        let feedback = {};

        if (!snap) {
            return feedback
        }

        if (typeof snap.juliaRefining === 'boolean') feedback.juliaRefining = snap.juliaRefining;
        if (Number.isFinite(snap.juliaZoom)) feedback.juliaZoom = snap.juliaZoom;
        if (typeof snap.probeBounded === 'boolean') feedback.probeBounded = snap.probeBounded;
        if (snap.probeEscapeStep !== undefined) feedback.probeEscapeStep = snap.probeEscapeStep;
        if (Number.isFinite(snap.probeZi)) feedback.probeZi = snap.probeZi;
        if (Number.isFinite(snap.probeZr)) feedback.probeZr = snap.probeZr;

        return feedback
    }

    /**
     * @summary Extracts only shared mathematical parameters from a state or snapshot object for cross-group sync.
     * @param {Object|null} state Source state delta or snapshot
     * @returns {Object}
     * @protected
     */
    buildCompanionStateDelta(state) {
        let delta = {};

        if (!state) {
            return delta
        }

        if (Number.isFinite(state.ci)) delta.ci = state.ci;
        if (Number.isFinite(state.cr)) delta.cr = state.cr;
        if (Number.isFinite(state.maxIter)) delta.maxIter = state.maxIter;
        if (state.palette) delta.palette = state.palette;
        if (Number.isFinite(state.probeZi)) delta.probeZi = state.probeZi;
        if (Number.isFinite(state.probeZr)) delta.probeZr = state.probeZr;
        if (typeof state.showDistance === 'boolean') delta.showDistance = state.showDistance;
        if (typeof state.showOrbits === 'boolean') delta.showOrbits = state.showOrbits;
        if (typeof state.walking === 'boolean') delta.walking = state.walking;

        return delta
    }

    /**
     * @summary Closes a named popup through its opener window, falling back to `closeTopologyWindow` if needed.
     * @param {Object} data                      Close target
     * @param {String} [data.companionWindowId]  Companion window id for direct self-close fallback
     * @param {String} data.popupName            Opener popup handle name
     * @param {String} data.windowId             Opener window id
     * @returns {Promise<void>}
     * @protected
     */
    async closeCompanionWindow(data) {
        let {companionWindowId, popupName, windowId} = data,
            closed                                   = false;

        if (popupName && windowId && Neo.Main?.windowClose) {
            try {
                closed = await Neo.Main.windowClose({names: [popupName], windowId}) === true
            } catch (error) {
                if (!Neo.currentWorker?.isDeparture?.(error, windowId)) {
                    throw error
                }
            }
        }

        if (!closed && companionWindowId) {
            await this.closeTopologyWindow(companionWindowId)
        }
    }

    /**
     * @summary Closes a live companion window directly through its own main thread via `Neo.Main.closeTopologyWindow`.
     * @param {String} windowId Companion window id to close
     * @returns {Promise<void>}
     * @protected
     */
    async closeTopologyWindow(windowId) {
        if (!windowId || !Neo.Main?.closeTopologyWindow) {
            return
        }

        try {
            await Neo.Main.closeTopologyWindow({windowId})
        } catch (error) {
            if (!Neo.currentWorker?.isDeparture?.(error, windowId)) {
                throw error
            }
        }
    }

    /**
     * @summary Opens (or focuses) the detached Julia plane popup beside Window A in SharedWorker mode.
     * @param {Neo.examples.component.juliaAtlas.Viewport} viewport Owner viewport requesting detach
     * @returns {Promise<Boolean>} True when the popup opened or focused
     */
    async detachJulia(viewport) {
        let me       = this,
            windowId = viewport?.windowId,
            session  = windowId && me.sessions.get(windowId),
            provider, canvas, windowData, screen, width, height, left, top, theme, scheme, url, features, opened;

        if (!Neo.currentWorker?.isSharedWorker || !session || session.owner !== viewport) {
            return false
        }

        if (session.companion && !session.companion.isDestroyed) {
            try {
                await Neo.Main.windowFocus({windowId, windowName: session.popupName})
            } catch (error) {
                if (!Neo.currentWorker?.isDeparture?.(error, windowId)) {
                    throw error
                }
            }
            return true
        }

        if (session.opening) {
            return false
        }

        session.opening = true;
        provider        = viewport.getStateProvider?.();

        try {
            windowData = await Neo.Main.getWindowData({windowId});

            if (me.sessions.get(windowId) !== session) {
                return false
            }

            screen   = windowData?.screen || {availHeight: 900, availLeft: 0, availTop: 0, availWidth: 1440};
            width    = Math.max(420, Math.min(720, Math.round((windowData?.innerWidth || 960) * 0.52)));
            height   = Math.max(420, Math.min(820, Math.round((windowData?.innerHeight || 720) * 0.92)));
            left     = Math.round(Math.min(
                screen.availLeft + screen.availWidth - width,
                Math.max(screen.availLeft, (windowData?.screenLeft ?? screen.availLeft) + (windowData?.outerWidth || width) + 16)
            ));
            top      = Math.round(Math.max(
                screen.availTop,
                Math.min(screen.availTop + screen.availHeight - height - 48, windowData?.screenTop ?? screen.availTop)
            ));
            theme    = viewport.getTheme?.() || viewport.theme || 'neo-theme-julia-dark';
            canvas   = me.getCanvas(viewport);
            scheme   = canvas?.resolveColorScheme?.() || (theme.endsWith('light') ? 'light' : 'dark');
            url      = `./index.html?view=julia&ownerWindowId=${encodeURIComponent(windowId)}&theme=${encodeURIComponent(theme)}`;
            features = `popup=yes,width=${width},height=${height},left=${left},top=${top}`;

            opened = await Neo.Main.windowOpen({
                stagedColorScheme: scheme,
                url,
                useTotalHeight   : false,
                windowFeatures   : features,
                windowId,
                windowName       : session.popupName
            });

            if (opened && me.sessions.get(windowId) !== session) {
                await me.closeCompanionWindow({popupName: session.popupName, windowId});
                return false
            }

            if (!opened) {
                provider?.setData?.({launchHint: BLOCKED_HINT});
                return false
            }

            provider?.setData?.({launchHint: ''});
            return true
        } catch (error) {
            if (!Neo.currentWorker?.isDeparture?.(error, windowId)) {
                throw error
            }
            return false
        } finally {
            session.opening = false
        }
    }

    /**
     * @summary Resolves the hosted `AtlasCanvas` from an owner or companion viewport.
     * @param {Object|null} view Viewport instance
     * @returns {Neo.examples.component.juliaAtlas.AtlasCanvas|null}
     * @protected
     */
    getCanvas(view) {
        return view?.controller?.getReference?.('atlas-canvas')
            || view?.down?.({reference: 'atlas-canvas'})
            || null
    }

    /**
     * @summary Returns the tracked Julia zoom multiplier when Window B runs in a foreign CanvasWorker group.
     * @param {String} ownerWindowId Owner window id
     * @returns {Number|null}
     */
    getCrossGroupJuliaZoom(ownerWindowId) {
        let me        = this,
            session   = ownerWindowId && me.sessions.get(ownerWindowId),
            companion = session?.companion;

        if (!companion || companion.isDestroyed || me.isSameCanvasGroup(ownerWindowId, companion.windowId)) {
            return null
        }

        return Number.isFinite(session.companionJuliaZoom) ? session.companionJuliaZoom : null
    }

    /**
     * @summary Reports whether owner and companion windows currently share one CanvasWorker group.
     * @param {String} ownerWindowId     Window A id
     * @param {String} companionWindowId Window B id
     * @returns {Boolean}
     */
    isSameCanvasGroup(ownerWindowId, companionWindowId) {
        let groups = Neo.currentWorker?.canvasGroups?.windows;

        if (!groups || !ownerWindowId || !companionWindowId) {
            return false
        }

        return groups.has(ownerWindowId) && groups.get(ownerWindowId) === groups.get(companionWindowId)
    }

    /**
     * @summary Mirrors initial math state when Window B lands in a separate CanvasWorker group and refreshes HUD telemetry.
     * @param {Neo.examples.component.juliaAtlas.JuliaViewport} juliaViewport Companion viewport whose canvas just mounted
     * @returns {Promise<void>}
     */
    async onCompanionCanvasReady(juliaViewport) {
        let me            = this,
            ownerWindowId = juliaViewport?.ownerWindowId,
            session       = ownerWindowId && me.sessions.get(ownerWindowId),
            canvas        = me.getCanvas(juliaViewport),
            sameGroup, delta, snap;

        if (!session || !canvas || juliaViewport.isDestroyed) {
            return
        }

        sameGroup = me.isSameCanvasGroup(ownerWindowId, juliaViewport.windowId);

        if (!sameGroup) {
            delta = me.buildCompanionStateDelta(session.lastState || session.lastSnapshot);

            if (Object.keys(delta).length > 0) {
                await canvas.setAtlasState(delta)
            }
        }

        snap = await canvas.getSnapshot?.();

        if (snap && !juliaViewport.isDestroyed) {
            me.applySnapshotToCompanion(juliaViewport, snap)
        }
    }

    /**
     * @summary Cleans up an abruptly closed opener or companion window via worker disconnect events.
     * @param {Object} data Disconnect event payload containing `windowId`
     * @protected
     */
    onDisconnect(data) {
        if (data?.windowId) {
            this.unregisterWindow(data.windowId)
        }
    }

    /**
     * @summary Closes Window B and restores Window A cleanly back to `'split'` mode.
     * @param {String} ownerWindowId Owner window id
     * @returns {Promise<void>}
     */
    async redockJulia(ownerWindowId) {
        let me      = this,
            session = ownerWindowId && me.sessions.get(ownerWindowId),
            companionWindowId, popupName;

        if (!session) {
            return
        }

        companionWindowId = session.companion?.windowId || null;
        popupName         = session.popupName;

        if (companionWindowId) {
            me.windows.delete(companionWindowId)
        }

        me.restoreOwnerSplit(session);
        await me.closeCompanionWindow({companionWindowId, popupName, windowId: ownerWindowId})
    }

    /**
     * @summary Binds a newly connected Window B to its owner session, switching Window A to `'mandelbrot'` mode.
     * @param {Neo.examples.component.juliaAtlas.JuliaViewport} juliaViewport Detached Julia viewport
     */
    registerCompanion(juliaViewport) {
        let me            = this,
            windowId      = juliaViewport?.windowId,
            ownerWindowId = juliaViewport?.ownerWindowId,
            session       = ownerWindowId && me.sessions.get(ownerWindowId),
            ownerCanvas, theme;

        if (!windowId) {
            return
        }

        if (!session || session.owner?.isDestroyed) {
            me.closeTopologyWindow(windowId);
            return
        }

        me.windows.set(windowId, {
            ownerWindowId,
            role: 'companion',
            view: juliaViewport
        });

        session.companion          = juliaViewport;
        session.companionJuliaZoom = null;
        ownerCanvas                = me.getCanvas(session.owner);

        if (ownerCanvas) {
            ownerCanvas.mode = 'mandelbrot'
        }

        session.owner.controller?.clearTrailingSync?.();
        session.owner.getStateProvider?.()?.setData?.({
            detached  : true,
            launchHint: ''
        });

        theme = session.owner.getTheme?.() || session.owner.theme;

        if (theme && juliaViewport.theme !== theme) {
            juliaViewport.theme = theme
        }

        if (session.lastSnapshot) {
            me.applySnapshotToCompanion(juliaViewport, session.lastSnapshot)
        }

        if (me.getCanvas(juliaViewport)?.isCanvasReady) {
            me.onCompanionCanvasReady(juliaViewport)
        }
    }

    /**
     * @summary Registers Window A as the owner of its own logical multi-window Julia Atlas session.
     * @param {Neo.examples.component.juliaAtlas.Viewport} viewport Owner viewport
     */
    registerOwner(viewport) {
        let me       = this,
            windowId = viewport?.windowId,
            existing;

        if (!windowId) {
            return
        }

        existing = me.sessions.get(windowId);

        if (existing?.owner === viewport) {
            return
        }

        me.sessions.set(windowId, {
            companion         : null,
            companionJuliaZoom: null,
            lastSnapshot      : null,
            lastState         : null,
            opening           : false,
            owner             : viewport,
            ownerWindowId     : windowId,
            popupName         : `julia-atlas-plane-${windowId}`
        });

        me.windows.set(windowId, {
            ownerWindowId: windowId,
            role         : 'owner',
            view         : viewport
        })
    }

    /**
     * @summary Resets Window B's Julia framing explicitly when Window A and Window B reside in separate CanvasGroups.
     * @param {String} ownerWindowId Owner window id
     * @returns {Promise<void>}
     */
    async resetCompanionView(ownerWindowId) {
        let me        = this,
            session   = ownerWindowId && me.sessions.get(ownerWindowId),
            companion = session?.companion,
            canvas;

        if (!companion || companion.isDestroyed) {
            return
        }

        if (!me.isSameCanvasGroup(ownerWindowId, companion.windowId)) {
            session.companionJuliaZoom = 1;
            canvas                     = me.getCanvas(companion);
            await canvas?.resetViews?.({scope: 'surface'})
        }
    }

    /**
     * @summary Restores Window A to `'split'` mode without unmounting its canvas and updates owner state.
     * @param {Object} session Owner session record
     * @protected
     */
    restoreOwnerSplit(session) {
        let me          = this,
            owner       = session?.owner,
            ownerCanvas = me.getCanvas(owner);

        session.companion          = null;
        session.companionJuliaZoom = null;

        if (!owner || owner.isDestroyed) {
            return
        }

        if (ownerCanvas) {
            ownerCanvas.mode = 'split'
        }

        owner.getStateProvider?.()?.setData?.({
            detached  : false,
            launchHint: ''
        });

        owner.controller?.refreshSnapshot?.()
    }

    /**
     * @summary Propagates only Window B-owned Julia zoom and probe updates back to Window A without clobbering Window A state.
     * @param {String} ownerWindowId Owner window id
     * @param {Object} snap          Telemetry snapshot from Window B
     */
    syncCompanionSnapshot(ownerWindowId, snap) {
        let me        = this,
            session   = ownerWindowId && me.sessions.get(ownerWindowId),
            companion = session?.companion,
            owner     = session?.owner,
            sameGroup, feedback, probeDelta, ownerCanvas;

        if (!session || !snap) {
            return
        }

        sameGroup = Boolean(companion && me.isSameCanvasGroup(ownerWindowId, companion.windowId));
        feedback  = me.buildCompanionFeedback(snap);

        if (!sameGroup && Number.isFinite(feedback.juliaZoom)) {
            session.companionJuliaZoom = feedback.juliaZoom
        }

        if (session.lastSnapshot) {
            session.lastSnapshot = {...session.lastSnapshot, ...feedback}
        } else if (sameGroup) {
            session.lastSnapshot = snap
        }

        probeDelta = {};

        if (Number.isFinite(feedback.probeZi)) probeDelta.probeZi = feedback.probeZi;
        if (Number.isFinite(feedback.probeZr)) probeDelta.probeZr = feedback.probeZr;

        if (Object.keys(probeDelta).length > 0) {
            session.lastState = {...session.lastState, ...probeDelta}
        }

        if (companion && !companion.isDestroyed) {
            me.applySnapshotToCompanion(companion, session.lastSnapshot || snap)
        }

        if (owner && !owner.isDestroyed) {
            if (Object.keys(feedback).length > 0) {
                owner.controller?.applySnapshot?.(feedback, true)
            }

            if (companion && !sameGroup && Object.keys(probeDelta).length > 0) {
                ownerCanvas = me.getCanvas(owner);

                if (ownerCanvas?.isCanvasReady) {
                    ownerCanvas.setAtlasState(probeDelta)
                }
            }
        }
    }

    /**
     * @summary Synchronizes Window A's latest snapshot to Window B's HUD and mirrors math state if cross-group.
     * @param {String} ownerWindowId Owner window id
     * @param {Object} snap          Telemetry snapshot from Window A
     */
    syncSnapshot(ownerWindowId, snap) {
        let me        = this,
            session   = ownerWindowId && me.sessions.get(ownerWindowId),
            companion = session?.companion,
            sameGroup, mergedSnap, canvas, delta;

        if (!session || !snap) {
            return
        }

        delta             = me.buildCompanionStateDelta(snap);
        session.lastState = {...session.lastState, ...delta};
        sameGroup         = Boolean(companion && me.isSameCanvasGroup(ownerWindowId, companion.windowId));
        mergedSnap        = (!sameGroup && Number.isFinite(session.companionJuliaZoom))
            ? {...snap, juliaZoom: session.companionJuliaZoom}
            : snap;

        session.lastSnapshot = mergedSnap;

        if (!companion || companion.isDestroyed) {
            return
        }

        me.applySnapshotToCompanion(companion, mergedSnap);

        if (!sameGroup) {
            canvas = me.getCanvas(companion);

            if (canvas?.isCanvasReady && Object.keys(delta).length > 0) {
                canvas.setAtlasState(delta)
            }
        }
    }

    /**
     * @summary Records Window A's latest control state and mirrors it to Window B when running in separate CanvasGroups.
     * @param {String} ownerWindowId Owner window id
     * @param {Object} state         Atlas state delta pushed by Window A
     */
    syncState(ownerWindowId, state) {
        let me        = this,
            session   = ownerWindowId && me.sessions.get(ownerWindowId),
            delta     = me.buildCompanionStateDelta(state),
            companion = session?.companion,
            canvas;

        if (!session || Object.keys(delta).length === 0) {
            return
        }

        session.lastState = {...session.lastState, ...delta};

        if (!companion || companion.isDestroyed) {
            return
        }

        if (!me.isSameCanvasGroup(ownerWindowId, companion.windowId)) {
            canvas = me.getCanvas(companion);

            if (canvas?.isCanvasReady) {
                canvas.setAtlasState(delta)
            }
        }
    }

    /**
     * @summary Propagates Window A's active Neo theme to Window B so both windows stay visually unified.
     * @param {String} ownerWindowId Owner window id
     * @param {String} theme         Neo theme id
     */
    syncTheme(ownerWindowId, theme) {
        let session   = ownerWindowId && this.sessions.get(ownerWindowId),
            companion = session?.companion;

        if (theme && companion && !companion.isDestroyed && companion.theme !== theme) {
            companion.theme = theme
        }
    }

    /**
     * @summary Unregisters a departing or destroyed window, restoring split mode on companion exit or closing Window B directly via `Neo.Main.closeTopologyWindow` on owner exit.
     * @param {String} windowId Departing or destroyed window id
     */
    unregisterWindow(windowId) {
        let me    = this,
            entry = windowId && me.windows.get(windowId),
            companionWindowId, session;

        if (!entry) {
            return
        }

        me.windows.delete(windowId);
        session = me.sessions.get(entry.ownerWindowId);

        if (!session) {
            return
        }

        if (entry.role === 'companion') {
            if (session.companion === entry.view) {
                me.restoreOwnerSplit(session)
            }
            return
        }

        companionWindowId = session.companion?.windowId || null;
        me.sessions.delete(entry.ownerWindowId);

        if (companionWindowId) {
            me.windows.delete(companionWindowId);
            me.closeTopologyWindow(companionWindowId)
        } else {
            me.closeCompanionWindow({popupName: session.popupName, windowId: entry.ownerWindowId})
        }
    }
}

export default Neo.setupClass(AtlasCoordinator);
