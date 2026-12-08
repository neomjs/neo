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

/**
 * @summary Builds a Kitchen Sink input-category card blueprint.
 * @param {String}      title
 * @param {String}      purpose
 * @param {String}      docsClass
 * @param {String|null} workbenchUrl
 * @param {Object[]}    items
 * @returns {Object}
 */
function makeFormCard(title, purpose, docsClass, workbenchUrl, items) {
    return {
        module  : Card,
        category: 'Inputs',
        docsClass,
        items   : {heading: {text: title}, purpose: {text: purpose}, body: {items}},
        span    : '1x1',
        workbenchUrl
    }
}

export const TextEmailCard = makeFormCard('Text & Email', 'Edits short text and validates an email address.', 'Neo.form.field.Text', '../../form/field/text/index.html', [{module: Row, items: [
    {module: TextField, labelPosition: 'top', labelText: 'Project', value: 'Atlas', width: 190},
    {module: TextField, labelPosition: 'top', labelText: 'Owner', placeholderText: 'Add an owner', width: 190},
    {module: EmailField, labelPosition: 'top', labelText: 'Email', reference: 'invalid-email', value: 'atlas@', width: 190},
    {module: TextField, disabled: true, labelPosition: 'top', labelText: 'Locked', value: 'Reference value', width: 190},
    {module: TextField, labelPosition: 'inline', labelText: 'Inline label', value: 'Filled', width: 190},
    {module: TextField, clearable: true, labelPosition: 'inline', labelText: 'Clearable', value: 'Clear me', width: 190}
]}]);
export const NumberPasswordCard = makeFormCard('Number & Password', 'Accepts numeric and protected values.', 'Neo.form.field.Number', '../../form/field/number/index.html', [{module: Row, items: [
    {module: NumberField, labelPosition: 'top', labelText: 'Seats', minValue: 1, value: 4, width: 170},
    {module: Password, labelPosition: 'top', labelText: 'Password', value: 'theme-demo', width: 170}
]}]);
export const SelectComboCard = makeFormCard('Select & ComboBox', 'Chooses a status from native and searchable option lists.', 'Neo.form.field.ComboBox', '../../form/field/combobox/index.html', [{module: Row, items: [
    {module: Select, displayField: 'text', labelPosition: 'top', labelText: 'Priority', ...choices, value: 'review', width: 170},
    {module: ComboBox, displayField: 'text', labelPosition: 'top', labelText: 'Status', reference: 'status', value: 'draft', valueField: 'id', ...choices, width: 170}
]}]);
export const ChipSearchCard = makeFormCard('ChipField & SearchField', 'Combines selected labels and a compact search query.', 'Neo.form.field.Chip', '../../form/field/chip/index.html', [{module: Row, items: [
    {module: ChipField, displayField: 'text', labelPosition: 'top', labelText: 'Labels', ...choices, value: ['draft'], valueField: 'id', width: 190},
    {module: SearchField, labelPosition: 'top', labelText: 'Search', placeholderText: 'Find a record', width: 190}
]}]);
export const DateTimeCard = makeFormCard('Date & Time', 'Sets a calendar date and a time of day.', 'Neo.form.field.Date', '../../form/field/date/index.html', [{module: Row, items: [
    {module: DateField, labelPosition: 'top', labelText: 'Due date', value: '2026-12-04', width: 180},
    {module: TimeField, labelPosition: 'top', labelText: 'Start time', value: '10:30', width: 180}
]}]);
export const UploadColorCard = makeFormCard('File, Color & Country', 'Uploads a file and chooses a color and a country.', 'Neo.form.field.FileUpload', '../../form/field/fileUpload/index.html', [{module: Row, items: [
    {module: FileUpload, labelPosition: 'top', labelText: 'Attachment', width: 190},
    {
        module       : ColorField,
        clearable    : false,
        labelPosition: 'top',
        labelText    : 'Accent',
        store        : {
            model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]},
            data : [{id: 'violet', name: '#6750a4'}, {id: 'green', name: '#146c60'}, {id: 'red', name: '#b3261e'}]
        },
        value: 'violet',
        width: 130
    },
    {module: Country, labelPosition: 'top', labelText: 'Country', value: 'germany', showFlags: true, width: 190}
]}]);
export const CheckRadioCard = makeFormCard('CheckBox & Radio', 'Presents clear vertical groups for independent and exclusive choices.', 'Neo.form.field.CheckBox', '../../form/field/checkbox/index.html', [
    {module: Container, layout: {ntype: 'vbox', align: 'start'}, items: [
        {module: CheckBox, checked: true, labelText: 'Updates', valueLabel: 'Email me'},
        {module: CheckBox, labelText: 'Digest', valueLabel: 'Weekly summary'}
    ]},
    {module: Container, layout: {ntype: 'vbox', align: 'start'}, items: [
        {module: Radio, checked: true, labelText: 'Delivery', name: 'kitchen-sink-delivery', valueLabel: 'Express'},
        {module: Radio, hideLabel: true, name: 'kitchen-sink-delivery', valueLabel: 'Standard'}
    ]}
]);
export const SwitchRangeCard = makeFormCard('Switch & Range', 'Toggles a preference and adjusts a continuous value.', 'Neo.form.field.Switch', '../../form/field/switch/index.html', [{module: Row, items: [
    {module: SwitchField, checked: true, labelText: 'Notifications', valueLabel: 'On'},
    {module: RangeField, labelText: 'Volume', maxValue: 100, minValue: 0, value: 60, width: 210}
]}]);
export const FieldsetTextAreaCard = makeFormCard('Fieldset & TextArea', 'Groups related fields and provides space for longer notes.', 'Neo.form.Fieldset', '../../form/fieldset/index.html', [{module: Fieldset, itemDefaults: {module: TextField, labelPosition: 'top'}, title: 'Shipping', items: [
    {labelText: 'Street', value: 'Harbour Road 3'}, {labelText: 'Country', value: 'Germany'}
]}, {module: TextArea, height: 70, labelPosition: 'top', labelText: 'Notes', value: 'Leave at reception.'}]);
