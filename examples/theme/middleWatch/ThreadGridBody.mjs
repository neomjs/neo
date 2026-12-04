import GridBody from '../../../src/grid/Body.mjs';

/**
 * @summary The rows of the open threads. A row names what its record is, so the sheet can set an area apart and
 * let a tied thread go quiet, and a value that differs from its record's saved one keeps the modified-cell corner.
 *
 * @class Neo.examples.theme.middleWatch.ThreadGridBody
 * @extends Neo.grid.Body
 */
class ThreadGridBody extends GridBody {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.ThreadGridBody'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.ThreadGridBody',
        /**
         * @member {Boolean} highlightModifiedCells=true
         */
        highlightModifiedCells: true
    }

    /**
     * @summary Adds `mw-area` to an area's row and `mw-carried` or `mw-tied` to a thread's.
     * @param {Neo.data.Record} record
     * @param {Number}          rowIndex
     * @returns {String[]}
     */
    getRowClass(record, rowIndex) {
        let cls = super.getRowClass(record, rowIndex);

        if (!record.isLeaf) {
            cls.push('mw-area')
        } else if (record.state !== 'open') {
            cls.push('mw-' + record.state)
        }

        return cls
    }
}

export default Neo.setupClass(ThreadGridBody);
