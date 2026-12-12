import Button                                from '../../../src/button/Base.mjs';
import Component                             from '../../../src/component/Base.mjs';
import Container                             from '../../../src/container/Base.mjs';
import HashHistory                           from '../../../src/util/HashHistory.mjs';
import PolarCanvas                           from './PolarCanvas.mjs';
import SliderField                           from '../../../src/form/field/Slider.mjs';
import TelemetryGrid                         from './TelemetryGrid.mjs';
import ThemeSwitcher                         from '../../../src/button/ThemeSwitcher.mjs';
import TunnelCanvas                          from './TunnelCanvas.mjs';
import Viewport                              from '../../../src/container/Viewport.mjs';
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
                flex     : 'none',
                handler  : 'up.onRecordRunClick',
                reference: 'record-button',
                text     : 'Record Run'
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
                    text     : 'Sweep Angle of Attack to trace the Lift/Drag polar curve, click Record Run to log snapshots into the sortable comparison grid, or share any configuration by link.'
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
     * @member {Object|null} latestTelemetry=null
     * @protected
     */
    latestTelemetry = null
    /**
     * @member {Object} settings
     * @protected
     */
    settings = {...DEFAULT_SETTINGS}
    /**
     * @member {Boolean} syncingControls=false
     * @protected
     */
    syncingControls = false

    /**
     * @summary Applies a full configuration snapshot, syncing every control and pushing to the solver.
     * @param {Object} nextSettings Complete or partial settings snapshot
     * @param {Boolean} [resetFlow=false] True to reset the fluid field after applying
     * @protected
     */
    async applyFullSettings(nextSettings, resetFlow=false) {
        let me     = this,
            tunnel = me.getReference('tunnel');

        Object.assign(me.settings, nextSettings);
        me.syncControls();

        if (tunnel) {
            await tunnel.pushSettings(me.settings);

            if (resetFlow) {
                await tunnel.resetFlow()
            }

            await me.refreshTelemetry()
        }

        me.syncRouteHash()
    }

    /**
     * @summary Applies a settings patch locally and forwards it to the renderer.
     * @param {Object} patch Settings patch
     * @protected
     */
    async applySettings(patch) {
        let me     = this,
            tunnel = me.getReference('tunnel');

        Object.assign(me.settings, patch);
        me.syncPresetHighlight();

        if (tunnel) {
            await tunnel.pushSettings(patch);
            await me.refreshTelemetry()
        }
    }

    /**
     * @summary Unsubscribes the hash-route listener before tearing down the viewport.
     * @param {...*} args
     */
    destroy(...args) {
        HashHistory.un('change', this.onHashHistoryChange, this);
        super.destroy(...args)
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
     * @summary Restores any `#aether=...` share link once child controls exist and starts telemetry polling.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me      = this,
            initial = decodeTunnelHash(me.getInitialUrlHash());

        if (initial) {
            Object.assign(me.settings, initial);
            me.syncControls()
        }

        HashHistory.on('change', me.onHashHistoryChange, me);
        me.getReference('tunnel')?.pushSettings(me.settings);
        me.pollTelemetry()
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
        me.applySettings({playing})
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

        this.applyFullSettings(settings, true)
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
     * @summary Appends the current live telemetry snapshot into the sortable comparison grid.
     */
    onRecordRunClick() {
        let me        = this,
            grid      = me.getReference('telemetry-grid'),
            telemetry = me.latestTelemetry,
            presetId  = matchPresetId(me.settings),
            label     = presetId
                ? PRESETS[presetId].label
                : me.settings.obstacle === 'airfoil'
                    ? `NACA ${me.settings.profile} ${me.settings.angle}°`
                    : me.settings.obstacle === 'cylinder'
                        ? `Cylinder ${Math.round(me.settings.wind * 100)}%`
                        : `Venturi ${Math.round(me.settings.wind * 100)}%`;

        if (!grid?.store) {
            return
        }

        grid.store.recordSnapshot({
            angle    : me.settings.angle,
            cd       : telemetry?.cd       ?? 0.04,
            cl       : telemetry?.cl       ?? 0,
            label,
            ldRatio  : telemetry?.ldRatio  ?? 0,
            mode     : me.settings.mode,
            obstacle : me.settings.obstacle,
            profile  : me.settings.profile,
            reynolds : telemetry?.reynolds ?? 0,
            stall    : telemetry?.stall    ?? false,
            strouhal : telemetry?.strouhal ?? 0,
            viscosity: me.settings.viscosity,
            vorticity: me.settings.vorticity,
            wind     : me.settings.wind
        })
    }

    /**
     * @summary Resets the flow field.
     */
    onResetClick() {
        this.getReference('tunnel')?.resetFlow()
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
     * @summary Encodes active tunnel settings into the URL hash and copies the shareable link.
     * @param {Object} data Click payload
     */
    async onShareClick(data) {
        let me     = this,
            button = data.component,
            hash   = encodeTunnelHash(me.settings),
            href   = await Neo.Main.getByPath({path: 'document.URL', windowId: me.windowId}).catch(() => null),
            url    = href ? new URL(href) : null;

        if (url) {
            url.hash = hash
        }

        await me.syncRouteHash(hash);

        if (url) {
            await Neo.main.DomAccess.writeClipboardText({text: url.href, windowId: me.windowId}).catch(() => null)
        }

        if (button && !me.isDestroyed) {
            button.text = 'Link Copied';
            await me.timeout(2000);

            if (!me.isDestroyed && !button.isDestroyed) {
                button.text = 'Copy Share Link'
            }
        }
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

        while (!me.isDestroyed) {
            await me.refreshTelemetry();

            if (tick % 6 === 0 && !me.isDestroyed) {
                let statsPending = me.getReference('tunnel')?.getStats(),
                    stats        = statsPending ? await statsPending.catch(() => null) : null,
                    label        = me.getReference('stats');

                if (stats && label && !me.isDestroyed) {
                    label.text = `${stats.fps} fps · ${stats.frames} frames · ${stats.steps} steps · ${stats.fallback ? 'CPU fallback' : 'WebGL2 solver'}`
                }
            }

            tick++;
            await me.timeout(125)
        }
    }

    /**
     * @summary Fetches the latest solver telemetry snapshot and updates header and PolarCanvas immediately.
     * @returns {Promise<void>}
     * @protected
     */
    async refreshTelemetry() {
        let me        = this,
            pending   = me.getReference('tunnel')?.getTelemetry(),
            telemetry = pending ? await pending.catch(() => null) : null;

        if (telemetry && !me.isDestroyed) {
            me.latestTelemetry = telemetry;
            me.updateAeroReadout(telemetry);
            me.getReference('polar')?.pushSnapshot(telemetry)
        }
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

        await Neo.Main.setRoute({
            replace : true,
            value   : hash || encodeTunnelHash(me.settings),
            windowId: me.windowId
        }).catch(() => null)
    }

    /**
     * @summary Updates the live aerodynamic telemetry pill and stall alert style in the header.
     * @param {Object} telemetry Aerodynamic telemetry snapshot
     * @protected
     */
    updateAeroReadout(telemetry) {
        let readout = this.getReference('aero-readout');

        if (!readout) {
            return
        }

        let stallPrefix = telemetry.stall ? 'STALL · ' : '',
            reK         = `${Math.round((telemetry.reynolds || 0) / 1000)}k`,
            stPart      = telemetry.strouhal > 0 ? ` · St ${telemetry.strouhal.toFixed(2)}` : '';

        readout.toggleCls('aether-aero-stall', Boolean(telemetry.stall));
        readout.text = `${stallPrefix}Cl ${telemetry.cl.toFixed(2)} · Cd ${telemetry.cd.toFixed(2)} · L/D ${telemetry.ldRatio.toFixed(1)} · Re ${reK}${stPart}`
    }
}

export default Neo.setupClass(TunnelViewport);
