import Body from '../../../src/grid/Body.mjs';

/**
 * @summary The body of Note G's table. A row marks the card the Engine read last, the two cards the corrected
 * table changes, and the plate's note between operations 23 and 24.
 * @class Neo.examples.theme.noteG.TableBody
 * @extends Neo.grid.Body
 */
class TableBody extends Body {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.noteG.TableBody'
         * @protected
         */
        className: 'Neo.examples.theme.noteG.TableBody'
    }

    /**
     * @param {Object} record   The operation card
     * @param {Number} rowIndex The row's index in the store
     * @returns {String[]}
     */
    getRowClass(record, rowIndex) {
        let cls = super.getRowClass(record, rowIndex);

        record.current    && cls.push('noteg-current');
        record.correction && cls.push('noteg-corrected');
        record.id === 0   && cls.push('noteg-note');

        return cls
    }
}

export default Neo.setupClass(TableBody);
