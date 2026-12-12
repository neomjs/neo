import BaseViewport                    from '../../../src/container/Viewport.mjs';
import Button                          from '../../../src/button/Base.mjs';
import ComboBox                        from '../../../src/form/field/ComboBox.mjs';
import Component                       from '../../../src/component/Base.mjs';
import Container                       from '../../../src/container/Base.mjs';
import Image                           from '../../../src/component/Image.mjs';
import Range                           from '../../../src/form/field/Range.mjs';
import Segmented                       from '../../../src/button/Segmented.mjs';
import StateProvider                   from '../../../src/state/Provider.mjs';
import Switch                          from '../../../src/form/field/Switch.mjs';
import Text                            from '../../../src/form/field/Text.mjs';
import ThemeSwitcher                   from '../../../src/button/ThemeSwitcher.mjs';
import {inks, printLabel, printSleeve} from './Sleeve.mjs';
import Controller                      from './ViewportController.mjs';

const pair = ['neo-theme-overprint-light', 'neo-theme-overprint-dark'];

/**
 * @summary A small record press with an independently themed control panel.
 *
 * The jacket and record label share the same edition. The panel can change theme while a visitor
 * edits the type, and neither theme is an input to the exported artwork.
 * @class Neo.examples.theme.overprint.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.overprint.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.overprint.Viewport',
        /**
         * @member {String[]} cls=['overprint']
         * @reactive
         */
        cls: ['overprint'],
        /**
         * @member {Class} controller=Controller
         * @reactive
         */
        controller: Controller,
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Container,
            cls   : ['op-mast'],
            layout: 'base',
            items : [{
                module: Component,
                cls   : ['op-identity'],
                vdom  : {cn: [
                    {tag: 'span', cls: ['op-mark'], 'aria-hidden': true},
                    {tag: 'h1', text: 'Overprint'},
                    {tag: 'span', cls: ['op-subtitle'], text: 'Sleeve press'}
                ]}
            }, {
                module     : ThemeSwitcher,
                cls        : ['op-workspace-switch'],
                themes     : pair,
                themeLabels: {'neo-theme-overprint-dark': 'Dark', 'neo-theme-overprint-light': 'Light'}
            }, {
                module : Button,
                bind   : {text: data => data.view === 'vinyl' ? 'Export label' : 'Export sleeve'},
                cls    : ['op-export'],
                handler: 'exportPrint',
                iconCls: 'fa-solid fa-arrow-down',
                ui     : 'primary'
            }]
        }, {
            module: Container,
            cls   : ['op-workspace'],
            layout: 'base',
            items : [{
                module: Container,
                bind  : {cls: data => ['op-proof', ...(data.flatProof ? ['op-inspect'] : [])]},
                layout: 'base',
                items : [{
                    module: Container,
                    cls   : ['op-caption'],
                    layout: 'base',
                    items : [{
                        module: Component,
                        cls   : ['op-live'],
                        text  : 'Print preview'
                    }, {
                        module: Component,
                        bind  : {text: data => data.view === 'vinyl' ? '4″ label' : '12″ LP  /  33⅓ RPM'}
                    }, {
                        module   : Button,
                        ariaLabel: 'Inspect print',
                        bind     : {
                            iconCls: data => data.flatProof ? 'fa-solid fa-compress' : 'fa-solid fa-expand',
                            pressed: 'flatProof'
                        },
                        cls    : ['op-zoom'],
                        handler: 'toggleInspect',
                        tooltip: 'Isolate the print',
                        ui     : 'ghost'
                    }]
                }, {
                    module: Container,
                    cls   : ['op-bed'],
                    layout: 'base',
                    items : [{
                        module: Container,
                        bind  : {cls: data => ['op-assembly', 'op-view-' + data.view]},
                        layout: 'base',
                        items : [{
                            module: Container,
                            cls   : ['op-disc'],
                            layout: 'base',
                            items : [{
                                module: Image,
                                alt   : 'Side A',
                                bind  : {src: data => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(data.label)},
                                cls   : ['op-label']
                            }]
                        }, {
                            module: Image,
                            bind  : {
                                alt: data => `${data.title} by ${data.artist}, ${data.scene} in ${data.pigments.text}`,
                                src: data => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(data.svg)
                            },
                            cls: ['op-jacket']
                        }]
                    }]
                }, {
                    module: Container,
                    cls   : ['op-proof-footer'],
                    layout: 'base',
                    items : [{
                        module   : Segmented,
                        ariaLabel: 'Preview',
                        bind     : {value: 'view'},
                        choices  : [{value: 'sleeve', text: 'Sleeve'}, {value: 'vinyl', text: 'Vinyl'}],
                        listeners: {change: 'updateEdition'},
                        reference: 'view'
                    }, {
                        module: Component,
                        bind  : {style: data => ({
                            '--op-paper': data.pigments.paper,
                            '--op-ink-a': data.pigments.blue,
                            '--op-ink-b': data.pigments.red,
                            '--op-key'  : data.pigments.dark
                        })},
                        cls : ['op-swatches'],
                        vdom: {'aria-hidden': true, cn: Array.from({length: 4}, () => ({tag: 'span'}))}
                    }]
                }]
            }, {
                module   : Container,
                cls      : ['op-panel', 'neo-density-comfortable'],
                layout   : 'base',
                reference: 'panel',
                items    : [{
                    module: Container,
                    cls   : ['op-panel-head'],
                    layout: 'base',
                    items : [{
                        module: Component,
                        tag   : 'h2',
                        text  : 'Press settings'
                    }, {
                        module   : ThemeSwitcher,
                        cls      : ['op-panel-switch'],
                        showText : false,
                        reference: 'panelScheme',
                        themes   : [...pair, 'neo-theme-neo-light', 'neo-theme-neo-dark'],
                        tooltip  : 'Change the panel theme'
                    }]
                }, {
                    module: Container,
                    cls   : ['op-edition'],
                    layout: 'base',
                    items : [{
                        module       : Text,
                        bind         : {value: 'title'},
                        clearable    : false,
                        labelPosition: 'top',
                        labelText    : 'Record title',
                        listeners    : {change: 'updateEdition'},
                        reference    : 'title',
                        maxLength    : 20
                    }, {
                        module       : Text,
                        bind         : {value: 'artist'},
                        clearable    : false,
                        labelPosition: 'top',
                        labelText    : 'Artist',
                        listeners    : {change: 'updateEdition'},
                        reference    : 'artist',
                        maxLength    : 24
                    }]
                }, {
                    module: Component,
                    cls   : ['op-section'],
                    text  : 'Artwork'
                }, {
                    module   : Segmented,
                    ariaLabel: 'Artwork',
                    bind     : {value: 'scene'},
                    choices  : [{value: 'waves', text: 'Waves'}, {value: 'peaks', text: 'Peaks'}, {value: 'orbit', text: 'Orbit'}],
                    cls      : ['op-art'],
                    listeners: {change: 'updateEdition'},
                    reference: 'scene'
                }, {
                    module       : ComboBox,
                    bind         : {value: 'ink'},
                    clearable    : false,
                    cls          : ['op-inks'],
                    displayField : 'text',
                    editable     : false,
                    labelPosition: 'top',
                    labelText    : 'Ink pair',
                    listeners    : {change: 'updateEdition'},
                    reference    : 'ink',
                    queryMode    : 'local',
                    store        : {
                        model: {fields: [
                            {name: 'id', type: 'String'},
                            {name: 'text', type: 'String'}
                        ]},
                        data: inks.map(({id, text}) => ({id, text}))
                    },
                    valueField: 'id'
                }, {
                    module       : Range,
                    bind         : {labelText: data => `Registration · ${data.offset} pt`, value: 'offset'},
                    cls          : ['op-offset'],
                    labelPosition: 'top',
                    listeners    : {change: 'updateEdition'},
                    reference    : 'offset',
                    maxValue     : 18,
                    minValue     : 0,
                    step         : 1,
                    useInputEvent: true
                }, {
                    module    : Switch,
                    bind      : {checked: 'screen'},
                    cls       : ['op-screen'],
                    hideLabel : true,
                    listeners : {change: 'updateEdition'},
                    reference : 'screen',
                    valueLabel: 'Halftone screen'
                }, {
                    module: Container,
                    cls   : ['op-actions'],
                    layout: 'base',
                    items : [{
                        module : Button,
                        handler: 'resetPress',
                        iconCls: 'fa-solid fa-rotate-left',
                        text   : 'Reset',
                        ui     : 'secondary'
                    }, {
                        module : Button,
                        handler: 'shuffle',
                        iconCls: 'fa-solid fa-shuffle',
                        text   : 'Remix',
                        ui     : 'primary'
                    }]
                }]
            }]
        }],
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * @member {Object} stateProvider
         * @reactive
         */
        stateProvider: {
            module  : StateProvider,
            data    : {...Controller.initialEdition},
            formulas: {
                label   : data => printLabel(data),
                pigments: data => inks.find(entry => entry.id === data.ink) || inks[0],
                svg     : data => printSleeve(data)
            }
        }
    }

    /**
     * @summary Start the console in the opposite scheme and let it keep its choice thereafter.
     */
    onConstructed() {
        super.onConstructed();
        let {controller, theme} = this,
            panel               = controller.getReference('panel');

        panel.theme = theme?.endsWith('-dark') ? pair[0] : pair[1];
        controller.getReference('panelScheme').target = panel
    }
}

export default Neo.setupClass(Viewport);
