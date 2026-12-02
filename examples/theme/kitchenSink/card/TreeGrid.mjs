import Button    from '../../../../src/button/Base.mjs';
import TreeModel from '../../../../src/data/TreeModel.mjs';
import TreeStore from '../../../../src/data/TreeStore.mjs';
import Grid      from '../../../../src/grid/Container.mjs';
import Toolbar   from '../../../../src/toolbar/Base.mjs';
import Card      from './Base.mjs';

const TREE_ROWS = [
    {id: 'core',       parentId: null,   isLeaf: false, collapsed: false, name: 'Core Engine',      lead: 'Ada',    budget: 480000, progress: 84},
    {id: 'vdom',       parentId: 'core', isLeaf: true,  collapsed: false, name: 'VDOM Pipeline',    lead: 'Grace',  budget: 185000, progress: 92},
    {id: 'workers',    parentId: 'core', isLeaf: true,  collapsed: false, name: 'Worker Messaging', lead: 'Euclid', budget: 160000, progress: 86},
    {id: 'reactivity', parentId: 'core', isLeaf: true,  collapsed: false, name: 'Config Effects',   lead: 'Sophie', budget: 135000, progress: 74},
    {id: 'ui',         parentId: null,   isLeaf: false, collapsed: false, name: 'UI & Design Kit',  lead: 'Julia',  budget: 390000, progress: 78},
    {id: 'themes',     parentId: 'ui',   isLeaf: true,  collapsed: false, name: 'ADR 0044 Themes',  lead: 'Maryam', budget: 145000, progress: 95},
    {id: 'grids',      parentId: 'ui',   isLeaf: true,  collapsed: false, name: 'Buffered Grids',   lead: 'Vega',   budget: 130000, progress: 72},
    {id: 'planning',   parentId: 'ui',   isLeaf: true,  collapsed: false, name: 'Gantt & Calendar', lead: 'Emmy',   budget: 115000, progress: 68},
    {id: 'agentos',    parentId: null,   isLeaf: false, collapsed: true,  name: 'Agent OS',         lead: 'Clio',   budget: 310000, progress: 81},
    {id: 'graph',      parentId: 'agentos', isLeaf: true, collapsed: false, name: 'Native Edge Graph', lead: 'Mnemosyne', budget: 170000, progress: 88},
    {id: 'neural',     parentId: 'agentos', isLeaf: true, collapsed: false, name: 'Neural Link MCP',   lead: 'Iris',      budget: 140000, progress: 74}
];

/**
 * @summary A hierarchical tree grid with expandable branches, currency budgets, progress meters, and expand/collapse controls.
 * @class Neo.examples.theme.kitchenSink.card.TreeGrid
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class TreeGridCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.TreeGrid'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.TreeGrid',
        /**
         * @member {String} category='Data'
         * @reactive
         */
        category: 'Data',
        /**
         * @member {String} docsClass='Neo.grid.column.Tree'
         * @reactive
         */
        docsClass: 'Neo.grid.column.Tree',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Tree Grid'},
            purpose: {text: 'Combines expandable tree hierarchies with tabular columns, progress meters and roll-up budgets.'},
            body   : {items: [{
                module: Toolbar,
                cls   : ['neo-kitchen-sink-card-toolbar'],
                flex  : 'none',
                items : [
                    {module: Button, handler: 'up.onExpandAll',   iconCls: 'fa-solid fa-angles-down', text: 'Expand all',   ui: 'secondary'},
                    {module: Button, handler: 'up.onCollapseAll', iconCls: 'fa-solid fa-angles-up',   text: 'Collapse all', ui: 'secondary'}
                ]
            }, {
                module   : Grid,
                height   : 360,
                reference: 'tree-grid',
                rowHeight: 36,
                columns  : [{
                    dataField: 'name',
                    flex     : 2,
                    minWidth : 200,
                    text     : 'Workstream',
                    type     : 'tree'
                }, {
                    dataField: 'lead',
                    flex     : 1,
                    minWidth : 96,
                    text     : 'Lead'
                }, {
                    cellAlign: 'right',
                    currency : 'USD',
                    dataField: 'budget',
                    text     : 'Budget',
                    type     : 'currency',
                    width    : 112
                }, {
                    dataField: 'progress',
                    text     : 'Progress',
                    type     : 'progress',
                    width    : 132
                }],
                store: {
                    module: TreeStore,
                    data  : TREE_ROWS,
                    model : {
                        module: TreeModel,
                        fields: [
                            {name: 'id',       type: 'String'},
                            {name: 'name',     type: 'String'},
                            {name: 'lead',     type: 'String'},
                            {name: 'budget',   type: 'Integer'},
                            {name: 'progress', type: 'Integer'}
                        ]
                    }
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
         * @member {String} workbenchUrl='../../grid/tree/index.html'
         * @reactive
         */
        workbenchUrl: '../../grid/tree/index.html'
    }

    /**
     * @summary Collapses all expandable branches in the showcase tree grid.
     */
    onCollapseAll() {
        this.getReference('tree-grid')?.store?.collapseAll()
    }

    /**
     * @summary Expands all branches in the showcase tree grid.
     */
    onExpandAll() {
        this.getReference('tree-grid')?.store?.expandAll()
    }
}

export default Neo.setupClass(TreeGridCard);
