import Picker from './Picker.mjs';

/**
 * @summary A picker trigger with a magnifying glass icon.
 *
 * Put it into a picker field's `triggers` in place of the default caret. A click opens the picker, as with
 * {@link Neo.form.field.trigger.Picker}.
 * @class Neo.form.field.trigger.Search
 * @extends Neo.form.field.trigger.Picker
 */
class Search extends Picker {
    static config = {
        /**
         * @member {String} className='Neo.form.field.trigger.Search'
         * @protected
         */
        className: 'Neo.form.field.trigger.Search',
        /**
         * @member {String} ntype='trigger-search'
         * @protected
         */
        ntype: 'trigger-search',
        /**
         * @member {String|null} iconCls='fas fa-magnifying-glass'
         * @reactive
         */
        iconCls: 'fas fa-magnifying-glass'
    }
}

export default Neo.setupClass(Search);
