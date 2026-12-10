import Button       from '../../../../src/button/Base.mjs';
import Component    from '../../../../src/component/Base.mjs';
import Grid         from '../../../../src/grid/Container.mjs';
import CellRowModel from '../../../../src/selection/grid/CellRowModel.mjs';
import Toolbar      from '../../../../src/toolbar/Base.mjs';
import Card         from './Base.mjs';

const INITIAL_ROWS = [
    {id: 101, icon: 'fa-solid fa-circle-check', name: 'Atlas Design System',  owner: 'Avery',  role: 'Lead',     budget: 148000, progress: 92},
    {id: 102, icon: 'fa-solid fa-bolt',         name: 'Beacon Grid Engine',   owner: 'Blair',  role: 'Core',     budget: 124500, progress: 78},
    {id: 103, icon: 'fa-solid fa-code-branch',  name: 'Cedar Theme Compiler', owner: 'Casey',  role: 'Platform', budget: 96000,  progress: 85},
    {id: 104, icon: 'fa-solid fa-compass',      name: 'Drift Dock Workspace', owner: 'Drew',   role: 'Shell',    budget: 182000, progress: 64},
    {id: 105, icon: 'fa-solid fa-layer-group',  name: 'Ember VDOM Pipeline',  owner: 'Elena',  role: 'Runtime',  budget: 210000, progress: 95},
    {id: 106, icon: 'fa-solid fa-chart-line',   name: 'Fjord Telemetry Hub',  owner: 'Farid',  role: 'Data',     budget: 88500,  progress: 52},
    {id: 107, icon: 'fa-solid fa-shield',       name: 'Grove CSP Sandbox',    owner: 'Gina',   role: 'Security', budget: 112000, progress: 71},
    {id: 108, icon: 'fa-solid fa-cube',         name: 'Harbor Stage Canvas',  owner: 'Henrik', role: '3D',       budget: 164000, progress: 44}
];

/**
 * @summary An enterprise data grid with header filters, inline editing, modified-cell markers, progress bars, currency formatting, and row creation.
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
            purpose: {text: 'Shows records with header filters, cell editing, progress bars, currency values and status icons.'},
            body   : {items: [{
                module: Toolbar,
                cls   : ['neo-kitchen-sink-card-toolbar'],
                flex  : 'none',
                items : [{
                    module: Component,
                    cls   : ['neo-kitchen-sink-toolbar-hint'],
                    tag   : 'span',
                    text  : 'Double-click Project or Role to edit'
                }, '->', {
                    module : Button,
                    handler: 'up.onAddRow',
                    iconCls: 'fa-solid fa-plus',
                    text   : 'Add row',
                    ui     : 'secondary'
                }]
            }, {
                module           : Grid,
                body             : {highlightModifiedCells: true},
                cellEditing      : true,
                height           : 360,
                reference        : 'grid',
                rowHeight        : 36,
                showHeaderFilters: true,
                view             : {selectionModel: CellRowModel},
                columns          : [{
                    dataField       : 'icon',
                    showHeaderFilter: false,
                    text            : '',
                    type            : 'icon',
                    width           : 46
                }, {
                    dataField   : 'name',
                    editable    : true,
                    editorConfig: {placeholderText: 'Filter…', width: 104},
                    flex        : 2,
                    minWidth    : 210,
                    text        : 'Project'
                }, {
                    dataField       : 'owner',
                    flex            : 1,
                    minWidth        : 88,
                    showHeaderFilter: false,
                    text            : 'Owner'
                }, {
                    dataField   : 'role',
                    editable    : true,
                    editorConfig: {placeholderText: 'Role…', width: 76},
                    flex        : 1,
                    minWidth    : 160,
                    text        : 'Role'
                }, {
                    cellAlign       : 'right',
                    currency        : 'USD',
                    dataField       : 'budget',
                    showHeaderFilter: false,
                    text            : 'Budget',
                    type            : 'animatedCurrency',
                    width           : 108
                }, {
                    dataField       : 'progress',
                    showHeaderFilter: false,
                    text            : 'Completion',
                    type            : 'progress',
                    width           : 120
                }],
                store: {
                    model: {
                        trackModifiedFields: true,
                        fields             : [
                            {name: 'id',       type: 'Integer'},
                            {name: 'icon',     type: 'String'},
                            {name: 'name',     type: 'String'},
                            {name: 'owner',    type: 'String'},
                            {name: 'role',     type: 'String'},
                            {name: 'budget',   type: 'Integer'},
                            {name: 'progress', type: 'Integer'}
                        ]
                    },
                    data: INITIAL_ROWS
                }
            }]}
        },
        /**
         * @member {Boolean} lazy=true
         * @reactive
         */
        lazy: true,
        /**
         * @member {Number} lazyHeight=410
         * @reactive
         */
        lazyHeight: 410,
        /**
         * @member {String} span='2x2'
         * @reactive
         */
        span: '2x2',
        /**
         * @member {String} workbenchUrl='../../grid/cellTypes/index.html'
         * @reactive
         */
        workbenchUrl: '../../grid/cellTypes/index.html'
    }

    /**
     * Next synthetic record id appended by `onAddRow`.
     * @member {Number} nextRowId=109
     * @protected
     */
    nextRowId = 109

    /**
     * @summary Appends a new editable project row to the grid store.
     */
    onAddRow() {
        let store = this.getReference('grid')?.store;

        if (!store) return;

        let id = this.nextRowId++;

        store.add({
            id,
            budget  : 95000 + (id % 5) * 15000,
            icon    : 'fa-solid fa-sparkles',
            name    : `Initiative #${id}`,
            owner   : 'Nova',
            progress: 25,
            role    : 'Draft'
        })
    }
}

export default Neo.setupClass(GridCard);
