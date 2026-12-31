import Base from '../../../src/core/Base.mjs';

const
    degree = Math.PI / 180,
    hex    = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i,
    rgb    = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i;

/**
 * @summary What stands where on the globe: a place as a point on the unit sphere, a quake inside it, and the scene
 * the canvas worker draws.
 *
 * A place is the direction from the centre of the earth in the picture's frame: x to the right, y to the north
 * pole, z into the screen, with longitudes east. The frame is turned once so that Japan lies some sixty degrees
 * from the direction `GraphScene`'s camera looks from (`yaw: 0.7, pitch: 0.32`): near the limb of the globe, depth
 * under the land shows as a slope inward, which a place straight in front of the camera would hide along the line
 * of sight. The turn is a rotation, so distances and angles on the sphere are kept.
 *
 * Its radius is one on the surface and smaller by the depth of a quake, exaggerated so a month of quakes inside a
 * globe of radius 1 stays readable. Depth 0 is on the surface; 100 km lies 100 / 6371 of the radius inside.
 *
 * The static methods hold no state, so a test reaches them without a canvas or a store.
 * @class Neo.examples.worker.earthquakes.Globe
 * @extends Neo.core.Base
 */
class Globe extends Base {
    /**
     * The direction `GraphScene`'s orbit camera looks from at its default `yaw: 0.7, pitch: 0.32`.
     * @member {Number[]} cameraVector
     * @static
     */
    static cameraVector = this.cameraDirection({pitch: 0.32, yaw: 0.7})
    /**
     * How much deeper than true the quakes are drawn. The deepest quake of the USGS month feed is 663 km below
     * the surface, which at 8 times the true depth is 0.83 of the globe's radius: it stays inside.
     * @member {Number} depthExaggeration=8
     * @static
     */
    static depthExaggeration = 8
    /**
     * The mean radius of the earth in kilometres.
     * @member {Number} earthRadiusKm=6371
     * @static
     */
    static earthRadiusKm = 6371
    /**
     * The place that faces the centre of the picture, in the Indian Ocean. Japan lies about 61 degrees east of it,
     * near the limb from the default camera: the depth of its quakes reads as a slope under the land.
     * @member {Object} FOCUS={lat: 15, lon: 75}
     * @static
     */
    static FOCUS = {lat: 15, lon: 75}
    /**
     * Tokyo, the place the Japanese quakes lie beside, and where the opening view looks.
     * @member {Object} JAPAN={lat: 35.6895, lon: 139.6917}
     * @static
     */
    static JAPAN = {lat: 35.6895, lon: 139.6917}
    /**
     * The rotation from the geographic frame to the picture's frame, a 3x3 row-major matrix, turning
     * {@link #FOCUS} toward {@link #cameraVector}.
     * @member {Number[][]} ROTATION
     * @static
     */
    static ROTATION = this.createRotation()

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.Globe'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.Globe'
    }

    /**
     * @summary The direction from the centre to a camera with the given yaw and pitch, as `GraphScene.orbitMatrix`
     * places it.
     * @param {Object} options
     * @param {Number} options.pitch Radians
     * @param {Number} options.yaw Radians
     * @returns {Number[]} A unit vector
     * @static
     */
    static cameraDirection({pitch, yaw}) {
        let cp = Math.cos(pitch), sp = Math.sin(pitch);

        return [-Math.sin(yaw) * cp, sp, Math.cos(yaw) * cp]
    }

    /**
     * @summary The colour of a quake by its depth, between the shallow and deep inks of the theme.
     * @param {Object}    options
     * @param {String}    options.deep    The colour of the deepest quakes
     * @param {Number}    options.depth   The depth in kilometres
     * @param {String}    options.shallow The colour of the shallowest quakes
     * @returns {Number[]} Red, green and blue from 0 to 1
     * @static
     */
    static colorOfDepth({deep, depth, shallow}) {
        let low  = this.parseColor(shallow),
            high = this.parseColor(deep),
            mix  = Math.min(1, Math.max(0, (Number(depth) || 0) / 300));

        return low.map((value, index) => value + (high[index] - value) * mix)
    }

    /**
     * @summary The points and paths of the coastlines on the unit sphere. Each line becomes one path of its own
     * vertices, in the order the data file lists them.
     * @param {Object}     data      The coastline file, `{lines: [[[lon, lat], ...]]}`
     * @param {Number[][]} data.lines
     * @returns {{count: Number, paths: Number[][], positions: Float32Array}} `positions` holds x, y, z per vertex
     * @static
     */
    static coastlineNodes(data) {
        let positions = [],
            paths     = [],
            count     = 0;

        (data?.lines || []).forEach(line => {
            if (line.length < 2) {
                return
            }

            let path = [];

            line.forEach(([lon, lat]) => {
                path.push(count++);
                positions.push(...this.placePosition({lat, lon}))
            });

            paths.push(path)
        });

        return {count, paths, positions: Float32Array.from(positions)}
    }

    /**
     * @summary The 3x3 rotation taking the geographic direction of {@link #FOCUS} to
     * {@link #cameraVector}, by Rodrigues' formula. The geographic direction is `[cos lat cos lon, sin lat, cos
     * lat sin lon]`, as {@link #placePosition} computes it before the turn.
     * @returns {Number[][]} Row-major 3x3 matrix
     * @static
     * @protected
     */
    static createRotation() {
        let me     = this,
            from   = me.geographicDirection(me.FOCUS),
            to     = me.cameraVector,
            axis   = [from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0]],
            length = Math.hypot(...axis),
            cosine = from[0] * to[0] + from[1] * to[1] + from[2] * to[2],
            angle  = Math.acos(Math.min(1, Math.max(-1, cosine))),
            k      = length > 1e-12 ? axis.map(value => value / length) : [0, 0, 1],
            s      = Math.sin(angle),
            c      = Math.cos(angle),
            t      = 1 - c;

        return [
            [t * k[0] * k[0] + c,       t * k[0] * k[1] - s * k[2], t * k[0] * k[2] + s * k[1]],
            [t * k[1] * k[0] + s * k[2], t * k[1] * k[1] + c,       t * k[1] * k[2] - s * k[0]],
            [t * k[2] * k[0] - s * k[1], t * k[2] * k[1] + s * k[0], t * k[2] * k[2] + c]
        ]
    }

    /**
     * @summary The scene the canvas worker draws: the coastlines as paths, then each quake as a node inside the
     * globe. Coastline vertices carry the earliest quake time as their birth, so the moment starts with the coast
     * present and the quakes appear in their time. Coast vertices are a hair wide and keep the coast ink; quake
     * nodes carry the strength as size and the depth as colour.
     * @param {Object}     options
     * @param {Object}     options.coastlines          The coastline file
     * @param {Object}     options.colors              The inks: `coast`, `deep`, `shallow` CSS colours
     * @param {Number}     [options.depthExaggeration] `Globe.depthExaggeration` by default
     * @param {Number}     [options.coastBirth]        The birth of the coast vertices; the earliest quake's time by default
     * @param {Object[]}   options.quakes              Rows with `id`, `mag`, `time`, `depth`, `latitude`, `longitude`
     * @returns {{coastCount: Number, indexById: Map, scene: Object}} `scene` is what `GraphScene#setScene` takes;
     * `indexById` maps a quake's id to its node index, and the coast vertices come first
     * @static
     */
    static buildScene({coastlines, coastBirth, colors, depthExaggeration = this.depthExaggeration, quakes}) {
        let me         = this,
            coast      = me.coastlineNodes(coastlines),
            coastCount = coast.count,
            count      = coastCount + quakes.length,
            positions  = new Float32Array(count * 3),
            nodeColors = new Float32Array(count * 3),
            sizes      = new Float32Array(count),
            births     = new Float64Array(count),
            indexById  = new Map(),
            coastColor = me.parseColor(colors.coast),
            earliest   = coastBirth ?? (quakes.length ? quakes.reduce((low, quake) => Math.min(low, quake.time), Infinity) : 0);

        positions.set(coast.positions);

        for (let i = 0; i < coastCount; i++) {
            nodeColors.set(coastColor, i * 3);
            sizes[i]  = 1;
            births[i] = earliest
        }

        quakes.forEach((quake, index) => {
            let node  = coastCount + index,
                place = me.placePosition({depth: quake.depth, exaggeration: depthExaggeration, lat: quake.latitude, lon: quake.longitude});

            positions.set(place, node * 3);
            nodeColors.set(me.colorOfDepth({deep: colors.deep, depth: quake.depth, shallow: colors.shallow}), node * 3);
            sizes[node]  = me.sizeOfMagnitude(quake.mag);
            births[node] = quake.time;

            indexById.set(String(quake.id), node)
        });

        return {
            coastCount,
            indexById,
            scene: {births, colors: nodeColors, edges: [], paths: coast.paths, positions, sizes}
        }
    }

    /**
     * @summary The unit direction of a place in the geographic frame, before {@link #ROTATION}.
     * @param {Object} options
     * @param {Number} options.lat Latitude in degrees
     * @param {Number} options.lon Longitude in degrees
     * @returns {Number[]}
     * @static
     */
    static geographicDirection({lat, lon}) {
        let la    = lat * degree,
            lo    = lon * degree,
            level = Math.cos(la);

        return [level * Math.cos(lo), Math.sin(la), level * Math.sin(lo)]
    }

    /**
     * @summary A place as a point on the unit sphere in the picture's frame, or inside it at the quake's depth.
     * Latitude 90 is the north pole, longitude 180 and -180 meet at the date line.
     * @param {Object}  options
     * @param {Number}  [options.depth=0]        Kilometres below the surface
     * @param {Number}  [options.exaggeration=8] Times the true depth at which it is drawn
     * @param {Number}  options.lat              Latitude in degrees
     * @param {Number}  options.lon              Longitude in degrees
     * @returns {Number[]} `[x, y, z]`, the surface at distance 1
     * @static
     */
    static placePosition({depth = 0, exaggeration = this.depthExaggeration, lat, lon}) {
        let me        = this,
            radius    = Math.max(.02, 1 - (Number(depth) || 0) / me.earthRadiusKm * exaggeration),
            [x, y, z] = me.geographicDirection({lat, lon}),
            R         = me.ROTATION;

        return [
            (R[0][0] * x + R[0][1] * y + R[0][2] * z) * radius,
            (R[1][0] * x + R[1][1] * y + R[1][2] * z) * radius,
            (R[2][0] * x + R[2][1] * y + R[2][2] * z) * radius
        ]
    }

    /**
     * @summary Reads a CSS colour as red, green and blue from 0 to 1.
     * @param {String|Number[]} value A `#rgb`, `#rrggbb` or `rgb()` colour, or a colour already read
     * @returns {Number[]} Red, green and blue from 0 to 1
     * @static
     */
    static parseColor(value) {
        if (Array.isArray(value)) {
            return value
        }

        let text  = String(value || '#ffffff').trim(),
            match = hex.exec(text),
            channels;

        if (match) {
            let digits = match[1];

            if (digits.length === 3) {
                digits = digits.split('').map(char => char + char).join('')
            }

            channels = [0, 2, 4].map(offset => parseInt(digits.slice(offset, offset + 2), 16))
        } else {
            match = rgb.exec(text);
            channels = match ? [match[1], match[2], match[3]].map(Number) : [255, 255, 255]
        }

        return channels.map(channel => Math.min(1, Math.max(0, channel / 255)))
    }

    /**
     * @summary The size a quake's node is drawn with: strength as the magnitude, from 6 for M 2.5 up.
     * @param {Number} mag Magnitude
     * @returns {Number}
     * @static
     */
    static sizeOfMagnitude(mag) {
        return Math.max(4, 6 + (Number(mag) - 2.5) * 6)
    }

    /**
     * @summary How far two places on the unit sphere are apart, in degrees, from their positions in the picture's
     * frame. Rotation keeps the angle, so this is the great-circle distance of their coordinates.
     * @param {Number[]} a
     * @param {Number[]} b
     * @returns {Number} Degrees
     * @static
     */
    static separation(a, b) {
        return 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2)) / degree
    }
}

export default Neo.setupClass(Globe);
