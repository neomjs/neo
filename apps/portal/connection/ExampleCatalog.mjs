import Xhr                                                                  from '../../../src/data/connection/Xhr.mjs';
import {editionResource, orderCatalog, withEditionMembership}               from './catalogRecords.mjs';

/**
 * @summary Reads the examples catalog from its folder for the catalog Store's pipeline: `url` names `index.json`,
 * which lists the groups, and each group's records sit in `<group>.json` beside it.
 *
 * The group files load in parallel and come back as one list in display order, so `Neo.data.Store#load()` keeps its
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
     * @summary Puts records into display order. Authored order comes first through `orderCatalog`. Featured
     * records then lead. A record without `since` shares the newest release tier. The release before it comes
     * next and the rest close the list. Versions compare by number. A catalog without any `since` keeps
     * authored order. The Node catalog reader keeps authored order alone.
     * @param {Object[]} records
     * @returns {Object[]} A new array
     */
    static order(records) {
        let ordered  = orderCatalog(records),
              versions = [...new Set(ordered.map(record => record.since).filter(Boolean))];

        if (!versions.length) return ordered;

        let parts   = version => version.split('.').map(part => parseInt(part, 10) || 0),
              compare = (a, b) => {
                  let left = parts(a), right = parts(b);

                  for (let index = 0; index < Math.max(left.length, right.length); index++) {
                      if ((left[index] || 0) !== (right[index] || 0)) return (left[index] || 0) - (right[index] || 0)
                  }

                  return 0
              },
              newest  = versions.sort(compare).at(-1),
              before  = versions.at(-2),
              tier    = record => record.featured ? 0
                  : !record.since || record.since === newest ? 1
                  : record.since === before ? 2
                  : 3;

        return [...ordered].sort((a, b) => tier(a) - tier(b))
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
        let index               = url || this.url,
              folder            = index.slice(0, index.lastIndexOf('/') + 1),
              {json}            = await super.read({headers, url: index}),
              [groups, edition] = await Promise.all([
                  Promise.all(json.map(group => super.read({headers, url: `${folder}${group}.json`}))),
                  super.read({headers, url: Neo.config.resourcesPath + editionResource}).catch(() => null)
              ]);

        return {json: withEditionMembership(this.constructor.order(groups.flatMap(group => group.json)), edition?.json)}
    }
}

export default Neo.setupClass(ExampleCatalog);
