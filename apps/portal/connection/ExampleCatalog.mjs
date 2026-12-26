import Xhr                                                               from '../../../src/data/connection/Xhr.mjs';
import {orderCatalog}                                                    from './catalogRecords.mjs';
import {exampleReleaseLine, releaseLines, withWhatsNewMembership}        from '../../../src/util/ExampleLink.mjs';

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
     * records then lead. A record without `since` shares the newest release tier. The release line before it comes
     * next and the rest close the list. Release lines compare by number, so `14.10.0` ranks above `14.9.0`, and a
     * patch release joins its line: `14.3.1` shares the tier of `14.3.0`. A catalog without any `since` keeps
     * authored order. The Node catalog reader keeps authored order alone.
     * @param {Object[]} records
     * @returns {Object[]} A new array
     */
    static order(records) {
        let ordered = orderCatalog(records),
              lines = releaseLines(ordered);

        if (!lines.length) return ordered;

        let newest   = lines.at(-1),
              before = lines.at(-2),
              tier   = record => record.featured ? 0
                  : !record.since || exampleReleaseLine(record.since) === newest ? 1
                  : exampleReleaseLine(record.since) === before ? 2
                  : 3;

        return [...ordered].sort((a, b) => tier(a) - tier(b))
    }

    /**
     * @summary Puts the catalog's records into display order and derives the members of the "What's new"
     * group from the shared release-line rule. The one step every catalog read shares, so the Store load
     * cannot drift from the build's view of the published catalog.
     * @param {Object[]} records
     * @returns {Object[]} A new array
     */
    static published(records) {
        return withWhatsNewMembership(this.order(records))
    }

    /**
     * @summary Reads the indexed group files. The records of the newest release line, and the records no release
     * holds yet, lend themselves to the "What's new" group on the way out, so the group follows each release by
     * itself.
     * @param {Object} [params={}]
     * @param {Object} [params.headers] Request headers
     * @param {String} [params.url] The index to read instead of the connection's `url`
     * @returns {Promise<{json: Object[]}>} The catalog's records as `json`, the body `Neo.data.Store#readResponse()` reads
     */
    async read({headers, url}={}) {
        let index            = url || this.url,
              folder         = index.slice(0, index.lastIndexOf('/') + 1),
              {json}         = await super.read({headers, url: index}),
              groupResponses = await Promise.all(json.map(group => super.read({headers, url: `${folder}${group}.json`})));

        return {json: this.constructor.published(groupResponses.flatMap(group => group.json))}
    }
}

export default Neo.setupClass(ExampleCatalog);
