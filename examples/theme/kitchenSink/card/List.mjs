import List from '../../../../src/list/Base.mjs';
import Card from './Base.mjs';

const DIRECTORY_ITEMS = [
    {id: 'hdr-core',  isHeader: true,  name: 'Core Maintainers'},
    {id: 'avery',                      name: 'Avery · Design Systems',     icon: 'fa-solid fa-palette'},
    {id: 'blair',                      name: 'Blair · Grid & Data',        icon: 'fa-solid fa-table-cells'},
    {id: 'casey',     disabled: true,  name: 'Casey · Docs (away)',        icon: 'fa-solid fa-book'},
    {id: 'drew',                       name: 'Drew · Multi-Window Shell',  icon: 'fa-solid fa-window-restore'},
    {id: 'hdr-ops',   isHeader: true,  name: 'Release & Verification'},
    {id: 'elena',                      name: 'Elena · VDOM Runtime',       icon: 'fa-solid fa-microchip'},
    {id: 'farid',                      name: 'Farid · E2E & Benchmarks',   icon: 'fa-solid fa-gauge-high'},
    {id: 'gina',                       name: 'Gina · Accessibility QA',    icon: 'fa-solid fa-universal-access'},
    {id: 'henrik',    disabled: true,  name: 'Henrik · 3D Stage (offline)', icon: 'fa-solid fa-cube'}
];

/**
 * @summary A grouped directory list with headers, icons, active selection, and disabled items.
 * @class Neo.examples.theme.kitchenSink.card.List
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class ListCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.List'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.List',
        /**
         * @member {String} category='Data'
         * @reactive
         */
        category: 'Data',
        /**
         * @member {String} docsClass='Neo.list.Base'
         * @reactive
         */
        docsClass: 'Neo.list.Base',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'List'},
            purpose: {text: 'Lists grouped directory entries with roles, active selection and disabled items.'},
            body   : {items: [{
                module      : List,
                activeIndex : 1,
                displayField: 'name',
                height      : 320,
                useHeaders  : true,
                store       : {
                    model: {fields: [
                        {name: 'disabled', type: 'Boolean'},
                        {name: 'icon',     type: 'String'},
                        {name: 'id',       type: 'String'},
                        {name: 'isHeader', type: 'Boolean'},
                        {name: 'name',     type: 'String'}
                    ]},
                    data: DIRECTORY_ITEMS
                }
            }]}
        },
        /**
         * @member {String} span='1x2'
         * @reactive
         */
        span: '1x2',
        /**
         * @member {String} workbenchUrl='../../list/base/index.html'
         * @reactive
         */
        workbenchUrl: '../../list/base/index.html'
    }
}

export default Neo.setupClass(ListCard);
