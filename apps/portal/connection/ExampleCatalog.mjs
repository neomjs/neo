import Xhr                                                    from '../../../src/data/connection/Xhr.mjs';
import {editionResource, orderCatalog, withEditionMembership} from './catalogRecords.mjs';

/**
 * @summary Reads the examples catalog from its folder for the catalog Store's pipeline: `url` names `index.json`,
 * which lists the groups, and each group's records sit in `<group>.json` beside it.
 *
 * The group files load in parallel and come back as one list in catalog order, so `Neo.data.Store#load()` keeps its
 * own lifecycle around the read: the pending and loading state, the count and the `load` event, and the rejection when
 * the Store is destroyed before the read settles. `buildScripts/util/exampleCatalog.mjs` reads the same files for the
 * build.
 * @class Portal.connection.ExampleCatalog
 * @extends Neo.data.connection.Xhr
 */
class ExampleCatalog extends Xhr {
    static config = {
        /**
         * @member {String} className='Portal.connection.ExampleCatalog'
         * @protected
         */
        className: 'Portal.connection.ExampleCatalog'
    }

    /**
     * @summary Puts records into catalog order: ascending `order`, a record without one after the records that have
     * one, ties in the order given. The Node catalog reader uses the same ordering function.
     * @param {Object[]} records
     * @returns {Object[]} A new array
     */
    static order(records) {
        return orderCatalog(records)
    }

    /**
     * @summary Reads the indexed group files and optional edition together. The edition lends matching catalog
     * records to its group. The core catalog still loads if that optional resource is unavailable.
     * @param {Object} [params={}]
     * @param {Object} [params.headers] Request headers
     * @param {String} [params.url] The index to read instead of the connection's `url`
     * @returns {Promise<{json: Object[]}>} The catalog's records as `json`, the body `Neo.data.Store#readResponse()` reads
     */
    async read({headers, url}={}) {
        const index             = url || this.url,
              folder            = index.slice(0, index.lastIndexOf('/') + 1),
              {json}            = await super.read({headers, url: index}),
              [groups, edition] = await Promise.all([
                  Promise.all(json.map(group => super.read({headers, url: `${folder}${group}.json`}))),
                  super.read({headers, url: Neo.config.resourcesPath + editionResource}).catch(() => null)
              ]);

        return {json: withEditionMembership(ExampleCatalog.order(groups.flatMap(group => group.json)), edition?.json)}
    }
}

export default Neo.setupClass(ExampleCatalog);
