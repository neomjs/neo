import Base    from '../core/Base.mjs';
import Manager from './Base.mjs';

/**
 * @summary The register of all Neo instances of a worker, through which any of them is found by its id.
 *
 * Every {@link Neo.core.Base} instance registers when it gets its `id` and leaves on `destroy()`, and `Neo.get()`,
 * `Neo.find()` and `Neo.findFirst()` are shortcuts into it. The App worker and the Data worker each load their own.
 * @class Neo.manager.Instance
 * @extends Neo.manager.Base
 * @singleton
 */
class Instance extends Manager {
    static config = {
        /**
         * @member {String} className='Neo.manager.Instance'
         * @protected
         */
        className: 'Neo.manager.Instance',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        Base.instanceManagerAvailable = true;

        me.consumeNeoIdMap();

        Neo.find      = me.find     .bind(me); // alias
        Neo.findFirst = me.findFirst.bind(me); // alias
        Neo.get       = me.get      .bind(me); // alias
    }

    /**
     * Register all ids which got applied to the Neo namespace before this instance got created
     * @protected
     */
    consumeNeoIdMap() {
        if (Neo.idMap) {
            this.add(Object.values(Neo.idMap));
            delete Neo.idMap
        }
    }
}

export default Neo.setupClass(Instance);
