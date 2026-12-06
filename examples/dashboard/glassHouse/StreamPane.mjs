import Button    from '../../../src/button/Base.mjs';
import Component from '../../../src/component/Base.mjs';
import Container from '../../../src/container/Base.mjs';
import TextArea  from '../../../src/form/field/TextArea.mjs';

/**
 * @summary Interactive A2UI 1.0 JSONL stream editor, preset loader, URL hash sharer, and standalone
 * `Neo.setupClass` ESM module exporter pane for The Glass House.
 * @class Neo.examples.dashboard.glassHouse.StreamPane
 * @extends Neo.container.Base
 */
class StreamPane extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.StreamPane'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.StreamPane',
        /**
         * @member {String[]} cls=['neo-example-glasshouse-stream']
         * @reactive
         */
        cls: ['neo-example-glasshouse-stream'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['neo-example-glasshouse-stream-bar'],
            flex  : 'none',
            layout: {align: 'center', ntype: 'hbox', wrap: 'wrap'},
            items : [{
                module : Button,
                cls    : ['neo-example-glasshouse-apply-btn'],
                handler: 'onApplyJsonl',
                text   : 'Apply JSONL'
            }, {
                module : Button,
                handler: 'onLoadTelemetryPreset',
                text   : 'Patch'
            }, {
                module : Button,
                handler: 'onLoadV08Preset',
                text   : 'v0.8'
            }, {
                module : Button,
                handler: 'onLoadMalformedPreset',
                text   : 'Malformed'
            }, {
                module: Component,
                cls   : ['neo-example-glasshouse-bar-divider'],
                flex  : 'none'
            }, {
                module : Button,
                handler: 'onShareUrl',
                text   : 'Share URL'
            }, {
                module : Button,
                handler: 'onExportModule',
                text   : 'Export .mjs'
            }]
        }, {
            module   : Component,
            cls      : ['neo-example-glasshouse-stream-status'],
            flex     : 'none',
            html     : 'Edit or apply any A2UI 1.0 / v0.8 JSONL envelope — existing live components patch in place.',
            reference: 'stream-status'
        }, {
            module       : TextArea,
            cls          : ['neo-example-glasshouse-code-field', 'neo-example-glasshouse-jsonl-field'],
            flex         : '0 0 132px',
            labelPosition: 'top',
            labelText    : 'A2UI 1.0 / v0.8 JSONL Stream',
            reference    : 'jsonl-editor',
            rows         : 5
        }, {
            module       : TextArea,
            cls          : ['neo-example-glasshouse-code-field', 'neo-example-glasshouse-export-field'],
            flex         : 1,
            labelPosition: 'top',
            labelText    : 'Exported Neo.setupClass ESM Module / Share Hash',
            readOnly     : true,
            reference    : 'export-output',
            rows         : 14
        }],
        /**
         * @member {Object} layout={align:'stretch',ntype:'vbox'}
         * @reactive
         */
        layout: {align: 'stretch', ntype: 'vbox'}
    }
}

export default Neo.setupClass(StreamPane);
