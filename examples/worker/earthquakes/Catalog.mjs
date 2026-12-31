import Base from '../../../src/core/Base.mjs';

/**
 * The saved sample of the USGS feed, in `resources/examples/data/`, for a page without a network.
 * @type {String}
 */
export const samplePath = 'examples/data/earthquakes-sample.json';

/**
 * The coast lines of Natural Earth's 1:110m public-domain coastline.
 * @type {String}
 */
export const coastlinesPath = 'examples/data/coastlines.json';

/**
 * @summary The two data sets of the earthquake page, read from the local `resources` folder: the Natural Earth
 * coastlines, and the saved sample of the USGS feed for when the network is away.
 *
 * Both files are one fetch each and stay for the page's lifetime. A read that fails is `null`: the caller names
 * what is missing, and the sample's day.
 * @class Neo.examples.worker.earthquakes.Catalog
 * @extends Neo.core.Base
 */
class Catalog extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.Catalog'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.Catalog'
    }

    /**
     * @summary Reads one JSON file from `resources/`, by its path below it.
     * @param {String}         path e.g. `examples/data/coastlines.json`
     * @returns {Promise<Object|null>} The parsed JSON, or `null` when the read fails
     */
    async read(path) {
        let base = Neo.config.url?.base,
            url  = base ? new URL(Neo.config.resourcesPath + path, base).href : `../../../resources/${path}`;

        try {
            let response = await fetch(url);

            return response.ok ? await response.json() : null
        } catch {
            return null
        }
    }

    /**
     * @summary Reads the Natural Earth coastlines.
     * @returns {Promise<Object|null>}
     */
    async readCoastlines() {
        return this.read(coastlinesPath)
    }

    /**
     * @summary Reads the saved sample of the USGS feed, with its own `metadata` day.
     * @returns {Promise<Object|null>} The GeoJSON FeatureCollection, or `null` when the file is missing
     */
    async readSample() {
        return this.read(samplePath)
    }
}

export default Neo.setupClass(Catalog);
