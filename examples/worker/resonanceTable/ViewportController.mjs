import Component                          from '../../../src/controller/Component.mjs';
import DeskCoordinator                    from './DeskCoordinator.mjs';
import DeskWindow                         from './DeskWindow.mjs';
import Presets                            from './Presets.mjs';
import {decodeSceneHash, encodeSceneHash} from './urlCodec.mjs';

/**
 * @summary Studio controller coordinating presets, hydrophone telemetry, Web Audio synth, and URL sharing.
 *
 * Drives the WebGL2 {@link Neo.examples.worker.resonanceTable.BenchCanvas} and second `OffscreenCanvas`
 * {@link Neo.examples.worker.resonanceTable.OscilloscopeCanvas}, binds live probe RMS readings into
 * {@link Neo.examples.worker.resonanceTable.TelemetryGrid} and {@link Neo.examples.worker.resonanceTable.AudioSynth},
 * and persists/restores shareable `#scene=` URL hashes via `Neo.Main`.
 *
 * @class Neo.examples.worker.resonanceTable.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.ViewportController'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.ViewportController'
    }

    /** @member {String} activePresetId='double-slit' */
    activePresetId = 'double-slit'
    /** @member {Boolean} audioEnabled=false */
    audioEnabled = false
    /** @member {Boolean} benchBuilt=false */
    benchBuilt = false
    /** @member {Number} blockDuration=3000 */
    blockDuration = 3000
    /** @member {Number|null} clockTimer=null */
    clockTimer = null
    /** @member {Number} damping=0.0022 */
    damping = 0.0022
    /** @member {Boolean} deskMode=false */
    deskMode = false
    /** @member {Neo.examples.worker.resonanceTable.DeskWindow|null} deskWindow=null */
    deskWindow = null
    /**
     * @member {Object[]} elements=[]
     */
    elements = []
    /** @member {Boolean} isFreezing=false */
    isFreezing = false
    /** @member {Boolean} isPlaying=true */
    isPlaying = true
    /** @member {Object|null} lastTelemetry=null */
    lastTelemetry = null
    /** @member {Function|null} ownerThemeCleanup=null */
    ownerThemeCleanup = null
    /** @member {String} pointerMode='move' */
    pointerMode = 'move'
    /** @member {String|null} selectedId=null */
    selectedId = null
    /** @member {Number|null} shareResetTimer=null */
    shareResetTimer = null
    /** @member {Number} statsTick=0 */
    statsTick = 0
    /** @member {Boolean} syncingInspector=false */
    syncingInspector = false
    /** @member {Number|null} telemetryTimer=null */
    telemetryTimer = null
    /** @member {String} vizMode='wave' */
    vizMode = 'wave'

    /**
     * @summary Loads a curated wave-physics preset and pushes its full geometry and wave reset to the Canvas Worker.
     * @param {String} presetId
     */
    applyPreset(presetId) {
        let me     = this,
            preset = Presets.buildPreset(presetId);

        me.applySceneSnapshot({
            clearWave : true,
            damping   : preset.damping,
            elements  : preset.elements,
            presetId  : preset.id,
            selectedId: preset.selectedId,
            summary   : preset.summary,
            vizMode   : preset.vizMode
        })
    }

    /**
     * @summary Applies a full scene snapshot (preset or URL-decoded hash) across canvas, grid, and inspector.
     * @param {Object}      data
     * @param {Boolean}     [data.clearWave=true]
     * @param {Number}      data.damping
     * @param {Object[]}    data.elements
     * @param {String}      data.presetId
     * @param {String|null} data.selectedId
     * @param {String}      [data.summary]
     * @param {String}      data.vizMode
     */
    applySceneSnapshot({clearWave=true, damping, elements, presetId, selectedId, summary, vizMode}) {
        let me         = this,
            canvas     = me.getReference('bench-canvas'),
            caption    = me.getReference('preset-caption'),
            presetMeta = Presets.getList().find(item => item.id === presetId);

        me.set({
            activePresetId: presetId,
            damping,
            elements,
            selectedId,
            vizMode
        });

        if (caption) {
            caption.text = summary || presetMeta?.summary || 'Custom Resonance Table scene loaded from URL hash.'
        }

        me.syncPresetButtons();
        me.syncVizButtons();
        me.syncTelemetryGrid();
        me.syncInspector();

        if (canvas) {
            canvas.setSimOptions({damping: me.damping, vizMode: me.vizMode});
            canvas.pushScene({clearWave, elements: me.elements, selectedId: me.selectedId})
        }
    }

    /**
     * @summary Clears active telemetry and UI timers cleanly on destroy.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.stopPageClock();

        if (me.telemetryTimer !== null) {
            clearInterval(me.telemetryTimer);
            me.telemetryTimer = null
        }

        if (me.shareResetTimer !== null) {
            clearTimeout(me.shareResetTimer);
            me.shareResetTimer = null
        }

        if (me.ownerThemeCleanup) {
            me.ownerThemeCleanup();
            me.ownerThemeCleanup = null
        }

        super.destroy(...args)
    }

    /**
     * @summary Mounts the single-window studio bench UI once if not yet built and activates its telemetry loop.
     * @param {Object|null} [decodedScene=null]
     * @protected
     */
    ensureBenchUi(decodedScene=null) {
        let me       = this,
            viewport = me.component;

        if (!viewport || viewport.isDestroyed) {
            return
        }

        if (!me.benchBuilt && typeof viewport.buildBenchItems === 'function') {
            viewport.add(viewport.buildBenchItems());
            me.benchBuilt = true
        }

        if (decodedScene) {
            me.applySceneSnapshot({clearWave: true, ...decodedScene})
        } else {
            me.applyPreset(me.activePresetId || 'double-slit')
        }

        me.startPageClock();

        if (me.telemetryTimer === null) {
            me.telemetryTimer = setInterval(() => {
                me.pollTelemetry()
            }, 125)
        }
    }

    /**
     * @summary Switches this primary viewport into Across-the-Desk multi-window wave mode.
     * @param {Object} [data={}]
     * @param {String} [data.role='source']
     * @param {Boolean} [data.spawnPopups=true]
     */
    enterDeskMode({role='source', spawnPopups=true}={}) {
        let me       = this,
            viewport = me.component,
            header   = me.getReference('bench-header'),
            work     = me.getReference('bench-workspace'),
            bench    = me.getReference('bench-canvas');

        if (!viewport || viewport.isDestroyed || me.deskMode) {
            return
        }

        me.deskMode = true;
        me.stopPageClock();

        if (me.telemetryTimer !== null) {
            clearInterval(me.telemetryTimer);
            me.telemetryTimer = null
        }

        bench?.setPlaying?.(false);
        if (header) header.hidden = true;
        if (work)   work.hidden   = true;

        viewport.addCls('resonance-desk-mode');
        DeskCoordinator.setOwnerViewport(viewport);
        DeskCoordinator.setTheme(viewport.theme);

        me.deskWindow = viewport.add({
            module   : DeskWindow,
            deskRole : role,
            flex     : 1,
            isPrimary: true,
            listeners: {exitDesk: 'onExitDeskMode'},
            reference: 'desk-window'
        });

        if (spawnPopups) {
            let theme = viewport.theme || 'neo-theme-neo-dark';

            DeskCoordinator.openDeskWindow({openerWindowId: viewport.windowId, role: 'slit',       theme});
            DeskCoordinator.openDeskWindow({openerWindowId: viewport.windowId, role: 'hydrophone', theme})
        }
    }

    /**
     * @summary Returns the currently selected tank element descriptor, if any.
     * @returns {Object|null}
     * @protected
     */
    getSelectedElement() {
        return this.elements.find(el => el.id === this.selectedId) || null
    }

    /**
     * @summary Mounts a spawned OS popup window directly into Across-the-Desk mode and mirrors owner theme.
     * @param {Object} data
     * @param {String|null} [data.ownerWindowId]
     * @param {String} [data.role='slit']
     * @protected
     */
    mountPopupDeskWindow({ownerWindowId=null, role='slit'}) {
        let me       = this,
            viewport = me.component,
            header   = me.getReference('bench-header'),
            work     = me.getReference('bench-workspace'),
            bench    = me.getReference('bench-canvas');

        if (!viewport || viewport.isDestroyed || me.deskMode) {
            return
        }

        me.deskMode = true;
        me.stopPageClock();

        if (me.telemetryTimer !== null) {
            clearInterval(me.telemetryTimer);
            me.telemetryTimer = null
        }

        bench?.setPlaying?.(false);
        if (header) header.hidden = true;
        if (work)   work.hidden   = true;

        viewport.addCls('resonance-desk-mode');

        let ownerView = DeskCoordinator.getOwnerViewport(ownerWindowId);

        if (ownerView && !ownerView.isDestroyed) {
            if (ownerView.theme) {
                viewport.theme = ownerView.theme
            }

            me.ownerThemeCleanup = viewport.observeConfig(ownerView, 'theme', nextTheme => {
                if (nextTheme && !viewport.isDestroyed) {
                    viewport.theme = nextTheme
                }
            })
        }

        DeskCoordinator.setTheme(viewport.theme);

        me.deskWindow = viewport.add({
            module   : DeskWindow,
            deskRole : role,
            flex     : 1,
            isPrimary: false,
            reference: 'desk-window'
        })
    }

    /**
     * @summary Returns a shared-epoch high-resolution timestamp in ms aligned across App and Canvas workers.
     * @returns {Number}
     * @protected
     */
    nowEpoch() {
        return (performance.timeOrigin || 0) + performance.now()
    }

    /**
     * @summary Launches Across-the-Desk multi-window mode with `Slit Barrier` and `Hydrophone` OS windows.
     */
    onAcrossDeskClick() {
        this.enterDeskMode({role: 'source', spawnPopups: true})
    }

    /**
     * @summary Updates the selected rotatable element's angle from the inspector slider.
     * @param {Object} data
     */
    onAngleChange({value}) {
        if (this.syncingInspector) return;
        this.updateSelectedElement({angle: Number(value)})
    }

    /**
     * @summary Synchronizes the Listen control when main-thread `<wave-audio>` shuts down or fails to start.
     * @param {Object} data
     * @param {String} data.state Reported main-thread audio state (`'active'`, `'closed'`, `'unavailable'`)
     */
    onAudioStateChange({state}) {
        if (state !== 'active') {
            this.setAudioEnabled(false)
        }
    }

    /**
     * @summary Handles element selection initiated by pointer click inside `BenchCanvas` or `TelemetryGrid`.
     * @param {Object} data
     */
    onCanvasElementSelect({id}) {
        let me = this;

        me.selectedId = id;
        me.syncTelemetryGrid();
        me.syncInspector();
        me.getReference('bench-canvas')?.pushScene({elements: me.elements, selectedId: me.selectedId})
    }

    /**
     * @summary Applies continuous drag-move or handle-rotate updates coming from `BenchCanvas`.
     * @param {Object} data
     */
    onCanvasElementTransform({angle, id, x, y}) {
        let me    = this,
            patch = {};

        if (typeof angle === 'number') patch.angle = angle;
        if (typeof x === 'number')     patch.x     = x;
        if (typeof y === 'number')     patch.y     = y;

        me.selectedId = id;
        me.updateSelectedElement(patch)
    }

    /**
     * @summary Calms the wave field without resetting apparatus positions.
     */
    onClearTank() {
        this.getReference('bench-canvas')?.clearWave()
    }

    /**
     * @summary Inspects URL parameters (`?desk=`, `?mode=desk`, `#scene=`) and boots Bench or Desk mode cleanly.
     */
    async onComponentConstructed() {
        super.onComponentConstructed();

        let me     = this,
            routed = await me.restoreSceneFromUrl();

        if (!routed && !me.deskMode && !me.component?.isDestroyed) {
            me.ensureBenchUi()
        }
    }

    /**
     * @summary Updates global wave-tank damping from the inspector slider.
     * @param {Object} data
     */
    onDampingChange({value}) {
        if (this.syncingInspector) return;

        let me      = this,
            dampFld = me.getReference('field-damping');

        me.damping = Number(value) / 2000;

        if (dampFld) {
            dampFld.labelText = `Tank Damping · ${me.damping.toFixed(4)}`
        }

        me.getReference('bench-canvas')?.setSimOptions({damping: me.damping})
    }

    /**
     * @summary Returns from Across-the-Desk mode back to the single-window Resonance Table studio bench.
     */
    onExitDeskMode() {
        let me       = this,
            viewport = me.component,
            header   = me.getReference('bench-header'),
            work     = me.getReference('bench-workspace'),
            bench    = me.getReference('bench-canvas');

        if (!viewport || viewport.isDestroyed || !me.deskMode) {
            return
        }

        me.deskMode = false;
        DeskCoordinator.closeAllPopups(viewport.windowId);

        if (me.deskWindow && !me.deskWindow.isDestroyed) {
            viewport.remove(me.deskWindow, true)
        }

        me.deskWindow = null;
        viewport.removeCls('resonance-desk-mode');

        if (!me.benchBuilt) {
            me.ensureBenchUi();
            return
        }

        if (header) header.hidden = false;
        if (work)   work.hidden   = false;

        bench?.setPlaying?.(me.isPlaying);
        me.syncFreezeButton();
        me.startPageClock();

        if (me.telemetryTimer === null) {
            me.telemetryTimer = setInterval(() => {
                me.pollTelemetry()
            }, 125)
        }
    }

    /**
     * @summary Blocks only the page main thread for 3 seconds while `Neo.worker.Canvas` keeps solving PDE steps and painting live waves.
     *
     * Declines cleanly while the simulation is paused so Freeze never overrides the user's Pause state.
     * Bounds counted worker frames, PDE steps, and clock arrivals strictly to the mathematically guaranteed
     * inside-stall intersection `[tResolve - blocked, tDispatch + blocked]`, rejecting progress that occurred
     * only before a delayed block delivery or after the stall ended.
     *
     * @param {Object} [data={}]
     * @returns {Promise<void>}
     */
    async onFreezeClick({component}={}) {
        let me        = this,
            canvas    = me.getReference('bench-canvas'),
            caption   = me.getReference('preset-caption'),
            badge     = me.getReference('worker-badge'),
            windowId  = me.component?.windowId,
            duration  = me.blockDuration,
            updates   = Neo.manager.VDomUpdate,
            threshold = updates?.watchdogThreshold ?? 5000;

        if (me.isFreezing || !canvas || !windowId) {
            return
        }

        if (!me.isPlaying) {
            if (caption && !caption.isDestroyed) {
                caption.text = 'Simulation is paused — press Play before running the 3 s main-thread freeze proof.'
            }
            me.syncFreezeButton();
            return
        }

        me.isFreezing = true;
        me.syncFreezeButton();

        if (updates) {
            updates.watchdogThreshold = Math.max(threshold, duration * 2)
        }

        try {
            if (component && !component.isDestroyed) {
                component.disabled = true
            }

            if (caption && !caption.isDestroyed) {
                caption.text = `Freezing main thread for ${(duration / 1000).toFixed(1)} s — watch the WebGL2 wave tank keep propagating while the main-thread clock stalls…`
            }

            await me.timeout(80);
            await canvas.announceBlock();

            let tDispatch           = me.nowEpoch(),
                {duration: blocked} = await Neo.main.addon.MainThreadBlocker.block({duration, windowId}),
                tResolve            = me.nowEpoch(),
                stats               = await canvas.finishBlock({end: tDispatch + blocked, start: tResolve - blocked});

            if (!stats || me.component?.isDestroyed) {
                return
            }

            if (caption && !caption.isDestroyed) {
                caption.vdom['data-freeze-result'] = JSON.stringify({
                    blockedMs  : Math.round(blocked),
                    blockFrames: stats.blockFrames,
                    blockSteps : stats.blockSteps,
                    clockGap   : stats.clockGap,
                    clockWrites: stats.clockWrites,
                    fps        : stats.fps,
                    overlapMs  : stats.overlapMs,
                    stepCount  : stats.stepCount
                });
                caption.text = stats.overlapMs > 0
                    ? `Main thread frozen for ${(blocked / 1000).toFixed(1)} s (${(stats.overlapMs / 1000).toFixed(2)} s verified overlap) — Canvas Worker painted ${stats.blockFrames} frames & ${stats.blockSteps} PDE steps (${stats.fps} fps, clock max gap ${stats.clockGap} ms).`
                    : `Main thread blocked for ${(blocked / 1000).toFixed(1)} s, but delivery delay left 0 ms proven overlap with the worker recording window.`
            }

            if (badge && !badge.isDestroyed) {
                let backend = stats.gpuFbo ? 'GPU FBO' : 'Worker PDE',
                    dims    = stats.gridW && stats.gridH ? ` · ${stats.gridW}×${stats.gridH} ${backend}` : '';

                badge.text = `Canvas Worker · ${stats.fps || 60} fps · ${stats.stepCount} steps${dims}`
            }
        } finally {
            me.isFreezing = false;

            if (updates) {
                updates.watchdogThreshold = threshold
            }

            if (component && !component.isDestroyed) {
                component.disabled = !me.isPlaying
            }

            me.syncFreezeButton()
        }
    }

    /**
     * @summary Updates the selected emitter's drive frequency.
     * @param {Object} data
     */
    onFrequencyChange({value}) {
        if (this.syncingInspector) return;
        this.updateSelectedElement({frequency: Number(value) / 100})
    }

    /**
     * @summary Updates the selected emitter's phase offset (in radians).
     * @param {Object} data
     */
    onPhaseChange({value}) {
        if (this.syncingInspector) return;
        this.updateSelectedElement({phase: Number(value) * (Math.PI / 180)})
    }

    /**
     * @summary Switches canvas pointer mode between `'move'` (move elements + stir open water) and `'stir'` (stir only).
     * @param {Object} data
     */
    onPointerModeClick({component}) {
        let me     = this,
            mode   = component.pointerMode,
            canvas = me.getReference('bench-canvas');

        me.pointerMode = mode;

        if (canvas) {
            canvas.pointerMode = mode
        }

        me.getReference('mode-move')?.set({pressed: mode === 'move'});
        me.getReference('mode-stir')?.set({pressed: mode === 'stir'})
    }

    /**
     * @summary Switches to the clicked preset experiment.
     * @param {Object} data
     */
    onPresetClick({component}) {
        this.applyPreset(component.presetId)
    }

    /**
     * @summary Updates the selected refractive lens index (`1.20..2.30`).
     * @param {Object} data
     */
    onRefractiveIndexChange({value}) {
        if (this.syncingInspector) return;
        this.updateSelectedElement({refractiveIndex: Number(value) / 100})
    }

    /**
     * @summary Encodes the active scene into `#scene=...`, updates the address bar, and copies the share URL.
     * @returns {Promise<String>}
     */
    async onShareLinkClick() {
        let me       = this,
            windowId = me.component?.windowId,
            btn      = me.getReference('share-link'),
            caption  = me.getReference('preset-caption'),
            hash     = encodeSceneHash({
                damping   : me.damping,
                elements  : me.elements,
                presetId  : me.activePresetId,
                selectedId: me.selectedId,
                vizMode   : me.vizMode
            }),
            shareUrl = hash,
            copied   = false;

        if (typeof Neo.Main?.setRoute === 'function' && windowId) {
            await Neo.Main.setRoute({replace: true, value: hash, windowId})
        }

        if (typeof Neo.Main?.getByPath === 'function' && windowId) {
            try {
                let currentUrl = await Neo.Main.getByPath({path: 'document.URL', windowId});
                if (typeof currentUrl === 'string' && currentUrl) {
                    let parsed = new URL(currentUrl);
                    parsed.hash = hash;
                    shareUrl    = parsed.toString()
                }
            } catch { /* retain hash fallback */ }
        }

        if (typeof Neo.Main?.writeClipboardText === 'function' && windowId) {
            try {
                copied = Boolean(await Neo.Main.writeClipboardText({text: shareUrl, windowId}))
            } catch {
                copied = false
            }
        }

        if (caption) {
            caption.vdom['data-share-hash'] = hash;
            caption.text = copied
                ? 'Share link copied to clipboard — reload or share this URL to restore the exact scene.'
                : 'Scene encoded in URL hash — copy the browser address bar to share this exact layout.'
        }

        if (btn && !btn.isDestroyed) {
            btn.set({
                iconCls: 'fa fa-check',
                text   : copied ? 'Copied Link' : 'URL Updated'
            });

            if (me.shareResetTimer !== null) {
                clearTimeout(me.shareResetTimer)
            }

            me.shareResetTimer = setTimeout(() => {
                me.shareResetTimer = null;
                if (!btn.isDestroyed) {
                    btn.set({
                        iconCls: 'fa fa-link',
                        text   : 'Copy Share Link'
                    })
                }
            }, 2200)
        }

        return hash
    }

    /**
     * @summary Updates the selected baffle's slit spacing in millimeters.
     * @param {Object} data
     */
    onSlitGapChange({value}) {
        if (this.syncingInspector) return;
        this.updateSelectedElement({slitGap: Number(value)})
    }

    /**
     * @summary Toggles audible Web Audio interferometer synthesis (starts muted; unlocked by trusted click).
     */
    onToggleAudio() {
        this.setAudioEnabled(!this.audioEnabled)
    }

    /**
     * @summary Toggles live PDE time-stepping in `Neo.worker.Canvas` and keeps the Freeze button disabled while paused.
     */
    onTogglePlay() {
        let me  = this,
            btn = me.getReference('play-toggle');

        me.isPlaying = !me.isPlaying;
        me.getReference('bench-canvas')?.setPlaying(me.isPlaying);

        btn?.set({
            iconCls: me.isPlaying ? 'fa fa-pause' : 'fa fa-play',
            pressed: !me.isPlaying,
            text   : me.isPlaying ? 'Pause' : 'Play'
        });

        me.syncFreezeButton()
    }

    /**
     * @summary Switches the GPU shader display mode (`'wave'`, `'energy'`, `'phase'`).
     * @param {Object} data
     */
    onVizModeClick({component}) {
        let me = this;

        me.vizMode = component.vizMode;
        me.syncVizButtons();
        me.getReference('bench-canvas')?.setSimOptions({vizMode: me.vizMode})
    }

    /**
     * @summary Polls throttled hydrophone telemetry & solver stats from `Neo.worker.Canvas` into grid, audio, and badge.
     * @returns {Promise<void>}
     * @protected
     */
    async pollTelemetry() {
        let me     = this,
            canvas = me.getReference('bench-canvas');

        if (!canvas || me.component?.isDestroyed) {
            return
        }

        let telemetry = await canvas.getTelemetry();

        if (!telemetry || me.component?.isDestroyed) {
            return
        }

        me.lastTelemetry = telemetry;
        me.syncTelemetryGrid();
        me.syncAudio();

        me.statsTick++;

        if (me.statsTick === 1 || me.statsTick % 4 === 0) {
            let badge = me.getReference('worker-badge');

            if (badge && !badge.isDestroyed) {
                let backend = telemetry.gpuFbo ? 'GPU FBO' : 'Worker PDE',
                    dims    = telemetry.gridW && telemetry.gridH ? ` · ${telemetry.gridW}×${telemetry.gridH} ${backend}` : '';

                badge.text = `Canvas Worker · ${telemetry.fps || 60} fps · ${telemetry.stepCount || 0} steps${dims}`
            }
        }
    }

    /**
     * @summary Restores an encoded `#scene=` hash from the window URL if present on initial boot.
     * @returns {Promise<Boolean>}
     * @protected
     */
    async restoreSceneFromUrl() {
        let me       = this,
            windowId = me.component?.windowId;

        if (typeof Neo.Main?.getByPath !== 'function' || !windowId) {
            return false
        }

        try {
            let rawUrl = await Neo.Main.getByPath({path: 'document.URL', windowId});

            if (typeof rawUrl !== 'string' || !rawUrl || me.component?.isDestroyed) {
                return false
            }

            let parsed   = new URL(rawUrl),
                deskRole = parsed.searchParams.get('desk'),
                deskMode = parsed.searchParams.get('mode'),
                ownerId  = parsed.searchParams.get('owner');

            if (deskRole) {
                me.mountPopupDeskWindow({ownerWindowId: ownerId, role: deskRole});
                return true
            }

            if (deskMode === 'desk') {
                me.enterDeskMode({role: 'source', spawnPopups: false});
                return true
            }

            let decoded = decodeSceneHash(parsed.hash);

            if (!decoded) {
                return false
            }

            me.ensureBenchUi(decoded);
            return true
        } catch {
            return false
        }
    }

    /**
     * @summary Updates `audioEnabled`, the `Listen` button presentation, and `<wave-audio>` together.
     * @param {Boolean} enabled
     * @protected
     */
    setAudioEnabled(enabled) {
        let me   = this,
            next = Boolean(enabled),
            btn  = me.getReference('audio-toggle');

        me.audioEnabled = next;

        btn?.set({
            iconCls: next ? 'fa fa-volume-high' : 'fa fa-volume-xmark',
            pressed: next,
            text   : next ? 'Listening' : 'Listen'
        });

        me.syncAudio()
    }

    /**
     * @summary Starts the 10 Hz main-thread clock readout and worker-channel ping cadence for the freeze proof.
     * @protected
     */
    startPageClock() {
        let me = this;

        if (me.clockTimer !== null) {
            return
        }

        me.tickPageClock();
        me.clockTimer = setInterval(() => {
            me.tickPageClock()
        }, 100)
    }

    /**
     * @summary Stops the 10 Hz main-thread clock timer cleanly when entering Desk mode or destroying.
     * @protected
     */
    stopPageClock() {
        let me = this;

        if (me.clockTimer !== null) {
            clearInterval(me.clockTimer);
            me.clockTimer = null
        }
    }

    /**
     * @summary Pushes current mute flag and live hydrophone RMS levels to `<wave-audio>`.
     * @protected
     */
    syncAudio() {
        let me    = this,
            synth = me.getReference('audio-synth');

        if (!synth || synth.isDestroyed) {
            return
        }

        let probes = me.lastTelemetry?.probes || [],
            probeA = probes[0] || null,
            probeB = probes[1] || null;

        synth.sync({
            enabled : me.audioEnabled,
            freqHz  : me.lastTelemetry?.emitterHz || 38,
            phaseDeg: me.lastTelemetry?.phaseDiffDeg || 0,
            rmsA    : probeA?.rms || 0,
            rmsB    : probeB?.rms || 0
        })
    }

    /**
     * @summary Keeps the Freeze button disabled whenever the simulation is paused or a freeze proof is active.
     * @protected
     */
    syncFreezeButton() {
        let me  = this,
            btn = me.getReference('freeze-btn');

        if (btn && !btn.isDestroyed) {
            btn.disabled = Boolean(me.isFreezing || !me.isPlaying)
        }
    }

    /**
     * @summary Syncs inspector slider visibility and values to the currently selected element.
     * @protected
     */
    syncInspector() {
        let me = this,
            el = me.getSelectedElement();

        me.syncingInspector = true;

        let title     = me.getReference('inspector-title'),
            coords    = me.getReference('inspector-coords'),
            freqField = me.getReference('field-frequency'),
            phaseFld  = me.getReference('field-phase'),
            angleFld  = me.getReference('field-angle'),
            slitFld   = me.getReference('field-slit-gap'),
            lensFld   = me.getReference('field-refractive-index'),
            dampFld   = me.getReference('field-damping');

        if (dampFld) {
            let dampVal = Math.max(1, Math.round(me.damping * 2000));
            dampFld.set({
                labelText: `Tank Damping · ${me.damping.toFixed(4)}`,
                value    : dampVal
            })
        }

        if (!el) {
            me.syncingInspector = false;
            return
        }

        let rotatable = el.kind !== 'emitter' && el.kind !== 'probe';

        if (title)  title.text  = `${el.label} (${el.kind})`;
        if (coords) coords.text = `x: ${Math.round(el.x)} mm · y: ${Math.round(el.y)} mm${rotatable ? ` · ${Math.round(el.angle || 0)}°` : ''}`;

        if (freqField) {
            let freqVal = Math.round((el.frequency || 0.36) * 100);
            freqField.hidden = el.kind !== 'emitter';
            if (el.kind === 'emitter') {
                freqField.set({labelText: `Emitter Frequency · ${freqVal} Hz`, value: freqVal})
            }
        }

        if (phaseFld) {
            let phaseDeg = Math.round(((el.phase || 0) * 180 / Math.PI + 360) % 360);
            phaseFld.hidden = el.kind !== 'emitter';
            if (el.kind === 'emitter') {
                phaseFld.set({labelText: `Phase Offset · ${phaseDeg}°`, value: phaseDeg})
            }
        }

        if (angleFld) {
            let angleDeg = Math.round(el.angle || 0);
            angleFld.hidden = !rotatable;
            if (rotatable) {
                angleFld.set({labelText: `Rotation Angle · ${angleDeg}°`, value: angleDeg})
            }
        }

        if (slitFld) {
            let slitGap = Math.round(el.slitGap || 120);
            slitFld.hidden = el.kind !== 'baffle';
            if (el.kind === 'baffle') {
                slitFld.set({labelText: `Slit Spacing · ${slitGap} mm`, value: slitGap})
            }
        }

        if (lensFld) {
            let nIndex = el.refractiveIndex || 1.75;
            lensFld.hidden = el.kind !== 'lens';
            if (el.kind === 'lens') {
                lensFld.set({labelText: `Refractive Index · n = ${nIndex.toFixed(2)}`, value: Math.round(nIndex * 100)})
            }
        }

        me.syncingInspector = false
    }

    /**
     * @summary Syncs pressed/active styling on the 5 preset toolbar buttons.
     * @protected
     */
    syncPresetButtons() {
        let me = this;

        for (let preset of Presets.getList()) {
            let btn = me.getReference(`preset-${preset.id}`);
            if (btn) {
                let active = preset.id === me.activePresetId;
                btn.pressed = active;
                btn.toggleCls('is-active', active)
            }
        }
    }

    /**
     * @summary Syncs apparatus elements, live probe RMS telemetry, and active selection into `TelemetryGrid`.
     * @protected
     */
    syncTelemetryGrid() {
        let me   = this,
            grid = me.getReference('telemetry-grid');

        if (!grid?.store || grid.isDestroyed) {
            return
        }

        let probeById = {};

        for (let probe of me.lastTelemetry?.probes || []) {
            probeById[probe.id] = probe
        }

        grid.store.syncElements({elements: me.elements, probeById});
        grid.syncSelection(me.selectedId)
    }

    /**
     * @summary Syncs pressed/active styling on the `Wave / Energy / Phase` buttons.
     * @protected
     */
    syncVizButtons() {
        let me = this;

        for (let mode of ['wave', 'energy', 'phase']) {
            let btn = me.getReference(`viz-${mode}`);
            if (btn) {
                btn.pressed = mode === me.vizMode
            }
        }
    }

    /**
     * @summary Emits one 10 Hz DOM clock update and forwards the timestamp to `BenchCanvas` to measure worker-channel continuity.
     * @protected
     */
    tickPageClock() {
        let me    = this,
            clock = me.getReference('page-clock'),
            now   = new Date(),
            time  = `${now.toTimeString().slice(0, 8)}.${Math.floor(now.getMilliseconds() / 100)}`;

        if (clock && !clock.isDestroyed) {
            clock.text = `Main Thread ${time}`
        }

        me.getReference('bench-canvas')?.setClock?.(time)
    }

    /**
     * @summary Patches the selected element immutably and pushes the updated scene to `BenchCanvas` and `TelemetryGrid`.
     * @param {Object} patch
     * @protected
     */
    updateSelectedElement(patch) {
        let me = this;

        me.elements = me.elements.map(el => el.id === me.selectedId ? {...el, ...patch} : el);
        me.syncTelemetryGrid();
        me.syncInspector();
        me.getReference('bench-canvas')?.pushScene({elements: me.elements, selectedId: me.selectedId})
    }
}

export default Neo.setupClass(ViewportController);
