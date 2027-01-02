import '../../../src/data/connection/Fetch.mjs';
import GeoJsonNormalizer from './GeoJsonNormalizer.mjs';
import Model             from './Model.mjs';
import Store             from '../../../src/data/Store.mjs';

/**
 * The USGS feed of magnitude 2.5 and greater earthquakes of the past month. The feed allows requests from any
 * origin, and its GeoJSON features are turned into rows by {@link Neo.examples.worker.earthquakes.GeoJsonNormalizer}.
 * @type {String}
 */
export const feedUrl = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_month.geojson';

/**
 * @summary The earthquakes of one month, loaded through a `Neo.data.Pipeline` whose connection is the USGS GeoJSON
 * feed and whose normalizer flattens each GeoJSON feature to a row of {@link Neo.examples.worker.earthquakes.Model}.
 *
 * The feed's metadata stays on the store as {@link #meta} and {@link #asOf}, beside the rows, so the page can name
 * the day of the feed.
 * @class Neo.examples.worker.earthquakes.Earthquakes
 * @extends Neo.data.Store
 */
class Earthquakes extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.Earthquakes'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.Earthquakes',
        /**
         * @member {Boolean} autoInitRecords=true
         */
        autoInitRecords: true,
        /**
         * @member {Boolean} autoLoad=false
         */
        autoLoad: false,
        /**
         * @member {String} keyProperty='id'
         */
        keyProperty: 'id',
        /**
         * @member {Neo.data.Model} model=Model
         * @reactive
         */
        model: Model,
        /**
         * The pipeline: `Neo.data.connection.Fetch` reads the feed, and the normalizer turns its GeoJSON into rows.
         * @member {Object} pipeline
         * @reactive
         */
        pipeline: {
            connection: {
                className: 'Neo.data.connection.Fetch',
                url      : feedUrl
            },
            normalizer: {
                module: GeoJsonNormalizer
            }
        },
        /**
         * @member {String} responseRoot='data'
         */
        responseRoot: 'data'
    }

    /**
     * The day the feed was generated, in milliseconds since 1970, from its `metadata.generated`, or `null` while no
     * feed has been read.
     * @member {Number|null} asOf=null
     */
    asOf = null
    /**
     * The feed's `metadata`, or `null` while no feed has been read.
     * @member {Object|null} meta=null
     */
    meta = null

    /**
     * @summary Keeps the feed's metadata and its day beside the rows.
     * @param {Object} response The normalizer's envelope, or a raw connection response
     * @returns {{items: Object[], totalCount: Number|null}}
     * @protected
     */
    readResponse(response) {
        let me = this;

        me.meta = response?.meta ?? null;
        me.asOf = me.meta?.generated ?? null;

        return super.readResponse(response)
    }
}

export default Neo.setupClass(Earthquakes);
