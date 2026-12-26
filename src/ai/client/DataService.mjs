import Service      from './Service.mjs';
import StoreManager from '../../manager/Store.mjs';

/**
 * @summary Registers the JSON-RPC method prefixes one DataService instance answers.
 * @param {Object} serviceMap Mutable Client prefix map.
 * @param {DataService} service Owning service instance.
 * @returns {Object} The same map after registration.
 */
export function registerDataServiceMethods(serviceMap, service) {
    return Object.assign(serviceMap, {
        get_record            : service,
        inspect_state_provider: service,
        inspect_store         : service,
        list_stores           : service,
        modify_state_provider : service
    })
}

/**
 * @summary JSON-RPC service exposing data stores, records and state providers for inspection and modification.
 *
 * Handles data-related Neural Link requests.
 * @class Neo.ai.client.DataService
 * @extends Neo.ai.client.Service
 */
class DataService extends Service {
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
     * @summary Returns store metadata and a slice of items without instantiating raw Turbo Mode rows.
     * @param {Object} params
     * @param {Number} [params.limit=50]
     * @param {Number} [params.offset=0]
     * @param {String} params.storeId
     * @returns {Object}
     */
    inspectStore({limit=50, offset=0, storeId}) {
        let store = Neo.get(storeId);
        if (!store) throw new Error(`Store not found: ${storeId}`);

        return {
            ...store.toJSON(),
            items: store.getRange(offset, offset + limit).map(item => item?.isRecord ? item.toJSON() : structuredClone(item))
        }
    }

    /**
     * @param {Object} params
     * @returns {Object}
     */
    listStores(params) {
        return {
            stores: StoreManager.items.map(s => ({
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
