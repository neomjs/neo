import Column   from '../../../src/grid/column/Base.mjs';
import Notation from './Notation.mjs';

/**
 * @summary A column of Note G's table. It sets the plate's notation, and on a card read as corrected it shows the
 * correction with the printed reading struck through beside it, so the reading the Engine does not run stays legible.
 * @class Neo.examples.theme.noteG.PlateColumn
 * @extends Neo.grid.column.Base
 */
class PlateColumn extends Column {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.noteG.PlateColumn'
         * @protected
         */
        className: 'Neo.examples.theme.noteG.PlateColumn',
        /**
         * The key of a card's `correction` that holds this column's corrected text, null for a column the corrections
         * leave alone.
         * @member {String|null} correctionKey=null
         */
        correctionKey: null
    }

    /**
     * @param {Object} data
     * @param {Object} data.record The operation card
     * @param {String} data.value  The plate's text
     * @returns {Object}
     */
    cellRenderer({record, value}) {
        let {correctionKey} = this,
            corrected       = correctionKey && record.reading === 'corrected' ? record.correction[correctionKey] : value;

        if (corrected === value) {
            return Notation.typeset(value)
        }

        return {tag: 'span', cn: [
            Notation.typeset(corrected),
            {tag: 's', cls: ['noteg-printed'], cn: [Notation.typeset(value)]}
        ]}
    }
}

export default Neo.setupClass(PlateColumn);
