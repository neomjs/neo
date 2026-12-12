import Button             from '../../../src/button/Base.mjs';
import Component          from '../../../src/component/Base.mjs';
import Container          from '../../../src/container/Base.mjs';
import SliderField        from '../../../src/form/field/Slider.mjs';
import ThemeSwitcher      from '../../../src/button/ThemeSwitcher.mjs';
import TunnelCanvas       from './TunnelCanvas.mjs';
import {DEFAULT_SETTINGS} from './settings.mjs';
import Viewport           from '../../../src/container/Viewport.mjs';

/**
 * @summary Wind Tunnel Studio viewport for Aether Tunnel.
 *
 * Keeps every control reactive in the App Worker while the Navier Stokes solver and WebGL2
 * rendering run inside Neo.worker.Canvas. Visitors can swap the obstacle, tilt the airfoil,
 * tune wind and vorticity, switch visualization modes and stir the flow with the pointer.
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
                    {tag: 'span', cls: ['aether-tagline'], text: 'WebGL2 Navier Stokes wind tunnel in the Canvas Worker'}
                ]}
            }, {
                module   : Component,
                cls      : ['aether-stats'],
                flex     : 'none',
                reference: 'stats',
                text     : 'Solver starting'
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
                module   : TunnelCanvas,
                cls      : ['aether-stage'],
                flex     : 1,
                reference: 'tunnel'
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
                    text     : 'Drag inside the tunnel to stir eddies. Tilt the airfoil past 18 degrees to watch the wake separate, or pick the cylinder for a vortex street.'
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
     * @member {Object} settings
     * @protected
     */
    settings = {...DEFAULT_SETTINGS}

    /**
     * @param {Object} config Component config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.getReference('tunnel')?.pushSettings(me.settings);
        me.pollStats()
    }

    /**
     * @summary Applies a settings patch locally and forwards it to the renderer.
     * @param {Object} patch Settings patch
     * @protected
     */
    applySettings(patch) {
        let me = this;

        Object.assign(me.settings, patch);
        me.getReference('tunnel')?.pushSettings(patch)
    }

    /**
     * @summary Marks one choice button active inside its row.
     * @param {String} rowReference Row container reference
     * @param {Object} activeButton Button to activate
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
        this.getReference('angle-slider').labelText = `Angle of Attack: ${data.value}°`;
        this.applySettings({angle: data.value})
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
     * @summary Handles NACA profile selection.
     * @param {Object} data Click payload
     */
    onProfileClick(data) {
        let me = this;

        me.markActive('profile-row', data.component);
        me.applySettings({profile: data.component.profile})
    }

    /**
     * @summary Resets the flow field.
     */
    onResetClick() {
        this.getReference('tunnel')?.resetFlow()
    }

    /**
     * @summary Handles viscosity slider changes.
     * @param {Object} data Change payload
     */
    onViscosityChange(data) {
        this.getReference('viscosity-slider').labelText = `Viscosity: ${data.value}%`;
        this.applySettings({viscosity: data.value / 100})
    }

    /**
     * @summary Handles vorticity confinement slider changes.
     * @param {Object} data Change payload
     */
    onVorticityChange(data) {
        this.getReference('vorticity-slider').labelText = `Vorticity Confinement: ${data.value}`;
        this.applySettings({vorticity: data.value})
    }

    /**
     * @summary Handles wind speed slider changes.
     * @param {Object} data Change payload
     */
    onWindChange(data) {
        this.getReference('wind-slider').labelText = `Wind Speed: ${data.value}%`;
        this.applySettings({wind: data.value / 100})
    }

    /**
     * @summary Polls renderer statistics for the header readout.
     * @protected
     */
    async pollStats() {
        let me = this;

        while (!me.isDestroyed) {
            let pending = me.getReference('tunnel')?.getStats(),
                stats   = pending ? await pending.catch(() => null) : null,
                label   = me.getReference('stats');

            if (stats && label) {
                label.text = `${stats.fps} fps · ${stats.frames} frames · ${stats.steps} steps · ${stats.fallback ? 'CPU fallback' : 'WebGL2 solver'}`
            }

            await me.timeout(1000)
        }
    }
}

export default Neo.setupClass(TunnelViewport);
