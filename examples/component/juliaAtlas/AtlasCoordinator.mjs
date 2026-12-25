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
     * @summary Closes a named popup through its opener window, ignoring expected departure errors.
     * @param {Object} data           Close target
     * @param {String} data.popupName Opener popup handle name
     * @param {String} data.windowId  Opener window id
     * @returns {Promise<void>}
     * @protected
     */
    async closeCompanionWindow(data) {
        let {popupName, windowId} = data;

        if (!popupName || !windowId || !Neo.Main?.windowClose) {
            return
        }

        try {
            await Neo.Main.windowClose({names: [popupName], windowId})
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
            popupName;

        if (!session) {
            return
        }

        popupName = session.popupName;

        if (session.companion?.windowId) {
            me.windows.delete(session.companion.windowId)
        }

        me.restoreOwnerSplit(session);
        await me.closeCompanionWindow({popupName, windowId: ownerWindowId})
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

        me.windows.set(windowId, {
            ownerWindowId,
            role: 'companion',
            view: juliaViewport
        });

        if (!session || session.owner?.isDestroyed) {
            return
        }

        session.companion = juliaViewport;
        ownerCanvas       = me.getCanvas(session.owner);

        if (ownerCanvas) {
            ownerCanvas.mode = 'mandelbrot'
        }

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
            companion    : null,
            lastSnapshot : null,
            lastState    : null,
            opening      : false,
            owner        : viewport,
            ownerWindowId: windowId,
            popupName    : `julia-atlas-plane-${windowId}`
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
            canvas = me.getCanvas(companion);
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

        session.companion = null;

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
     * @summary Propagates a probe or zoom snapshot initiated in Window B back to Window A's HUD (and canvas if cross-group).
     * @param {String} ownerWindowId Owner window id
     * @param {Object} snap          Telemetry snapshot from Window B
     */
    syncCompanionSnapshot(ownerWindowId, snap) {
        let me        = this,
            session   = ownerWindowId && me.sessions.get(ownerWindowId),
            companion = session?.companion,
            owner     = session?.owner,
            ownerCanvas;

        if (!session || !snap) {
            return
        }

        session.lastSnapshot = snap;

        if (companion && !companion.isDestroyed) {
            me.applySnapshotToCompanion(companion, snap)
        }

        if (owner && !owner.isDestroyed) {
            owner.controller?.applySnapshot?.(snap, true);

            if (companion && !me.isSameCanvasGroup(ownerWindowId, companion.windowId)) {
                ownerCanvas = me.getCanvas(owner);

                if (ownerCanvas?.isCanvasReady) {
                    ownerCanvas.setAtlasState({probeZi: snap.probeZi, probeZr: snap.probeZr})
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
            canvas, delta;

        if (!session || !snap) {
            return
        }

        session.lastSnapshot = snap;

        if (!companion || companion.isDestroyed) {
            return
        }

        me.applySnapshotToCompanion(companion, snap);

        if (!me.isSameCanvasGroup(ownerWindowId, companion.windowId)) {
            canvas = me.getCanvas(companion);
            delta  = me.buildCompanionStateDelta(snap);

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
     * @summary Unregisters an owner or companion window on destroy or disconnect, restoring split mode or closing Window B.
     * @param {String} windowId Departing or destroyed window id
     */
    unregisterWindow(windowId) {
        let me    = this,
            entry = windowId && me.windows.get(windowId),
            session;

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

        me.sessions.delete(entry.ownerWindowId);

        if (session.companion?.windowId) {
            me.windows.delete(session.companion.windowId)
        }

        me.closeCompanionWindow({popupName: session.popupName, windowId: entry.ownerWindowId})
    }
}

export default Neo.setupClass(AtlasCoordinator);
