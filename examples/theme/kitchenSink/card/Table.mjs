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
         * @member {String} category='Data'
         * @reactive
         */
        category: 'Data',
        /**
         * @member {String} docsClass='Neo.table.Container'
         * @reactive
         */
        docsClass: 'Neo.table.Container',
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
                        {dataField: 'part',     text: 'Part'},
                        {dataField: 'category', text: 'Category'},
                        {dataField: 'stock',    text: 'Stock'},
                        {dataField: 'location', text: 'Warehouse'}
                    ],
                    store: {
                        model: {fields: [
                            {name: 'id',       type: 'String'},
                            {name: 'part',     type: 'String'},
                            {name: 'category', type: 'String'},
                            {name: 'stock',    type: 'Integer'},
                            {name: 'location', type: 'String'}
                        ]},
                        data: [
                            {id: 'p1', part: 'Bracket', category: 'Frame',    stock: 120,  location: 'Bay A-1'},
                            {id: 'p2', part: 'Hinge',   category: 'Motion',   stock: 48,   location: 'Bay B-3'},
                            {id: 'p3', part: 'Spring',  category: 'Tension',  stock: 310,  location: 'Bay A-4'},
                            {id: 'p4', part: 'Washer',  category: 'Fastener', stock: 2600, location: 'Bay C-2'}
                        ]
                    }
                }]
            }]}
        },
        /**
         * @member {Boolean} lazy=true
         * @reactive
         */
        lazy: true,
        /**
         * @member {Number} lazyHeight=210
         * @reactive
         */
        lazyHeight: 210,
        /**
         * @member {String} span='2x1'
         * @reactive
         */
        span: '2x1',
        /**
         * @member {String} workbenchUrl='../../table/container/index.html'
         * @reactive
         */
        workbenchUrl: '../../table/container/index.html'
    }
}

export default Neo.setupClass(TableCard);
