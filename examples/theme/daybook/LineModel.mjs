import Model from '../../../src/data/Model.mjs';

/**
 * @summary The schema of one line of the page: its number, its day, what kind of line it is, what it says, how many
 * commits stand behind it and the source that proves it.
 *
 * `trackModifiedFields` keeps each line's kept values beside its current ones, so a value that differs from them is
 * the line's pencil. `entry` and `source` are what a visitor types and carry no type on purpose: a String field strips
 * tags from what is written to it, and the page shows a line as it was typed.
 *
 * @class Neo.examples.theme.daybook.LineModel
 * @extends Neo.data.Model
 */
class LineModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.LineModel'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.LineModel',
        /**
         * @member {Object[]} fields
         */
        fields: [{
            name        : 'commits',
            type        : 'Integer',
            defaultValue: null
        }, {
            name        : 'date',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'entry',
            defaultValue: ''
        }, {
            name: 'id',
            type: 'Integer'
        }, {
            name        : 'kind',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'no',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'source',
            defaultValue: ''
        }],
        /**
         * @member {Boolean} trackModifiedFields=true
         */
        trackModifiedFields: true
    }
}

export default Neo.setupClass(LineModel);
