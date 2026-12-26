import AudioSynth         from './AudioSynth.mjs';
import BaseViewport       from '../../../src/container/Viewport.mjs';
import BenchCanvas        from './BenchCanvas.mjs';
import Button             from '../../../src/button/Base.mjs';
import Component          from '../../../src/component/Base.mjs';
import Container          from '../../../src/container/Base.mjs';
import DeskCoordinator    from './DeskCoordinator.mjs';
import Label              from '../../../src/component/Label.mjs';
import OscilloscopeCanvas from './OscilloscopeCanvas.mjs';
import Presets            from './Presets.mjs';
import RangeField         from '../../../src/form/field/Range.mjs';
import TelemetryGrid      from './TelemetryGrid.mjs';
import ThemeSwitcher      from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar            from '../../../src/toolbar/Base.mjs';
import ViewportController from './ViewportController.mjs';

/**
 * @summary Main responsive studio viewport for Resonance Table — WebGL2 2D Wave-Equation PDE & Interferometer.
 *
 * Hosts a compact themed studio header, 5 playable physics presets, visualization and pointer-mode toggles,
 * the full-bleed `OffscreenCanvas` wave tank, and a live apparatus inspector panel.
 *
 * @class Neo.examples.worker.resonanceTable.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.Viewport'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.Viewport',
        /**
         * @member {String[]} baseCls=['resonance-table-viewport','neo-viewport']
         */
        baseCls: ['resonance-table-viewport', 'neo-viewport'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'}
    }

    /**
     * @summary Propagates viewport theme changes into the shared Across-the-Desk wave renderer.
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
     * @summary Returns the studio bench header and workspace config tree (mounted only for non-popup windows).
     * @returns {Object[]}
     */
    buildBenchItems() {
        return [{
            module   : Container,
            cls      : ['resonance-header'],
            flex     : 'none',
            layout   : {ntype: 'vbox', align: 'stretch'},
            reference: 'bench-header',
            items    : [{
                module: Toolbar,
                cls   : ['resonance-topbar'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                items : [{
                    module: Component,
                    cls   : ['resonance-brand'],
                    flex  : 1,
                    vdom  : {
                        cn: [
                            {tag: 'h1', text: 'Resonance Table'},
                            {tag: 'span', cls: ['resonance-tagline'], text: 'WebGL2 2D Wave PDE · Canvas Worker'}
                        ]
                    }
                }, {
                    module   : Button,
                    cls      : ['resonance-audio-btn'],
                    flex     : 'none',
                    handler  : 'onToggleAudio',
                    iconCls  : 'fa fa-volume-xmark',
                    pressed  : false,
                    reference: 'audio-toggle',
                    text     : 'Listen',
                    ui       : 'secondary'
                }, {
                    module   : Button,
                    cls      : ['resonance-share-btn'],
                    flex     : 'none',
                    handler  : 'onShareLinkClick',
                    iconCls  : 'fa fa-link',
                    reference: 'share-link',
                    text     : 'Copy Share Link',
                    ui       : 'secondary'
                }, {
                    module   : Button,
                    cls      : ['resonance-desk-launch-btn'],
                    flex     : 'none',
                    handler  : 'onAcrossDeskClick',
                    iconCls  : 'fa fa-up-right-from-square',
                    reference: 'across-desk-btn',
                    text     : 'Across the Desk',
                    ui       : 'secondary'
                }, {
                    module: ThemeSwitcher,
                    cls   : ['resonance-theme-btn'],
                    flex  : 'none',
                    ui    : 'secondary'
                }, {
                    module   : AudioSynth,
                    flex     : 'none',
                    listeners: {
                        audioStateChange: 'onAudioStateChange'
                    },
                    reference: 'audio-synth'
                }]
            }, {
                module: Toolbar,
                cls   : ['resonance-controls-bar'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                items : [
                    ...Presets.getList().map(preset => ({
                        module   : Button,
                        cls      : ['resonance-preset-btn'],
                        handler  : 'onPresetClick',
                        presetId : preset.id,
                        reference: `preset-${preset.id}`,
                        text     : preset.label,
                        ui       : 'secondary'
                    })),
                    {module: Component, cls: ['resonance-bar-spacer'], flex: 1},
                    {
                        module: Container,
                        cls   : ['resonance-btn-group'],
                        layout: {ntype: 'hbox', align: 'center'},
                        role  : 'group',
                        vdom  : {'aria-label': 'Visualization mode', cn: []},
                        items : [{
                            module   : Button,
                            handler  : 'onVizModeClick',
                            pressed  : true,
                            reference: 'viz-wave',
                            text     : 'Wave',
                            ui       : 'secondary',
                            vizMode  : 'wave'
                        }, {
                            module   : Button,
                            handler  : 'onVizModeClick',
                            pressed  : false,
                            reference: 'viz-energy',
                            text     : 'Energy',
                            ui       : 'secondary',
                            vizMode  : 'energy'
                        }, {
                            module   : Button,
                            handler  : 'onVizModeClick',
                            pressed  : false,
                            reference: 'viz-phase',
                            text     : 'Phase',
                            ui       : 'secondary',
                            vizMode  : 'phase'
                        }]
                    },
                    {
                        module: Container,
                        cls   : ['resonance-btn-group'],
                        layout: {ntype: 'hbox', align: 'center'},
                        role  : 'group',
                        vdom  : {'aria-label': 'Pointer mode', cn: []},
                        items : [{
                            module     : Button,
                            handler    : 'onPointerModeClick',
                            pointerMode: 'move',
                            pressed    : true,
                            reference  : 'mode-move',
                            text       : 'Move & Stir',
                            ui         : 'secondary'
                        }, {
                            module     : Button,
                            handler    : 'onPointerModeClick',
                            pointerMode: 'stir',
                            pressed    : false,
                            reference  : 'mode-stir',
                            text       : 'Stir Only',
                            ui         : 'secondary'
                        }]
                    },
                    {
                        module   : Button,
                        handler  : 'onTogglePlay',
                        iconCls  : 'fa fa-pause',
                        reference: 'play-toggle',
                        text     : 'Pause',
                        ui       : 'secondary'
                    },
                    {
                        module   : Button,
                        handler  : 'onClearTank',
                        iconCls  : 'fa fa-rotate-left',
                        reference: 'clear-tank',
                        text     : 'Clear',
                        ui       : 'secondary'
                    }
                ]
            }]
        }, {
            module   : Container,
            cls      : ['resonance-workspace'],
            flex     : 1,
            layout   : 'base',
            reference: 'bench-workspace',
            items    : [{
                module: Container,
                cls   : ['resonance-stage-pane'],
                flex  : 1,
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [{
                    module   : BenchCanvas,
                    flex     : 1,
                    listeners: {
                        elementSelect   : 'onCanvasElementSelect',
                        elementTransform: 'onCanvasElementTransform'
                    },
                    reference: 'bench-canvas'
                }, {
                    module: Toolbar,
                    cls   : ['resonance-runtime-bar'],
                    flex  : 'none',
                    layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                    items : [{
                        module   : Label,
                        cls      : ['resonance-page-clock'],
                        flex     : 'none',
                        reference: 'page-clock',
                        text     : 'Main Thread --:--:--.-'
                    }, {
                        module   : Label,
                        cls      : ['resonance-worker-badge'],
                        flex     : 1,
                        reference: 'worker-badge',
                        text     : 'Canvas Worker · Starting GPU PDE…'
                    }, {
                        module   : Button,
                        cls      : ['resonance-freeze-btn'],
                        flex     : 'none',
                        handler  : 'onFreezeClick',
                        iconCls  : 'fa fa-snowflake',
                        reference: 'freeze-btn',
                        text     : 'Freeze Main Thread (3s)',
                        ui       : 'secondary'
                    }]
                }]
            }, {
                module: Container,
                cls   : ['resonance-inspector'],
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [{
                    module   : Component,
                    cls      : ['resonance-preset-caption'],
                    flex     : 'none',
                    reference: 'preset-caption',
                    role     : 'status',
                    vdom     : {'aria-live': 'polite'}
                }, {
                    module: Label,
                    cls   : ['resonance-section-label'],
                    flex  : 'none',
                    text  : 'Hydrophone Oscilloscope'
                }, {
                    module   : OscilloscopeCanvas,
                    flex     : 'none',
                    reference: 'oscilloscope-canvas'
                }, {
                    module: Label,
                    cls   : ['resonance-section-label'],
                    flex  : 'none',
                    text  : 'Apparatus & Telemetry'
                }, {
                    module   : TelemetryGrid,
                    flex     : 'none',
                    listeners: {
                        elementSelect: 'onCanvasElementSelect'
                    },
                    reference: 'telemetry-grid'
                }, {
                    module   : Label,
                    cls      : ['resonance-selected-title'],
                    flex     : 'none',
                    reference: 'inspector-title',
                    text     : 'Double-Slit Baffle'
                }, {
                    module   : Label,
                    cls      : ['resonance-selected-coords'],
                    flex     : 'none',
                    reference: 'inspector-coords',
                    text     : 'x: 390 mm · y: 310 mm · 0°'
                }, {
                    module       : RangeField,
                    flex         : 'none',
                    labelPosition: 'top',
                    labelText    : 'Emitter Frequency · 38 Hz',
                    listeners    : {change: 'onFrequencyChange'},
                    maxValue     : 70,
                    minValue     : 12,
                    reference    : 'field-frequency',
                    stepSize     : 2,
                    useInputEvent: true,
                    value        : 38
                }, {
                    module       : RangeField,
                    flex         : 'none',
                    labelPosition: 'top',
                    labelText    : 'Phase Offset · 0°',
                    listeners    : {change: 'onPhaseChange'},
                    maxValue     : 360,
                    minValue     : 0,
                    reference    : 'field-phase',
                    stepSize     : 5,
                    useInputEvent: true,
                    value        : 0
                }, {
                    module       : RangeField,
                    flex         : 'none',
                    labelPosition: 'top',
                    labelText    : 'Rotation Angle · 0°',
                    listeners    : {change: 'onAngleChange'},
                    maxValue     : 360,
                    minValue     : 0,
                    reference    : 'field-angle',
                    stepSize     : 2,
                    useInputEvent: true,
                    value        : 0
                }, {
                    module       : RangeField,
                    flex         : 'none',
                    labelPosition: 'top',
                    labelText    : 'Slit Spacing · 120 mm',
                    listeners    : {change: 'onSlitGapChange'},
                    maxValue     : 220,
                    minValue     : 56,
                    reference    : 'field-slit-gap',
                    stepSize     : 4,
                    useInputEvent: true,
                    value        : 120
                }, {
                    module       : RangeField,
                    flex         : 'none',
                    labelPosition: 'top',
                    labelText    : 'Refractive Index · n = 1.75',
                    listeners    : {change: 'onRefractiveIndexChange'},
                    maxValue     : 230,
                    minValue     : 120,
                    reference    : 'field-refractive-index',
                    stepSize     : 5,
                    useInputEvent: true,
                    value        : 175
                }, {
                    module       : RangeField,
                    flex         : 'none',
                    labelPosition: 'top',
                    labelText    : 'Tank Damping · 0.0022',
                    listeners    : {change: 'onDampingChange'},
                    maxValue     : 20,
                    minValue     : 1,
                    reference    : 'field-damping',
                    stepSize     : 1,
                    useInputEvent: true,
                    value        : 2
                }, {
                    module: Component,
                    cls   : ['resonance-hint'],
                    flex  : 'none',
                    text  : 'Drag Probe A / B across bright and dark fringes to measure & hear interference. Click water to stir; drag the gold handle to rotate.'
                }]
            }]
        }]
    }
}

export default Neo.setupClass(Viewport);
