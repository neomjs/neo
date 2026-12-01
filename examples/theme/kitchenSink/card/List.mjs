import List from '../../../../src/list/Base.mjs';
import Card from './Base.mjs';

/**
 * @summary A list with a group header, an active item and a disabled item.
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
            purpose: {text: 'Lists records to choose from: headers, the active item, selection and disabled items.'},
            body   : {items: [{
                module      : List,
                activeIndex : 1,
                displayField: 'name',
                height      : 200,
                useHeaders  : true,
                store       : {
                    model: {fields: [
                        {name: 'disabled', type: 'Boolean'},
                        {name: 'id', type: 'String'},
                        {name: 'isHeader', type: 'Boolean'},
                        {name: 'name', type: 'String'}
                    ]},
                    data : [
                        {id: 'team', isHeader: true, name: 'Team'},
                        {id: 'avery', name: 'Avery'},
                        {id: 'blair', name: 'Blair'},
                        {id: 'casey', disabled: true, name: 'Casey (away)'},
                        {id: 'drew', name: 'Drew'}
                    ]
                }
            }]}
        },
        /**
         * @member {String} workbenchUrl='../../list/base/index.html'
         * @reactive
         */
        workbenchUrl: '../../list/base/index.html'
    }
}

export default Neo.setupClass(ListCard);
