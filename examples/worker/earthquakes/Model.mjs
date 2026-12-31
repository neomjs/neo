import Model from '../../../src/data/Model.mjs';

/**
 * @summary One earthquake of the USGS month feed: its magnitude, place, time and depth, with where it happened.
 * @class Neo.examples.worker.earthquakes.Model
 * @extends Neo.data.Model
 */
class EarthquakeModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.Model'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.Model',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'id',       type: 'String'},
            {name: 'mag',      type: 'Float'},
            {name: 'place',    type: 'String'},
            {name: 'time',     type: 'Integer'},
            {name: 'depth',    type: 'Float'},
            {name: 'latitude', type: 'Float'},
            {name: 'longitude', type: 'Float'},
            {name: 'url',      type: 'String'},
            {name: 'title',    type: 'String'}
        ],
        /**
         * @member {String} keyProperty='id'
         */
        keyProperty: 'id'
    }
}

export default Neo.setupClass(EarthquakeModel);
