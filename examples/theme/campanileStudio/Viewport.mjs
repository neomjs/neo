import Button       from '../../../src/button/Base.mjs';
import Component    from '../../../src/component/Base.mjs';
import Container    from '../../../src/container/Base.mjs';
import BaseViewport from '../../../src/container/Viewport.mjs';
import Range        from '../../../src/form/field/Range.mjs';
import Switch       from '../../../src/form/field/Switch.mjs';
import TextArea     from '../../../src/form/field/TextArea.mjs';
import Controller   from './ViewportController.mjs';

/**
 * @summary Mounts the Mills Hall Campanile elevation plate, tier selector and proportion bench.
 * @class Neo.examples.theme.campanileStudio.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.campanileStudio.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.campanileStudio.Viewport',
        /**
         * @member {String[]} cls=['campanile-studio']
         */
        cls: ['campanile-studio'],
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
            cls   : ['campanile-mast'],
            layout: 'base',
            items : [{
                module: Component,
                cls   : ['campanile-brand'],
                vdom  : {cn: [
                    {tag: 'span', cls: ['campanile-brand-mark'], 'aria-hidden': true},
                    {tag: 'span', text: 'Campanile Studio'}
                ]}
            }, {
                module: Container,
                cls   : ['campanile-schemes'],
                layout: 'base',
                role  : 'group',
                vdom  : {'aria-label': 'Color scheme'},
                items : [{
                    module   : Button,
                    handler  : 'chooseLight',
                    reference: 'lightScheme',
                    text     : 'Light'
                }, {
                    module   : Button,
                    handler  : 'chooseDark',
                    reference: 'darkScheme',
                    text     : 'Dark'
                }]
            }]
        }, {
            module: Container,
            cls   : ['campanile-workspace'],
            layout: 'base',
            items : [{
                module: Component,
                cls   : ['campanile-heading'],
                vdom  : {cn: [
                    {tag: 'p', cls: ['campanile-caption'], text: 'Architectural elevation · 1904'},
                    {tag: 'h1', text: 'Mills Hall Campanile'},
                    {tag: 'p', cls: ['campanile-subtitle'], text: 'Reinforced-concrete masonry study — three tiers, live bay proportions'}
                ]}
            }, {
                module: Container,
                cls   : ['campanile-layout'],
                layout: 'base',
                items : [{
                    module: Container,
                    cls   : ['campanile-study'],
                    layout: 'base',
                    items : [{
                        module: Container,
                        cls   : ['campanile-surface', 'campanile-plate'],
                        layout: 'base',
                        items : [{
                            module: Container,
                            cls   : ['campanile-plate-heading'],
                            layout: 'base',
                            items : [{
                                module: Component,
                                tag   : 'h2',
                                text  : 'Elevation study'
                            }, {
                                module   : Component,
                                cls      : ['campanile-ratio-readout'],
                                reference: 'ratioReadout',
                                tag      : 'span'
                            }]
                        }, {
                            module   : Component,
                            cls      : ['campanile-elevation'],
                            reference: 'elevation'
                        }, {
                            module   : Component,
                            cls      : ['campanile-plate-legend'],
                            reference: 'plateLegend'
                        }]
                    }, {
                        module: Container,
                        cls   : ['campanile-surface', 'campanile-tiers'],
                        layout: 'base',
                        items : [{
                            module: Component,
                            tag   : 'h2',
                            text  : 'Structural tiers'
                        }, {
                            module   : Container,
                            cls      : ['campanile-tier-list'],
                            layout   : 'base',
                            reference: 'tierList'
                        }]
                    }]
                }, {
                    module: Container,
                    cls   : ['campanile-surface', 'campanile-bench'],
                    layout: 'base',
                    items : [{
                        module: Component,
                        tag   : 'h2',
                        text  : 'Proportion bench'
                    }, {
                        module   : Component,
                        cls      : ['campanile-tier-meta'],
                        reference: 'tierMeta'
                    }, {
                        module   : Component,
                        cls      : ['campanile-tier-title'],
                        reference: 'tierTitle',
                        tag      : 'h3'
                    }, {
                        module: Container,
                        cls   : ['campanile-sliders'],
                        layout: 'base',
                        items : [{
                            module       : Range,
                            labelPosition: 'top',
                            labelText    : 'Bay span (20 ft)',
                            listeners    : {change: 'onProportionChange'},
                            maxValue     : 26,
                            minValue     : 14,
                            name         : 'baySpan',
                            reference    : 'spanField',
                            stepSize     : 1,
                            useInputEvent: true,
                            value        : 20
                        }, {
                            module       : Range,
                            labelPosition: 'top',
                            labelText    : 'Arch rise (45%)',
                            listeners    : {change: 'onProportionChange'},
                            maxValue     : 65,
                            minValue     : 25,
                            name         : 'archRise',
                            reference    : 'archField',
                            stepSize     : 5,
                            useInputEvent: true,
                            value        : 45
                        }, {
                            module       : Range,
                            labelPosition: 'top',
                            labelText    : 'Wall batter (8 in)',
                            listeners    : {change: 'onProportionChange'},
                            maxValue     : 14,
                            minValue     : 2,
                            name         : 'batter',
                            reference    : 'batterField',
                            stepSize     : 1,
                            useInputEvent: true,
                            value        : 8
                        }]
                    }, {
                        module: Container,
                        cls   : ['campanile-toggles'],
                        layout: 'base',
                        items : [{
                            module    : Switch,
                            checked   : true,
                            hideLabel : true,
                            listeners : {change: 'onOverlayChange'},
                            name      : 'showDimensions',
                            reference : 'dimensionsSwitch',
                            valueLabel: 'Dimension lines'
                        }, {
                            module    : Switch,
                            checked   : true,
                            hideLabel : true,
                            listeners : {change: 'onOverlayChange'},
                            name      : 'showKeystones',
                            reference : 'keystonesSwitch',
                            valueLabel: 'Keystone seams'
                        }]
                    }, {
                        module       : TextArea,
                        cls          : ['campanile-spec'],
                        labelPosition: 'top',
                        labelText    : 'Field specification',
                        listeners    : {change: 'onSpecChange'},
                        reference    : 'specNotes'
                    }, {
                        module: Container,
                        cls   : ['campanile-bench-actions'],
                        layout: 'base',
                        items : [{
                            module   : Component,
                            cls      : ['campanile-spec-state'],
                            reference: 'status',
                            role     : 'status'
                        }, {
                            module   : Button,
                            disabled : true,
                            handler  : 'saveSpec',
                            reference: 'save',
                            text     : 'Record spec',
                            ui       : 'primary'
                        }]
                    }]
                }]
            }]
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base'
    }

    /**
     * @summary Seeds the structural tier selector, SVG elevation and proportion bench after mount setup.
     */
    onConstructed() {
        super.onConstructed();
        this.controller.initializeStudio()
    }
}

export default Neo.setupClass(Viewport);
