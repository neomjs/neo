import Model from '../../../src/data/Model.mjs';

/**
 * @class Neo.examples.grid.bigData.MainModel
 * @extends Neo.data.Model
 */
class MainModel extends Model {
    /**
     * @summary First monthly value column index (immediately after the seven fixed columns).
     * Monthly columns span `[firstMonthColumn, amountColumns)`, so total columns equal `amountColumns`.
     * @member {Number} firstMonthColumn=7
     * @static
     */
    static firstMonthColumn = 7

    static config = {
        /**
         * @member {String} className='Neo.examples.grid.bigData.MainModel'
         * @protected
         */
        className: 'Neo.examples.grid.bigData.MainModel',
        /**
         * @member {Number} amountColumns_=50
         * @reactive
         */
        amountColumns_: 50
    }

    /**
     * @summary Builds the model fields for `amountColumns`, starting monthly fields at `firstMonthColumn`.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetAmountColumns(value, oldValue) {
        let i      = MainModel.firstMonthColumn,
            fields = [
                {name: 'id',        type: 'Int'},
                {name: 'countAction'},
                {name: 'counter',   type: 'Int'},
                {name: 'firstname', type: 'String'},
                {name: 'lastname',  type: 'String'},
                // Carries no value of its own: the cell's content is produced by its component from
                // `firstname`. It exists because a cell's DOM id is derived from its dataField, so a
                // second column reusing `firstname` would collide with the plain one.
                {name: 'nestedCell'},
                {name: 'progress',  type: 'Int'}
            ];

        for (; i < value; i++) {
            fields.push({name: 'number' + i, type: 'Int'})
        }

        this.fields = fields
    }
}

export default Neo.setupClass(MainModel);
