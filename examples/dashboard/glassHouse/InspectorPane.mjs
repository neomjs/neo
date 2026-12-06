import Button      from '../../../src/button/Base.mjs';
import Component   from '../../../src/component/Base.mjs';
import Container   from '../../../src/container/Base.mjs';
import EventRecord from './EventRecord.mjs';
import List        from '../../../src/list/Base.mjs';

/**
 * @summary Neural Link possession cockpit showing rival-lab writer locks, real `WriteGuard` collision
 * receipts, per-writer `TransactionService` Undo/Redo time-travel, and the live event tape.
 * @class Neo.examples.dashboard.glassHouse.InspectorPane
 * @extends Neo.container.Base
 */
class InspectorPane extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.InspectorPane'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.InspectorPane',
        /**
         * @member {String[]} cls=['neo-example-glasshouse-inspector']
         * @reactive
         */
        cls: ['neo-example-glasshouse-inspector'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module   : Component,
            cls      : ['neo-example-glasshouse-writers'],
            flex     : 'none',
            html     : '',
            reference: 'writer-strip'
        }, {
            module   : Component,
            cls      : ['neo-example-glasshouse-lock-banner'],
            flex     : 'none',
            html     : 'Ready — click <b>Play Choreography</b> or <b>Step Next</b> to drive live Neural Link possession.',
            reference: 'lock-banner'
        }, {
            module: Container,
            cls   : ['neo-example-glasshouse-tx-bar'],
            flex  : 'none',
            layout: {align: 'center', ntype: 'hbox', wrap: 'wrap'},
            items : [{
                module   : Button,
                disabled : true,
                handler  : 'onUndoGemini',
                reference: 'undo-gemini-btn',
                text     : 'Undo Gemini (0)'
            }, {
                module   : Button,
                disabled : true,
                handler  : 'onRedoGemini',
                reference: 'redo-gemini-btn',
                text     : 'Redo Gemini (0)'
            }, {
                module   : Button,
                disabled : true,
                handler  : 'onUndoGpt',
                reference: 'undo-gpt-btn',
                text     : 'Undo GPT (0)'
            }, {
                module   : Button,
                disabled : true,
                handler  : 'onReleaseLocks',
                reference: 'release-locks-btn',
                text     : 'Release Locks'
            }]
        }, {
            module          : List,
            cls             : ['neo-example-glasshouse-tape'],
            disableSelection: true,
            displayField    : 'text',
            flex            : 1,
            reference       : 'event-tape',
            store           : {
                data : [],
                model: EventRecord
            }
        }],
        /**
         * @member {Object} layout={align:'stretch',ntype:'vbox'}
         * @reactive
         */
        layout: {align: 'stretch', ntype: 'vbox'}
    }
}

export default Neo.setupClass(InspectorPane);
