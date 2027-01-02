import Base   from '../../../../src/core/Base.mjs';
import Bowl   from '../Bowl.mjs';
import Cracks from '../Cracks.mjs';

const fullTurn = Math.PI * 2;

/**
 * @summary Turns the bowl, the wheel and the seams into triangles.
 *
 * Each mesh is a list of numbers per corner and a list of corners per triangle, ready for a buffer.
 * @class Neo.examples.worker.mendedYear.canvas.Mesh
 * @extends Neo.core.Base
 */
class Mesh extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.mendedYear.canvas.Mesh'
         * @protected
         */
        className: 'Neo.examples.worker.mendedYear.canvas.Mesh'
    }

    /**
     * The rounded edge of the wall: its middle, as radius and height, and how thick it is there.
     * @member {{height: Number, radius: Number, size: Number}} lip
     * @static
     */
    static lip = {height: .95, radius: .976, size: .024}
    /**
     * The wheel: its radius, the height of its lower edge, and the band on which the months stand.
     * @member {{band: Number[], bottom: Number, radius: Number}} wheel
     * @static
     */
    static wheel = {band: [1.1, 1.3], bottom: -.16, radius: 1.37}

    /**
     * @returns {{corners: Float32Array, size: Number, triangles: Uint32Array}} Per corner a point, a normal, and whether it's inside
     * @static
     */
    static createBowl() {
        let {lip} = Mesh,
            rings = [],
            trace = (side, count, isInside, isBack) => {
                for (let i = 0; i <= count; i++) {
                    let {across, height, normal, radius} = Bowl.sample(side, isBack ? 1 - i / count : i / count);
                    rings.push([radius, height, across, normal, isInside])
                }
            },
            [poolRadius, poolHeight] = Bowl.inside[0];

        trace('foot', 24, 0, true);
        trace('outside', 72, 0);

        for (let i = 1; i < 12; i++) {
            let angle = Math.PI * i / 12;
            rings.push([lip.radius + lip.size * Math.cos(angle), lip.height + lip.size * Math.sin(angle), Math.cos(angle), Math.sin(angle), i > 6 ? 1 : 0])
        }

        trace('inside', 72, 1, true);

        for (let i = 1; i <= 8; i++) {
            rings.push([poolRadius * (1 - i / 8), poolHeight - .006 * Math.sin(Math.PI / 2 * i / 8), 0, 1, 1])
        }

        return Mesh.spin(rings, 288)
    }

    /**
     * @returns {{corners: Float32Array, size: Number, triangles: Uint32Array}} The whole canvas
     * @static
     */
    static createQuad() {
        return {corners: new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), size: 2, triangles: new Uint32Array([0, 1, 2, 2, 1, 3])}
    }

    /**
     * @summary Lays a ribbon along every crack, on both sides of the wall and over the rim where a crack reaches it. The seams of the
     * longest waits come last, so they lie on top.
     * @param {Object}   data
     * @param {Object[]} data.bugs   `found` and `mended` in days, and `width`, half the width of the seam
     * @param {Object}   data.cracks Neo.examples.worker.mendedYear.Cracks
     * @returns {{corners: Float32Array, ranges: Number[][], size: Number, triangles: Uint32Array}} Per corner a point, a normal, the way
     * to the side, the way along, which side, both days, half the width, the number of the crack, whether it's inside, and the days on
     * which the cracks open that it ends on. `ranges` holds the first corner and the count of each crack within the triangles
     * @static
     */
    static createSeams({bugs, cracks}) {
        let corners   = [],
            ranges    = [],
            size      = 18,
            triangles = [];

        for (let index = bugs.length - 1; index >= 0; index--) {
            let {found, mended, width} = bugs[index],
                {on}                   = cracks.lines[index],
                path                   = cracks.pathOf(index),
                last                   = path.length - 1,
                ends                   = on.map(other => bugs[other]?.found ?? -1),
                // Close to an end, but not one: over the rim and on the foot nothing shall round the seam off
                begin                  = on[0] < 0 ? .0001 : 0,
                finish                 = on[1] < 0 ? .9999 : 1,
                random                 = Cracks.randomOf(index + 1),
                hands                  = path.map(() => width * (.82 + .36 * random())),
                start                  = triangles.length;

            // A calm hand: each spot takes after its neighbours
            hands = hands.map((value, i) => ((hands[i - 1] ?? value) + value + (hands[i + 1] ?? value)) / 3);

            ['outside', 'inside'].forEach((side, isInside) => Mesh.layRibbon({
                corners, ends, isInside, index, triangles,
                days : [found, mended ?? 1e6],
                spots: path.map(([turn, up], i) => ({...Bowl.placeOf({side, turn, up}), along: Math.max(begin, Math.min(finish, i / last)), width: hands[i]}))
            }));

            [0, last].forEach(i => {
                if (path[i][1] > .9999) {
                    Mesh.layRibbon({
                        corners, ends, index, triangles,
                        days    : [found, mended ?? 1e6],
                        isInside: 0,
                        spots   : Array.from({length: 9}, (value, step) => ({...Mesh.overLip(path[i][0], step / 8), along: i ? finish : begin, width: hands[i]}))
                    })
                }
            });

            ranges[index] = [start, triangles.length - start]
        }

        return {corners: new Float32Array(corners), ranges, size, triangles: new Uint32Array(triangles)}
    }

    /**
     * @returns {{corners: Float32Array, size: Number, triangles: Uint32Array}} Per corner a point and a normal, and a 0
     * @static
     */
    static createWheel() {
        let {bottom, radius} = Mesh.wheel,
            edge             = .018,
            rings            = [];

        for (let i = 0; i <= 12; i++) {
            rings.push([(radius - edge) * i / 12, 0, 0, 1, 0])
        }

        for (let i = 0; i <= 5; i++) {
            let angle = Math.PI / 2 * (1 - i / 5);
            rings.push([radius - edge + edge * Math.cos(angle), -edge + edge * Math.sin(angle), Math.cos(angle), Math.sin(angle), 0])
        }

        rings.push([radius, bottom, 1, 0, 0]);

        return Mesh.spin(rings, 288)
    }

    /**
     * @summary Lays one ribbon: two corners per spot, and two triangles from spot to spot.
     * @param {Object}   data
     * @param {Number[]} data.corners   Gets the new corners
     * @param {Number[]} data.days
     * @param {Number[]} data.ends
     * @param {Number}   data.index
     * @param {Number}   data.isInside
     * @param {Object[]} data.spots     Each with `along`, `normal`, `point` and `width`
     * @param {Number[]} data.triangles Gets the new triangles
     * @protected
     * @static
     */
    static layRibbon({corners, days, ends, index, isInside, spots, triangles}) {
        let first = corners.length / 18;

        spots.forEach(({along, normal, point, width}, i) => {
            let before = (spots[i - 1] || spots[i]).point,
                after  = (spots[i + 1] || spots[i]).point,
                way    = after.map((value, axis) => value - before[axis]),
                side   = [
                    normal[1] * way[2] - normal[2] * way[1],
                    normal[2] * way[0] - normal[0] * way[2],
                    normal[0] * way[1] - normal[1] * way[0]
                ],
                size   = Math.hypot(...side) || 1;

            [-1, 1].forEach(edge => corners.push(...point, ...normal, ...side.map(value => value / size), along, edge, ...days, width, index, isInside, ...ends));

            if (i) {
                let at = first + i * 2;
                triangles.push(at - 2, at - 1, at, at, at - 1, at + 1)
            }
        })
    }

    /**
     * @param {Number} turn
     * @param {Number} part From the outer edge of the rim (0) to the inner one (1)
     * @returns {{normal: Number[], point: Number[]}}
     * @protected
     * @static
     */
    static overLip(turn, part) {
        let {height, radius, size} = Mesh.lip,
            [cos, up]              = [Math.cos(Math.PI * part), Math.sin(Math.PI * part)],
            [x, z]                 = [Math.sin(turn), Math.cos(turn)],
            far                    = radius + size * cos;

        return {normal: [x * cos, up, z * cos], point: [x * far, height + size * up, z * far]}
    }

    /**
     * @summary Spins a profile around the axis.
     * @param {Number[][]} rings Radius, height, the two parts of the normal, and one more value
     * @param {Number}     count
     * @returns {{corners: Float32Array, size: Number, triangles: Uint32Array}}
     * @protected
     * @static
     */
    static spin(rings, count) {
        let corners   = new Float32Array(rings.length * (count + 1) * 7),
            triangles = new Uint32Array((rings.length - 1) * count * 6),
            at        = 0,
            next      = 0;

        rings.forEach(([radius, height, across, normal, extra], ring) => {
            for (let i = 0; i <= count; i++) {
                let turn = fullTurn * i / count,
                    x    = Math.sin(turn),
                    z    = Math.cos(turn);

                corners.set([x * radius, height, z * radius, x * across, normal, z * across, extra], at);
                at += 7;

                if (ring && i) {
                    let here  = ring * (count + 1) + i,
                        below = here - count - 1;

                    triangles.set([below - 1, below, here - 1, here - 1, below, here], next);
                    next += 6
                }
            }
        });

        return {corners, size: 7, triangles}
    }
}

export default Neo.setupClass(Mesh);
