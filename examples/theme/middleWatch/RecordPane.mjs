import Button      from '../../../src/button/Base.mjs';
import ComboBox    from '../../../src/form/field/ComboBox.mjs';
import Component   from '../../../src/component/Base.mjs';
import Container   from '../../../src/container/Base.mjs';
import LogList     from './LogList.mjs';
import NumberField from '../../../src/form/field/Number.mjs';
import Pane        from './Pane.mjs';
import TextArea    from '../../../src/form/field/TextArea.mjs';
import TextField   from '../../../src/form/field/Text.mjs';
import Trend       from './Trend.mjs';

/**
 * @summary The selected thread's record: what it is, its values as a form, its readings and its log.
 *
 * Each field is named after the record field it edits and reports a change to the desk, which writes it to the
 * record. A field's clean value is the record's saved one, so the field stays dirty for as long as the edit is open.
 *
 * @class Neo.examples.theme.middleWatch.RecordPane
 * @extends Neo.examples.theme.middleWatch.Pane
 */
class RecordPane extends Pane {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.RecordPane'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.RecordPane',
        /**
         * @member {String[]} cls=['mw-record']
         */
        cls: ['mw-record'],
        /**
         * @member {Object} itemDefaults
         */
        itemDefaults: {
            module: Component
        },
        /**
         * @member {Object[]} items
         */
        items: [{
            bind: {text: 'kicker'},
            cls : ['mw-caps', 'mw-record-kicker']
        }, {
            bind: {text: 'heading'},
            cls : ['mw-record-title'],
            tag : 'h3'
        }, {
            bind: {text: 'opened'},
            cls : ['mw-record-meta']
        }, {
            module: Container,
            cls   : ['mw-form'],
            layout: 'base',

            itemDefaults: {
                module       : TextField,
                clearable    : false,
                labelPosition: 'top',
                listeners    : {change: 'onFieldChange'}
            },

            items: [{
                module        : ComboBox,
                forceSelection: true,
                labelText     : 'State',
                name          : 'state',
                reference     : 'field-state',
                store         : {
                    data: [
                        {id: 'open',    name: 'Open'},
                        {id: 'carried', name: 'Carried over'},
                        {id: 'tied',    name: 'Tied'}
                    ]
                }
            }, {
                module            : NumberField,
                bind              : {labelText: data => data.unit ? `Reading (${data.unit})` : 'Reading'},
                maxValue          : 1000,
                minValue          : -100,
                name              : 'reading',
                reference         : 'field-reading',
                stepSize          : 0.1,
                useLocalizedFormat: true,
                useSpinButtons    : false
            }, {
                inputPattern   : /^([01]\d|2[0-3]):[0-5]\d$/,
                labelText      : 'Next check',
                name           : 'nextCheck',
                placeholderText: 'HH:MM',
                reference      : 'field-nextCheck'
            }, {
                labelText: 'With',
                name     : 'heldBy',
                reference: 'field-heldBy'
            }, {
                module            : NumberField,
                bind              : {labelText: data => data.unit ? `Limit (${data.unit})` : 'Limit'},
                maxValue          : 1000,
                minValue          : -100,
                name              : 'limit',
                reference         : 'field-limit',
                stepSize          : 0.1,
                useLocalizedFormat: true,
                useSpinButtons    : false
            }, {
                labelText: 'Planned',
                name     : 'planned',
                reference: 'field-planned'
            }]
        }, {
            module: Container,
            cls   : ['mw-two'],
            layout: 'base',

            items: [{
                module       : TextArea,
                cls          : ['mw-note'],
                labelPosition: 'top',
                labelText    : 'For the relief',
                listeners    : {change: 'onFieldChange'},
                name         : 'note',
                reference    : 'field-note',
                rows         : 4
            }, {
                module: Container,
                bind  : {hidden: data => !data.hasReadings},
                cls   : ['mw-trend'],
                layout: 'base',

                items: [{
                    module: Component,
                    bind  : {text: 'trendLabel'},
                    cls   : ['mw-caps']
                }, {
                    module: Container,
                    cls   : ['mw-trend-card'],
                    layout: 'base',

                    items: [{
                        module: Trend,
                        bind  : {limit: 'limit', times: 'readingAt', values: 'readings'}
                    }, {
                        module: Component,
                        bind  : {cls: data => data.breached ? ['mw-trend-last', 'mw-breached'] : ['mw-trend-last'], text: 'lastReading'}
                    }, {
                        module: Component,
                        bind  : {text: 'limitText'},
                        cls   : ['mw-trend-limit']
                    }]
                }]
            }]
        }, {
            module: LogList,
            bind  : {store: 'stores.log'}
        }, {
            module: Container,
            cls   : ['mw-actions'],
            layout: 'base',

            items: [{
                module : Button,
                bind   : {disabled: data => !data.canTie},
                handler: 'onTieClick',
                text   : 'Tie this thread'
            }, {
                module : Button,
                bind   : {disabled: data => !data.canCarry},
                handler: 'onCarryClick',
                text   : 'Carry over',
                ui     : 'ghost'
            }, {
                module: Component,
                bind  : {text: 'hint'},
                cls   : ['mw-hint'],
                role  : 'status'
            }]
        }]
    }
}

export default Neo.setupClass(RecordPane);
