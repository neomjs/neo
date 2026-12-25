import Text from './Text.mjs';

/**
 * @summary A text field for a search term, with a magnifying glass, the placeholder `Search` and no visible label.
 *
 * It does not search by itself: listen to its `change` event.
 * @class Neo.form.field.Search
 * @extends Neo.form.field.Text
 */
class Search extends Text {
    static config = {
        /**
         * @member {String} className='Neo.form.field.Search'
         * @protected
         */
        className: 'Neo.form.field.Search',
        /**
         * @member {String} ntype='searchfield'
         * @protected
         */
        ntype: 'searchfield',
        /**
         * @member {String[]} baseCls=['neo-searchfield','neo-textfield']
         */
        baseCls: ['neo-searchfield', 'neo-textfield'],
        /**
         * Value for the hideLabel_ textfield config
         * @member {Boolean} hideLabel=true
         * @reactive
         */
        hideLabel: true,
        /**
         * Value for the placeholderText_ textfield config
         * @member {String} placeholderText='Search'
         * @reactive
         */
        placeholderText: 'Search'
    }
}

export default Neo.setupClass(Search);
