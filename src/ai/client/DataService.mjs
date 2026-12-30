import Service      from './Service.mjs';
import StoreManager from '../../manager/Store.mjs';

/**
 * @summary JSON-RPC service exposing data stores, records and state providers for inspection and modification.
 *
 * Handles data-related Neural Link requests.
 * @class Neo.ai.client.DataService
 * @extends Neo.ai.client.Service
 */
class DataService extends Service {
    /**
     * JSON-RPC method prefixes answered by this service.
     * @member {String[]} methodPrefixes
     * @protected
     * @static
     */
    static methodPrefixes = [
        'get_record',
        'inspect_state_provider',
        'inspect_store',
        'list_stores',
        'modify_state_provider'
    ]

    static config = {
        /**
         * @member {String} className='Neo.ai.client.DataService'
         * @protected
         */
        className: 'Neo.ai.client.DataService'
    }

    /**
     * @param {Object} params
     * @param {String} params.recordId
     * @param {String} [params.storeId]
     * @returns {Object}
     */
    getRecord({recordId, storeId}) {
        let record;

        if (storeId) {
            let store = Neo.get(storeId);
            if (!store) throw new Error(`Store not found: ${storeId}`);
            record = store.get(recordId)
        } else {
            let matches = [];
            StoreManager.items.forEach(store => {
                let rec = store.get(recordId);
                if (rec) matches.push(rec)
            });

            if (matches.length > 1) {
                throw new Error(`Multiple records found with ID ${recordId}. Please specify storeId.`)
            } else if (matches.length === 1) {
                record = matches[0]
            }
        }

        if (!record) throw new Error(`Record not found: ${recordId}`);

        return record.toJSON()
    }

    /**
     * @param {Object} params
     * @param {String} params.providerId
     * @returns {Object}
     */
    inspectStateProvider({providerId}) {
        let provider = Neo.get(providerId);
        if (!provider) throw new Error(`StateProvider not found: ${providerId}`);

        return provider.toJSON()
    }

    /**
     * @summary Read a Store slice without instantiating raw Turbo Mode rows. Browser reads need only the items.
     * @param {Object} params
     * @param {Number} [params.limit=50]
     * @param {Number} [params.offset=0]
     * @param {String} params.storeId
     * @param {Object} [context] Admitted Store identities for a browser request
     * @returns {Object}
     */
    inspectStore({limit=50, offset=0, storeId}, context) {
        let store = Neo.get(storeId), admitted = context?.webMcpStores;
        if (!store || admitted && !admitted.includes(store)) throw new Error(`Store not found: ${storeId}`);

        return {
            ...admitted ? {} : store.toJSON(),
            items: store.getRange(offset, offset + limit).map(item => item?.isRecord ? item.toJSON() : structuredClone(item))
        }
    }

    /**
     * @summary List the admitted Stores, or the full registry for ordinary Neural Link requests.
     * @param {Object} params
     * @param {Object} [context] Admitted Store identities for a browser request
     * @returns {Object}
     */
    listStores(params, context) {
        return {
            stores: (context?.webMcpStores ?? StoreManager.items).map(s => ({
                id      : s.id,
                model   : s.model?.className || 'N/A',
                count   : s.count,
                isLoaded: s.isLoaded
            }))
        }
    }

    /**
     * @param {Object} params
     * @param {Object} params.data
     * @param {String} params.providerId
     * @returns {Object}
     */
    modifyStateProvider({data, providerId}) {
        let provider = Neo.get(providerId);
        if (!provider) throw new Error(`StateProvider not found: ${providerId}`);

        provider.setData(data);
        return {success: true}
    }
}

export default Neo.setupClass(DataService);
