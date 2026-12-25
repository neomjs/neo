import Base from '../../../src/core/Base.mjs';

const fullTurn = Math.PI * 2;

/**
 * @summary The shape of the bowl, and the way back from a look at it to a place on its wall.
 *
 * A place on the wall is named as on a map: `turn` is the angle around the bowl, where one turn is one year, and `up` goes from
 * the foot (0) to the rim (1). The rim has the radius 1, and every other length is counted in that unit.
 *
 * The wall is thin, so a crack goes through it: the same place exists on the outside and on the inside.
 * @class Neo.examples.worker.mendedYear.Bowl
 * @extends Neo.core.Base
 */
class Bowl extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.mendedYear.Bowl'
         * @protected
         */
        className: 'Neo.examples.worker.mendedYear.Bowl'
    }

    /**
     * The foot on which the bowl stands, as radius and height, from the wall down and around to the middle.
     * @member {Number[][]} foot
     * @static
     */
    static foot = [[.4, .085], [.402, .05], [.4, .012], [.388, 0], [.345, 0], [.33, .03], [0, .04]]
    /**
     * The inside of the wall, as radius and height, from the pool at the bottom up to the rim.
     * @member {Number[][]} inside
     * @static
     */
    static inside = [[.17, .127], [.36, .143], [.57, .2], [.76, .335], [.879, .545], [.936, .76], [.952, .95]]
    /**
     * The outside of the wall, from the foot up to the rim.
     * @member {Number[][]} outside
     * @static
     */
    static outside = [[.4, .085], [.6, .135], [.8, .285], [.925, .515], [.984, .755], [1, .95]]
    /**
     * Steps in which a profile is laid out.
     * @member {Number} steps=256
     * @static
     */
    static steps = 256

    /**
     * The profiles as `trace()` laid them, by their names.
     * @member {Object<String, Object>} traces={}
     * @protected
     * @static
     */
    static traces = {}

    /**
     * @summary Finds where a look meets the wall.
     *
     * The clay lies between two profiles, both of which grow with the height, and ends in a round lip. So the look is walked in short
     * steps until it's in the clay, and then halved back to the surface.
     * @param {Object}   look
     * @param {Number[]} look.from
     * @param {Number[]} look.way A unit vector
     * @returns {{isInside: Boolean, turn: Number, up: Number}|null} Null when it passes by, or meets the foot or the pool
     * @static
     */
    static meet({from, way}) {
        let at             = distance => from.map((value, axis) => value + way[axis] * distance),
            [outer, inner] = ['outside', 'inside'].map(side => Bowl.radiusAt(side, .95)),
            inClay         = distance => {
                let [x, y, z] = at(distance),
                    radius    = Math.hypot(x, z);

                return y >= .95 ? Math.hypot(radius - (outer + inner) / 2, y - .95) < (outer - inner) / 2 :
                    y > .085 && radius < Bowl.radiusAt('outside', y) && radius > Bowl.radiusAt('inside', y)
            },
            // The ball around the bowl
            middle = -(from[0] * way[0] + (from[1] - .5) * way[1] + from[2] * way[2]),
            near   = Math.max(0, middle - 1.25),
            step   = .008,
            distance, high, low, place, radius;

        for (distance = near; distance < middle + 1.25; distance += step) {
            if (inClay(distance)) {
                low  = distance - step;
                high = distance;

                for (let i = 0; i < 14; i++) {
                    let half = (low + high) / 2;

                    inClay(half) ? high = half : low = half
                }

                place  = at(high);
                radius = Math.hypot(place[0], place[2]);

                let height   = Math.min(.95, place[1]),
                    isInside = radius - Bowl.radiusAt('inside', height) < Bowl.radiusAt('outside', height) - radius;

                return {
                    isInside,
                    turn: (Math.atan2(place[0], place[2]) + fullTurn) % fullTurn,
                    up  : Bowl.upAt(isInside ? 'inside' : 'outside', height)
                }
            }
        }

        return null
    }

    /**
     * @param {Object} place
     * @param {String} [place.side='outside'] Or `inside`
     * @param {Number} place.turn
     * @param {Number} place.up
     * @returns {{normal: Number[], point: Number[]}}
     * @static
     */
    static placeOf({side='outside', turn, up}) {
        let {across, height, normal, radius} = Bowl.sample(side, up),
            [sin, cos]                       = [Math.sin(turn), Math.cos(turn)];

        return {
            normal: [sin * across, normal, cos * across],
            point : [sin * radius, height, cos * radius]
        }
    }

    /**
     * @param {String} side
     * @param {Number} height
     * @returns {Number} The radius of the wall there
     * @static
     */
    static radiusAt(side, height) {
        return Bowl.sample(side, Bowl.upAt(side, height)).radius
    }

    /**
     * @param {String} side `foot`, `inside` or `outside`
     * @param {Number} up   From 0 to 1 along the profile
     * @returns {{across: Number, height: Number, normal: Number, radius: Number}} `across` and `normal` are the two parts of the
     * normal: away from the axis, and up
     * @static
     */
    static sample(side, up) {
        let {across, height, normal, radius} = Bowl.trace(side),
            place                            = Math.max(0, Math.min(1, up)) * Bowl.steps,
            index                            = Math.min(Bowl.steps - 1, Math.floor(place)),
            part                             = place - index,
            mix                              = list => list[index] + (list[index + 1] - list[index]) * part;

        return {across: mix(across), height: mix(height), normal: mix(normal), radius: mix(radius)}
    }

    /**
     * @summary Lays a profile out in even steps along its length, once.
     * @param {String} side `foot`, `inside` or `outside`
     * @returns {{across: Float64Array, height: Float64Array, length: Number, normal: Float64Array, radius: Float64Array}}
     * @static
     */
    static trace(side) {
        let me    = Bowl,
            known = me.traces[side];

        if (!known) {
            let points = me[side],
                fine   = [],
                count  = me.steps + 1,
                lists  = Object.fromEntries(['across', 'height', 'normal', 'radius'].map(name => [name, new Float64Array(count)])),
                facing = side === 'outside' ? 1 : -1,
                along  = [0],
                next   = 0;

            // A Catmull-Rom spline through the points
            for (let i = 0; i < points.length - 1; i++) {
                let [a, b, c, d] = [points[i - 1] || points[i], points[i], points[i + 1], points[i + 2] || points[i + 1]];

                for (let step = 0; step < 64; step++) {
                    let t = step / 64;

                    fine.push([0, 1].map(axis => b[axis] + .5 * t * (c[axis] - a[axis]
                        + t * (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]
                        + t * (3 * (b[axis] - c[axis]) + d[axis] - a[axis])))))
                }
            }

            fine.push(points.at(-1));

            for (let i = 1; i < fine.length; i++) {
                along.push(along[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]))
            }

            for (let i = 0; i < count; i++) {
                let goal = along.at(-1) * i / me.steps;

                while (next < fine.length - 2 && along[next + 1] < goal) {
                    next++
                }

                let part     = (goal - along[next]) / (along[next + 1] - along[next] || 1),
                    [a, b]   = [fine[next], fine[next + 1]],
                    [dr, dy] = [b[0] - a[0], b[1] - a[1]],
                    size     = Math.hypot(dr, dy) || 1;

                lists.radius[i] = a[0] + dr * part;
                lists.height[i] = a[1] + dy * part;
                lists.across[i] = facing * dy / size;
                lists.normal[i] = -facing * dr / size
            }

            known = me.traces[side] = {...lists, length: along.at(-1)}
        }

        return known
    }

    /**
     * @param {String} side
     * @param {Number} height
     * @returns {Number} How far up the profile that height is. The profiles of the wall never go down again
     * @static
     */
    static upAt(side, height) {
        let {height: heights} = Bowl.trace(side),
            low               = 0,
            high              = Bowl.steps;

        while (high - low > 1) {
            let half = (low + high) >> 1;

            heights[half] <= height ? low = half : high = half
        }

        return Math.max(0, Math.min(1, (low + (height - heights[low]) / (heights[high] - heights[low] || 1)) / Bowl.steps))
    }
}

export default Neo.setupClass(Bowl);
