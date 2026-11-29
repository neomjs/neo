import TreeList from '../../../../src/tree/List.mjs';
import Card     from './Base.mjs';

/**
 * @summary A tree with open and closed folders and their leaves.
 * @class Neo.examples.theme.kitchenSink.card.Tree
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class TreeCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Tree'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Tree',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Tree'},
            purpose: {text: 'Shows nested records: folders open and closed, leaves and selection.'},
            body   : {items: [{
                module: TreeList,
                height: 220,
                store : {
                    model: {fields: [
                        {name: 'collapsed', type: 'Boolean', defaultValue: true},
                        {name: 'id', type: 'String'},
                        {name: 'isLeaf', type: 'Boolean', defaultValue: true},
                        {name: 'name', type: 'String'},
                        {name: 'parentId', type: 'String', defaultValue: null}
                    ]},
                    data: [
                        {id: 'src', collapsed: false, isLeaf: false, name: 'src'},
                        {id: 'button', collapsed: false, isLeaf: false, name: 'button', parentId: 'src'},
                        {id: 'base', name: 'Base.mjs', parentId: 'button'},
                        {id: 'split', name: 'Split.mjs', parentId: 'button'},
                        {id: 'form', isLeaf: false, name: 'form', parentId: 'src'},
                        {id: 'readme', name: 'README.md'}
                    ]
                }
            }]}
        }
    }
}

export default Neo.setupClass(TreeCard);
