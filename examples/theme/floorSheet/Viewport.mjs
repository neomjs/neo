import Button        from '../../../src/button/Base.mjs';
import Chip          from '../../../src/component/Chip.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import PoincareSheet from './PoincareSheet.mjs';
import Range         from '../../../src/form/field/Range.mjs';
import Segmented     from '../../../src/button/Segmented.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import SwitchField   from '../../../src/form/field/Switch.mjs';
import TextArea      from '../../../src/form/field/TextArea.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';
import BaseViewport  from '../../../src/container/Viewport.mjs';
import Controller    from './ViewportController.mjs';
import {
    PRESETS,
    analyzeSheet
} from './geodesic.mjs';
import '../../../src/component/Toast.mjs';

/**
 * @summary Floor Sheet hyperbolic geodesic workbench for Theme Maryam.
 * Pairs a reactive Poincaré disk drafting sheet with preset geodesic studies, boundary-angle sliders,
 * Saffron landmark pinning, live topology/invariant readouts, margin notes, and standalone SVG export.
 * @class Neo.examples.theme.floorSheet.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.floorSheet.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.floorSheet.Viewport',
        /**
         * @member {String[]} cls=['floor-sheet']
         */
        cls: ['floor-sheet'],
        /**
         * @member {Class} controller=Controller
         */
        controller: Controller,
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Container,
            cls   : ['floor-mast'],
            layout: 'base',
            items : [{
                module: Component,
                cls   : ['floor-brand'],
                tag   : 'h1',
                text  : 'Floor Sheet'
            }, {
                module     : ThemeSwitcher,
                themeLabels: {
                    'neo-theme-maryam-light': 'Floor Sheet Light',
                    'neo-theme-maryam-dark' : 'Floor Sheet Dark'
                }
            }]
        }, {
            module: Container,
            cls   : ['floor-workspace'],
            layout: 'base',
            items : [{
                module: Container,
                cls   : ['floor-stage'],
                layout: 'base',
                items : [{
                    module: Container,
                    cls   : ['floor-caption-row'],
                    layout: 'base',
                    items : [{
                        module: Component,
                        cls   : ['floor-caption'],
                        text  : 'Poincaré disk · ℍ²'
                    }, {
                        module : Button,
                        handler: 'onDownloadSvg',
                        iconCls: 'fa fa-download',
                        text   : 'Download SVG sheet',
                        tooltip: {text: 'Save the current geodesic drawing as a standalone SVG file'}
                    }]
                }, {
                    module: Component,
                    tag   : 'h2',
                    bind  : {
                        text: data => {
                            const base   = PRESETS[data.preset],
                                  edited = !base
                                      || base.note !== data.note
                                      || base.geodesics.length !== data.geodesics.length
                                      || base.geodesics.some((item, index) => {
                                          const current = data.geodesics[index];
                                          return !current
                                              || current.start !== item.start
                                              || current.end !== item.end
                                              || Boolean(current.pinned) !== Boolean(item.pinned)
                                      });

                            return (edited ? 'Edited · ' : '') + (base?.name || '')
                        }
                    }
                }, {
                    module   : Container,
                    cls      : ['floor-board'],
                    layout   : 'base',
                    reference: 'sheetBoard',
                    items    : [{
                        module: PoincareSheet,
                        bind  : {
                            geodesics : 'geodesics',
                            selectedId: 'selectedId',
                            showRings : 'showRings'
                        },
                        listeners: {selectGeodesic: 'onSheetSelectGeodesic'},
                        reference: 'poincareSheet'
                    }]
                }, {
                    module: Container,
                    cls   : ['floor-stage-foot'],
                    layout: 'base',
                    items : [
                        ['accent',  'Lajvard geodesic'],
                        ['brand',   'Saffron landmark'],
                        ['warning', 'Crossing node'],
                        ['success', 'Simple surface']
                    ].map(([key, text]) => ({
                        module   : Component,
                        cls      : ['floor-pigment-key', `floor-${key}-key`],
                        reference: `pigment-${key}`,
                        vdom     : {cn: [{tag: 'span', text}]}
                    }))
                }]
            }, {
                module: Container,
                cls   : ['floor-inspector'],
                layout: 'base',
                items : [{
                    module: Component,
                    tag   : 'h2',
                    text  : 'Geodesic sheet'
                }, {
                    module   : Segmented,
                    ariaLabel: 'Sheet preset',
                    bind     : {value: 'preset'},
                    choices  : [
                        {value: 'pants', text: 'Pants'},
                        {value: 'ideal', text: 'Ideal'},
                        {value: 'web',   text: 'Web'}
                    ],
                    listeners: {change: 'onPresetChange'}
                }, {
                    module: Container,
                    cls   : ['floor-status-row'],
                    layout: 'base',
                    items : [{
                        module: Chip,
                        bind  : {
                            cls : data => {
                                const {crossings} = analyzeSheet(data.geodesics);
                                return ['floor-topology-chip', crossings.length === 0 ? 'is-simple' : 'is-crossing']
                            },
                            text: data => {
                                const {crossings} = analyzeSheet(data.geodesics);
                                return crossings.length === 0
                                    ? 'Simple · 0 crossings'
                                    : `${crossings.length} ${crossings.length === 1 ? 'crossing' : 'crossings'}`
                            }
                        },
                        closable: false,
                        role    : 'status'
                    }, {
                        module: Chip,
                        bind  : {
                            text: data => {
                                const {curves} = analyzeSheet(data.geodesics),
                                      active   = curves.find(curve => curve.id === data.selectedId) || curves[0];

                                return active
                                    ? `d(0, ${active.label}) = ${active.distanceFromOrigin.toFixed(2)} · Δ ${active.spanDeg}°`
                                    : 'No curve'
                            }
                        },
                        closable: false,
                        cls     : ['floor-metric-chip']
                    }]
                }, {
                    module: Container,
                    cls   : ['floor-ledger-bar'],
                    layout: 'base',
                    items : [{
                        module   : Container,
                        cls      : ['floor-curve-list'],
                        layout   : 'base',
                        reference: 'curveList',
                        role     : 'group',
                        vdom     : {'aria-label': 'Active geodesics'}
                    }, {
                        module: Container,
                        cls   : ['floor-ledger-actions'],
                        layout: 'base',
                        items : [{
                            module   : Button,
                            ariaLabel: 'Add geodesic',
                            bind     : {disabled: data => data.geodesics.length >= 6},
                            cls      : ['floor-ledger-action'],
                            handler  : 'onAddGeodesic',
                            text     : '+ Add',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            ariaLabel: 'Remove selected geodesic',
                            bind     : {disabled: data => data.geodesics.length <= 2},
                            cls      : ['floor-ledger-action'],
                            handler  : 'onRemoveGeodesic',
                            text     : 'Remove',
                            ui       : 'secondary'
                        }]
                    }]
                }, {
                    module: Range,
                    bind  : {
                        value: data => (data.geodesics.find(curve => curve.id === data.selectedId) || data.geodesics[0])?.start ?? 0
                    },
                    labelPosition    : 'top',
                    labelText        : 'Start boundary angle (°)',
                    listeners        : {change: 'onStartAngleChange'},
                    maxValue         : 355,
                    minValue         : 0,
                    reference        : 'startAngle',
                    showResultInLabel: true,
                    stepSize         : 5
                }, {
                    module: Range,
                    bind  : {
                        value: data => (data.geodesics.find(curve => curve.id === data.selectedId) || data.geodesics[0])?.end ?? 90
                    },
                    labelPosition    : 'top',
                    labelText        : 'End boundary angle (°)',
                    listeners        : {change: 'onEndAngleChange'},
                    maxValue         : 355,
                    minValue         : 0,
                    reference        : 'endAngle',
                    showResultInLabel: true,
                    stepSize         : 5
                }, {
                    module: SwitchField,
                    bind  : {
                        checked: data => Boolean((data.geodesics.find(curve => curve.id === data.selectedId) || data.geodesics[0])?.pinned)
                    },
                    hideLabel : true,
                    listeners : {change: 'onPinChange'},
                    reference : 'pinSwitch',
                    valueLabel: 'Pin as Saffron landmark'
                }, {
                    module    : SwitchField,
                    bind      : {checked: 'showRings'},
                    hideLabel : true,
                    listeners : {change: 'onRingsChange'},
                    reference : 'ringsSwitch',
                    valueLabel: 'Hyperbolic distance rings'
                }, {
                    module       : TextArea,
                    bind         : {value: 'note'},
                    cls          : ['floor-note-field'],
                    labelPosition: 'top',
                    labelText    : 'Margin note',
                    listeners    : {change: 'onNoteChange'},
                    reference    : 'marginNote',
                    rows         : 3,
                    value        : PRESETS.pants.note
                }, {
                    module: Container,
                    cls   : ['floor-inspector-actions'],
                    layout: 'base',
                    items : [{
                        module: Button,
                        bind  : {
                            disabled: data => {
                                const base = PRESETS[data.preset];
                                return Boolean(base)
                                    && base.note === data.note
                                    && base.geodesics.length === data.geodesics.length
                                    && base.geodesics.every((item, index) => {
                                        const current = data.geodesics[index];
                                        return current
                                            && current.start === item.start
                                            && current.end === item.end
                                            && Boolean(current.pinned) === Boolean(item.pinned)
                                    })
                            }
                        },
                        handler: 'onRestorePreset',
                        text   : 'Restore preset',
                        ui     : 'secondary'
                    }]
                }]
            }]
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base',
        /**
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                geodesics : PRESETS.pants.geodesics.map(curve => ({...curve})),
                note      : PRESETS.pants.note,
                preset    : 'pants',
                selectedId: 'g1',
                showRings : true
            }
        }
    }

    /**
     * @summary Initializes the curve ledger controls after the viewport items are constructed.
     */
    onConstructed() {
        super.onConstructed();
        this.controller.initializeSheet()
    }
}

export default Neo.setupClass(Viewport);
