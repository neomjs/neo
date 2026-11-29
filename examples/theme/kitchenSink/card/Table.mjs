import Container      from '../../../../src/container/Base.mjs';
import CellModel      from '../../../../src/selection/table/CellModel.mjs';
import TableContainer from '../../../../src/table/Container.mjs';
import Card           from './Base.mjs';

/**
 * @summary A native table with cell selection and editable cells.
 * @class Neo.examples.theme.kitchenSink.card.Table
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class TableCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Table'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Table',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Table'},
            purpose: {text: 'Shows records in a native table: header, cell selection and editing.'},
            body   : {items: [{
                // The table positions itself inside a wrapper of its parent's height, so the parent sets it.
                module: Container,
                height: 210,
                layout: 'fit',
                items : [{
                    module        : TableContainer,
                    bodyConfig    : {selectionModel: CellModel},
                    cellEditing   : true,
                    columnDefaults: {editable: true},
                    columns       : [
                        {dataField: 'part', text: 'Part', width: 140},
                        {dataField: 'stock', text: 'Stock', width: 100},
                        {dataField: 'site', text: 'Site', width: 140}
                    ],
                    store: {
                        model: {fields: [
                            {name: 'id', type: 'String'},
                            {name: 'part', type: 'String'},
                            {name: 'site', type: 'String'},
                            {name: 'stock', type: 'Integer'}
                        ]},
                        data: [
                            {id: 'p1', part: 'Bracket', site: 'Hamburg', stock: 120},
                            {id: 'p2', part: 'Hinge', site: 'Lyon', stock: 48},
                            {id: 'p3', part: 'Spring', site: 'Turin', stock: 310},
                            {id: 'p4', part: 'Washer', site: 'Ghent', stock: 2600}
                        ]
                    }
                }]
            }]}
        }
    }
}

export default Neo.setupClass(TableCard);
