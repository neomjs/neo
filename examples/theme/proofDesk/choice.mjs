import ComboBox from '../../../src/form/field/ComboBox.mjs';

/**
 * @summary Builds a non-editable local choice whose floating list inherits the owning surface's theme.
 * @param {String} labelText
 * @param {String[]} names
 * @param {String} key State provider key holding the choice.
 * @returns {Object} ComboBox configuration
 */
export default function choice(labelText, names, key) {
    return {
        module       : ComboBox,
        bind         : {value: key},
        clearable    : false,
        editable     : false,
        labelPosition: 'top',
        labelText,
        pickerConfig : {cls: ['neo-picker-container', 'neo-container', 'loom-choice-popup']},
        listeners    : {change: ({component, value}) => {
            if (names.includes(value?.id)) component.getStateProvider().setData(key, value.id)
        }},
        queryMode: 'local',
        store    : names
    }
}
