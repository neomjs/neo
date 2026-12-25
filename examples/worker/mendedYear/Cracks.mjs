import Base from '../../../src/core/Base.mjs';
import Bowl from './Bowl.mjs';

const fullTurn = Math.PI * 2;

/**
 * @summary The net of cracks: every bug cuts one shard of the wall in two, and its crack passes the day on which it was found.
 *
 * The wall is unrolled into a flat strip, `turn` by `up`. There every cut is straight and every shard is convex, so a shard is
 * found by asking each cut above it on which side a place lies, and the crack closest to a place is always an edge of its shard.
 *
 * Clay doesn't break in straight lines. So the strip is crumpled as a whole (`crumple()`), and with it all cracks at once: they
 * wind, and still meet where they met before.
 * @class Neo.examples.worker.mendedYear.Cracks
 * @extends Neo.core.Base
 */
class Cracks extends Base {
    /**
     * The folds of the crumpled strip, from the wide ones to the fine ones: the length of a wave, and how far it carries a place.
     * @member {{far: Number, size: Number}[]} folds
     * @static
     */
    static folds = [{far: .03, size: .9}, {far: .011, size: .36}, {far: .0045, size: .14}, {far: .0014, size: .055}]

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.mendedYear.Cracks'
         * @protected
         */
        className: 'Neo.examples.worker.mendedYear.Cracks',
        /**
         * What breaks the wall, in the order of the cuts. `turn` is the angle of its day, `id` seeds the way of its crack.
         * @member {{id: Number, turn: Number}[]} bugs_=[]
         * @reactive
         */
        bugs_: []
    }

    /**
     * The waves that crumple the strip, as `crumple()` adds them up.
     * @member {Object[]} waves
     * @static
     */
    static waves = this.createWaves()

    /**
     * One crack per bug: its two ends, and the place at which it passes its day. All of it lies in the flat strip. `on` names the cracks
     * on which the ends lie: -1 is the foot, -2 the rim.
     * @member {{a: Number[], b: Number[], day: Number[], on: Number[]}[]} lines=[]
     */
    lines = []
    /**
     * The first cut opens the ring, and each other one hangs below the cut that made its shard. A shard without a cut is a corner
     * list, `[turn, up, by]`, where `by` is the crack that runs from this corner to the next one: -1 is the foot, -2 the rim.
     * @member {Object|null} root=null
     * @protected
     */
    root = null

    /**
     * Triggered after the bugs config got changed
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetBugs(value, oldValue) {
        let me = this;

        me.lines = [];
        me.root  = null;
        value.forEach((bug, index) => me.cut(bug, index))
    }

    /**
     * @param {Number[][]} corners
     * @returns {Number} The area of a shard in the flat strip
     * @static
     */
    static areaOf(corners) {
        return Math.abs(corners.reduce((sum, [turn, up], index) => {
            let [nextTurn, nextUp] = corners[(index + 1) % corners.length];
            return sum + turn * nextUp - nextTurn * up
        }, 0)) / 2
    }

    /**
     * @summary Draws the waves once, always the same ones. Around the bowl a wave has to close, so it's a whole number of them.
     * @returns {Object[]}
     * @protected
     * @static
     */
    static createWaves() {
        let random   = Cracks.randomOf(24855),
            {length} = Bowl.trace('outside');

        return Cracks.folds.flatMap(({far, size}) => ['turn', 'up'].flatMap(axis => [0, 1, 2].map(index => {
            let angle = (index + random()) * Math.PI / 3;

            return {
                axis,
                far  : far / 3 / (axis === 'up' ? length : .85),
                phase: random() * fullTurn,
                turn : Math.round(fullTurn * .85 / size * Math.cos(angle)),
                up   : fullTurn * length / size * Math.sin(angle)
            }
        })))
    }

    /**
     * @summary Carries a place of the flat strip to where it lies on the crumpled one. The foot and the rim stay where they are.
     * @param {Number[]} place `[turn, up]`
     * @returns {Number[]}
     * @static
     */
    static crumple([turn, up]) {
        let hold  = Math.sin(Math.PI * Math.max(0, Math.min(1, up))),
            moved = [turn, up];

        for (let wave of Cracks.waves) {
            let push = wave.far * Math.sin(wave.turn * turn + wave.up * up + wave.phase);

            wave.axis === 'up' ? moved[1] += push * hold : moved[0] += push
        }

        return moved
    }

    /**
     * @param {Number} seed
     * @returns {Function} A source of numbers from 0 to 1, always the same for one seed (mulberry32)
     * @static
     */
    static randomOf(seed) {
        return () => {
            seed = seed + 0x6D2B79F5 | 0;

            let value = Math.imul(seed ^ seed >>> 15, 1 | seed);

            value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
            return ((value ^ value >>> 14) >>> 0) / 4294967296
        }
    }

    /**
     * @summary The way back from `crumple()`: guesses, looks how far the guess is carried, and corrects it.
     * @param {Number[]} place On the crumpled strip
     * @returns {Number[]} On the flat one
     * @static
     */
    static smooth(place) {
        let guess = [...place];

        for (let i = 0; i < 24; i++) {
            let moved = Cracks.crumple(guess);

            guess = [guess[0] + place[0] - moved[0], Math.max(0, Math.min(1, guess[1] + place[1] - moved[1]))]
        }

        return guess
    }

    /**
     * @summary Cuts the shard at the bug's day. Of several ways through that day it takes one that leaves two shards of about the same
     * size and is short itself, as clay does. The first ones, of the bugs that were open longest, run between rim and foot rather than
     * across the months, so they stay close to their day.
     * @param {Object} bug
     * @param {Number} bug.id
     * @param {Number} bug.turn
     * @param {Number} index
     * @protected
     */
    cut({id, turn}, index) {
        let me     = this,
            random = Cracks.randomOf(id),
            best   = null;

        if (!me.root) {
            me.open({random, turn});
            return
        }

        for (let tries = 0; tries < 8; tries++) {
            let up;

            // Each piece of clay is as likely to break as any other, and low on the wall there's less of it
            do {
                up = .04 + .92 * random()
            } while (random() > Bowl.sample('outside', up).radius);

            let place  = me.unroll(Cracks.smooth([turn, up])),
                shard  = me.find(place),
                radius = Bowl.sample('outside', place[1]).radius,
                start  = random() * Math.PI;

            for (let step = 0; step < 10; step++) {
                let angle = start + step * Math.PI / 10,
                    way   = [Math.cos(angle) / radius, Math.sin(angle) / Bowl.trace('outside').length],
                    parts = Cracks.divide({corners: shard.corners, index, place, way});

                if (parts) {
                    let [first, second] = parts.shards.map(corners => Cracks.areaOf(corners) * radius * Bowl.trace('outside').length),
                        steep           = Math.abs(Math.sin(angle)) / (1 + index / 150),
                        whole           = first + second,
                        score           = 2 * Math.min(first, second) / whole - (.3 / Math.sqrt(whole) + .4) * parts.length + .9 * steep + .25 * random();

                    if (!best || score > best.score) {
                        best = {parts, place, score, shard, way}
                    }
                }
            }
        }

        let {parts, place, shard, way} = best;

        shard.corners = null;
        shard.line    = {place, way};
        shard.shards  = parts.shards.map(corners => ({corners}));
        me.lines.push({a: parts.a, b: parts.b, day: place, on: parts.on})
    }

    /**
     * @summary Cuts a convex shard along a straight line.
     * @param {Object}     data
     * @param {Number[][]} data.corners
     * @param {Number}     data.index   The crack that makes the cut
     * @param {Number[]}   data.place   A place within the shard through which it goes
     * @param {Number[]}   data.way     Of length 1 on the wall
     * @returns {{a: Number[], b: Number[], length: Number, on: Number[], shards: Number[][][]}|null} First the shard to the left of the way.
     * `on` names what the two ends cut
     * @static
     */
    static divide({corners, index, place, way}) {
        let sides = corners.map(([turn, up]) => way[0] * (up - place[1]) - way[1] * (turn - place[0])),
            left  = [],
            right = [],
            ends  = [],
            on    = [];

        corners.forEach((corner, i) => {
            let next = (i + 1) % corners.length;

            (sides[i] >= 0 ? left : right).push(corner);

            if (sides[i] >= 0 !== sides[next] >= 0) {
                let part = sides[i] / (sides[i] - sides[next]),
                    end  = [0, 1].map(axis => corner[axis] + (corners[next][axis] - corner[axis]) * part);

                ends.push(end);
                on.push(corner[2]);

                // From here on one side goes along the cut, the other one along the old edge
                left .push([...end, sides[i] >= 0 ? index : corner[2]]);
                right.push([...end, sides[i] >= 0 ? corner[2] : index])
            }
        });

        if (ends.length !== 2) {
            return null
        }

        let [a, b] = ends,
            axis   = Math.abs(way[0]) > Math.abs(way[1]) ? 0 : 1;

        return {a, b, length: Math.abs((b[axis] - a[axis]) / way[axis]), on, shards: [left, right]}
    }

    /**
     * @param {Number[]} place In the flat strip, unrolled
     * @returns {Object} The shard in which it lies
     * @protected
     */
    find(place) {
        let shard = this.root;

        while (shard.line) {
            let {place: [turn, up], way} = shard.line;

            shard = shard.shards[way[0] * (place[1] - up) - way[1] * (place[0] - turn) >= 0 ? 0 : 1]
        }

        return shard
    }

    /**
     * @summary Finds the crack closest to a place on the wall.
     * @param {Object}   place
     * @param {Number}   place.turn
     * @param {Number}   place.up
     * @param {Function} [isThere] Whether the crack with this number counts
     * @returns {{distance: Number, index: Number}|null} The distance on the wall
     */
    nearest({turn, up}, isThere=() => true) {
        let me   = this,
            best = null;

        if (me.root) {
            let place     = me.unroll(Cracks.smooth([turn, up])),
                {corners} = me.find(place),
                scale     = [Bowl.sample('outside', place[1]).radius, Bowl.trace('outside').length];

            corners.forEach(([fromTurn, fromUp, by], index) => {
                if (by >= 0 && isThere(by)) {
                    let next     = corners[(index + 1) % corners.length],
                        way      = [(next[0] - fromTurn) * scale[0], (next[1] - fromUp) * scale[1]],
                        off      = [(place[0] - fromTurn) * scale[0], (place[1] - fromUp) * scale[1]],
                        part     = Math.max(0, Math.min(1, (way[0] * off[0] + way[1] * off[1]) / (way[0] ** 2 + way[1] ** 2 || 1))),
                        distance = Math.hypot(off[0] - way[0] * part, off[1] - way[1] * part);

                    if (!best || distance < best.distance) {
                        best = {distance, index: by}
                    }
                }
            })
        }

        return best
    }

    /**
     * @summary The first crack goes from the rim to the foot, and opens the ring into one shard.
     * @param {Object}   data
     * @param {Function} data.random
     * @param {Number}   data.turn
     * @protected
     */
    open({random, turn}) {
        let [middle, up] = Cracks.smooth([turn, .5]),
            lean         = (random() - .5) * .7,
            foot         = middle - lean * up,
            rim          = middle + lean * (1 - up);

        this.lines.push({a: [foot, 0], b: [rim, 1], day: [middle, up], on: [-1, -2]});
        this.root = {corners: [[foot, 0, -1], [foot + fullTurn, 0, 0], [rim + fullTurn, 1, -2], [rim, 1, 0]]}
    }

    /**
     * @summary Walks along a crack on the crumpled strip.
     * @param {Number} index
     * @param {Number} [step=.012] About the length of a step on the wall
     * @returns {Number[][]} `[turn, up]`
     */
    pathOf(index, step=.012) {
        let {a, b} = this.lines[index],
            radius = Bowl.sample('outside', (a[1] + b[1]) / 2).radius,
            length = Math.hypot((b[0] - a[0]) * radius, (b[1] - a[1]) * Bowl.trace('outside').length),
            count  = Math.max(2, Math.ceil(length / step));

        return Array.from({length: count + 1}, (value, i) => Cracks.crumple([0, 1].map(axis => a[axis] + (b[axis] - a[axis]) * i / count)))
    }

    /**
     * @returns {Number[][][]} The corners of all shards, in the flat strip
     */
    shards() {
        let found = [],
            open  = this.root ? [this.root] : [];

        while (open.length) {
            let {corners, shards} = open.pop();

            corners ? found.push(corners) : open.push(...shards)
        }

        return found
    }

    /**
     * @param {Number[]} place In the flat strip
     * @returns {Number[]} The same place, on the piece of the strip that begins at the first crack
     * @protected
     */
    unroll([turn, up]) {
        let {a, b} = this.lines[0],
            start  = a[0] + (b[0] - a[0]) * up;

        return [start + ((turn - start) % fullTurn + fullTurn) % fullTurn, up]
    }
}

export default Neo.setupClass(Cracks);
