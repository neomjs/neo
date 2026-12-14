import BenchState                from './BenchState.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import DeskCoordinator           from './DeskCoordinator.mjs';
import DeskWindow                from './DeskWindow.mjs';
import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import OpticsWorkspace           from './Workspace.mjs';
import Presets                   from './Presets.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import Viewport                  from '../../../src/container/Viewport.mjs';

const DEFAULT_STATUS_COMPACT = 'Drag prisms & geodesic wells on the bench; switch tabs to edit elements or inspect spectrum.';
const DEFAULT_STATUS_DESKTOP = 'Drag optics or rotate handles · Hover a tab header to pop out a window · Freeze proves 60 fps in Canvas Worker.';

/**
 * @summary Main viewport for Neon Optics.
 *
 * Declares its header, `OpticsWorkspace`, and `DeskWindow` children via `[isDescriptor]` / `[mergeFrom]`,
 * owns the root `BenchState` `Neo.state.Provider` binding live clock, sweep, freeze, preset, compact-perspective,
 * and status readouts declaratively, and keeps detached `?tearout` / `?desk` vessel windows theme-synchronized
 * without duplicating the workspace.
 *
 * @class Neo.examples.worker.neonOptics.Viewport
 * @extends Neo.container.Viewport
 */
class OpticsViewport extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.Viewport'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.Viewport',
        /**
         * Enables continuous smooth Canvas-Worker prism/well oscillation.
         * @member {Boolean} autoSweep_=true
         * @reactive
         */
        autoSweep_: true,
        /**
         * Duration of the intentional main-thread freeze demonstration in milliseconds.
         * @member {Number} blockDuration=3000
         */
        blockDuration: 3000,
        /**
         * @member {String[]} cls=['neon-optics-viewport']
         * @reactive
         */
        cls: ['neon-optics-viewport'],
        /**
         * Switches the header controls and workspace dock perspective onto phone-friendly compact layout (`< 720 px`).
         * @member {Boolean} compactViewport_=false
         * @reactive
         */
        compactViewport_: false,
        /**
         * Initial optical role when booting directly in `'desk'` or `'desk-popup'` mode.
         * @member {String} deskRole='lamp'
         */
        deskRole: 'lamp',
        /**
         * Customization hook for the Across the Desk `DeskWindow` child.
         * @member {Object} deskWindowConfig_
         * @reactive
         */
        deskWindowConfig_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                module   : DeskWindow,
                flex     : 1,
                listeners: {exitDesk: 'up.onExitDesk'}
            }
        },
        /**
         * Most recent completed main-thread freeze measurement, mirrored to `[data-freeze-result]`.
         * @member {Object|null} freezeResult_=null
         * @reactive
         */
        freezeResult_: null,
        /**
         * Customization hook for the top bench header, toolbar controls, preset ribbon, and status bar.
         * @member {Object} headerConfig_
         * @reactive
         */
        headerConfig_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                module: Container,
                bind  : {hidden: 'deskActive'},
                cls   : ['neon-optics-header'],
                flex  : 'none',
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [{
                    module: Container,
                    cls   : ['neon-optics-topbar'],
                    flex  : 'none',
                    layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                    items : [{
                        module: Component,
                        cls   : ['neon-optics-brand'],
                        vdom  :
                        {tag: 'header', cn: [
                            {tag: 'h1', text: 'Neon Optics'},
                            {tag: 'span', cls: ['neon-optics-tagline'], text: 'WebGL2 Caustic Bench · OffscreenCanvas Worker · Multi-Window'}
                        ]}
                    }, {
                        module   : Component,
                        bind     : {text: 'clockText'},
                        cls      : ['neon-optics-clock'],
                        flex     : 'none',
                        reference: 'page-clock'
                    }, {
                        module   : Button,
                        bind     : {text: data => data.compactViewport ? 'Sweep' : (data.autoSweep ? 'Sweep: On' : 'Sweep: Off')},
                        cls      : ['neon-optics-action-btn'],
                        flex     : 'none',
                        handler  : 'up.onSweepToggleClick',
                        iconCls  : 'fa-solid fa-wave-square',
                        reference: 'sweep-button'
                    }, {
                        module: Button,
                        bind  : {
                            disabled: 'freezing',
                            text    : data => data.compactViewport ? 'Freeze (3s)' : 'Freeze Main Thread (3s)'
                        },
                        cls      : ['neon-optics-freeze-btn'],
                        flex     : 'none',
                        handler  : 'up.onFreezeClick',
                        iconCls  : 'fa-solid fa-snowflake',
                        reference: 'freeze-button',
                        ui       : 'primary'
                    }, {
                        module   : Button,
                        bind     : {hidden: 'compactViewport'},
                        cls      : ['neon-optics-desk-launch-btn'],
                        flex     : 'none',
                        handler  : 'up.onAcrossDeskClick',
                        iconCls  : 'fa-solid fa-up-right-from-square',
                        reference: 'desk-button',
                        text     : 'Across the Desk'
                    }, {
                        module   : Button,
                        bind     : {text: data => data.compactViewport ? 'Share' : 'Share URL'},
                        cls      : ['neon-optics-action-btn'],
                        flex     : 'none',
                        handler  : 'up.onShareClick',
                        iconCls  : 'fa-solid fa-link',
                        reference: 'share-button'
                    }, {
                        module  : ThemeSwitcher,
                        flex    : 'none',
                        showText: false
                    }]
                }, {
                    module: Container,
                    cls   : ['neon-optics-preset-row'],
                    flex  : 'none',
                    layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                    items : [...Presets.presets.map(p => ({
                        module  : Button,
                        bind    : {cls: data => ['neon-optics-preset-btn', ...(data.presetId === p.id ? ['neon-optics-preset-active'] : [])]},
                        flex    : 'none',
                        handler : 'up.onPresetClick',
                        presetId: p.id,
                        text    : p.name
                    })), {
                        module   : Component,
                        bind     : {text: data => data.statusMessage || (data.compactViewport ? DEFAULT_STATUS_COMPACT : DEFAULT_STATUS_DESKTOP)},
                        cls      : ['neon-optics-status'],
                        flex     : 1,
                        reference: 'status-line'
                    }]
                }]
            }
        },
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                benchHeader: {[mergeFrom]: 'headerConfig'},
                workspace  : {[mergeFrom]: 'workspaceConfig'},
                deskWindow : {[mergeFrom]: 'deskWindowConfig'}
            }
        },
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * Optional decoded `#bench=...` circuit applied on initial bench startup.
         * @member {Object|null} openingCircuit=null
         */
        openingCircuit: null,
        /**
         * Optional `?owner=` window id passed to desk popup vessels.
         * @member {String|null} ownerParam=null
         */
        ownerParam: null,
        /**
         * Latest encoded `#bench=...` share hash mirrored to `[data-share-hash]`.
         * @member {String|null} shareHash_=null
         * @reactive
         */
        shareHash_: null,
        /**
         * Root `BenchState` provider shared across the header controls and `OpticsWorkspace`.
         * @member {Object} stateProvider
         * @reactive
         */
        stateProvider: {
            module: BenchState
        },
        /**
         * Boot mode resolved from the window URL: `'bench'`, `'desk'`, `'desk-popup'`, or `'tearout'`.
         * @member {String} windowMode='bench'
         */
        windowMode: 'bench',
        /**
         * Customization hook for the `OpticsWorkspace` dock container.
         * @member {Object} workspaceConfig_
         * @reactive
         */
        workspaceConfig_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                module: OpticsWorkspace,
                bind  : {
                    activePerspective: data => data.compactViewport ? 'compact' : 'desktop',
                    hidden           : 'deskActive'
                },
                flex  : 1
            }
        }
    }

    /**
     * Count of 10 Hz clock updates emitted by the App Worker (used to verify worker liveness during main-thread blocks).
     * @member {Number} clockWrites=0
     * @protected
     */
    clockWrites = 0
    /**
     * Deep-cloned copies of resolved declared child item descriptors keyed by `reference` (`benchHeader`, `workspace`, `deskWindow`).
     * @member {Map.<String, Object>|null} resolvedItemConfigs=null
     * @protected
     */
    resolvedItemConfigs = null

    /**
     * @summary Propagates reactive `autoSweep` state into `BenchState` and the bench workspace renderer.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetAutoSweep(value, oldValue) {
        let me   = this,
            next = Boolean(value);

        me.stateProvider?.setData('autoSweep', next);

        if (oldValue !== undefined) {
            me.getReference('workspace')?.setAutoSweep(next)
        }
    }

    /**
     * @summary Switches bound controls and workspace dock tear-out lifecycle when viewport compactness changes.
     * @param {Boolean} value
     * @protected
     */
    afterSetCompactViewport(value) {
        let me      = this,
            compact = Boolean(value),
            ws      = me.getReference('workspace');

        me.stateProvider?.setData('compactViewport', compact);

        if (ws) {
            ws.enableDockTearOutLifecycle = !compact
        }
    }

    /**
     * @summary Mirrors the latest freeze-proof telemetry JSON onto `.neon-optics-status[data-freeze-result]`.
     * @param {Object|null} value
     * @protected
     */
    afterSetFreezeResult(value) {
        this.getReference('status-line')?.changeVdomRootKey('data-freeze-result', value ? JSON.stringify(value) : null)
    }

    /**
     * @summary Mirrors the latest portable circuit hash onto `.neon-optics-status[data-share-hash]`.
     * @param {String|null} value
     * @protected
     */
    afterSetShareHash(value) {
        this.getReference('status-line')?.changeVdomRootKey('data-share-hash', value || null)
    }

    /**
     * @summary Follows the owning window's reactive theme on `?tearout` and `?desk` vessel windows.
     * @param {Object} dimensions Window metadata from `Neo.Main.getWindowData`
     * @protected
     */
    followOwnerTheme(dimensions) {
        let me            = this,
            route         = dimensions?.nativeRoute,
            ownerWindowId = me.ownerParam || route?.ownerWindowId || (me.windowMode === 'desk-popup' ? DeskCoordinator.ownerWindowId : null),
            owner         = ownerWindowId && Neo.apps[ownerWindowId]?.mainView;

        if (owner instanceof OpticsViewport) {
            me.theme = owner.getTheme();
            me.observeConfig(owner, 'theme', theme => {
                if (theme && !me.isDestroyed) {
                    me.theme = theme
                }
            })
        }
    }

    /**
     * @summary Returns a fresh deep clone of a resolved declared child descriptor (`benchHeader`, `workspace`, or `deskWindow`).
     * @param {String} reference
     * @param {Object} [overrides={}]
     * @returns {Object}
     * @protected
     */
    getResolvedItemConfig(reference, overrides={}) {
        let me       = this,
            resolved = me.resolvedItemConfigs?.get(reference),
            fallback = reference === 'benchHeader' ? me.headerConfig
                : reference === 'workspace'        ? me.workspaceConfig
                : reference === 'deskWindow'       ? me.deskWindowConfig
                : null,
            base     = Neo.clone(resolved || fallback || {}, true, true);

        return {
            ...base,
            ...overrides,
            reference
        }
    }

    /**
     * @summary Switches this window into "Across the Desk" (`Catch the Light`) Lamp mode and spawns Prism + Receiver popups.
     */
    async onAcrossDeskClick() {
        let me           = this,
            workspace    = me.getReference('workspace'),
            theme        = me.getTheme() || 'neo-theme-neo-dark',
            deskWin      = me.getReference('deskWindow'),
            sessionToken = DeskCoordinator.beginSession(me.windowId),
            isCurrent    = () => !me.isDestroyed && !deskWin?.isDestroyed && DeskCoordinator.isSessionActive(me.windowId, sessionToken),
            missing, prism, rec, winData;

        workspace?.getOpticsPane('bench')?.pause();
        me.stateProvider?.setData('deskActive', true);
        me.addCls('neon-optics-desk-mode');

        if (!deskWin) {
            deskWin = me.add(me.getResolvedItemConfig('deskWindow', {deskRole: 'lamp'}))
        } else {
            deskWin.hidden = false
        }

        winData = await Neo.Main.getWindowData({windowId: me.windowId}).catch(() => null);

        if (!isCurrent()) {
            return
        }

        [prism, rec] = await Promise.all([
            DeskCoordinator.openDeskWindow({ownerWindowId: me.windowId, role: 'prism',    sessionToken, slotIndex: 1, theme, winData}),
            DeskCoordinator.openDeskWindow({ownerWindowId: me.windowId, role: 'receiver', sessionToken, slotIndex: 2, theme, winData})
        ]);

        if (!isCurrent()) {
            return
        }

        deskWin.spawnedCount = (prism.opened ? 1 : 0) + (rec.opened ? 1 : 0);

        if (!prism.opened || !rec.opened) {
            missing = !prism.opened ? 'Prism & Receiver' : 'Receiver';
            deskWin.stateProvider?.setData(
                'launchHint',
                `Browser blocked automatic popup for ${missing} — click + Prism / + Receiver above to open.`
            )
        }
    }

    /**
     * @summary Preserves resolved child descriptors for lazy transitions, selects the boot mode's children, and wires clock or theme sync.
     */
    async onConstructed() {
        let me   = this,
            mode = me.windowMode;

        me.parseItemConfigs(me.items);
        me.resolvedItemConfigs = new Map();

        for (let item of me.items || []) {
            if (item?.reference) {
                me.resolvedItemConfigs.set(item.reference, Neo.clone(item, true, true))
            }
        }

        if (mode === 'tearout') {
            me.items = []
        } else if (mode === 'desk' || mode === 'desk-popup') {
            me.items = me.items
                .filter(item => item.reference === 'deskWindow')
                .map(item => ({...item, deskRole: me.deskRole}))
        } else {
            me.items = me.items.filter(item => item.reference !== 'deskWindow')
        }

        super.onConstructed();

        if (mode === 'tearout' || mode === 'desk-popup') {
            me.addCls(mode === 'tearout' ? 'neon-optics-tearout-vessel' : 'neon-optics-desk-vessel');
            let dimensions = await Neo.Main.getWindowData({windowId: me.windowId}).catch(() => null);

            if (!me.isDestroyed) {
                me.followOwnerTheme(dimensions)
            }

            return
        }

        if (mode === 'desk') {
            if (me.deskRole === 'lamp') {
                DeskCoordinator.beginSession(me.windowId)
            }

            me.addCls('neon-optics-desk-mode');
            me.stateProvider?.setData('deskActive', true)
        } else {
            if (me.openingCircuit) {
                me.getReference('workspace')?.applyCircuit(me.openingCircuit, false)
            }

            me.runPageClock()
        }

        let dimensions = await Neo.Main.getWindowData({windowId: me.windowId}).catch(() => null);

        if (!me.isDestroyed && dimensions) {
            me.compactViewport = dimensions.innerWidth < 720
        }
    }

    /**
     * @summary Ends the active desk session and returns to the preserved single-bench workspace, lazily mounting resolved bench items if needed.
     */
    onExitDesk() {
        let me        = this,
            deskWin   = me.getReference('deskWindow'),
            workspace = me.getReference('workspace');

        DeskCoordinator.endSession(me.windowId);
        deskWin && me.remove(deskWin, true);
        me.removeCls('neon-optics-desk-mode');
        me.stateProvider?.setData('deskActive', false);

        if (workspace) {
            workspace.getOpticsPane('bench')?.resume()
        } else {
            let benchItems = [];

            for (let [ref, cfg] of me.resolvedItemConfigs?.entries() || []) {
                if (ref !== 'deskWindow') {
                    benchItems.push(Neo.clone(cfg, true, true))
                }
            }

            if (!benchItems.length) {
                benchItems.push(
                    me.getResolvedItemConfig('benchHeader'),
                    me.getResolvedItemConfig('workspace')
                )
            }

            me.add(benchItems);

            let mountedWorkspace = me.getReference('workspace');

            if (mountedWorkspace) {
                mountedWorkspace.enableDockTearOutLifecycle = !me.compactViewport
            }

            me.runPageClock()
        }
    }

    /**
     * @summary Blocks only the page main thread while the Canvas Worker keeps animating glowing caustics at 60 fps.
     */
    async onFreezeClick() {
        let me        = this,
            workspace = me.getReference('workspace'),
            bench     = workspace?.getOpticsPane('bench'),
            provider  = me.stateProvider,
            duration  = me.blockDuration,
            updates   = Neo.manager.VDomUpdate,
            threshold = updates.watchdogThreshold,
            after, blocked, clockGap, clockWrites, frames, writesBefore;

        if (!bench) {
            return
        }

        updates.watchdogThreshold = Math.max(threshold, duration * 2);

        try {
            provider?.setData({
                freezing     : true,
                statusMessage: `Freezing main thread for ${(duration / 1000).toFixed(1)} s — watch the WebGL2 caustics keep sweeping while the page clock halts…`
            });

            await me.timeout(80);

            writesBefore = me.clockWrites;
            await bench.announceBlock(duration);

            ({duration: blocked} = await Neo.main.addon.MainThreadBlocker.block({duration, windowId: me.windowId}));
            clockWrites          = me.clockWrites - writesBefore;
            after                = await bench.getStats();
            frames               = after.blockFrames;
            clockGap             = after.clockGap;

            me.freezeResult = {
                blockedMs: Math.round(blocked),
                clockGap,
                clockWrites,
                fps      : after.fps,
                frames
            };

            provider?.setData({
                freezing     : false,
                statusMessage: `Main thread frozen for ${(blocked / 1000).toFixed(1)} s — WebGL2 Canvas Worker painted ${frames} live caustic frames uninterrupted (${after.fps} fps, worker clock max gap ${clockGap} ms).`
            })
        } finally {
            updates.watchdogThreshold = threshold;
            !me.isDestroyed && provider?.setData('freezing', false)
        }
    }

    /**
     * @summary Loads the chosen preset circuit (active button styling updates declaratively via `BenchState#presetId`).
     * @param {Object} data Click payload
     */
    onPresetClick(data) {
        this.getReference('workspace')?.loadPreset(data.component.presetId)
    }

    /**
     * @summary Encodes the active optical circuit into `#bench=...` and mirrors it reactively via `shareHash` and `BenchState`.
     */
    onShareClick() {
        let me        = this,
            workspace = me.getReference('workspace'),
            hash;

        if (!workspace) {
            return
        }

        hash         = workspace.syncUrlHash();
        me.shareHash = hash;
        me.stateProvider?.setData(
            'statusMessage',
            `Portable URL updated (${hash.length} chars in address bar) — reload or paste into another browser to reopen this exact circuit.`
        )
    }

    /**
     * @summary Toggles continuous smooth Canvas-Worker prism/well oscillation via the reactive `autoSweep` config.
     */
    onSweepToggleClick() {
        this.autoSweep = !this.autoSweep
    }

    /**
     * @summary Publishes the DOM page clock 10× per second through `BenchState#clockText` so visitors see it freeze during `onFreezeClick`.
     * @returns {Promise<void>}
     * @protected
     */
    async runPageClock() {
        let me = this,
            now, time;

        try {
            for (;;) {
                now  = new Date();
                time = `${now.toTimeString().slice(0, 8)}.${Math.floor(now.getMilliseconds() / 100)}`;

                me.stateProvider?.setData('clockText', `${me.compactViewport ? 'Main' : 'Main Thread'} ${time}`);
                me.getReference('workspace')?.getOpticsPane('bench')?.setClock(time);
                me.clockWrites++;

                await me.timeout(100)
            }
        } catch (error) {
            if (error !== Neo.isDestroyed) {
                throw error
            }
        }
    }
}

export default Neo.setupClass(OpticsViewport);
