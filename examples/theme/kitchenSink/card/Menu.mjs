import MenuList from '../../../../src/menu/List.mjs';
import Card     from './Base.mjs';

/**
 * @summary A menu shown in place, with icons, a separator, a disabled item and a submenu that opens on hover.
 * @class Neo.examples.theme.kitchenSink.card.Menu
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class MenuCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Menu'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Menu',
        /**
         * @member {String} category='Actions'
         * @reactive
         */
        category: 'Actions',
        /**
         * @member {String} docsClass='Neo.menu.List'
         * @reactive
         */
        docsClass: 'Neo.menu.List',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Menu'},
            purpose: {text: 'Offers commands: icons, separators, disabled items and submenus.'},
            body   : {items: [{
                module      : MenuList,
                displayField: 'text',
                width       : 220,
                items       : [
                    {id: 'open', iconCls: 'fa fa-folder-open', text: 'Open'},
                    {id: 'rename', iconCls: 'fa fa-pen', text: 'Rename'},
                    {id: 'separator', separator: true},
                    {id: 'share', iconCls: 'fa fa-share-nodes', text: 'Share', items: [
                        {id: 'link', iconCls: 'fa fa-link', text: 'Copy link'},
                        {id: 'mail', iconCls: 'fa fa-envelope', text: 'Send by mail'}
                    ]},
                    {id: 'delete', disabled: true, iconCls: 'fa fa-trash', text: 'Delete'}
                ]
            }]}
        },
        /**
         * @member {String} workbenchUrl='../../menu/panel/index.html'
         * @reactive
         */
        workbenchUrl: '../../menu/panel/index.html'
    }
}

export default Neo.setupClass(MenuCard);
