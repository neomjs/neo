import Base from '../../../src/core/Base.mjs';

const
    degree            = Math.PI / 180,
    fullTurn          = Math.PI * 2,
    lightSecondsPerAu = 499.004783836,
    unixEpochJd       = 2440587.5;

/**
 * @summary Where the planets are, from the orbital elements of NASA JPL's "Approximate Positions of the Planets".
 *
 * Each row carries the six Keplerian elements and their change per Julian century, fitted for 1800 AD to 2050 AD:
 * semi-major axis, eccentricity, inclination, mean longitude, longitude of perihelion and longitude of the ascending
 * node. `position()` solves Kepler's equation and returns heliocentric J2000 ecliptic coordinates in AU; `orbitPath()`
 * samples a planet's whole ellipse; `separation()` measures the angle between two directions. The class has no
 * state, so the App and Canvas workers share the same math.
 *
 * Source: E.M. Standish and J.G. Williams, "Approximate Positions of the Planets", NASA JPL Solar System Dynamics,
 * https://ssd.jpl.nasa.gov/planets/approx_pos.html, Table 1 (1800 AD - 2050 AD). Nominal errors in heliocentric
 * longitude for that table are 15" (Mercury), 20" (Venus), 20" (Earth-Moon Barycenter), 40" (Mars), 400" (Jupiter),
 * 600" (Saturn), 50" (Uranus) and 10" (Neptune).
 *
 * @class Neo.examples.worker.solarSystem.Orbit
 * @extends Neo.core.Base
 */
class Orbit extends Base {
    /**
     * The eight planets, with the Keplerian elements and their rates per Julian century from JPL's Table 1.
     * Field names match `Neo.examples.worker.solarSystem.BodyModel`.
     * @member {Object[]} bodies
     * @static
     */
    static bodies = [
        {a: 0.38709927, aRate: 0.00000037, e: 0.20563593, eRate: 0.00001906, i: 7.00497902, iRate: -0.00594749, id: 'mercury', L: 252.25032350, LRate: 149472.67411175, name: 'Mercury', node: 48.33076593, nodeRate: -0.12534081, peri: 77.45779628, periRate: 0.16047689},
        {a: 0.72333566, aRate: 0.00000390, e: 0.00677672, eRate: -0.00004107, i: 3.39467605, iRate: -0.00078890, id: 'venus',   L: 181.97909950, LRate: 58517.81538729,  name: 'Venus',   node: 76.67984255, nodeRate: -0.27769418, peri: 131.60246718, periRate: 0.00268329},
        {a: 1.00000261, aRate: 0.00000562, e: 0.01671123, eRate: -0.00004392, i: -0.00001531, iRate: -0.01294668, id: 'earth',  L: 100.46457166, LRate: 35999.37244981,  name: 'Earth',   node: 0.0,         nodeRate: 0.0,        peri: 102.93768193, periRate: 0.32327364},
        {a: 1.52371034, aRate: 0.00001847, e: 0.09339410, eRate: 0.00007882, i: 1.84969142, iRate: -0.00813131, id: 'mars',    L: -4.55343205,  LRate: 19140.30268499,  name: 'Mars',    node: 49.55953891, nodeRate: -0.29257343, peri: -23.94362959, periRate: 0.44441088},
        {a: 5.20288700, aRate: -0.00011607, e: 0.04838624, eRate: -0.00013253, i: 1.30439695, iRate: -0.00183714, id: 'jupiter', L: 34.39644051, LRate: 3034.74612775,  name: 'Jupiter', node: 100.47390909, nodeRate: 0.20469106, peri: 14.72847983, periRate: 0.21252668},
        {a: 9.53667594, aRate: -0.00125060, e: 0.05386179, eRate: -0.00050991, i: 2.48599187, iRate: 0.00193609, id: 'saturn',  L: 49.95424423, LRate: 1222.49362201,  name: 'Saturn',  node: 113.66242448, nodeRate: -0.28867794, peri: 92.59887831, periRate: -0.41897216},
        {a: 19.18916464, aRate: -0.00196176, e: 0.04725744, eRate: -0.00004397, i: 0.77263783, iRate: -0.00242939, id: 'uranus', L: 313.23810451, LRate: 428.48202785,   name: 'Uranus',  node: 74.01692503, nodeRate: 0.04240589, peri: 170.95427630, periRate: 0.40805281},
        {a: 30.06992276, aRate: 0.00026291, e: 0.00859048, eRate: 0.00005105, i: 1.77004347, iRate: 0.00035372, id: 'neptune', L: -55.12002969, LRate: 218.45945325,  name: 'Neptune', node: 131.78422574, nodeRate: -0.00508664, peri: 44.96476227, periRate: -0.32241464}
    ]

    /**
     * Lowest and highest Julian Days of the JPL Table 1 fit window, 1800-01-01 to 2050-12-31 UTC.
     * @member {{from: Number, to: Number}} range
     * @static
     */
    static range = Object.freeze({from: 2378496.5, to: 2470171.5})

    /**
     * The four Galilean moons shown around Jupiter. `period` is in days, `radius` the display circle radius in CSS
     * pixels around Jupiter, and `phase` its orbital phase at J2000.
     * @member {Object[]} moons
     * @static
     */
    static moons = [
        {id: 'io',       name: 'Io',       period: 1.769137786, phase: 0.4, radius: 11},
        {id: 'europa',   name: 'Europa',   period: 3.551181,    phase: 1.7, radius: 15},
        {id: 'ganymede', name: 'Ganymede', period: 7.15455296,  phase: 3.1, radius: 20},
        {id: 'callisto', name: 'Callisto', period: 16.6890184,  phase: 4.6, radius: 26}
    ]

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.solarSystem.Orbit'
         * @protected
         */
        className: 'Neo.examples.worker.solarSystem.Orbit'
    }

    /**
     * @summary Adds calendar months to a Julian Day, clamping a day that the target month lacks.
     * @param {Number} jd     Julian Day
     * @param {Number} months Whole calendar months, positive or negative
     * @returns {Number} Julian Day at the same time of day
     * @static
     */
    static addMonths(jd, months) {
        let date    = this.dateFromJulianDay(jd),
            total   = date.getUTCFullYear() * 12 + date.getUTCMonth() + months,
            year    = Math.floor(total / 12),
            month   = ((total % 12) + 12) % 12,
            lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate(),
            day     = Math.min(date.getUTCDate(), lastDay);

        return this.julianDay(new Date(Date.UTC(year, month, day, date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds())))
    }

    /**
     * @summary Adds calendar years to a Julian Day, clamping 29 February to 28 February in a common year.
     * @param {Number} jd    Julian Day
     * @param {Number} years Whole calendar years, positive or negative
     * @returns {Number} Julian Day at the same time of day
     * @static
     */
    static addYears(jd, years) {
        return this.addMonths(jd, years * 12)
    }

    /**
     * @summary The JavaScript Date of a Julian Day.
     * @param {Number} jd Julian Day
     * @returns {Date} The UTC instant
     * @static
     */
    static dateFromJulianDay(jd) {
        return new Date((jd - unixEpochJd) * 86400000)
    }

    /**
     * @summary The straight-line length of a vector, in AU.
     * @param {Number[]} vector `[x, y, z]` in AU
     * @returns {Number} Length in AU
     * @static
     */
    static distance(vector) {
        return Math.hypot(...vector)
    }

    /**
     * @summary The eccentric anomaly of a body by Newton iteration on Kepler's equation, in radians.
     * @param {Number} meanAnomaly Mean anomaly in radians
     * @param {Number} eccentricity Orbital eccentricity
     * @returns {Number} Eccentric anomaly in radians
     * @static
     */
    static eccentricAnomaly(meanAnomaly, eccentricity) {
        let E = meanAnomaly + eccentricity * Math.sin(meanAnomaly),
            i = 0,
            delta;

        for (; i < 12; i++) {
            delta = (E - eccentricity * Math.sin(E) - meanAnomaly) / (1 - eccentricity * Math.cos(E));
            E    -= delta;

            if (Math.abs(delta) < 1e-13) {
                break
            }
        }

        return E
    }

    /**
     * @summary A planet's six orbital elements advanced to a Julian century.
     * @param {Object} body      A planet row with `a`, `aRate`, `e`, `eRate`, `i`, `iRate`, `L`, `LRate`, `peri`, `periRate`, `node`, `nodeRate`
     * @param {Number} centuries Julian centuries past J2000.0
     * @returns {Object} `{a, e, i, L, node, peri}` with `i` in radians and the other angles in degrees
     * @static
     */
    static elementsAt(body, centuries) {
        return {
            a   : body.a    + body.aRate    * centuries,
            e   : body.e    + body.eRate    * centuries,
            i   : (body.i    + body.iRate    * centuries) * degree,
            L   : body.L    + body.LRate    * centuries,
            node: body.node + body.nodeRate * centuries,
            peri: body.peri + body.periRate * centuries
        }
    }

    /**
     * @summary Formats a duration in seconds for a light-time sentence.
     * @param {Number} seconds Duration in seconds
     * @returns {String}
     * @static
     */
    static formatDuration(seconds) {
        if (seconds < 60) {
            return `${seconds.toFixed(1)} seconds`
        }

        if (seconds < 3600) {
            return `${(seconds / 60).toFixed(1)} minutes`
        }

        return `${(seconds / 3600).toFixed(1)} hours`
    }

    /**
     * @summary Formats a Julian Day as a UTC calendar date.
     * @param {Number} jd Julian Day
     * @returns {String} For example `21 December 2020`
     * @static
     */
    static formatJulianDay(jd) {
        return new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'long', timeZone: 'UTC', year: 'numeric'}).format(this.dateFromJulianDay(jd))
    }

    /**
     * @summary The Julian Day of a JavaScript Date, counting from noon UTC.
     * @param {Date} date A UTC instant
     * @returns {Number} Julian Day
     * @static
     */
    static julianDay(date) {
        return date.getTime() / 86400000 + unixEpochJd
    }

    /**
     * @summary How long light takes to cover a distance in AU, in seconds.
     * @param {Number} distanceAu Distance in AU
     * @returns {Number} Seconds
     * @static
     */
    static lightSeconds(distanceAu) {
        return distanceAu * lightSecondsPerAu
    }

    /**
     * @summary The whole orbit as points in the J2000 ecliptic plane, at the elements of a Julian Day.
     * @param {Object} body A planet row with the six elements and rates
     * @param {Number} jd   Julian Day the elements are taken at
     * @returns {Number[][]} 181 `[x, y, z]` points around the ellipse, closed at the end
     * @static
     */
    static orbitPath(body, jd) {
        let centuries = (jd - 2451545) / 36525,
            elements  = this.elementsAt(body, centuries),
            points    = [],
            count     = 180,
            step      = fullTurn / count,
            k         = 0;

        for (; k <= count; k++) {
            points.push(this.positionAtE(elements, k * step))
        }

        return points
    }

    /**
     * @summary Heliocentric J2000 ecliptic coordinates of a planet at a Julian Day.
     * @param {Object} body A planet row with the six elements and rates
     * @param {Number} jd   Julian Day
     * @returns {Number[]} `[x, y, z]` in AU
     * @static
     */
    static position(body, jd) {
        let centuries   = (jd - 2451545) / 36525,
            elements    = this.elementsAt(body, centuries),
            meanAnomaly = ((elements.L - elements.peri + 180) % 360 - 180) * degree,
            E           = this.eccentricAnomaly(meanAnomaly, elements.e);

        return this.positionAtE(elements, E)
    }

    /**
     * @summary One point of the orbital ellipse, from the elements and an eccentric anomaly.
     * @param {Object} elements `{a, e, i, node, peri}` from {@link #elementsAt}
     * @param {Number} E        Eccentric anomaly in radians
     * @returns {Number[]} `[x, y, z]` in AU, heliocentric J2000 ecliptic
     * @static
     */
    static positionAtE(elements, E) {
        let {a, e, i, node, peri} = elements,
            argPeri               = (peri - node) * degree,
            nodeRad               = node * degree,
            xp                    = a * (Math.cos(E) - e),
            yp                    = a * Math.sqrt(1 - e * e) * Math.sin(E),
            cosArg                = Math.cos(argPeri),
            sinArg                = Math.sin(argPeri),
            cosNode               = Math.cos(nodeRad),
            sinNode               = Math.sin(nodeRad),
            cosI                  = Math.cos(i),
            sinI                  = Math.sin(i);

        return [
            (cosArg * cosNode - sinArg * sinNode * cosI) * xp + (-sinArg * cosNode - cosArg * sinNode * cosI) * yp,
            (cosArg * sinNode + sinArg * cosNode * cosI) * xp + (-sinArg * sinNode + cosArg * cosNode * cosI) * yp,
            (sinArg * sinI) * xp + (cosArg * sinI) * yp
        ]
    }

    /**
     * @summary The angle between two direction vectors, in degrees.
     * @param {Number[]} a First vector, AU
     * @param {Number[]} b Second vector, AU
     * @returns {Number} Angle in degrees, `0..180`
     * @static
     */
    static separation(a, b) {
        let cross = [
                a[1] * b[2] - a[2] * b[1],
                a[2] * b[0] - a[0] * b[2],
                a[0] * b[1] - a[1] * b[0]
            ],
            dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

        return Math.atan2(Math.hypot(...cross), dot) / degree
    }

    /**
     * @summary The vector from one heliocentric position to another.
     * @param {Number[]} to   Target position `[x, y, z]` in AU
     * @param {Number[]} from Origin position `[x, y, z]` in AU
     * @returns {Number[]} `[x, y, z]` difference in AU
     * @static
     */
    static vectorBetween(to, from) {
        return [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
    }
}

export default Neo.setupClass(Orbit);
