import Store from '../../../src/data/Store.mjs';

/**
 * @summary The watcher's component store: one row per watched component, fed from `Neo.manager.Component`.
 * @class Neo.examples.worker.insideNeo.ComponentStore
 * @extends Neo.data.Store
 */
class ComponentStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.ComponentStore'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.ComponentStore',
        /**
         * @member {Object} model={fields:[...]}
         */
        model: {
            fields: [
                {name: 'id',            type: 'String'},
                {name: 'className',     type: 'String'},
                {name: 'name',          type: 'String'},
                {name: 'parentId',      type: 'String'},
                {name: 'parentName',    type: 'String'},
                {name: 'parentWatched', type: 'Boolean'},
                {name: 'windowId',      type: 'String'},
                {name: 'windowLabel',   type: 'String'},
                {name: 'windowSlot',    type: 'Integer'}
            ]
        }
    }
}

export default Neo.setupClass(ComponentStore);
