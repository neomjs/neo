import Store from '../../../src/data/Store.mjs';

const path = 'examples/data/stars.json';

/**
 * @summary The stars the picture can show, out of the Yale Bright Star Catalogue, and the figures people find their way by.
 *
 * The rows stay raw: the canvas worker gets them as they are, and nobody edits a star.
 * @class Neo.examples.worker.northStar.Stars
 * @extends Neo.data.Store
 */
class Stars extends Store {
    /**
     * Lines from star to star, by their numbers in the catalogue (HR).
     * @member {Object<String, Number[][]>} figures
     * @static
     */
    static figures = {
        Boötes        : [[5235, 5340, 5506, 5681, 5602, 5435, 5429, 5340]],
        Cassiopeia    : [[21, 168, 264, 403, 542]],
        Cepheus       : [[8162, 8238, 8974, 8694, 8162]],
        CoronaBorealis: [[5778, 5747, 5793, 5849, 5889, 5947]],
        Cygnus        : [[7924, 7796, 7417], [7528, 7796, 7949]],
        Draco         : [[4434, 4787, 5291, 5744, 5986, 6132, 6396, 6927, 7310, 7582], [7310, 6688, 6554, 6536, 6705, 6688]],
        Hercules      : [[6324, 6418, 6220, 6212, 6324], [6418, 6588], [6220, 6092], [6212, 6148], [6324, 6410]],
        Lyra          : [[7001, 7056, 7106, 7178, 7139, 7056]],
        UrsaMajor     : [[5191, 5054, 4905, 4660, 4301, 4295, 4554, 4660]],
        UrsaMinor     : [[424, 6789, 6322, 5903, 5563, 5735, 6116, 5903]]
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.northStar.Stars'
         * @protected
         */
        className: 'Neo.examples.worker.northStar.Stars',
        /**
         * @member {Boolean} autoInitRecords=false
         */
        autoInitRecords: false,
        /**
         * @member {Boolean} autoLoad=true
         */
        autoLoad: true,
        /**
         * @member {Object} model
         * @reactive
         */
        model: {
            fields: [{
                name: 'bv',
                type: 'Float'
            }, {
                name: 'dec',
                type: 'Float'
            }, {
                name: 'id',
                type: 'Integer'
            }, {
                name: 'mag',
                type: 'Float'
            }, {
                name: 'name',
                type: 'String'
            }, {
                name: 'pmDec',
                type: 'Float'
            }, {
                name: 'pmRa',
                type: 'Float'
            }, {
                name: 'ra',
                type: 'Float'
            }]
        },
        /**
         * @member {String} responseRoot='stars'
         */
        responseRoot: 'stars',
        /**
         * @member {String} url
         */
        url: Neo.config.url?.base ? new URL(Neo.config.resourcesPath + path, Neo.config.url.base).href : `../../../resources/${path}`
    }
}

export default Neo.setupClass(Stars);
