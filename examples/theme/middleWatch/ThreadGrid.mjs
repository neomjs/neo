import CellRowModel   from '../../../src/selection/grid/CellRowModel.mjs';
import GridContainer  from '../../../src/grid/Container.mjs';
import ThreadGridBody from './ThreadGridBody.mjs';

/**
 * @summary The open threads: a tree grid of the watch's areas and the threads below them.
 *
 * The next check is edited in place. A value that differs from its record's saved one keeps the modified-cell
 * corner, so an edit stays visibly open until its thread is tied or the watch is handed over. A thread's state
 * changes in its record, where tying it also notes the time. An area's row shows its quiet sentence while nothing
 * below it is open; the sheet lets that row's first cell span the grid.
 *
 * @class Neo.examples.theme.middleWatch.ThreadGrid
 * @extends Neo.grid.Container
 */
class ThreadGrid extends GridContainer {
    /**
     * What a thread's state reads as in a cell.
     * @member {Object} stateLabels
     * @static
     */
    static stateLabels = {
        carried: 'carried',
        open   : 'open',
        tied   : 'tied'
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.ThreadGrid'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.ThreadGrid',
        /**
         * @member {Neo.grid.Body} body=ThreadGridBody
         */
        body: ThreadGridBody,
        /**
         * @member {Boolean} cellEditing=true
         */
        cellEditing: true,
        /**
         * @member {String[]} cls=['mw-threads']
         */
        cls: ['mw-threads'],
        /**
         * @member {Object[]} columns
         */
        columns: [{
            dataField: 'label',
            flex     : 1,
            minWidth : 140,
            text     : 'Thread',
            type     : 'tree'
        }, {
            dataField: 'state',
            renderer : ({value}) => ThreadGrid.stateLabels[value] || '',
            text     : 'State',
            width    : 68
        }, {
            cellAlign: 'right',
            dataField: 'since',
            text     : 'Since',
            width    : 58
        }, {
            cellAlign: 'right',
            dataField: 'nextCheck',
            editable : true,
            text     : 'Next',
            width    : 58,

            editor: {
                inputPattern   : /^([01]\d|2[0-3]):[0-5]\d$/,
                placeholderText: 'HH:MM'
            }
        }],
        /**
         * @member {Number} rowHeight=32
         */
        rowHeight: 32,
        /**
         * @member {Boolean} sortable=false
         */
        sortable: false,
        /**
         * @member {Object} view
         */
        view: {
            selectionModel: CellRowModel,
            stripedRows   : false
        }
    }
}

export default Neo.setupClass(ThreadGrid);
