import MainModel from './MainModel.mjs';
import Store     from '../../../src/data/Store.mjs';

const circlesUrl = new URL(Neo.config.resourcesPath + 'examples/data/circles/', Neo.config.url.base).href;

/**
 * @class Neo.examples.list.circle.MainStore
 * @extends Neo.data.Store
 */
class MainStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.list.circle.MainStore'
         * @protected
         */
        className: 'Neo.examples.list.circle.MainStore',
        /**
         * @member {Object[]} data
         */
        data: [
            {id: 1, name: 'Red',    url: circlesUrl + 'group1.json'},
            {id: 2, name: 'Pink',   url: circlesUrl + 'group4.json'},
            {id: 3, name: 'Orange', url: circlesUrl + 'group3.json'},
            {id: 4, name: 'Yellow', url: circlesUrl + 'group1.json'},
            {id: 5, name: 'Green',  url: circlesUrl + 'group2.json'},
            {id: 6, name: 'Blue',   url: circlesUrl + 'group1.json'}
        ],
        /**
         * @member {Neo.data.Model} model=MainModel
         * @reactive
         */
        model: MainModel,
        /**
         * @member {Object[]} sorters
         */
        sorters: [{
            property : 'name',
            direction: 'ASC'
        }]
    }
}

export default Neo.setupClass(MainStore);
