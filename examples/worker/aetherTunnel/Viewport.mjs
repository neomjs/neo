import Button                                from '../../../src/button/Base.mjs';
import Component                             from '../../../src/component/Base.mjs';
import Container                             from '../../../src/container/Base.mjs';
import DeskCoordinator                       from './DeskCoordinator.mjs';
import DeskWindow                            from './DeskWindow.mjs';
import HashHistory                           from '../../../src/util/HashHistory.mjs';
import Label                                 from '../../../src/component/Label.mjs';
import PolarCanvas                           from './PolarCanvas.mjs';
import SliderField                           from '../../../src/form/field/Slider.mjs';
import TelemetryGrid                         from './TelemetryGrid.mjs';
import ThemeSwitcher                         from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar                               from '../../../src/toolbar/Base.mjs';
import TunnelCanvas                          from './TunnelCanvas.mjs';
import Viewport                              from '../../../src/container/Viewport.mjs';
import ViewportController                    from './ViewportController.mjs';
import {DEFAULT_SETTINGS}                    from './settings.mjs';
import {PRESETS, PRESET_LIST, matchPresetId} from './presets.mjs';
import {decodeTunnelHash, encodeTunnelHash}  from './urlCodec.mjs';

/**
 * @summary Wind Tunnel Studio viewport for Aether Tunnel.
 *
 * Keeps every control, live aerodynamic readout, Lift/Drag polar plot, and sortable run
 * comparison grid reactive in the App Worker while the Navier Stokes solver and both
 * OffscreenCanvas renderers execute inside `Neo.worker.Canvas`.
 *
 * @class Neo.examples.worker.aetherTunnel.Viewport
 * @extends Neo.container.Viewport
 */
class TunnelViewport extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.Viewport'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.Viewport',
        /**
         * @member {String[]} cls=['aether-tunnel-viewport']
         * @reactive
         */
        cls: ['aether-tunnel-viewport'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * @member {Object[]} items
         */
        items: [{
            module   : Container,
            cls      : ['aether-header'],
            flex     : 'none',
            layout   : {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            reference: 'header',
            items    : [{
                module: Component,
                cls   : ['aether-brand'],
                flex  : 1,
                vdom  :
                {tag: 'header', cn: [
                    {tag: 'h1', text: 'Aether Tunnel'},
                    {tag: 'span', cls: ['aether-tagline'], text: 'WebGL2 Navier-Stokes'}
                ]}
            }, {
                module   : Component,
                cls      : ['aether-aero-pill'],
                flex     : 'none',
                reference: 'aero-readout',
                text     : 'Cl — · Cd — · L/D —'
            }, {
                module   : Component,
                cls      : ['aether-stats'],
                flex     : 'none',
                reference: 'stats',
                text     : 'Solver starting'
            }, {
                module   : Button,
                cls      : ['aether-action', 'aether-action-primary'],
                disabled : true,
                flex     : 'none',
                handler  : 'up.onRecordRunClick',
                reference: 'record-button',
                text     : 'Record Run'
            }, {
                module   : Button,
                cls      : ['aether-action'],
                flex     : 'none',
                handler  : 'up.onAcrossDeskClick',
                reference: 'across-desk-button',
                text     : 'Across the Desk'
            }, {
                module   : Button,
                cls      : ['aether-action'],
                flex     : 'none',
                handler  : 'up.onShareClick',
                reference: 'share-button',
                text     : 'Copy Share Link'
            }, {
                module   : Button,
                cls      : ['aether-action'],
                flex     : 'none',
                handler  : 'up.onPlayPauseClick',
                reference: 'play-button',
                text     : 'Pause'
            }, {
                module   : Button,
                cls      : ['aether-action'],
                flex     : 'none',
                handler  : 'up.onResetClick',
                reference: 'reset-button',
                text     : 'Reset Flow'
            }, {
                module  : ThemeSwitcher,
                flex    : 'none',
                showText: false
            }]
        }, {
            module   : Container,
            cls      : ['aether-main'],
            flex     : 1,
            layout   : {ntype: 'hbox', align: 'stretch', wrap: 'wrap'},
            reference: 'main',
            items    : [{
                module   : Container,
                cls      : ['aether-stage-column'],
                flex     : 1,
                layout   : {ntype: 'vbox', align: 'stretch'},
                reference: 'stage-column',
                items    : [{
                    module   : TunnelCanvas,
                    cls      : ['aether-stage', 'aether-tunnel-canvas'],
                    flex     : 1,
                    reference: 'tunnel'
                }, {
                    module   : Toolbar,
                    cls      : ['aether-runtime-bar'],
                    flex     : 'none',
                    layout   : {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                    reference: 'runtime-bar',
                    items    : [{
                        module   : Label,
                        cls      : ['aether-page-clock'],
                        flex     : 'none',
                        reference: 'page-clock',
                        text     : 'Main Thread --:--:--.-'
                    }, {
                        module   : Label,
                        cls      : ['aether-worker-badge'],
                        flex     : 1,
                        reference: 'worker-badge',
                        text     : 'Canvas Worker · Starting Navier-Stokes…'
                    }, {
                        module   : Button,
                        cls      : ['aether-action', 'aether-freeze-btn'],
                        flex     : 'none',
                        handler  : 'onFreezeClick',
                        iconCls  : 'fa fa-snowflake',
                        reference: 'freeze-btn',
                        text     : 'Freeze Main Thread (3s)'
                    }]
                }, {
                    module   : Container,
                    cls      : ['aether-workbench'],
                    flex     : 'none',
                    layout   : {ntype: 'hbox', align: 'stretch', wrap: 'wrap'},
                    reference: 'workbench',
                    items    : [{
                        module   : PolarCanvas,
                        cls      : ['aether-polar-pane', 'aether-polar-canvas'],
                        flex     : 1,
                        reference: 'polar'
                    }, {
                        module   : TelemetryGrid,
                        cls      : ['aether-grid-pane', 'aether-telemetry-grid'],
                        flex     : 1.15,
                        listeners: {runSelect: 'up.onRunSelect'},
                        reference: 'telemetry-grid'
                    }]
                }]
            }, {
                module   : Container,
                cls      : ['aether-panel'],
                flex     : 'none',
                layout   : {ntype: 'vbox', align: 'stretch'},
                reference: 'panel',
                items    : [{
                    module: Component,
                    cls   : ['aether-panel-title'],
                    flex  : 'none',
                    text  : 'Presets'
                }, {
                    module   : Container,
                    cls      : ['aether-button-row', 'aether-preset-row'],
                    flex     : 'none',
                    layout   : {ntype: 'hbox', wrap: 'wrap'},
                    reference: 'preset-row',
                    items    : PRESET_LIST.map((preset, idx) => ({
                        module   : Button,
                        cls      : idx === 0 ? ['aether-choice', 'aether-choice-active'] : ['aether-choice'],
                        handler  : 'up.onPresetClick',
                        presetId : preset.id,
                        reference: `preset-${preset.id}`,
                        text     : preset.label
                    }))
                }, {
                    module: Component,
                    cls   : ['aether-panel-title'],
                    flex  : 'none',
                    text  : 'Obstacle'
                }, {
                    module   : Container,
                    cls      : ['aether-button-row'],
                    flex     : 'none',
                    layout   : {ntype: 'hbox', wrap: 'wrap'},
                    reference: 'obstacle-row',
                    items    : [{
                        module   : Button,
                        cls      : ['aether-choice', 'aether-choice-active'],
                        handler  : 'up.onObstacleClick',
                        obstacle : 'airfoil',
                        reference: 'obstacle-airfoil',
                        text     : 'Airfoil'
                    }, {
                        module   : Button,
                        cls      : ['aether-choice'],
                        handler  : 'up.onObstacleClick',
                        obstacle : 'cylinder',
                        reference: 'obstacle-cylinder',
                        text     : 'Cylinder'
                    }, {
                        module   : Button,
                        cls      : ['aether-choice'],
                        handler  : 'up.onObstacleClick',
                        obstacle : 'venturi',
                        reference: 'obstacle-venturi',
                        text     : 'Venturi'
                    }]
                }, {
                    module   : Container,
                    cls      : ['aether-button-row'],
                    flex     : 'none',
                    layout   : {ntype: 'hbox', wrap: 'wrap'},
                    reference: 'profile-row',
                    items    : [{
                        module   : Button,
                        cls      : ['aether-choice', 'aether-choice-active'],
                        handler  : 'up.onProfileClick',
                        profile  : '2412',
                        reference: 'profile-2412',
                        text     : 'NACA 2412'
                    }, {
                        module   : Button,
                        cls      : ['aether-choice'],
                        handler  : 'up.onProfileClick',
                        profile  : '0012',
                        reference: 'profile-0012',
                        text     : 'NACA 0012'
                    }]
                }, {
                    module       : SliderField,
                    cls          : ['aether-slider'],
                    flex         : 'none',
                    labelPosition: 'top',
                    labelText    : `Angle of Attack: ${DEFAULT_SETTINGS.angle}°`,
                    listeners    : {change: 'up.onAngleChange'},
                    maxValue     : 28,
                    minValue     : -15,
                    reference    : 'angle-slider',
                    step         : 1,
                    value        : DEFAULT_SETTINGS.angle
                }, {
                    module       : SliderField,
                    cls          : ['aether-slider'],
                    flex         : 'none',
                    labelPosition: 'top',
                    labelText    : `Wind Speed: ${Math.round(DEFAULT_SETTINGS.wind * 100)}%`,
                    listeners    : {change: 'up.onWindChange'},
                    maxValue     : 250,
                    minValue     : 20,
                    reference    : 'wind-slider',
                    step         : 5,
                    value        : DEFAULT_SETTINGS.wind * 100
                }, {
                    module       : SliderField,
                    cls          : ['aether-slider'],
                    flex         : 'none',
                    labelPosition: 'top',
                    labelText    : `Viscosity: ${Math.round(DEFAULT_SETTINGS.viscosity * 100)}%`,
                    listeners    : {change: 'up.onViscosityChange'},
                    maxValue     : 100,
                    minValue     : 0,
                    reference    : 'viscosity-slider',
                    step         : 1,
                    value        : DEFAULT_SETTINGS.viscosity * 100
                }, {
                    module       : SliderField,
                    cls          : ['aether-slider'],
                    flex         : 'none',
                    labelPosition: 'top',
                    labelText    : `Vorticity Confinement: ${DEFAULT_SETTINGS.vorticity}`,
                    listeners    : {change: 'up.onVorticityChange'},
                    maxValue     : 40,
                    minValue     : 0,
                    reference    : 'vorticity-slider',
                    step         : 1,
                    value        : DEFAULT_SETTINGS.vorticity
                }, {
                    module: Component,
                    cls   : ['aether-panel-title'],
                    flex  : 'none',
                    text  : 'Visualization'
                }, {
                    module   : Container,
                    cls      : ['aether-button-row'],
                    flex     : 'none',
                    layout   : {ntype: 'hbox', wrap: 'wrap'},
                    reference: 'mode-row',
                    items    : [{
                        module   : Button,
                        cls      : ['aether-choice', 'aether-choice-active'],
                        handler  : 'up.onModeClick',
                        mode     : 'smoke',
                        reference: 'mode-smoke',
                        text     : 'Smoke Streamlines'
                    }, {
                        module   : Button,
                        cls      : ['aether-choice'],
                        handler  : 'up.onModeClick',
                        mode     : 'vorticity',
                        reference: 'mode-vorticity',
                        text     : 'Vorticity Curl'
                    }, {
                        module   : Button,
                        cls      : ['aether-choice'],
                        handler  : 'up.onModeClick',
                        mode     : 'velocity',
                        reference: 'mode-velocity',
                        text     : 'Velocity Magnitude'
                    }, {
                        module   : Button,
                        cls      : ['aether-choice'],
                        handler  : 'up.onModeClick',
                        mode     : 'pressure',
                        reference: 'mode-pressure',
                        text     : 'Pressure Field'
                    }]
                }, {
                    module   : Component,
                    cls      : ['aether-hint'],
                    flex     : 'none',
                    reference: 'hint',
                    role     : 'status',
                    text     : 'Sweep Angle of Attack to trace the Lift/Drag polar curve, click Record Run to log snapshots into the sortable comparison grid, or press Freeze Main Thread (3s) to prove off-main-thread execution.',
                    vdom     : {'aria-live': 'polite'}
                }, {
                    module   : Component,
                    cls      : ['aether-share-fallback'],
                    flex     : 'none',
                    hidden   : true,
                    reference: 'share-fallback',
                    vdom     : {
                        cn: [{
                            cls : ['aether-share-fallback-label'],
                            text: 'Clipboard blocked — copy share link:'
                        }, {
                            tag         : 'input',
                            'aria-label': 'Shareable tunnel link',
                            cls         : ['aether-share-fallback-url'],
                            readOnly    : true,
                            value       : ''
                        }]
                    }
                }]
            }]
        }],
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'}
    }

    /**
     * @member {Boolean} deskMode=false
     * @protected
     */
    deskMode = false
    /**
     * @member {Neo.examples.worker.aetherTunnel.DeskWindow|null} deskWindow=null
     * @protected
     */
    deskWindow = null
    /**
     * @member {Boolean} isPopupDesk=false
     * @protected
     */
    isPopupDesk = false
    /**
     * @member {Object|null} latestTelemetry=null
     * @protected
     */
    latestTelemetry = null
    /**
     * @member {Function|null} ownerThemeCleanup=null
     * @protected
     */
    ownerThemeCleanup = null
    /**
     * @member {Promise|null} pendingSync=null
     * @protected
     */
    pendingSync = null
    /**
     * @member {Object} settings
     * @protected
     */
    settings = {...DEFAULT_SETTINGS}
    /**
     * @member {Number} settingsRevision=0
     * @protected
     */
    settingsRevision = 0
    /**
     * @member {Number} shareNoticeToken=0
     * @protected
     */
    shareNoticeToken = 0
    /**
     * @member {Boolean} syncingControls=false
     * @protected
     */
    syncingControls = false

    /**
     * @summary Propagates viewport theme changes into the shared Across-the-Desk CFD renderer.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);

        if (value) {
            DeskCoordinator.setTheme(value)
        }
    }

    /**
     * @summary Applies a full configuration snapshot, syncing every control and pushing to the solver.
     * @param {Object} nextSettings Complete or partial settings snapshot
     * @param {Boolean} [resetFlow=false] True to reset the fluid field after applying
     * @protected
     */
    async applyFullSettings(nextSettings, resetFlow=false) {
        let me       = this,
            tunnel   = me.getReference('tunnel'),
            revision = ++me.settingsRevision;

        Object.assign(me.settings, nextSettings);
        me.latestTelemetry = null;
        me.syncControls();
        me.getController()?.syncFreezeButton();
        me.updateRecordButton();
        me.updateAeroReadout(null);

        if (tunnel) {
            let syncTask = (async () => {
                await tunnel.pushSettings({...me.settings, settingsRevision: revision});

                if (resetFlow && !me.isDestroyed && me.settingsRevision === revision) {
                    await tunnel.resetFlow(revision)
                }

                if (!me.isDestroyed && me.settingsRevision === revision) {
                    await me.refreshTelemetry(revision)
                }
            })();

            me.pendingSync = syncTask;

            try {
                await syncTask
            } finally {
                if (me.pendingSync === syncTask) {
                    me.pendingSync = null
                }
            }
        }

        if (!me.isDestroyed && me.settingsRevision === revision) {
            me.syncRouteHash()
        }
    }

    /**
     * @summary Applies a settings patch locally and forwards it to the renderer.
     * @param {Object} patch Settings patch
     * @protected
     */
    async applySettings(patch) {
        let me       = this,
            tunnel   = me.getReference('tunnel'),
            revision = ++me.settingsRevision;

        Object.assign(me.settings, patch);
        me.latestTelemetry = null;
        me.syncPresetHighlight();
        me.updateRecordButton();
        me.updateAeroReadout(null);

        if (tunnel) {
            let syncTask = (async () => {
                await tunnel.pushSettings({...patch, settingsRevision: revision});

                if (!me.isDestroyed && me.settingsRevision === revision) {
                    await me.refreshTelemetry(revision)
                }
            })();

            me.pendingSync = syncTask;

            try {
                await syncTask
            } finally {
                if (me.pendingSync === syncTask) {
                    me.pendingSync = null
                }
            }
        }
    }

    /**
     * @summary Formats a descriptive comparison-grid label from an atomic observation's settings.
     * @param {Object} obsSettings Settings captured with the observation
     * @returns {String}
     * @protected
     */
    buildRunLabel(obsSettings) {
        let presetId = matchPresetId(obsSettings);

        if (presetId) {
            return PRESETS[presetId].label
        }

        if (obsSettings.obstacle === 'airfoil') {
            return `NACA ${obsSettings.profile} ${obsSettings.angle}°`
        }

        if (obsSettings.obstacle === 'cylinder') {
            return `Cylinder ${Math.round(obsSettings.wind * 100)}%`
        }

        return `Venturi ${Math.round(obsSettings.wind * 100)}%`
    }

    /**
     * @summary Checks the window URL for `?desk=` or `?mode=desk` parameters and routes into Across-the-Desk mode when requested.
     * @returns {Promise<Boolean>}
     * @protected
     */
    async checkDeskBoot() {
        let me     = this,
            params = me.getSyncUrlSearchParams();

        if (!params && typeof Neo.Main?.getByPath === 'function' && me.windowId) {
            try {
                let rawUrl = await Neo.Main.getByPath({path: 'document.URL', windowId: me.windowId});

                if (typeof rawUrl === 'string' && rawUrl && !me.isDestroyed) {
                    params = new URL(rawUrl).searchParams
                }
            } catch { /* test / non-Main environment */ }
        }

        if (!params || me.isDestroyed) {
            return false
        }

        let deskRole = params.get('desk'),
            deskMode = params.get('mode'),
            ownerId  = params.get('owner');

        if (deskRole) {
            me.mountPopupDeskWindow({ownerWindowId: ownerId, role: deskRole});
            return true
        }

        if (deskMode === 'desk') {
            me.enterDeskMode({spawnPopups: false});
            return true
        }

        return false
    }

    /**
     * @summary Unsubscribes the hash-route and owner-theme listeners before tearing down the viewport.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        if (me.ownerThemeCleanup) {
            me.ownerThemeCleanup();
            me.ownerThemeCleanup = null
        }

        HashHistory.un('change', me.onHashHistoryChange, me);
        super.destroy(...args)
    }

    /**
     * @summary Switches this primary studio viewport into Across-the-Desk multi-window wake mode.
     * @param {Object}  [data={}]
     * @param {Boolean} [data.spawnPopups=true]
     */
    enterDeskMode({spawnPopups=true}={}) {
        let me     = this,
            header = me.getReference('header'),
            main   = me.getReference('main'),
            tunnel = me.getReference('tunnel'),
            grid   = me.getReference('telemetry-grid');

        if (me.isDestroyed || me.deskMode) {
            return
        }

        me.deskMode = true;
        me.getController()?.stopPageClock();
        tunnel?.pause?.();

        if (header) header.hidden = true;
        if (main)   main.hidden   = true;

        me.addCls('aether-desk-mode');
        DeskCoordinator.setOwnerViewport(me);
        DeskCoordinator.setTheme(me.theme);

        let existingRuns = (grid?.store?.items || []).map(rec => ({
            angle    : rec.angle,
            cd       : rec.cd,
            cl       : rec.cl,
            label    : rec.label,
            ldRatio  : rec.ldRatio,
            mode     : rec.mode,
            obstacle : rec.obstacle,
            profile  : rec.profile,
            reynolds : rec.reynolds,
            stall    : rec.stall,
            strouhal : rec.strouhal,
            viscosity: rec.viscosity,
            vorticity: rec.vorticity,
            wind     : rec.wind
        }));

        DeskCoordinator.syncFromBench(me.settings, existingRuns);

        me.deskWindow = me.add({
            module   : DeskWindow,
            deskRole : 'intake',
            flex     : 1,
            isPrimary: true,
            listeners: {exitDesk: 'up.onExitDeskMode'},
            reference: 'desk-window'
        });

        if (spawnPopups) {
            let theme = me.theme || 'neo-theme-neo-dark';

            DeskCoordinator.openDeskWindow({openerWindowId: me.windowId, role: 'wake',      theme});
            DeskCoordinator.openDeskWindow({openerWindowId: me.windowId, role: 'telemetry', theme})
        }
    }

    /**
     * @summary Resolves the active window's initial URL hash string from `HashHistory` or `Neo.config`.
     * @returns {String}
     * @protected
     */
    getInitialUrlHash() {
        let {windowId} = this,
            raw;

        if (windowId !== undefined && Object.hasOwn(HashHistory.stacks, windowId)) {
            raw = HashHistory.stacks[windowId][0]?.hashString
        }

        if (raw === undefined && windowId !== undefined) {
            raw = Neo.windowConfigs?.[windowId]?.hash?.hashString
        }

        if (raw === undefined) {
            let configHash = Neo.config.hash;

            raw = typeof configHash === 'string' ? configHash : configHash?.hashString
        }

        return typeof raw === 'string' ? raw : ''
    }

    /**
     * @summary Reads URL query parameters synchronously from `Neo.windowConfigs` or `Neo.config` when available.
     * @returns {URLSearchParams|null}
     * @protected
     */
    getSyncUrlSearchParams() {
        let winCfg = this.windowId !== undefined ? Neo.windowConfigs?.[this.windowId] : null,
            rawUrl = winCfg?.url || Neo.config?.url;

        if (!rawUrl) {
            return null
        }

        if (typeof rawUrl === 'string') {
            try {
                return new URL(rawUrl).searchParams
            } catch {
                return null
            }
        }

        if (typeof rawUrl.search === 'string') {
            return new URLSearchParams(rawUrl.search)
        }

        return null
    }

    /**
     * @summary Marks one choice button active inside its row.
     * @param {String} rowReference Row container reference
     * @param {Object|null} activeButton Button to activate
     * @protected
     */
    markActive(rowReference, activeButton) {
        let row = this.getReference(rowReference);

        (row?.items || []).forEach(item => item.toggleCls('aether-choice-active', item === activeButton))
    }

    /**
     * @summary Mounts a spawned OS popup window directly into Across-the-Desk mode and mirrors owner theme changes.
     * @param {Object} data
     * @param {String|null} [data.ownerWindowId=null]
     * @param {String}      [data.role='wake']
     * @protected
     */
    mountPopupDeskWindow({ownerWindowId=null, role='wake'}) {
        let me     = this,
            header = me.getReference('header'),
            main   = me.getReference('main');

        if (me.isDestroyed || me.deskMode) {
            return
        }

        me.deskMode    = true;
        me.isPopupDesk = true;

        if (header) {
            me.remove(header, true)
        }

        if (main) {
            me.remove(main, true)
        }

        me.addCls('aether-desk-mode');

        let ownerView = DeskCoordinator.getOwnerViewport(ownerWindowId);

        if (ownerView && !ownerView.isDestroyed) {
            if (ownerView.theme) {
                me.theme = ownerView.theme
            }

            me.ownerThemeCleanup = me.observeConfig(ownerView, 'theme', nextTheme => {
                if (nextTheme && !me.isDestroyed) {
                    me.theme = nextTheme
                }
            })
        }

        DeskCoordinator.setTheme(me.theme);

        me.deskWindow = me.add({
            module   : DeskWindow,
            deskRole : role,
            flex     : 1,
            isPrimary: false,
            reference: 'desk-window'
        })
    }

    /**
     * @summary Launches Across-the-Desk multi-window mode with `Wake Chamber` and detached `Telemetry` OS popups.
     */
    onAcrossDeskClick() {
        this.enterDeskMode({spawnPopups: true})
    }

    /**
     * @summary Handles angle of attack slider changes.
     * @param {Object} data Change payload
     */
    onAngleChange(data) {
        let me = this;

        me.getReference('angle-slider').labelText = `Angle of Attack: ${data.value}°`;

        if (!me.syncingControls) {
            me.applySettings({angle: data.value})
        }
    }

    /**
     * @summary Restores any `#aether=...` share link or `?desk=` popup route once child controls exist and starts telemetry polling.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me         = this,
            syncParams = me.getSyncUrlSearchParams(),
            deskRole   = syncParams?.get('desk');

        if (deskRole) {
            me.mountPopupDeskWindow({ownerWindowId: syncParams.get('owner'), role: deskRole});
            return
        }

        let initial = decodeTunnelHash(me.getInitialUrlHash());

        if (initial) {
            Object.assign(me.settings, initial);
            me.syncControls()
        }

        HashHistory.on('change', me.onHashHistoryChange, me);
        me.settingsRevision++;
        me.getReference('tunnel')?.pushSettings({...me.settings, settingsRevision: me.settingsRevision});
        me.checkDeskBoot();
        me.pollTelemetry()
    }

    /**
     * @summary Returns from Across-the-Desk mode back to the single-window Aether Tunnel studio bench.
     */
    onExitDeskMode() {
        let me     = this,
            header = me.getReference('header'),
            main   = me.getReference('main'),
            tunnel = me.getReference('tunnel');

        if (me.isDestroyed || !me.deskMode) {
            return
        }

        me.deskMode = false;
        DeskCoordinator.closeAllPopups(me.windowId);

        if (me.deskWindow && !me.deskWindow.isDestroyed) {
            me.remove(me.deskWindow, true)
        }

        me.deskWindow = null;
        me.removeCls('aether-desk-mode');

        if (header) header.hidden = false;
        if (main)   main.hidden   = false;

        Object.assign(me.settings, DeskCoordinator.settings);
        me.syncControls();
        me.getController()?.syncFreezeButton();
        me.getController()?.startPageClock();
        me.settingsRevision++;
        tunnel?.resume?.();
        tunnel?.pushSettings({...me.settings, settingsRevision: me.settingsRevision})
    }

    /**
     * @summary Applies an external `#aether=...` URL hash change onto the live tunnel studio.
     * @param {Object} data HashHistory change payload
     * @protected
     */
    onHashHistoryChange(data) {
        let me = this;

        if (me.isDestroyed || (data?.windowId !== undefined && me.windowId !== undefined && data.windowId !== me.windowId)) {
            return
        }

        let decoded = decodeTunnelHash(data?.hashString || '');

        if (!decoded) {
            return
        }

        if (encodeTunnelHash(decoded) === encodeTunnelHash(me.settings)) {
            return
        }

        me.applyFullSettings(decoded, false)
    }

    /**
     * @summary Handles visualization mode selection.
     * @param {Object} data Click payload
     */
    onModeClick(data) {
        let me = this;

        me.markActive('mode-row', data.component);
        me.applySettings({mode: data.component.mode})
    }

    /**
     * @summary Handles obstacle shape selection.
     * @param {Object} data Click payload
     */
    onObstacleClick(data) {
        let me = this;

        me.markActive('obstacle-row', data.component);
        me.applySettings({obstacle: data.component.obstacle})
    }

    /**
     * @summary Toggles play and pause.
     */
    onPlayPauseClick() {
        let me      = this,
            playing = !me.settings.playing;

        me.getReference('play-button').text = playing ? 'Pause' : 'Play';
        me.applySettings({playing});
        me.getController()?.syncFreezeButton()
    }

    /**
     * @summary Loads one of the five playable aerodynamic presets.
     * @param {Object} data Click payload
     */
    onPresetClick(data) {
        let presetId = data.component.presetId,
            preset   = PRESETS[presetId];

        if (!preset) {
            return
        }

        let {label, ...settings} = preset;

        return this.applyFullSettings(settings, true)
    }

    /**
     * @summary Handles NACA profile selection.
     * @param {Object} data Click payload
     */
    onProfileClick(data) {
        let me = this;

        me.markActive('profile-row', data.component);
        me.applySettings({profile: data.component.profile})
    }

    /**
     * @summary Appends one matching, available solver telemetry observation into the sortable comparison grid.
     * @returns {Promise<Neo.data.Record|null>}
     */
    async onRecordRunClick() {
        let me             = this,
            grid           = me.getReference('telemetry-grid'),
            targetRevision = me.settingsRevision;

        if (!grid?.store) {
            return null
        }

        if (me.pendingSync) {
            await me.pendingSync.catch(() => null)
        }

        if (me.isDestroyed || me.settingsRevision !== targetRevision) {
            return null
        }

        if (!me.latestTelemetry || me.latestTelemetry.settingsRevision !== targetRevision) {
            await me.refreshTelemetry(targetRevision)
        }

        let obs = me.latestTelemetry;

        if (me.isDestroyed || me.settingsRevision !== targetRevision || !obs?.available || obs.settingsRevision !== targetRevision) {
            return null
        }

        let obsSettings = obs.settings || me.settings;

        return grid.store.recordSnapshot({
            angle    : obsSettings.angle,
            cd       : obs.cd,
            cl       : obs.cl,
            label    : me.buildRunLabel(obsSettings),
            ldRatio  : obs.ldRatio,
            mode     : obsSettings.mode,
            obstacle : obsSettings.obstacle,
            profile  : obsSettings.profile,
            reynolds : obs.reynolds,
            stall    : obs.stall,
            strouhal : obs.strouhal,
            viscosity: obsSettings.viscosity,
            vorticity: obsSettings.vorticity,
            wind     : obsSettings.wind
        })
    }

    /**
     * @summary Resets the flow field.
     */
    onResetClick() {
        let me       = this,
            revision = ++me.settingsRevision;

        me.latestTelemetry = null;
        me.updateRecordButton();
        me.updateAeroReadout(null);
        me.getReference('tunnel')?.resetFlow(revision)
    }

    /**
     * @summary Restores the tunnel configuration from a selected row in `TelemetryGrid`.
     * @param {Object} data Grid selection event payload
     */
    onRunSelect({record}) {
        if (!record) {
            return
        }

        this.applyFullSettings({
            angle    : record.angle,
            mode     : record.mode,
            obstacle : record.obstacle,
            profile  : record.profile,
            viscosity: record.viscosity,
            vorticity: record.vorticity,
            wind     : record.wind
        }, false)
    }

    /**
     * @summary Encodes active tunnel settings into the URL hash and copies the shareable link, revealing a selectable fallback when clipboard access fails.
     * @param {Object} data Click payload
     * @returns {Promise<Boolean>} True when the clipboard write succeeded
     */
    async onShareClick(data) {
        let me       = this,
            button   = data?.component || me.getReference('share-button'),
            fallback = me.getReference('share-fallback'),
            hash     = encodeTunnelHash(me.settings),
            href     = await Promise.resolve(Neo.Main.getByPath?.({path: 'document.URL', windowId: me.windowId})).catch(() => null),
            url      = href ? new URL(href) : null,
            copied   = false;

        if (url) {
            url.hash = hash
        }

        let shareText = url ? url.href : hash;

        await me.syncRouteHash(hash);

        let hint = me.getReference('hint');

        if (hint && !me.isDestroyed && !hint.isDestroyed) {
            hint.vdom['data-share-hash'] = hash;
            hint.update()
        }

        if (url) {
            copied = (await Promise.resolve(Neo.main.DomAccess.writeClipboardText?.({text: url.href, windowId: me.windowId})).catch(() => false)) === true
        }

        if (fallback && !me.isDestroyed && !fallback.isDestroyed) {
            if (copied) {
                fallback.hidden = true
            } else {
                fallback.vdom.cn[1].value = shareText;
                fallback.hidden           = false;
                fallback.update()
            }
        }

        if (button && !me.isDestroyed && !button.isDestroyed) {
            let token = ++me.shareNoticeToken;

            button.text = copied ? 'Link Copied' : 'Link in URL';
            await me.timeout(copied ? 2000 : 3500);

            if (!me.isDestroyed && !button.isDestroyed && me.shareNoticeToken === token) {
                button.text = 'Copy Share Link'
            }
        }

        return copied
    }

    /**
     * @summary Handles viscosity slider changes.
     * @param {Object} data Change payload
     */
    onViscosityChange(data) {
        let me = this;

        me.getReference('viscosity-slider').labelText = `Viscosity: ${data.value}%`;

        if (!me.syncingControls) {
            me.applySettings({viscosity: data.value / 100})
        }
    }

    /**
     * @summary Handles vorticity confinement slider changes.
     * @param {Object} data Change payload
     */
    onVorticityChange(data) {
        let me = this;

        me.getReference('vorticity-slider').labelText = `Vorticity Confinement: ${data.value}`;

        if (!me.syncingControls) {
            me.applySettings({vorticity: data.value})
        }
    }

    /**
     * @summary Handles wind speed slider changes.
     * @param {Object} data Change payload
     */
    onWindChange(data) {
        let me = this;

        me.getReference('wind-slider').labelText = `Wind Speed: ${data.value}%`;

        if (!me.syncingControls) {
            me.applySettings({wind: data.value / 100})
        }
    }

    /**
     * @summary Polls throttled telemetry (~8 Hz) for the polar plot and header readouts, plus stats (~1 Hz).
     * @protected
     */
    async pollTelemetry() {
        let me   = this,
            tick = 0;

        while (!me.isDestroyed && !me.isPopupDesk) {
            if (me.deskMode) {
                await me.timeout(250);
                continue
            }

            await me.refreshTelemetry();

            if (tick % 4 === 0 && !me.isDestroyed) {
                let statsPending = me.getReference('tunnel')?.getStats(),
                    stats        = statsPending ? await statsPending.catch(() => null) : null,
                    label        = me.getReference('stats'),
                    badge        = me.getReference('worker-badge');

                if (stats && !me.isDestroyed) {
                    let summary = `${stats.fps} fps · ${stats.steps} steps · ${stats.fallback ? 'CPU' : 'WebGL2'}`;

                    if (label && !label.isDestroyed) {
                        label.text = summary
                    }

                    if (badge && !badge.isDestroyed) {
                        badge.text = `Canvas Worker · ${summary}`
                    }
                }
            }

            tick++;
            await me.timeout(125)
        }
    }

    /**
     * @summary Fetches the latest solver telemetry snapshot and applies it only when its revision matches current settings.
     * @param {Number} [expectedRevision=this.settingsRevision] Expected settings revision
     * @returns {Promise<Object|null>}
     * @protected
     */
    async refreshTelemetry(expectedRevision=this.settingsRevision) {
        let me        = this,
            pending   = me.getReference('tunnel')?.getTelemetry(),
            telemetry = pending ? await pending.catch(() => null) : null;

        if (!telemetry || me.isDestroyed || me.settingsRevision !== expectedRevision) {
            return null
        }

        if (telemetry.settingsRevision !== me.settingsRevision) {
            return null
        }

        me.latestTelemetry = telemetry;
        me.updateAeroReadout(telemetry);
        me.updateRecordButton();
        me.getReference('polar')?.pushSnapshot(telemetry);

        return telemetry
    }

    /**
     * @summary Synchronizes all panel buttons and sliders to match `me.settings`.
     * @protected
     */
    syncControls() {
        let me          = this,
            s           = me.settings,
            angleSlider = me.getReference('angle-slider'),
            windSlider  = me.getReference('wind-slider'),
            viscSlider  = me.getReference('viscosity-slider'),
            vortSlider  = me.getReference('vorticity-slider'),
            windPct     = Math.round(s.wind * 100),
            viscPct     = Math.round(s.viscosity * 100);

        me.syncingControls = true;

        try {
            me.markActive('obstacle-row', me.getReference(`obstacle-${s.obstacle}`));
            me.markActive('profile-row', me.getReference(`profile-${s.profile}`));
            me.markActive('mode-row', me.getReference(`mode-${s.mode}`));
            me.syncPresetHighlight();

            angleSlider?.set({labelText: `Angle of Attack: ${s.angle}°`, value: s.angle});
            windSlider?.set({labelText: `Wind Speed: ${windPct}%`, value: windPct});
            viscSlider?.set({labelText: `Viscosity: ${viscPct}%`, value: viscPct});
            vortSlider?.set({labelText: `Vorticity Confinement: ${s.vorticity}`, value: s.vorticity})
        } finally {
            me.syncingControls = false
        }
    }

    /**
     * @summary Updates the active preset button highlight based on current settings.
     * @protected
     */
    syncPresetHighlight() {
        let me       = this,
            presetId = matchPresetId(me.settings);

        me.markActive('preset-row', presetId ? me.getReference(`preset-${presetId}`) : null)
    }

    /**
     * @summary Replaces the window location hash with the encoded tunnel state.
     * @param {String} [hash] Optional pre-encoded hash
     * @returns {Promise<void>}
     * @protected
     */
    async syncRouteHash(hash) {
        let me = this;

        if (!me.windowId) {
            return
        }

        await Promise.resolve(Neo.Main.setRoute?.({
            replace : true,
            value   : hash || encodeTunnelHash(me.settings),
            windowId: me.windowId
        })).catch(() => null)
    }

    /**
     * @summary Updates the live aerodynamic telemetry pill and stall alert style in the header.
     * @param {Object|null} telemetry Aerodynamic telemetry snapshot
     * @protected
     */
    updateAeroReadout(telemetry) {
        let readout = this.getReference('aero-readout');

        if (!readout) {
            return
        }

        if (!telemetry) {
            readout.toggleCls('aether-aero-stall', false);
            readout.text = 'Sampling solver…';
            return
        }

        if (telemetry.available === false || !Number.isFinite(telemetry.cl) || !Number.isFinite(telemetry.cd)) {
            readout.toggleCls('aether-aero-stall', false);
            readout.text = telemetry.unavailableReason || 'Telemetry unavailable';
            return
        }

        let stallPrefix = telemetry.stall ? 'STALL · ' : '',
            reK         = `${Math.round((telemetry.reynolds || 0) / 1000)}k`,
            stPart      = telemetry.strouhal > 0 ? ` · St ${telemetry.strouhal.toFixed(2)}` : '';

        readout.toggleCls('aether-aero-stall', Boolean(telemetry.stall));
        readout.text = `${stallPrefix}Cl ${telemetry.cl.toFixed(2)} · Cd ${telemetry.cd.toFixed(2)} · L/D ${telemetry.ldRatio.toFixed(1)} · Re ${reK}${stPart}`
    }

    /**
     * @summary Enables `Record Run` only when a matching, solver-backed telemetry observation is ready.
     * @protected
     */
    updateRecordButton() {
        let me     = this,
            button = me.getReference('record-button'),
            ready  = Boolean(me.latestTelemetry?.available && me.latestTelemetry.settingsRevision === me.settingsRevision);

        if (button && !button.isDestroyed) {
            button.disabled = !ready
        }
    }
}

export default Neo.setupClass(TunnelViewport);
