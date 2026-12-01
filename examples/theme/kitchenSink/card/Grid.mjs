import Grid         from '../../../../src/grid/Container.mjs';
import CellRowModel from '../../../../src/selection/grid/CellRowModel.mjs';
import Card         from './Base.mjs';

/**
 * @summary A grid with cell and row selection, editable cells and the modified-cell marker.
 * @class Neo.examples.theme.kitchenSink.card.Grid
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class GridCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Grid'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Grid',
        /**
         * @member {String} category='Data'
         * @reactive
         */
        category: 'Data',
        /**
         * @member {String} docsClass='Neo.grid.Container'
         * @reactive
         */
        docsClass: 'Neo.grid.Container',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Grid'},
            purpose: {text: 'Shows records in rows: header, selection, editing and modified cells.'},
            body   : {items: [{
                module     : Grid,
                body       : {highlightModifiedCells: true},
                cellEditing: true,
                height     : 230,
                reference  : 'grid',
                view       : {selectionModel: CellRowModel},
                columns    : [{
                    dataField: 'id',
                    text     : 'Record',
                    width    : 86
                }, {
                    dataField: 'name',
                    editable : true,
                    text     : 'Name',
                    width    : 156
                }, {
                    dataField: 'role',
                    editable : true,
                    text     : 'Role',
                    width    : 140
                }],
                store: {
                    model: {trackModifiedFields: true, fields: [
                        {name: 'id', type: 'Integer'},
                        {name: 'name', type: 'String'},
                        {name: 'role', type: 'String'}
                    ]},
                    data: [
                        {id: 101, name: 'Atlas', role: 'Editor'},
                        {id: 102, name: 'Beacon', role: 'Reviewer'},
                        {id: 103, name: 'Cedar', role: 'Author'},
                        {id: 104, name: 'Drift', role: 'Reader'},
                        {id: 105, name: 'Ember', role: 'Editor'}
                    ]
                }
            }]}
        },
        /**
         * @member {String} span='2x1'
         * @reactive
         */
        span: '2x1',
        /**
         * @member {String} workbenchUrl='../../grid/cellTypes/index.html'
         * @reactive
         */
        workbenchUrl: '../../grid/cellTypes/index.html'
    }
}

export default Neo.setupClass(GridCard);
