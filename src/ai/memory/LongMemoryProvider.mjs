import CoreBase from '../../core/Base.mjs';

/**
 * @summary Optional memory provider backed by the `longmemory` npm package.
 *
 * The dependency is loaded with a dynamic import on first use, so applications that never opt into
 * this provider neither load the package nor require it to be installed. Configuration forwards only
 * the verified LongMemory option keys: `store`, `db_path`, `tenant_id` and `user_id`.
 *
 * @class Neo.ai.memory.LongMemoryProvider
 * @extends Neo.core.Base
 */
class LongMemoryProvider extends CoreBase {
    static config = {
        /**
         * @member {String} className='Neo.ai.memory.LongMemoryProvider'
         * @protected
         */
        className: 'Neo.ai.memory.LongMemoryProvider',
        /**
         * @member {String} ntype='ai-memory-longmemory'
         * @protected
         */
        ntype: 'ai-memory-longmemory',
        /**
         * Optional persistent database path passed to `createMemory`.
         * @member {String|null} db_path=null
         */
        db_path: null,
        /**
         * Optional storage backend passed to `createMemory`.
         * @member {String|null} store=null
         */
        store: null,
        /**
         * Optional tenant id passed to `createMemory`.
         * @member {String|null} tenant_id=null
         */
        tenant_id: null,
        /**
         * Optional default user id passed to `createMemory`.
         * @member {String|null} user_id=null
         */
        user_id: null
    }

    /**
     * @member {Object|null} #client
     * @private
     */
    #client = null

    /**
     * @member {Promise<Object>|null} #loading
     * @private
     */
    #loading = null

    /**
     * @summary Closes the underlying LongMemory client if one was opened.
     * @returns {Promise<void>}
     */
    async close() {
        let client = this.#client;

        this.#client  = null;
        this.#loading = null;

        if (client) {
            await client.close()
        }
    }

    /**
     * @summary Creates the configured LongMemory client once and reuses it for later calls.
     * @returns {Promise<Object>} The LongMemory client
     * @protected
     */
    async getClient() {
        let me = this;

        if (me.#client) {
            return me.#client
        }

        if (!me.#loading) {
            me.#loading = import('longmemory').then(({createMemory}) => {
                let config = {};

                for (const key of ['store', 'db_path', 'tenant_id', 'user_id']) {
                    if (me[key] != null) {
                        config[key] = me[key]
                    }
                }

                return createMemory(config)
            }).then(client => {
                me.#client  = client;
                me.#loading = null;
                return client
            }).catch(error => {
                me.#loading = null;
                throw error
            })
        }

        return me.#loading
    }

    /**
     * @summary Stores one record in LongMemory.
     * @param {Object} record Record passed to the LongMemory `ingest` API
     * @returns {Promise<*>}
     */
    async ingest(record) {
        return (await this.getClient()).ingest(record)
    }

    /**
     * @summary Recalls matching memories from LongMemory.
     * @param {Object} query Query passed to the LongMemory `recall` API
     * @returns {Promise<*>}
     */
    async recall(query) {
        return (await this.getClient()).recall(query)
    }
}

export default Neo.setupClass(LongMemoryProvider);
