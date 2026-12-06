import Button    from '../../../src/button/Base.mjs';
import Component from '../../../src/component/Base.mjs';
import Container from '../../../src/container/Base.mjs';
import TextArea  from '../../../src/form/field/TextArea.mjs';

/**
 * @summary Interactive A2UI 1.0 JSONL stream editor, preset loader, URL hash sharer, live-state
 * JSON Blueprint / `toJSON()` / `VDOM+VNode` / ESM exporter, and side-by-side Live Copy spawner
 * for The Glass House.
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
            }]
        }, {
            module: Container,
            cls   : ['neo-example-glasshouse-stream-bar', 'neo-example-glasshouse-export-bar'],
            flex  : 'none',
            layout: {align: 'center', ntype: 'hbox', wrap: 'wrap'},
            items : [{
                module   : Button,
                cls      : ['neo-example-glasshouse-spawn-btn'],
                handler  : 'onSpawnLiveCopy',
                reference: 'spawn-live-copy-btn',
                text     : 'Spawn Live Copy'
            }, {
                module : Button,
                handler: 'onExportBlueprint',
                text   : 'Export JSON'
            }, {
                module : Button,
                handler: 'onExportLiveTree',
                text   : 'toJSON()'
            }, {
                module : Button,
                handler: 'onExportVdomVnode',
                text   : 'VDOM/VNode'
            }, {
                module : Button,
                handler: 'onExportModule',
                text   : '.mjs'
            }]
        }, {
            module   : Component,
            cls      : ['neo-example-glasshouse-stream-status'],
            flex     : 'none',
            html     : 'Edit or apply any A2UI 1.0 / v0.8 JSONL envelope — or export live mutated state as JSON Blueprint, toJSON(), VDOM/VNode, or .mjs.',
            reference: 'stream-status'
        }, {
            module       : TextArea,
            cls          : ['neo-example-glasshouse-code-field', 'neo-example-glasshouse-jsonl-field'],
            flex         : '0 0 116px',
            labelPosition: 'top',
            labelText    : 'A2UI 1.0 / v0.8 JSONL Stream',
            reference    : 'jsonl-editor',
            rows         : 4
        }, {
            module       : TextArea,
            cls          : ['neo-example-glasshouse-code-field', 'neo-example-glasshouse-export-field'],
            flex         : 1,
            labelPosition: 'top',
            labelText    : 'Exported Live State (JSON Blueprint / toJSON / VDOM / .mjs)',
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
