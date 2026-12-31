import Base from '../../../src/data/normalizer/Base.mjs';

/**
 * @summary Turns the USGS GeoJSON feed into rows the store holds: one per earthquake, with its strength, place,
 * time, depth and where it happened. The feed's metadata travels beside the rows.
 * @class Neo.examples.worker.earthquakes.GeoJsonNormalizer
 * @extends Neo.data.normalizer.Base
 */
class GeoJsonNormalizer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.GeoJsonNormalizer'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.GeoJsonNormalizer'
    }

    /**
     * @summary Turns a GeoJSON FeatureCollection into rows and the feed's metadata.
     * @param {Object|Object[]} data The Fetch response, or the GeoJSON document itself
     * @returns {{data: Object[], meta: Object|null, totalCount: Number}}
     */
    normalize(data) {
        let geo  = data?.data ?? data,
            rows = (geo?.features || []).map(feature => this.rowOf(feature));

        return {data: rows, meta: geo?.metadata ?? null, totalCount: rows.length}
    }

    /**
     * @summary One GeoJSON feature as a row of {@link Neo.examples.worker.earthquakes.Model}.
     * @param {Object}    feature
     * @param {String}    feature.id
     * @param {Object}    feature.properties
     * @param {Number[]}  feature.geometry.coordinates `[longitude, latitude, depth]`
     * @returns {Object}
     */
    rowOf({geometry, id, properties}) {
        let [longitude, latitude, depth] = geometry?.coordinates || [];

        return {
            depth,
            id,
            latitude,
            longitude,
            mag  : properties?.mag ?? null,
            place: properties?.place ?? '',
            time : properties?.time ?? 0,
            title: properties?.title ?? '',
            url  : properties?.url ?? ''
        }
    }
}

export default Neo.setupClass(GeoJsonNormalizer);
