import Base from '../../../src/core/Base.mjs';

const
    arcSecond = Math.PI / 648000,
    degree    = Math.PI / 180,
    fullTurn  = Math.PI * 2,
    // The way of the sky's pole over 400,000 years, after Vondrák, Capitaine and Wallace (2011, A&A 534, A22, corrigendum
    // A&A 541, C1), in arc seconds and centuries. First what grows steadily, for x and for y ...
    steady    = [
        [  5453.282155,  0.4252841, -0.00037173, -0.000000152],
        [-73750.930350, -0.7675452, -0.00018725,  0.000000231]
    ],
    // ... then what swings: the period, the shares of its cosine in x and y, and those of its sine.
    swinging  = [
        [ 256.75,  -819.940624, 75004.344875, 81491.287984,  1558.515853],
        [ 708.15, -8444.676815,   624.033993,   787.163481,  7774.939698],
        [ 274.20,  2600.009459,  1251.136893,  1251.296102, -2219.534038],
        [ 241.45,  2755.175630, -1102.212834, -1257.950837, -2523.969396],
        [2309.00,  -167.659835, -2660.664980, -2966.799730,   247.850422],
        [ 492.20,   871.855056,   699.291817,   639.744522,  -846.485643],
        [ 396.10,    44.769698,   153.167220,   131.600209, -1393.124055],
        [ 288.90,  -512.313065,  -950.865637,  -445.040117,   368.526116],
        [ 231.10,  -819.415595,   499.754645,   584.522874,   749.045012],
        [1610.00,  -538.071099,  -145.188210,   -89.756563,   444.704518],
        [ 620.00,  -189.793622,   558.116553,   524.429630,   235.934465],
        [ 157.87,  -402.922932,   -23.923029,   -13.549067,   374.049623],
        [ 220.30,   179.516345,  -165.405086,  -210.157124,  -171.330180],
        [1200.00,    -9.814756,     9.344131,   -44.919798,   -22.899655]
    ],
    // She stands on top of the picture, and her two passages bound its years.
    vega      = Object.freeze({dec: 38.7836, id: 7001, mag: .03, name: 'Vega', pmDec: .286, pmRa: .202, ra: 279.2346});

/**
 * @summary What stands where in the northern sky of a year: the pole, the stars, and the arc each star draws around the pole.
 *
 * The picture looks at the pole of the ecliptic, the still middle around which the pole of the sky walks once in some 26,000
 * years. A direction is a unit vector in the picture's own frame: x to the right, y down as a canvas counts, z into the sky. The
 * sky is seen from within, so east lies clockwise and the sky turns against the clock.
 *
 * It's laid flat by stereographic projection, which keeps circles circles. So the way of a star around the pole is no curve that
 * has to be sampled: `trace()` answers with a centre, a radius and two angles.
 *
 * An instance holds one year. `year` moves the stars and the pole, then `north` names the star that is north, and `trace()` the
 * arcs. The app and the canvas worker hold one each, over the same catalogue.
 *
 * @class Neo.examples.worker.northStar.Sky
 * @extends Neo.core.Base
 */
class Sky extends Base {
    /**
     * The axes of the picture in the frame of J2000: right, down, and into the sky.
     * @member {Number[][]} axes
     * @static
     */
    static axes = this.createAxes()
    /**
     * How faint a star may be and still be north, in magnitudes: one that anybody finds.
     * @member {Number} faintest=4
     * @static
     */
    static faintest = 4
    /**
     * How far from the pole a star may stand and still be north, in degrees.
     * @member {Number} reach=6
     * @static
     */
    static reach = 6
    /**
     * Numbers per star in `arcs`: the point of the star (x, y), the middle of its circle (x, y) and its radius, the angles at
     * which the arc begins and ends, and the sine of its distance from the pole.
     * @member {Number} stride=8
     * @static
     */
    static stride = 8
    /**
     * Her row of the catalogue.
     * @member {Object} vega
     * @static
     */
    static vega = vega

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.northStar.Sky'
         * @protected
         */
        className: 'Neo.examples.worker.northStar.Sky',
        /**
         * The catalogue, places for J2000: `ra` and `dec` in degrees, the motions `pmRa` (as seen on the sky) and `pmDec` in
         * arc seconds a year, the magnitude `mag`.
         * @member {Object[]} stars_=[]
         * @reactive
         */
        stars_: [],
        /**
         * The astronomical year: 0 is 1 BC, and -2796 is 2797 BC.
         * @member {Number} year_=2000
         * @reactive
         */
        year_: 2000
    }

    /**
     * What `trace()` drew last, `stride` numbers per star.
     * @member {Float64Array} arcs
     */
    arcs = new Float64Array(0)
    /**
     * How far each star goes in a year, three numbers per star.
     * @member {Float64Array} motions
     * @protected
     */
    motions = new Float64Array(0)
    /**
     * Where each star stood in 2000, three numbers per star.
     * @member {Float64Array} origins
     * @protected
     */
    origins = new Float64Array(0)
    /**
     * Where each star stands in `year`, three numbers per star.
     * @member {Float64Array} places
     */
    places = new Float64Array(0)
    /**
     * Where the pole stands in `year`.
     * @member {Number[]} pole
     */
    pole = this.constructor.poleAt(2000)

    /**
     * @summary Turns the picture so that Vega stands on top.
     * @returns {Number[][]}
     * @static
     * @protected
     */
    static createAxes() {
        let tilt  = 84381.406 * arcSecond,
            into  = [0, -Math.sin(tilt), Math.cos(tilt)],
            top   = this.fromAngles(vega),
            along = top[0] * into[0] + top[1] * into[1] + top[2] * into[2],
            down  = top.map((value, index) => along * into[index] - value),
            size  = Math.hypot(...down);

        down = down.map(value => value / size);

        return [[
            down[1] * into[2] - down[2] * into[1],
            down[2] * into[0] - down[0] * into[2],
            down[0] * into[1] - down[1] * into[0]
        ], down, into]
    }

    /**
     * @summary Where the flat picture lies on the page: its middle, and how long 1 is there. The ring of the pole gets the room that
     * the names around it and the controls below leave. On a flat page the controls stand in one row, on a low one all names stand outside
     * of the ring, and on a small one they have no years. The introduction stands beside the ring on a wide page and above it on a tall
     * one, and the ring makes way for it, or for the title, where that is all there is room for. `Viewport.css` has the same limits.
     * @param {Object} size
     * @param {Number} size.height
     * @param {Number} size.width
     * @returns {{scale: Number, x: Number, y: Number}} In CSS pixels
     * @static
     */
    static frameOf({height, width}) {
        let isTall   = height >= 700,
            isFlat   = !isTall && width >= height * 1.5,
            isLow    = isFlat && height < 620,
            isSmall  = isFlat && (height < 530 || width < 900),
            aside    = isFlat && width < 800 ? 240 : isFlat || isTall && width > height ? 340 : 0,
            controls = isFlat ? 72 : 160,
            names    = isSmall ? 88 : isLow ? 124 : 136,
            sides    = isFlat && width >= 800 ? 540 : 148,
            scale    = Math.max(60, Math.min((height - controls - names) * 1.12, width * .7, (width - sides) * 1.22)),
            half     = scale * .4 + 100,
            x        = width / 2,
            y        = (height - controls) / 2 + (isLow ? -4 : 4) + scale * .05;

        if (aside) {
            x = Math.max(x, Math.min(half + aside, width - half))
        } else if (isTall) {
            y += height * .025
        }

        return {scale, x, y}
    }

    /**
     * @param {Object} star     A row of the catalogue
     * @param {Number} star.dec Declination in degrees
     * @param {Number} star.ra  Right ascension in degrees
     * @returns {Number[]} The direction in the frame of J2000
     * @static
     */
    static fromAngles({dec, ra}) {
        let level = Math.cos(dec * degree);

        return [level * Math.cos(ra * degree), level * Math.sin(ra * degree), Math.sin(dec * degree)]
    }

    /**
     * @summary How far a star goes in a year, straight on across the sky. Its way toward us or away from us is left out.
     * @param {Object} star A row of the catalogue
     * @returns {Number[]} In the picture's frame
     * @static
     */
    static motionOf({dec, pmDec=0, pmRa=0, ra}) {
        let a     = ra    * degree,
            d     = dec   * degree,
            east  = pmRa  * arcSecond,
            north = pmDec * arcSecond;

        return this.toPicture([
            -east * Math.sin(a) - north * Math.sin(d) * Math.cos(a),
             east * Math.cos(a) - north * Math.sin(d) * Math.sin(a),
             north * Math.cos(d)
        ])
    }

    /**
     * @param {Object} star A row of the catalogue
     * @param {Number} year
     * @returns {Number[]} Where the star stands in that year, in the picture's frame
     * @static
     */
    static placeOf(star, year) {
        let me     = this,
            motion = me.motionOf(star),
            place  = me.toPicture(me.fromAngles(star)).map((value, index) => value + motion[index] * (year - 2000)),
            size   = Math.hypot(...place);

        return place.map(value => value / size)
    }

    /**
     * @param {Number} year
     * @returns {Number[]} Where the pole of the sky stands in that year, in the picture's frame
     * @static
     */
    static poleAt(year) {
        return this.toPicture(this.poleOfDate(year))
    }

    /**
     * @param {Number} year
     * @returns {Number[]} Where the pole of the sky stands in that year, in the frame of J2000
     * @static
     */
    static poleOfDate(year) {
        let centuries = (year - 2000) / 100,
            power     = 1,
            x         = 0,
            y         = 0,
            cos, i, sin;

        for (let [period, cosX, cosY, sinX, sinY] of swinging) {
            cos = Math.cos(fullTurn * centuries / period);
            sin = Math.sin(fullTurn * centuries / period);
            x  += cos * cosX + sin * sinX;
            y  += cos * cosY + sin * sinY
        }

        for (i = 0; i < 4; i++) {
            x     += steady[0][i] * power;
            y     += steady[1][i] * power;
            power *= centuries
        }

        x *= arcSecond;
        y *= arcSecond;

        return [x, y, Math.sqrt(1 - x * x - y * y)]
    }

    /**
     * @param {Number[]} direction In the picture's frame
     * @returns {{x: Number, y: Number}} Its place in the flat picture, whose middle is 0. Near the middle, 1 is a radian
     * @static
     */
    static project([x, y, z]) {
        return {x: 2 * x / (1 + z), y: 2 * y / (1 + z)}
    }

    /**
     * @param {Number[]} a
     * @param {Number[]} b
     * @returns {Number} How far two directions are apart, in degrees
     * @static
     */
    static separation(a, b) {
        return 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2)) / degree
    }

    /**
     * @param {Number[]} direction In the frame of J2000
     * @returns {Number[]} The same direction in the picture's frame
     * @static
     */
    static toPicture([x, y, z]) {
        return this.axes.map(axis => axis[0] * x + axis[1] * y + axis[2] * z)
    }

    /**
     * @summary The year in which the pole stands toward a point, as seen from the middle. It comes by there once in a lap, so the
     * year closest to `near` is meant.
     * @param {{x: Number, y: Number}} point In the flat picture
     * @param {Number}                 near
     * @returns {Number}
     * @static
     */
    static yearToward({x, y}, near) {
        let lap  = 25700,
            year = near,
            i    = 0,
            pole, turns;

        for (; i < 12; i++) {
            pole  = this.poleAt(year);
            turns = (Math.atan2(y, x) - Math.atan2(pole[1], pole[0])) / fullTurn;
            year -= (turns - Math.round(turns)) * lap // the pole walks against the clock
        }

        return year
    }

    /**
     * The star that is north in `year`: the brightest one within `reach` of the pole. When there is none, it's the one that
     * stands closest, and `isNorth` is false.
     * @member {{distance: Number, isNorth: Boolean, star: Object}|null} north
     */
    get north() {
        let {places, pole, stars} = this,
            Sky                   = this.constructor,
            closest               = null,
            north                 = null;

        stars.forEach((star, index) => {
            if (star.mag <= Sky.faintest) {
                let distance = Sky.separation(pole, places.subarray(index * 3, index * 3 + 3));

                if (distance <= Sky.reach && (!north || star.mag < north.star.mag)) {
                    north = {distance, isNorth: true, star}
                }

                if (!closest || distance < closest.distance) {
                    closest = {distance, isNorth: false, star}
                }
            }
        });

        return north || closest
    }

    /**
     * Triggered after the stars config got changed
     * @param {Object[]}      value
     * @param {Object[]|null} oldValue
     * @protected
     */
    afterSetStars(value, oldValue) {
        let me      = this,
            Sky     = me.constructor,
            motions = new Float64Array(value.length * 3),
            origins = new Float64Array(value.length * 3);

        value.forEach((star, index) => {
            motions.set(Sky.motionOf(star), index * 3);
            origins.set(Sky.toPicture(Sky.fromAngles(star)), index * 3)
        });

        me.set({
            arcs  : new Float64Array(value.length * Sky.stride),
            motions,
            origins,
            places: new Float64Array(value.length * 3)
        });

        me.moveStars()
    }

    /**
     * Triggered after the year config got changed
     * @param {Number}      value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetYear(value, oldValue) {
        let me = this;

        me.pole = me.constructor.poleAt(value);
        me.moveStars()
    }

    /**
     * @summary Narrows a span of years in which a star comes close to the pole down to the year of its closest approach.
     * @param {Object} data
     * @param {Number} data.from
     * @param {Object} data.star A row of the catalogue
     * @param {Number} data.to
     * @returns {{distance: Number, year: Number}}
     * @protected
     */
    closestOf({from, star, to}) {
        let Sky   = this.constructor,
            until = year => Sky.separation(Sky.poleAt(year), Sky.placeOf(star, year)),
            third;

        while (to - from > .001) {
            third = (to - from) / 3;

            if (until(from + third) < until(to - third)) {
                to -= third
            } else {
                from += third
            }
        }

        return {distance: until(to), year: Math.round(to)}
    }

    /**
     * @summary Brings every star to its place in `year`.
     * @protected
     */
    moveStars() {
        let {motions, origins, places, year} = this,
            i                                = 0,
            size, x, y, z;

        for (; i < places.length; i += 3) {
            x    = origins[i]     + motions[i]     * (year - 2000);
            y    = origins[i + 1] + motions[i + 1] * (year - 2000);
            z    = origins[i + 2] + motions[i + 2] * (year - 2000);
            size = Math.hypot(x, y, z);

            places[i]     = x / size;
            places[i + 1] = y / size;
            places[i + 2] = z / size
        }
    }

    /**
     * @summary The times at which a star is closest to the pole and is the north star of that year.
     * @param {Object} data
     * @param {Number} data.from The first year to look at
     * @param {Number} data.to   The last one
     * @returns {{distance: Number, star: Object, year: Number}[]} In the order of the years
     */
    passages({from, to}) {
        let me     = this,
            Sky    = me.constructor,
            bright = me.stars.filter(star => star.mag <= Sky.faintest),
            step   = 100,
            years  = Array.from({length: Math.floor((to - from) / step) + 1}, (value, index) => from + index * step),
            poles  = years.map(year => Sky.poleAt(year)),
            result = [];

        bright.forEach(star => {
            let far = years.map((year, index) => Sky.separation(poles[index], Sky.placeOf(star, year)));

            far.forEach((distance, index) => {
                if (index && distance < far[index - 1] && distance <= far[index + 1] && distance <= Sky.reach + 1) {
                    result.push({star, ...me.closestOf({from: years[index - 1], star, to: years[index + 1]})})
                }
            })
        });

        return result
            .filter(({distance, star, year}) => distance <= Sky.reach && !bright.some(other =>
                other.mag < star.mag && Sky.separation(Sky.poleAt(year), Sky.placeOf(other, year)) <= Sky.reach))
            .sort((a, b) => a.year - b.year)
    }

    /**
     * @summary Draws the way every star has gone around the pole of `year` while the sky turned by `turn`. The sky turns against
     * the clock, so the star stands where its arc begins, and the arc runs on clockwise.
     * @param {Number} turn In radians, less than a full turn
     * @returns {Float64Array} `arcs`
     */
    trace(turn) {
        let {arcs, places, pole: [px, py, pz]} = this,
            {stride}                           = this.constructor,
            cos                                = Math.cos(turn),
            sin                                = Math.sin(turn),
            i                                  = 0,
            o                                  = 0,
            across, along, begin, circleX, circleY, depth, end, rest, scale, starX, starY, x, y, z;

        for (; i < places.length; i += 3, o += stride) {
            x      = places[i];
            y      = places[i + 1];
            z      = places[i + 2];
            along  = x * px + y * py + z * pz;
            across = Math.sqrt(1 - along * along);

            // All directions as far from the pole as this star: their circle in the flat picture.
            scale   = 2 / (along + pz);
            circleX = px * scale;
            circleY = py * scale;
            starX   = 2 * x / (1 + z);
            starY   = 2 * y / (1 + z);
            begin   = Math.atan2(starY - circleY, starX - circleX);

            // Where the star came from: its place turned back around the pole, laid flat.
            rest  = along * (1 - cos);
            depth = 1 + z * cos + (px * y - py * x) * sin + pz * rest;
            end   = Math.atan2(
                2 * (y * cos + (pz * x - px * z) * sin + py * rest) / depth - circleY,
                2 * (x * cos + (py * z - pz * y) * sin + px * rest) / depth - circleX
            );

            arcs[o]     = starX;
            arcs[o + 1] = starY;
            arcs[o + 2] = circleX;
            arcs[o + 3] = circleY;
            arcs[o + 4] = across * scale;
            arcs[o + 5] = begin;
            arcs[o + 6] = end < begin ? end + fullTurn : end;
            arcs[o + 7] = across
        }

        return arcs
    }
}

export default Neo.setupClass(Sky);
