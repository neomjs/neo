import Fieldset    from '../../../../src/form/Fieldset.mjs';
import CheckBox    from '../../../../src/form/field/CheckBox.mjs';
import ComboBox    from '../../../../src/form/field/ComboBox.mjs';
import DateField   from '../../../../src/form/field/Date.mjs';
import EmailField  from '../../../../src/form/field/Email.mjs';
import Radio       from '../../../../src/form/field/Radio.mjs';
import RangeField  from '../../../../src/form/field/Range.mjs';
import SwitchField from '../../../../src/form/field/Switch.mjs';
import TextField   from '../../../../src/form/field/Text.mjs';
import TextArea    from '../../../../src/form/field/TextArea.mjs';
import Card        from './Base.mjs';
import Row         from './Row.mjs';

/**
 * @summary Fields with top and inline labels, filled, empty, invalid and disabled, with pickers, toggles, a range, a
 * text area and a collapsible fieldset.
 * @class Neo.examples.theme.kitchenSink.card.Form
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class FormCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Form'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Form',
        /**
         * @member {String} category='Inputs'
         * @reactive
         */
        category: 'Inputs',
        /**
         * @member {String} docsClass='Neo.form.Container'
         * @reactive
         */
        docsClass: 'Neo.form.Container',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Form'},
            purpose: {text: 'Takes input: labels, values, pickers, toggles, validation and grouping.'},
            body   : {items: [{
                module: Row,
                items : [
                    {module: TextField, labelPosition: 'top', labelText: 'Project', value: 'Atlas', width: 200},
                    {module: TextField, labelPosition: 'top', labelText: 'Owner', placeholderText: 'Add an owner', width: 200},
                    {module: EmailField, labelPosition: 'top', labelText: 'Email', reference: 'invalid-email', value: 'atlas@', width: 200},
                    {module: TextField, disabled: true, labelPosition: 'top', labelText: 'Locked', value: 'Reference value', width: 200}
                ]
            }, {
                module: Row,
                items : [
                    {module: TextField, labelPosition: 'inline', labelText: 'Inline label', value: 'Filled', width: 200},
                    {module: TextField, clearable: true, labelPosition: 'inline', labelText: 'Clearable', value: 'Clear me', width: 200},
                    {module: DateField, labelPosition: 'top', labelText: 'Due', value: '2026-12-01', width: 200},
                    {
                        module       : ComboBox,
                        displayField : 'text',
                        labelPosition: 'top',
                        labelText    : 'Status',
                        value        : 'draft',
                        valueField   : 'id',
                        width        : 200,
                        store        : {
                            model: {fields: [
                                {name: 'id', type: 'String'},
                                {name: 'text', type: 'String'}
                            ]},
                            data : [
                                {id: 'draft', text: 'Draft'},
                                {id: 'review', text: 'In review'},
                                {id: 'ready', text: 'Ready'}
                            ]
                        }
                    }
                ]
            }, {
                module: Row,
                items : [
                    {module: CheckBox, checked: true, labelText: 'Updates', valueLabel: 'Email me'},
                    {module: CheckBox, disabled: true, labelText: 'Locked', valueLabel: 'Disabled'},
                    {module: Radio, checked: true, labelText: 'Delivery', name: 'kitchen-sink-delivery', valueLabel: 'Express'},
                    {module: Radio, hideLabel: true, name: 'kitchen-sink-delivery', valueLabel: 'Standard'},
                    {module: SwitchField, checked: true, labelText: 'Notifications'},
                    {module: RangeField, labelText: 'Volume', maxValue: 100, minValue: 0, value: 60, width: 220}
                ]
            }, {
                module: Row,
                items : [{
                    module      : Fieldset,
                    itemDefaults: {module: TextField, labelPosition: 'top'},
                    title       : 'Shipping',
                    width       : 300,
                    items       : [
                        {labelText: 'Street', value: 'Harbour Road 3'},
                        {disabled: true, labelText: 'Country', value: 'Germany'}
                    ]
                }, {
                    module       : TextArea,
                    height       : 120,
                    labelPosition: 'top',
                    labelText    : 'Notes',
                    value        : 'Two lines\nof notes',
                    width        : 300
                }]
            }]}
        },
        /**
         * @member {String} span='2x2'
         * @reactive
         */
        span: '2x2',
        /**
         * @member {String} workbenchUrl='../../form/validation/index.html'
         * @reactive
         */
        workbenchUrl: '../../form/validation/index.html'
    }

    /**
     * @summary Shows the invalid state the way a failed submit leaves it.
     */
    onConstructed() {
        super.onConstructed();
        this.down({reference: 'invalid-email'}).validate(false)
    }
}

export default Neo.setupClass(FormCard);
