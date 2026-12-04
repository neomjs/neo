import Fieldset    from '../../../../src/form/Fieldset.mjs';
import CheckBox    from '../../../../src/form/field/CheckBox.mjs';
import ChipField   from '../../../../src/form/field/Chip.mjs';
import ColorField  from '../../../../src/form/field/Color.mjs';
import ComboBox    from '../../../../src/form/field/ComboBox.mjs';
import Container   from '../../../../src/container/Base.mjs';
import Country     from '../../../../src/form/field/Country.mjs';
import DateField   from '../../../../src/form/field/Date.mjs';
import EmailField  from '../../../../src/form/field/Email.mjs';
import FileUpload  from '../../../../src/form/field/FileUpload.mjs';
import NumberField from '../../../../src/form/field/Number.mjs';
import Password    from '../../../../src/form/field/Password.mjs';
import Radio       from '../../../../src/form/field/Radio.mjs';
import RangeField  from '../../../../src/form/field/Range.mjs';
import SearchField from '../../../../src/form/field/Search.mjs';
import Select      from '../../../../src/form/field/Select.mjs';
import SwitchField from '../../../../src/form/field/Switch.mjs';
import TextField   from '../../../../src/form/field/Text.mjs';
import TextArea    from '../../../../src/form/field/TextArea.mjs';
import TimeField   from '../../../../src/form/field/Time.mjs';
import Card        from './Base.mjs';
import Row         from './Row.mjs';

const choices = {store: {model: {fields: [{name: 'id', type: 'String'}, {name: 'text', type: 'String'}]}, data: [
    {id: 'draft', text: 'Draft'}, {id: 'review', text: 'In review'}, {id: 'ready', text: 'Ready'}
]}};

function makeFormCard(name, title, purpose, docsClass, workbenchUrl, items) {
    return Neo.setupClass(class extends Card {
        static config = {
            /**
             * @member {String} className
             * @protected
             */
            className: `Neo.examples.theme.kitchenSink.card.${name}`,
            /**
             * @member {String} category='Inputs'
             * @reactive
             */
            category: 'Inputs',
            /**
             * @member {String} docsClass
             * @reactive
             */
            docsClass,
            /**
             * @member {Object} items
             * @reactive
             */
            items: {heading: {text: title}, purpose: {text: purpose}, body: {items}},
            /**
             * @member {String} span='1x1'
             * @reactive
             */
            span: '1x1',
            /**
             * @member {String} workbenchUrl
             * @reactive
             */
            workbenchUrl
        }
    })
}

export const TextEmailCard = makeFormCard('TextEmail', 'Text & Email', 'Edits short text and validates an email address.', 'Neo.form.field.Text', '../../form/field/text/index.html', [{module: Row, items: [
    {module: TextField, labelPosition: 'top', labelText: 'Project', value: 'Atlas', width: 190},
    {module: EmailField, labelPosition: 'top', labelText: 'Email', value: 'team@example.com', width: 190}
]}]);
export const NumberPasswordCard = makeFormCard('NumberPassword', 'Number & Password', 'Accepts numeric and protected values.', 'Neo.form.field.Number', '../../form/field/number/index.html', [{module: Row, items: [
    {module: NumberField, labelPosition: 'top', labelText: 'Seats', minValue: 1, value: 4, width: 170},
    {module: Password, labelPosition: 'top', labelText: 'Password', value: 'theme-demo', width: 170}
]}]);
export const SelectComboCard = makeFormCard('SelectCombo', 'Select & ComboBox', 'Chooses a status from native and searchable option lists.', 'Neo.form.field.ComboBox', '../../form/field/combobox/index.html', [{module: Row, items: [
    {module: Select, labelPosition: 'top', labelText: 'Priority', ...choices, value: 'review', width: 170},
    {module: ComboBox, displayField: 'text', labelPosition: 'top', labelText: 'Status', reference: 'status', value: 'draft', valueField: 'id', ...choices, width: 170}
]}]);
export const ChipSearchCard = makeFormCard('ChipSearch', 'ChipField & SearchField', 'Combines selected labels and a compact search query.', 'Neo.form.field.Chip', '../../form/field/chip/index.html', [{module: Row, items: [
    {module: ChipField, labelPosition: 'top', labelText: 'Labels', ...choices, value: ['draft'], width: 190},
    {module: SearchField, labelPosition: 'top', labelText: 'Search', placeholderText: 'Find a record', width: 190}
]}]);
export const DateTimeCard = makeFormCard('DateTime', 'Date & Time', 'Sets a calendar date and a time of day.', 'Neo.form.field.Date', '../../form/field/date/index.html', [{module: Row, items: [
    {module: DateField, labelPosition: 'top', labelText: 'Due date', value: '2026-12-04', width: 180},
    {module: TimeField, labelPosition: 'top', labelText: 'Start time', value: '10:30', width: 180}
]}]);
export const UploadColorCard = makeFormCard('UploadColor', 'File, Color & Country', 'Uploads a file and chooses a color and a country.', 'Neo.form.field.FileUpload', '../../form/field/fileUpload/index.html', [{module: Row, items: [
    {module: FileUpload, labelPosition: 'top', labelText: 'Attachment', width: 190},
    {module: ColorField, labelPosition: 'top', labelText: 'Accent', clearable: false, value: '#6750a4', width: 130},
    {module: Country, labelPosition: 'top', labelText: 'Country', value: 'germany', showFlags: true, width: 190}
]}]);
export const CheckRadioCard = makeFormCard('CheckRadio', 'CheckBox & Radio', 'Presents clear vertical groups for independent and exclusive choices.', 'Neo.form.field.CheckBox', '../../form/field/checkbox/index.html', [
    {module: Container, layout: {ntype: 'vbox', align: 'start'}, items: [
        {module: CheckBox, checked: true, labelText: 'Updates', valueLabel: 'Email me'},
        {module: CheckBox, labelText: 'Digest', valueLabel: 'Weekly summary'}
    ]},
    {module: Container, layout: {ntype: 'vbox', align: 'start'}, items: [
        {module: Radio, checked: true, labelText: 'Delivery', name: 'kitchen-sink-delivery', valueLabel: 'Express'},
        {module: Radio, name: 'kitchen-sink-delivery', valueLabel: 'Standard'}
    ]}
]);
export const SwitchRangeCard = makeFormCard('SwitchRange', 'Switch & Range', 'Toggles a preference and adjusts a continuous value.', 'Neo.form.field.Switch', '../../form/field/switch/index.html', [{module: Row, items: [
    {module: SwitchField, checked: true, labelText: 'Notifications', valueLabel: 'On'},
    {module: RangeField, labelText: 'Volume', maxValue: 100, minValue: 0, value: 60, width: 210}
]}]);
export const FieldsetTextAreaCard = makeFormCard('FieldsetTextArea', 'Fieldset & TextArea', 'Groups related fields and provides space for longer notes.', 'Neo.form.Fieldset', '../../form/fieldset/index.html', [{module: Fieldset, itemDefaults: {module: TextField, labelPosition: 'top'}, title: 'Shipping', items: [
    {labelText: 'Street', value: 'Harbour Road 3'}, {labelText: 'Country', value: 'Germany'}
]}, {module: TextArea, height: 70, labelPosition: 'top', labelText: 'Notes', value: 'Leave at reception.'}]);
