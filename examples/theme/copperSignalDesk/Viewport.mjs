import Button       from '../../../src/button/Base.mjs';
import Component    from '../../../src/component/Base.mjs';
import Container    from '../../../src/container/Base.mjs';
import BaseViewport from '../../../src/container/Viewport.mjs';
import TextArea     from '../../../src/form/field/TextArea.mjs';
import Controller   from './ViewportController.mjs';

/**
 * @summary Puts a recording's waveform, cue list and notes editor in one mounted view.
 * @class Neo.examples.theme.copperSignalDesk.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.copperSignalDesk.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.copperSignalDesk.Viewport',
        /**
         * @member {String[]} cls=['signal-desk']
         */
        cls: ['signal-desk'],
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
            cls   : ['signal-mast'],
            layout: 'base',
            items : [{
                module: Component,
                cls   : ['signal-brand'],
                vdom  : {cn: [
                    {tag: 'span', cls: ['signal-brand-mark'], 'aria-hidden': true},
                    {tag: 'span', text: 'Copper Signal Desk'}
                ]}
            }, {
                module: Container,
                cls   : ['signal-schemes'],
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
            cls   : ['signal-workspace'],
            layout: 'base',
            items : [{
                module: Component,
                cls   : ['signal-heading'],
                vdom  : {cn: [
                    {tag: 'p', cls: ['signal-caption'], text: 'Field recording'},
                    {tag: 'h1', text: 'North Jetty'},
                    {tag: 'p', cls: ['signal-recording-info'], text: 'Synthetic waveform · 1:20 · 4 cues'}
                ]}
            }, {
                module: Container,
                cls   : ['signal-layout'],
                layout: 'base',
                items : [{
                    module: Container,
                    cls   : ['signal-recording'],
                    layout: 'base',
                    items : [{
                        module: Container,
                        cls   : ['signal-surface', 'signal-chart'],
                        layout: 'base',
                        items : [{
                            module: Component,
                            cls   : ['signal-chart-heading'],
                            vdom  : {cn: [
                                {tag: 'h2', text: 'Waveform'},
                                {tag: 'span', text: 'Amplitude'}
                            ]}
                        }, {
                            module   : Component,
                            cls      : ['signal-waveform'],
                            reference: 'waveform',
                            role     : 'img'
                        }, {
                            module: Component,
                            cls   : ['signal-axis'],
                            vdom  : {cn: [
                                {tag: 'span', text: '0:00'},
                                {tag: 'span', text: '0:20'},
                                {tag: 'span', text: '0:40'},
                                {tag: 'span', text: '1:00'},
                                {tag: 'span', text: '1:20'}
                            ]}
                        }]
                    }, {
                        module: Container,
                        cls   : ['signal-surface', 'signal-cues'],
                        layout: 'base',
                        items : [{
                            module: Component,
                            tag   : 'h2',
                            text  : 'Cues'
                        }, {
                            module   : Container,
                            cls      : ['signal-cue-list'],
                            layout   : 'base',
                            reference: 'cueList'
                        }]
                    }]
                }, {
                    module: Container,
                    cls   : ['signal-surface', 'signal-editor'],
                    layout: 'base',
                    items : [{
                        module: Component,
                        tag   : 'h2',
                        text  : 'Cue notes'
                    }, {
                        module   : Component,
                        cls      : ['signal-cue-meta'],
                        reference: 'cueMeta'
                    }, {
                        module   : Component,
                        cls      : ['signal-cue-title'],
                        reference: 'cueTitle',
                        tag      : 'h3'
                    }, {
                        module       : TextArea,
                        cls          : ['signal-notes'],
                        labelPosition: 'top',
                        labelText    : 'Notes',
                        listeners    : {change: 'onNoteChange'},
                        reference    : 'notes'
                    }, {
                        module: Container,
                        cls   : ['signal-editor-actions'],
                        layout: 'base',
                        items : [{
                            module   : Component,
                            cls      : ['signal-note-state'],
                            reference: 'status',
                            role     : 'status'
                        }, {
                            module   : Button,
                            disabled : true,
                            handler  : 'saveNote',
                            reference: 'save',
                            text     : 'Save note',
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
     * @summary Seeds the cues after the note editor and chart have been constructed.
     */
    onConstructed() {
        super.onConstructed();
        this.controller.initializeDesk()
    }
}

export default Neo.setupClass(Viewport);
