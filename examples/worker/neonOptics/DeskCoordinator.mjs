import Base          from '../../../src/core/Base.mjs';
import OpticsPhysics from './OpticsPhysics.mjs';
import WindowManager from '../../../src/manager/Window.mjs';

const DESK_ROLES = Object.freeze({
    lamp: {
        label   : 'Lamp',
        subtitle: 'White Collimator',
        localFx : 0.28,
        localFy : 0.50,
        template: {
            active    : true,
            angle     : 0,
            curvature : 0,
            dispersion: 0,
            kind      : 'emitter',
            label     : 'Desk White Lamp',
            mode      : 'white',
            n0        : 1.0,
            rays      : 7,
            size      : 28,
            spread    : 0,
            strength  : 1,
            wavelength: 550
        }
    },
    prism: {
        label   : 'Prism',
        subtitle: 'Flint Dispersion Prism',
        localFx : 0.48,
        localFy : 0.50,
        template: {
            active    : true,
            angle     : 8,
            apexAngle : 34,
            curvature : 0,
            dispersion: 0.052,
            kind      : 'prism',
            label     : 'Desk Flint Prism',
            n0        : 1.62,
            rays      : 0,
            size      : 152,
            spread    : 0,
            strength  : 1
        }
    },
    receiver: {
        label   : 'Receiver',
        subtitle: 'Spectral Detector',
        localFx : 0.64,
        localFy : 0.50,
        template: {
            active    : true,
            angle     : 0,
            curvature : 0,
            dispersion: 0,
            kind      : 'receiver',
            label     : 'Spectral Receiver',
            n0        : 1.0,
            rays      : 0,
            size      : 220,
            spread    : 0,
            strength  : 1
        }
    },
    mirror: {
        label   : 'Mirror',
        subtitle: 'Return Mirror',
        localFx : 0.52,
        localFy : 0.50,
        template: {
            active    : true,
            angle     : 180,
            curvature : 0.0012,
            dispersion: 0,
            kind      : 'mirror',
            label     : 'Desk Mirror',
            n0        : 1.0,
            rays      : 0,
            size      : 200,
            spread    : 0,
            strength  : 1
        }
    },
    well: {
        label   : 'Geodesic Well',
        subtitle: 'GRIN Manifold',
        localFx : 0.50,
        localFy : 0.50,
        template: {
            active    : true,
            angle     : 0,
            curvature : 0,
            dispersion: 0.024,
            kind      : 'well',
            label     : 'Desk Geodesic Well',
            n0        : 1.98,
            rays      : 0,
            size      : 112,
            spread    : 0,
            strength  : 1.05
        }
    }
});

/**
 * @summary Shared App Worker coordinator for Neon Optics "Across the Desk" (`Catch the Light`).
 *
 * Tracks every participating OS window's live screen-space viewport (`Neo.manager.Window#innerRect`) plus
 * its canvas DOM offset (`canvasRect.left`, `canvasRect.top`), transforms each window's local optical
 * element into one unified desktop CSS pixel coordinate system, pushes the combined scene to the shared
 * `DeskRenderer` inside `Neo.worker.Canvas`, publishes immutable capture snapshots onto each `DeskWindow`'s
 * reactive `captureState`, and coordinates opener-scoped cleanup alongside `Neo.main.addon.ClosePopups`.
 *
 * @class Neo.examples.worker.neonOptics.DeskCoordinator
 * @extends Neo.core.Base
 * @singleton
 */
class DeskCoordinator extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.DeskCoordinator'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.DeskCoordinator',
        /**
         * Window id of the primary Lamp opener window owning the active desk session.
         * @member {String|null} ownerWindowId_=null
         * @reactive
         */
        ownerWindowId_: null,
        /**
         * True when two or more windows report identical screen origins (e.g. Wayland `(0, 0)`), enabling virtual offsets.
         * @member {Boolean} sameOriginDetected_=false
         * @reactive
         */
        sameOriginDetected_: false,
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Window ids that natively disconnected, preventing stale async continuations from issuing teardown RPCs to dead ports.
     * @member {Set.<String>} departedWindows
     * @protected
     */
    departedWindows = new Set()
    /**
     * Latest unified desktop-space ray trace (App Worker mirror for HUD & E2E inspection).
     * @member {Object|null} lastTrace=null
     * @protected
     */
    lastTrace = null
    /**
     * In-flight `registerWindow` entries keyed by `windowId` so exit/disconnect fences stale registrations before they publish.
     * @member {Map.<String, Object>} pendingRegistrations
     * @protected
     */
    pendingRegistrations = new Map()
    /**
     * Monotonic per-window registration epochs fencing stale async `registerWindow` continuations.
     * @member {Map.<String, Number>} registrationEpochs
     * @protected
     */
    registrationEpochs = new Map()
    /**
     * Monotonic sequence counter for unique desk element, session token, and popup names.
     * @member {Number} seq=0
     * @protected
     */
    seq = 0
    /**
     * Monotonic per-opener session epochs fencing direct `openDeskWindow` calls across exit or disconnect.
     * @member {Map.<String, Number>} sessionEpochs
     * @protected
     */
    sessionEpochs = new Map()
    /**
     * Active desk session tokens keyed by opener `windowId`; deleted on exit or disconnect and replaced on re-entry.
     * @member {Map.<String, Number>} sessionTokens
     * @protected
     */
    sessionTokens = new Map()
    /**
     * Popup window names opened by the owning Lamp window for explicit teardown when returning to Bench mode.
     * @member {Set.<String>} spawnedWindowNames
     * @protected
     */
    spawnedWindowNames = new Set()
    /**
     * Active desk window entries keyed by `windowId`.
     * @member {Map.<String, Object>} windows
     */
    windows = new Map()

    /**
     * @summary Wires window movement and disconnect listeners on the shared coordinator.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        WindowManager.on('positionchange', me.onWindowPositionChange, me);
        Neo.currentWorker?.on('disconnect', me.onWindowDisconnect, me)
    }

    /**
     * @summary Clears tracked popup reservations when the owning desk session ends without an active owner.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetOwnerWindowId(value, oldValue) {
        if (!value && oldValue) {
            this.spawnedWindowNames.clear()
        }
    }

    /**
     * @summary Starts a new opener-scoped desk session, invalidating any stale continuations from earlier sessions.
     * @param {String} ownerWindowId
     * @returns {Number|null} Active session token
     */
    beginSession(ownerWindowId) {
        let me = this;

        if (!ownerWindowId) {
            return null
        }

        let token = ++me.seq;

        me.departedWindows.delete(ownerWindowId);
        me.bumpEpoch(me.sessionEpochs, ownerWindowId);
        me.sessionTokens.set(ownerWindowId, token);

        return token
    }

    /**
     * @summary Advances a monotonic per-window epoch counter in the given map.
     * @param {Map.<String, Number>} map
     * @param {String}               windowId
     * @returns {Number}
     * @protected
     */
    bumpEpoch(map, windowId) {
        let next = (map.get(windowId) || 0) + 1;

        map.set(windowId, next);
        return next
    }

    /**
     * @summary Closes all popups spawned by the owning Lamp window and invalidates pending spawns for that session.
     * @param {String|null} [windowId=this.ownerWindowId]
     */
    closeAllPopups(windowId=this.ownerWindowId) {
        let me    = this,
            names = [...me.spawnedWindowNames];

        me.spawnedWindowNames.clear();

        if (windowId) {
            me.sessionTokens.delete(windowId);
            me.bumpEpoch(me.sessionEpochs, windowId);
            me.closePopupNames(names, windowId)
        }
    }

    /**
     * @summary Requests the live opener window to close specific popup names, degrading cleanly on opener departure.
     * @param {String[]} names
     * @param {String|null} windowId
     * @protected
     */
    closePopupNames(names, windowId) {
        if (names?.length && windowId) {
            Neo.Main.windowClose({names, windowId}).catch(error => {
                if (!Neo.currentWorker?.isDeparture?.(error, windowId)) {
                    return null
                }
            })
        }
    }

    /**
     * @summary Builds the desktop-space canvas rectangle `{x, y, width, height}` for one desk window entry.
     * @param {Object} entry
     * @returns {{x: Number, y: Number, width: Number, height: Number}}
     */
    computeViewRect(entry) {
        let inner = entry.innerRect || {height: 360, width: 380, x: 0, y: 0},
            rect  = entry.canvasRect || {height: inner.height, left: 0, top: 0, width: inner.width},
            vOff  = entry.virtualOffset || {x: 0, y: 0};

        return {
            height: Math.max(1, rect.height || inner.height),
            width : Math.max(1, rect.width  || inner.width),
            x     : inner.x + (rect.left || 0) + vOff.x,
            y     : inner.y + (rect.top  || 0) + vOff.y
        }
    }

    /**
     * @summary Computes the desktop-space bounding box covering all active desk windows with ray-travel padding.
     * @param {Object[]} surfaces
     * @param {Object[]} elements
     * @returns {{minX: Number, minY: Number, maxX: Number, maxY: Number}}
     * @protected
     */
    computeWorldBounds(surfaces, elements) {
        let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity,
            pad  = 1400;

        for (let s of surfaces) {
            let r = s.viewRect;

            minX = Math.min(minX, r.x);
            minY = Math.min(minY, r.y);
            maxX = Math.max(maxX, r.x + r.width);
            maxY = Math.max(maxY, r.y + r.height)
        }

        for (let el of elements) {
            minX = Math.min(minX, el.x);
            minY = Math.min(minY, el.y);
            maxX = Math.max(maxX, el.x);
            maxY = Math.max(maxY, el.y)
        }

        if (!Number.isFinite(minX)) {
            return {minX: -400, minY: -400, maxX: 2800, maxY: 1800}
        }

        return {
            minX: minX - pad,
            minY: minY - pad,
            maxX: maxX + pad,
            maxY: maxY + pad
        }
    }

    /**
     * @summary Ends an opener's active desk session, closing tracked popups on explicit exit and retiring active or pending windows.
     * @param {String|null} [windowId=this.ownerWindowId]
     * @param {Boolean}     [departed=false]
     */
    endSession(windowId=this.ownerWindowId, departed=false) {
        let me = this;

        if (!windowId) {
            return
        }

        if (me.windows.has(windowId) || me.pendingRegistrations.has(windowId) || me.ownerWindowId === windowId || me.sessionTokens.has(windowId)) {
            me.unregisterWindow(windowId, departed)
        } else if (!departed) {
            me.closeAllPopups(windowId)
        } else {
            me.departedWindows.add(windowId);
            me.bumpEpoch(me.sessionEpochs, windowId)
        }
    }

    /**
     * @summary Returns the role metadata map (`lamp`, `prism`, `receiver`, `mirror`, `well`).
     * @returns {Object}
     */
    getRoles() {
        return DESK_ROLES
    }

    /**
     * @summary Returns the active desk session token for an opener window, or `null` when no session is active.
     * @param {String} ownerWindowId
     * @returns {Number|null}
     */
    getSessionToken(ownerWindowId) {
        return this.sessionTokens.get(ownerWindowId) ?? null
    }

    /**
     * @summary Returns a snapshot of every connected desk window, its desktop `viewRect`, and live beam capture.
     * @returns {Object}
     */
    getSnapshot() {
        let me   = this,
            list = [];

        for (let entry of me.windows.values()) {
            list.push({
                canvasId     : entry.canvasId,
                capture      : entry.capture,
                element      : entry.worldElement,
                role         : entry.role,
                viewRect     : entry.viewRect,
                virtualOffset: entry.virtualOffset,
                windowId     : entry.windowId
            })
        }

        return {
            sameOriginDetected: me.sameOriginDetected,
            stats             : me.lastTrace?.stats || null,
            windows           : list
        }
    }

    /**
     * @summary Checks whether `sessionToken` is still the live desk session for `ownerWindowId`.
     * @param {String}      ownerWindowId
     * @param {Number|null} sessionToken
     * @returns {Boolean}
     */
    isSessionActive(ownerWindowId, sessionToken) {
        return Boolean(ownerWindowId && sessionToken !== null && this.sessionTokens.get(ownerWindowId) === sessionToken)
    }

    /**
     * @summary Mutates a desk window's element (angle, properties, or local position) and resyncs all windows.
     * @param {String} windowId
     * @param {Object} change
     */
    mutateWindowElement(windowId, {localX, localY, patch}) {
        let entry = this.windows.get(windowId);

        if (!entry) {
            return
        }

        if (Number.isFinite(localX)) {
            entry.localX    = localX;
            entry.userMoved = true
        }

        if (Number.isFinite(localY)) {
            entry.localY    = localY;
            entry.userMoved = true
        }

        if (patch) {
            Object.assign(entry.element, patch)
        }

        this.sync()
    }

    /**
     * @summary Adjusts a window's virtual screen offset (fallback when OS reports identical window origins, e.g. Wayland).
     * @param {Object} data
     * @param {Number} data.dx
     * @param {Number} data.dy
     * @param {String} data.windowId
     */
    nudgeVirtualOffset({dx, dy, windowId}) {
        let entry = this.windows.get(windowId);

        if (!entry) {
            return
        }

        entry.virtualOffset.x += dx;
        entry.virtualOffset.y += dy;
        this.sync()
    }

    /**
     * @summary Starts or stops 60 Hz `WindowPosition` geometry polling for a desk window.
     * @param {String}  windowId
     * @param {Boolean} enabled
     * @returns {Promise<void>}
     * @protected
     */
    async observeWindow(windowId, enabled) {
        try {
            let addon = Neo.main?.addon?.WindowPosition || await Neo.currentWorker?.getAddon?.('WindowPosition', windowId);

            await addon?.setConfigs({
                intervalTime   : 16,
                observeMovement: enabled,
                observeResize  : enabled,
                windowId
            })
        } catch {/* Degrade cleanly on departed windows or hosts without WindowPosition */}
    }

    /**
     * @summary Removes a departed OS window (active or still registering) from the unified desktop bench immediately.
     * @param {Object} data
     * @param {String} data.windowId
     * @protected
     */
    onWindowDisconnect({windowId}) {
        let me = this;

        if (me.windows.has(windowId) || me.pendingRegistrations.has(windowId) || me.ownerWindowId === windowId || me.sessionTokens.has(windowId)) {
            me.departedWindows.add(windowId);
            me.unregisterWindow(windowId, true)
        }
    }

    /**
     * @summary Reacts to 60 Hz `Neo.manager.Window` `positionchange` updates when any desk window moves or resizes.
     * @param {Object} data
     * @param {String} data.windowId
     * @protected
     */
    onWindowPositionChange({windowId}) {
        let me    = this,
            entry = me.windows.get(windowId);

        if (!entry) {
            return
        }

        let wmItem = WindowManager.get(windowId);

        if (wmItem?.innerRect) {
            entry.innerRect = wmItem.innerRect;
            me.sync()
        }
    }

    /**
     * @summary Opens a single desk popup window (`prism`, `receiver`, `mirror`, or `well`) fenced to the active session.
     * @param {Object} opts
     * @param {'prism'|'receiver'|'mirror'|'well'} opts.role
     * @param {String} opts.ownerWindowId
     * @param {Number|null} [opts.sessionToken=null] Active opener desk session token fencing exit or re-entry
     * @param {String} [opts.theme='neo-theme-neo-dark']
     * @param {Number} [opts.slotIndex=1] Horizontal desk slot offset (1 = Prism, 2 = Receiver, ...)
     * @param {Object|null} [opts.winData=null] Optional cached opener `getWindowData` snapshot
     * @returns {Promise<{opened: Boolean, windowName: String|null}>}
     */
    async openDeskWindow({ownerWindowId, role='prism', sessionToken=null, slotIndex=1, theme='neo-theme-neo-dark', winData=null}) {
        let me         = this,
            token      = sessionToken ?? me.sessionTokens.get(ownerWindowId) ?? null,
            startEpoch = me.sessionEpochs.get(ownerWindowId) || 0,
            isCurrent  = () => {
                if (!ownerWindowId || me.departedWindows.has(ownerWindowId)) {
                    return false
                }

                if (token !== null) {
                    return me.sessionTokens.get(ownerWindowId) === token
                }

                return (me.sessionEpochs.get(ownerWindowId) || 0) === startEpoch
            },
            wd         = winData,
            opened;

        if (!isCurrent()) {
            return {opened: false, windowName: null}
        }

        if (!wd) {
            try {
                wd = await Neo.Main.getWindowData({windowId: ownerWindowId})
            } catch (error) {
                if (Neo.currentWorker?.isDeparture?.(error, ownerWindowId)) {
                    return {opened: false, windowName: null}
                }

                throw error
            }
        }

        if (!isCurrent()) {
            return {opened: false, windowName: null}
        }

        let screen  = wd?.screen || {availHeight: 900, availLeft: 0, availTop: 0, availWidth: 1440},
            w       = 360,
            h       = 360,
            gap     = 76,
            baseX   = Number.isFinite(wd?.screenLeft) ? wd.screenLeft : (screen.availLeft + 40),
            baseY   = Number.isFinite(wd?.screenTop)  ? wd.screenTop  : (screen.availTop  + 140),
            ownerW  = Math.min(wd?.outerWidth || 420, 440),
            rawLeft = baseX + ownerW + gap + (slotIndex - 1) * (w + gap),
            rawTop  = baseY + (role === 'receiver' ? 190 : 0),
            maxLeft = screen.availLeft + Math.max(0, screen.availWidth  - w - 16),
            maxTop  = screen.availTop  + Math.max(0, screen.availHeight - h - 24),
            left    = Math.round(Math.max(screen.availLeft + 16, Math.min(maxLeft, rawLeft))),
            top     = Math.round(Math.max(screen.availTop  + 24, Math.min(maxTop,  rawTop))),
            name    = `neon-optics-desk-${role}-${++me.seq}`,
            url     = `./index.html?desk=${encodeURIComponent(role)}&owner=${encodeURIComponent(ownerWindowId)}&theme=${encodeURIComponent(theme)}`;

        try {
            opened = await Neo.Main.windowOpen({
                url,
                windowFeatures: `height=${h},left=${left},popup=yes,top=${top},width=${w}`,
                windowId      : ownerWindowId,
                windowName    : name
            })
        } catch (error) {
            if (Neo.currentWorker?.isDeparture?.(error, ownerWindowId)) {
                return {opened: false, windowName: name}
            }

            throw error
        }

        if (!isCurrent()) {
            if (opened && !me.departedWindows.has(ownerWindowId)) {
                me.closePopupNames([name], ownerWindowId)
            }

            return {opened: false, windowName: name}
        }

        if (opened) {
            me.spawnedWindowNames.add(name)
        }

        return {opened: Boolean(opened), windowName: name}
    }

    /**
     * @summary Registers a desk window (`lamp`, `prism`, `receiver`, `mirror`, or `well`), arms `WindowPosition`, and syncs unless invalidated mid-flight.
     * @param {Object} opts
     * @param {Neo.examples.worker.neonOptics.DeskCanvas} opts.canvas
     * @param {Function|null} [opts.onCapture=null] Optional legacy callback when no `panel` is supplied
     * @param {Neo.examples.worker.neonOptics.DeskWindow|null} [opts.panel=null] Hosting `DeskWindow` receiving `captureState`
     * @param {String} opts.role
     * @param {String} opts.windowId
     * @returns {Promise<Object|null>}
     */
    async registerWindow({canvas, onCapture=null, panel=null, role='prism', windowId}) {
        let me           = this,
            spec         = DESK_ROLES[role] || DESK_ROLES.prism,
            elId         = `desk-${role}-${++me.seq}`,
            wmItem       = WindowManager.get(windowId),
            winData      = null,
            dpr          = Neo.config.devicePixelRatio || 1,
            token        = me.bumpEpoch(me.registrationEpochs, windowId),
            sessionToken = role === 'lamp' ? (me.sessionTokens.get(windowId) || me.beginSession(windowId)) : null,
            isCurrent    = () => me.registrationEpochs.get(windowId) === token
                && (!panel || !panel.isDestroyed)
                && (role !== 'lamp' || me.sessionTokens.get(windowId) === sessionToken),
            retireStale  = () => {
                if (me.pendingRegistrations.get(windowId)?.token === token) {
                    me.pendingRegistrations.delete(windowId);

                    if (role === 'lamp' && me.sessionTokens.get(windowId) === sessionToken) {
                        me.sessionTokens.delete(windowId);
                        me.bumpEpoch(me.sessionEpochs, windowId)
                    }

                    if (!me.departedWindows.has(windowId)) {
                        me.observeWindow(windowId, false)
                    }
                }

                return null
            };

        me.departedWindows.delete(windowId);
        me.pendingRegistrations.set(windowId, {panel, role, sessionToken, token});

        await me.observeWindow(windowId, true);

        if (!isCurrent()) {
            return retireStale()
        }

        try {
            let [wd, windowDpr] = await Promise.all([
                Neo.Main.getWindowData({windowId}),
                Neo.Main.getByPath({path: 'devicePixelRatio', windowId}).catch(() => dpr)
            ]);

            winData = wd;

            if (Number.isFinite(windowDpr) && windowDpr > 0) {
                dpr = windowDpr
            }
        } catch {/* Keep fallback geometry */}

        if (!isCurrent()) {
            return retireStale()
        }

        me.pendingRegistrations.delete(windowId);

        if (role === 'lamp') {
            me.ownerWindowId = windowId
        }

        let innerRect = wmItem?.innerRect || (winData ? WindowManager.calculateGeometry(winData).innerRect : null) || {
            height: 360,
            width : 380,
            x     : 0,
            y     : 0
        };

        let canvasRect = canvas.canvasRect || {height: innerRect.height, left: 0, top: 0, width: innerRect.width},
            entry      = {
                canvas,
                canvasId     : canvas.getCanvasId(),
                canvasRect,
                capture      : null,
                dpr,
                element      : {id: elId, ...spec.template},
                innerRect,
                localX       : Math.round((canvasRect.width  || 360) * spec.localFx),
                localY       : Math.round((canvasRect.height || 320) * spec.localFy),
                onCapture,
                panel,
                role,
                userMoved    : false,
                viewRect     : null,
                virtualOffset: {x: 0, y: 0},
                windowId,
                worldElement : null
            };

        me.windows.set(windowId, entry);
        me.sync();
        return entry
    }

    /**
     * @summary Rotates one window's optical element by `deltaDeg` degrees.
     * @param {String} windowId
     * @param {Number} deltaDeg
     */
    rotateWindowElement(windowId, deltaDeg) {
        let entry = this.windows.get(windowId);

        if (!entry) {
            return
        }

        entry.element.angle = Math.round(((entry.element.angle || 0) + deltaDeg) * 10) / 10;
        this.sync()
    }

    /**
     * @summary Switches a popup desk window's optical role (`prism`, `receiver`, `mirror`, `well`) live.
     * @param {String} windowId
     * @param {String} role
     */
    setWindowRole(windowId, role) {
        let me    = this,
            entry = me.windows.get(windowId),
            spec  = DESK_ROLES[role];

        if (!entry || !spec) {
            return
        }

        let rect = entry.canvasRect || {height: 320, width: 360};

        entry.role      = role;
        entry.element   = {id: `desk-${role}-${++me.seq}`, ...spec.template};
        entry.localX    = Math.round(rect.width  * spec.localFx);
        entry.localY    = Math.round(rect.height * spec.localFy);
        entry.userMoved = false;
        me.sync()
    }

    /**
     * @summary Recomputes desktop world coordinates across all active desk windows, updates `DeskRenderer`, and publishes capture snapshots.
     */
    sync() {
        let me            = this,
            elements      = [],
            surfaces      = [],
            originKeys    = new Set(),
            duplicateOrig = false,
            firstCanvas   = null;

        for (let entry of me.windows.values()) {
            let viewRect = me.computeViewRect(entry),
                spec     = DESK_ROLES[entry.role] || DESK_ROLES.prism;

            if (!entry.userMoved) {
                entry.localX = Math.round(viewRect.width  * spec.localFx);
                entry.localY = Math.round(viewRect.height * spec.localFy)
            }

            let worldEl = {
                ...entry.element,
                x: viewRect.x + entry.localX,
                y: viewRect.y + entry.localY
            };

            entry.viewRect            = viewRect;
            entry.worldElement        = worldEl;
            entry.canvas.localElement = {...entry.element, x: entry.localX, y: entry.localY};

            elements.push(worldEl);
            surfaces.push({
                canvasId  : entry.canvasId,
                dpr       : entry.dpr,
                receiverId: entry.element.kind === 'receiver' ? entry.element.id : null,
                selectedId: entry.element.id,
                viewRect
            });

            if (entry.innerRect) {
                let key = `${Math.round(entry.innerRect.x)},${Math.round(entry.innerRect.y)}`;

                if (originKeys.has(key)) {
                    duplicateOrig = true
                }

                originKeys.add(key)
            }

            if (!firstCanvas && entry.canvas?.isCanvasReady && entry.canvas?.renderer) {
                firstCanvas = entry.canvas
            }
        }

        let bounds = me.computeWorldBounds(surfaces, elements),
            traced = OpticsPhysics.traceBench(elements, {bounds});

        me.lastTrace          = traced;
        me.sameOriginDetected = me.windows.size >= 2 && duplicateOrig;

        for (let entry of me.windows.values()) {
            let recId    = entry.element.kind === 'receiver' ? entry.element.id : null,
                capture  = OpticsPhysics.measureWindowCapture({receiverId: recId, traced, viewRect: entry.viewRect}),
                snapshot = {
                    capture,
                    role              : entry.role,
                    sameOriginDetected: me.sameOriginDetected,
                    viewRect          : entry.viewRect,
                    virtualOffset     : {...entry.virtualOffset},
                    windowCount       : me.windows.size
                };

            entry.capture = capture;

            if (entry.panel && !entry.panel.isDestroyed) {
                entry.panel.captureState = snapshot
            } else {
                entry.onCapture?.(snapshot)
            }
        }

        if (firstCanvas) {
            firstCanvas.renderer.setDeskState({
                elements,
                surfaces,
                windowId: firstCanvas.windowId
            }).catch(() => null)
        }
    }

    /**
     * @summary Unregisters an active or pending desk window cleanly, retires opener-owned children on owner exit/departure, and drops its surface.
     * @param {String}  windowId
     * @param {Boolean} [departed=false] True when triggered by a native window disconnect
     */
    unregisterWindow(windowId, departed=false) {
        let me      = this,
            entry   = me.windows.get(windowId),
            pending = me.pendingRegistrations.get(windowId),
            isOwner = me.ownerWindowId === windowId || pending?.role === 'lamp' || me.sessionTokens.has(windowId),
            retired = false;

        if (!entry && !pending && !isOwner) {
            return
        }

        me.bumpEpoch(me.registrationEpochs, windowId);
        me.pendingRegistrations.delete(windowId);
        me.windows.delete(windowId);

        if (departed) {
            me.departedWindows.add(windowId)
        }

        if (!departed && (entry || pending)) {
            me.observeWindow(windowId, false)
        }

        if (isOwner) {
            if (!departed) {
                me.closeAllPopups(windowId)
            } else {
                me.sessionTokens.delete(windowId);
                me.bumpEpoch(me.sessionEpochs, windowId);
                me.spawnedWindowNames.clear()
            }

            if (me.ownerWindowId === windowId) {
                me.ownerWindowId = null
            }

            // Retire any remaining active or pending popup panels so orphaned windows stop observing and release their graphs cleanly.
            for (let child of [...me.windows.values()]) {
                me.windows.delete(child.windowId);
                me.bumpEpoch(me.registrationEpochs, child.windowId);
                me.observeWindow(child.windowId, false);
                child.panel?.endSession?.();
                retired = true
            }

            for (let [childId, pendingChild] of [...me.pendingRegistrations.entries()]) {
                me.pendingRegistrations.delete(childId);
                me.bumpEpoch(me.registrationEpochs, childId);
                me.observeWindow(childId, false);
                pendingChild.panel?.endSession?.()
            }
        }

        if (entry) {
            // Route clearGraph through a surviving window so a closed popup's dead port cannot swallow eviction.
            let carrier = (me.ownerWindowId && me.windows.get(me.ownerWindowId))
                || [...me.windows.values()].find(e => e.canvas?.renderer)
                || entry;

            if (carrier?.canvas?.renderer) {
                carrier.canvas.renderer.clearGraph({
                    canvasId: entry.canvasId,
                    windowId: carrier.windowId
                }).catch(() => null)
            }
        }

        if (entry || retired) {
            me.sync()
        }
    }

    /**
     * @summary Updates a desk window's cached viewport-relative `<canvas>` rect after layout or resize.
     * @param {String} windowId
     * @param {Object} canvasRect
     */
    updateCanvasRect(windowId, canvasRect) {
        let entry = this.windows.get(windowId);

        if (!entry || !canvasRect) {
            return
        }

        entry.canvasRect = canvasRect;
        this.sync()
    }
}

export default Neo.setupClass(DeskCoordinator);
