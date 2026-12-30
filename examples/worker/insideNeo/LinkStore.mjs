import Store from '../../../src/data/Store.mjs';

/**
 * @summary The watcher's link store: one parent-to-child edge per watched component relation.
 * @class Neo.examples.worker.insideNeo.LinkStore
 * @extends Neo.data.Store
 */
class LinkStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.LinkStore'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.LinkStore',
        /**
         * @member {Object} model={fields:[...]}
         */
        model: {
            fields: [
                {name: 'id',     type: 'String'},
                {name: 'source', type: 'String'},
                {name: 'target', type: 'String'}
            ]
        }
    }
}

export default Neo.setupClass(LinkStore);
