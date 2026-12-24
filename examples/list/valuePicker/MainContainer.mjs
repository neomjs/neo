import ConfigurationViewport from '../../ConfigurationViewport.mjs';
import NumberField           from '../../../src/form/field/Number.mjs';
import Store                 from '../../../src/data/Store.mjs';
import TextField             from '../../../src/form/field/Text.mjs';
import ValuePicker           from '../../../src/list/ValuePicker.mjs';

/**
 * @summary Filter a reading list by format. Selected formats stay visible even when the search or match cap changes.
 * @class Neo.examples.list.valuePicker.MainContainer
 * @extends Neo.examples.ConfigurationViewport
 */
class MainContainer extends ConfigurationViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.list.valuePicker.MainContainer'
         */
        className    : 'Neo.examples.list.valuePicker.MainContainer',
        /**
         * @member {String} componentName='Reading formats'
         */
        componentName: 'Reading formats',
        /**
         * @member {Number} configItemLabelWidth=168
         */
        configItemLabelWidth: 168,
        /**
         * @member {Number} configItemWidth=300
         */
        configItemWidth: 300,
        /**
         * @member {String} description
         */
        description: 'Check a format, then search. Checked formats stay visible.'
    }

    /**
     * @returns {Object[]} The search and cap change the options, not the selection.
     */
    createConfigurationComponents() {
        let me = this;

        return [{
            module   : TextField,
            clearable: true,
            labelText: 'searchValue',
            listeners: {change: me.onConfigChange.bind(me, 'searchValue')},
            value    : me.exampleComponent.searchValue
        }, {
            module   : NumberField,
            labelText: 'maxMatchingOptions',
            listeners: {change: me.onConfigChange.bind(me, 'maxMatchingOptions')},
            maxValue : 5,
            minValue : 1,
            stepSize : 1,
            value    : me.exampleComponent.maxMatchingOptions
        }]
    }

    /**
     * @returns {Object} A host-controlled picker with a fresh options store per instance.
     */
    createExampleComponent() {
        return {
            module            : ValuePicker,
            height            : 192,
            maxMatchingOptions: 3,
            selection         : ['guides'],
            width             : 300,

            listeners: {
                // The picker proposes the next keys; accepting them updates its checked rows.
                selectionChange({selection}) {
                    this.selection = selection
                }
            },

            store: {
                module     : Store,
                keyProperty: 'key',
                model      : {
                    keyProperty: 'key',
                    fields     : [{name: 'key'}, {name: 'value'}, {name: 'label'}, {name: 'count'}]
                },
                data: [
                    {key: 'articles', value: 'articles', label: 'Articles', count: 12},
                    {key: 'books',    value: 'books',    label: 'Books',    count: 5},
                    {key: 'essays',   value: 'essays',   label: 'Essays',   count: 3},
                    {key: 'guides',   value: 'guides',   label: 'Guides',   count: 0},
                    {key: 'papers',   value: 'papers',   label: 'Papers',   count: 8}
                ]
            }
        }
    }
}

export default Neo.setupClass(MainContainer);
