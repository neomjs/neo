import Base from '../../../../src/core/Base.mjs';

const fullTurn    = Math.PI * 2,
      goldenAngle = Math.PI * (3 - Math.sqrt(5));

/**
 * @summary Grows the history of a repository into a tree, in which height is time and every ticket and pull request is one light.
 *
 * The trunk is everything that was opened before the fork. Since then each maintainer has a bough of their own, and the community has
 * one, too: it leaves the trunk at the height of its first day, and it's as long as it is old. A bough forks into a limb per fortnight
 * and a twig per day, and on the twig sit the lights of that day. The roots are the source code, with a light per file, and each
 * folder has its own side of them.
 *
 * From every day one strand runs down through limb, bough and trunk into the roots. They lie beside each other like the vessels of a
 * plant, so a bough is as thick as the days it carries, and nobody has to say how thick that is.
 *
 * The time of the tree goes from 0 to 1, and every light takes the same moment of it: the one in the middle of the history is born at
 * .5. So busy days take longer than quiet ones, and how many lights there are at a time is no question.
 *
 * The same history gives the same tree: what looks like chance comes from `seed`.
 * @class Neo.examples.worker.livingTree.canvas.TreeLayout
 * @extends Neo.core.Base
 */
class TreeLayout extends Base {
    /**
     * What a point is made of. The first of its three colour values is this number plus the time at which it closes.
     * @member {Object<String, Number>} kinds
     * @static
     */
    static kinds = {wood: 0, ticket: 1, pull: 2, file: 3}

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.canvas.TreeLayout'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.canvas.TreeLayout',
        /**
         * The height at which a bough of the last day would leave the trunk.
         * @member {Number} crown=1.29
         */
        crown: 1.29,
        /**
         * The height at which the trunk forks.
         * @member {Number} fork=.6
         */
        fork: .6,
        /**
         * The radius of the trunk above its roots.
         * @member {Number} girth=.088
         */
        girth: .088,
        /**
         * @member {Number} rootCount=17
         */
        rootCount: 17,
        /**
         * @member {Number} seed=20261227
         */
        seed: 20261227
    }

    /**
     * The days from the fork to the end of the history.
     * @member {Number} age=0
     * @protected
     */
    age = 0
    /**
     * The state of the random numbers.
     * @member {Number} dice=0
     * @protected
     */
    dice = 0
    /**
     * The time at which the trunk forks.
     * @member {Number} forkTime=0
     * @protected
     */
    forkTime = 0
    /**
     * The points that shine: first one per row of the history, in the order of the rows, then one per file, then one per name.
     * @member {{colors: Float32Array, positions: Float32Array, sizes: Float32Array}|null} lights=null
     * @protected
     */
    lights = null
    /**
     * @member {{azimuth: Number, length: Number, sway: Number}[]} roots=[]
     * @protected
     */
    roots = []
    /**
     * The joints of the strands, and the pairs of them that are connected. `starts` are the first joints of each strand, and `of` says
     * to which strand a row belongs.
     * @member {{colors: Number[], edges: Number[], of: Uint32Array, positions: Number[], starts: Number[]}|null} strands=null
     * @protected
     */
    strands = null
    /**
     * @member {Number} strandCount=0
     * @protected
     */
    strandCount = 0

    /**
     * @param {Number[]} a
     * @param {Number[]} b
     * @returns {Number[]}
     * @static
     */
    static add(a, b) {
        return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
    }

    /**
     * @summary The middle of the trunk. It sways a little, and the shader of the scene knows how, since it lets the trunk grow around it.
     * @param {Number} height
     * @returns {Number[]}
     * @static
     */
    static axisAt(height) {
        return [.03 * Math.sin(2.1 * height), height, .03 * Math.cos(1.7 * height) - .03]
    }

    /**
     * @param {Number[][]} points Two of them
     * @param {Number}     share
     * @returns {Number[]} The point at this share of the way from one to the other
     * @static
     */
    static between([a, b], share) {
        return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share, a[2] + (b[2] - a[2]) * share]
    }

    /**
     * @summary The direction that leaves a curve at a part of it, to one side.
     * @param {Object} curve
     * @param {Object} data
     * @param {Number} data.along From 0 to 1
     * @param {Number} data.angle Around the curve
     * @param {Number} data.lift  How much it reaches up, to the light
     * @param {Number} data.open  The angle between the two
     * @returns {Number[]}
     * @static
     */
    static branchOff({acrosses, points, sides, tangents}, {along, angle, lift, open}) {
        let {add, scale, unit} = TreeLayout,
            i                  = Math.round(along * (points.length - 1)),
            side               = add(scale(sides[i], Math.cos(angle)), scale(acrosses[i], Math.sin(angle)));

        return unit(add(add(scale(tangents[i], Math.cos(open)), scale(side, Math.sin(open))), [0, lift, 0]))
    }

    /**
     * @summary A line through points, with a direction and two sides everywhere. The sides never flip, so what runs along the line
     * keeps its place around it.
     * @param {Number[][]} points
     * @returns {{acrosses: Number[][], points: Number[][], sides: Number[][], tangents: Number[][]}}
     * @static
     */
    static createCurve(points) {
        let {add, cross, dot, scale, unit} = TreeLayout,
            acrosses                       = [],
            last                           = points.length - 1,
            sides                          = [],
            tangents                       = points.map((point, i) => unit(add(points[Math.min(i + 1, last)], scale(points[Math.max(i - 1, 0)], -1))));

        tangents.forEach((tangent, i) => {
            let side = i ? sides[i - 1] : Math.abs(tangent[1]) > .9 ? [1, 0, 0] : [0, 1, 0];

            sides[i]    = unit(add(side, scale(tangent, -dot(side, tangent))));
            acrosses[i] = cross(tangent, sides[i])
        });

        return {acrosses, points, sides, tangents}
    }

    /**
     * @param {Number[]} a
     * @param {Number[]} b
     * @returns {Number[]}
     * @static
     */
    static cross(a, b) {
        return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
    }

    /**
     * @param {Number[]} a
     * @param {Number[]} b
     * @returns {Number}
     * @static
     */
    static dot(a, b) {
        return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    }

    /**
     * @summary The place at a part of a curve, or beside it.
     * @param {Object} curve
     * @param {Object} data
     * @param {Number} data.along        From 0 to 1
     * @param {Number} [data.angle=0]    Around the curve
     * @param {Number} [data.distance=0]
     * @returns {Number[]}
     * @static
     */
    static pointAt({acrosses, points, sides}, {along, angle=0, distance=0}) {
        let {add, between, scale} = TreeLayout,
            at                    = Math.min(Math.max(along, 0), 1) * (points.length - 1),
            i                     = Math.min(points.length - 2, Math.floor(at)),
            point                 = between(points.slice(i, i + 2), at - i);

        if (distance) {
            point = add(point, scale(between(sides.slice(i, i + 2),    at - i), Math.cos(angle) * distance));
            point = add(point, scale(between(acrosses.slice(i, i + 2), at - i), Math.sin(angle) * distance))
        }

        return point
    }

    /**
     * @param {Number[]} a
     * @param {Number}   by
     * @returns {Number[]}
     * @static
     */
    static scale(a, by) {
        return [a[0] * by, a[1] * by, a[2] * by]
    }

    /**
     * @summary Rounds the corners of a line, and leaves its ends where they are.
     * @param {Number[][]} points
     * @param {Number}     rounds
     * @returns {Number[][]}
     * @static
     */
    static smooth(points, rounds) {
        let {between} = TreeLayout;

        for (; rounds > 0; rounds--) {
            points = points.map((point, i) => i && i < points.length - 1 ? between([between([points[i - 1], points[i + 1]], .5), point], .5) : point)
        }

        return points
    }

    /**
     * @param {Number[]} a
     * @returns {Number[]}
     * @static
     */
    static unit(a) {
        let length = Math.hypot(...a) || 1;

        return [a[0] / length, a[1] / length, a[2] / length]
    }

    /**
     * @summary Lights one point.
     * @param {Number}   index
     * @param {Object}   data
     * @param {Number}   data.birth
     * @param {Number}   [data.closing=0] The time at which it's done
     * @param {String}   data.kind
     * @param {Number[]} data.point
     * @param {Number}   data.size
     * @param {Number}   data.strength
     * @protected
     */
    addLight(index, {birth, closing=0, kind, point, size, strength}) {
        let {colors, positions, sizes} = this.lights;

        colors.set([this.constructor.kinds[kind] + closing, strength, birth], index * 3);
        positions.set(point, index * 3);
        sizes[index] = size
    }

    /**
     * @summary Lights a ticket or a pull request. One that was split into many is large.
     * @param {Object}   data
     * @param {Number[]} data.point
     * @param {Object}   data.row
     * @param {Number}   [data.size=1]
     * @param {Number}   [data.strength=1]
     * @protected
     */
    addRow({point, row, size=1, strength=1}) {
        let me                                  = this,
            {birth, closing, index, kind, subs} = row,
            // The dice fall for a large one, too: one more sub must not move the rest of the tree
            small                               = Math.min(3.2, Math.exp(me.gauss() * .5)) * (kind === 'pull' ? 1.05 : .95),
            spark                               = (1.8 + me.random() * 2.4) * (me.random() < .045 ? 2.8 : 1);

        me.addLight(index, {
            birth,
            closing,
            kind,
            point,
            size    : size     * (subs < 4 ? small : 2.2 + Math.min(2.6, Math.sqrt(subs) * .35)),
            strength: strength * (subs < 4 ? spark : 8)
        })
    }

    /**
     * @summary Draws the strand of one day: from its twig down through the tree, and along a root until it ends in the ground.
     *
     * It rises from the roots and reaches its twig on its day, so its lower end is there first.
     * @param {Object}     data
     * @param {Number[][]} data.points  From the twig to the foot of the trunk
     * @param {Number}     data.rank    Its place in the trunk, counted from the middle
     * @param {Number}     data.rounds  How much its corners are rounded
     * @param {Object[]}   data.rows    What was opened on this day
     * @param {Number}     data.spin    Its place around the middle, from 0 to 1
     * @param {Number[]}   data.tones   The strength of each point
     * @protected
     */
    addStrand({points, rank, rounds, rows, spin, tones}) {
        let me                                     = this,
            {colors, edges, of, positions, starts} = me.strands,
            {birth}                                = rows[0],
            closing                                = Math.max(...rows.map(row => row.closing)),
            glow                                   = Math.min(3.4, .66 * Math.exp(me.gauss() * .7));

        rows.forEach(({index}) => {
            of[index] = starts.length
        });

        starts.push(positions.length / 3);

        points = me.constructor.smooth([...points, ...me.runIntoRoot({foot: points.at(-1), rank, spin})], rounds);

        points.forEach((point, i) => {
            let joint = positions.length / 3;

            colors.push(me.constructor.kinds.wood + closing, (tones[i] ?? .36) * glow, Math.max(0, birth - .055 * i / points.length));
            positions.push(...point);
            i && edges.push(joint - 1, joint)
        })
    }

    /**
     * @summary Joins the lights and the strands into one scene.
     * @param {Object[]} named The boughs that have a name
     * @returns {Object}
     * @protected
     */
    assemble(named) {
        let {forkTime, lights, strands} = this,
            count                       = lights.sizes.length,
            join                        = (first, second) => {
                let all = new Float32Array(first.length + second.length);

                all.set(first);
                all.set(second, first.length);

                return all
            };

        return {
            colors   : join(lights.colors, strands.colors),
            edges    : Uint32Array.from(strands.edges, joint => joint + count),
            forkTime,
            labels   : {nodes: named.map((bough, i) => count - named.length + i), texts: named.map(({name}) => name), ways: named.map(({way}) => way)},
            lights   : count,
            positions: join(lights.positions, strands.positions),
            sizes    : join(lights.sizes, new Float32Array(strands.positions.length / 3)),
            strands  : {of: strands.of, starts: Uint32Array.from([...strands.starts, strands.positions.length / 3], joint => joint + count)}
        }
    }

    /**
     * @summary Sorts the rows since the fork by who opened them. The first one to open something has the lowest bough.
     * @param {Object[]} rows
     * @param {Object}   history
     * @returns {Object[]} `{name, rows}` each. What goes on in the trunk has no name
     * @protected
     */
    createBoughs(rows, {authors, team={}, trunk=[]}) {
        let boughs   = new Map(),
            teamMap  = team instanceof Map ? team : new Map(Object.entries(team || {})),
            trunkSet = trunk instanceof Set ? trunk : new Set(trunk || []),
            names    = authors.map(login => teamMap.get(login) ?? (trunkSet.has(login) ? '' : 'Community'));

        rows.forEach(row => {
            let name = names[row.by];

            boughs.has(name) ? boughs.get(name).rows.push(row) : boughs.set(name, {name, rows: [row]})
        });

        // What goes on in the trunk comes last, and so its strands lie in the middle of it, see runDown()
        return [...boughs.values()].sort((a, b) => !a.name - !b.name)
    }

    /**
     * @returns {{azimuth: Number, length: Number, sway: Number}[]}
     * @protected
     */
    createRoots() {
        let me = this;

        return Array.from({length: me.rootCount}, (root, i) => ({
            azimuth: i / me.rootCount * fullTurn + (me.random() - .5) * .35,
            length : .42 + me.random() * .72,
            sway   : me.random() * fullTurn
        }))
    }

    /**
     * @summary Reads the columns of the file.
     * @param {Object} history
     * @returns {Object[]} `{birth, by, closing, day, index, kind, subs}` each
     * @protected
     */
    createRows({by, days, marks, open, subs={}}) {
        let count  = days.length,
            day    = 0,
            opened = days.map(gap => day += gap),
            // How many rows there were at the end of each day
            until  = opened.reduce((list, day, index) => {list[day] = index + 1; return list}, []);

        for (let i = 0; i <= day; i++) {
            until[i] ??= until[i - 1] ?? 0
        }

        return opened.map((day, index) => ({
            birth: (index + .5) / count,
            by   : by[index],
            // What is still open never closes
            closing: open[index] < 0 ? .99999 : Math.min(.999, (until[day + open[index]] ?? count) / count),
            day,
            index,
            kind   : marks[index] === 'i' || marks[index] === 'I' ? 'ticket' : 'pull',
            subs   : subs[index] ?? 0
        }))
    }

    /**
     * @returns {Number} By chance around zero, and most of the time within one
     * @protected
     */
    gauss() {
        return Math.sqrt(-2 * Math.log(1 - this.random())) * Math.cos(fullTurn * this.random())
    }

    /**
     * @summary Grows the tree.
     * @param {Object} history As in `resources/examples/data/livingTree.json`
     * @returns {Object} A scene for `Neo.canvas.GraphScene`. Its first nodes are the rows of the history, in the same order. Only the
     * first `lights` of all nodes are points, and the rest are joints of the strands. A colour is the kind plus the time of the
     * closing, the strength, and the time of the birth. `forkTime` is when the trunk forked, and `labels.ways` are the lines on which
     * the names move out with their boughs. `strands.of` is the strand of each row, and `strands.starts` the first node of each strand
     */
    grow(history) {
        let me        = this,
            files     = history.files || {},
            dayOf     = date => (Date.parse(date) - Date.parse(history.first)) / 864e5,
            fileCount = Object.values(files).reduce((sum, count) => sum + count, 0),
            forkDay   = dayOf(history.fork),
            rows      = me.createRows(history),
            boughs, count, early, named, twigs;

        early  = rows.filter(({day}) => day < forkDay);
        boughs = me.createBoughs(rows.slice(early.length), history);
        // Where two names would cover each other, the first one stays
        named  = boughs.filter(({name}) => name).sort((a, b) => (b.name === 'Community') - (a.name === 'Community') || b.rows.length - a.rows.length);
        count  = rows.length + fileCount + named.length;

        me.set({
            age     : Math.max(1, dayOf(history.asOf) + 1 - forkDay),
            dice    : history.seed ?? me.seed,
            forkTime: rows.length ? early.length / rows.length : 0,
            lights  : {colors: new Float32Array(count * 3), positions: new Float32Array(count * 3), sizes: new Float32Array(count)},
            strands : {colors: [], edges: [], of: new Uint32Array(rows.length), positions: [], starts: []}
        });

        me.roots       = me.createRoots();
        twigs          = boughs.map((bough, order) => me.growBough(bough, order));
        early          = [...Map.groupBy(early, ({day}) => day).values()];
        me.strandCount = early.length + twigs.flat().length;

        me.runDown(twigs);
        me.growTrunk(early);
        me.growRoots(files, rows.length);

        named.forEach(({way}, i) => {
            me.addLight(rows.length + fileCount + i, {birth: way.birth, kind: 'wood', point: way.points.at(-1), size: 0, strength: 0})
        });

        return me.assemble(named)
    }

    /**
     * @summary Grows one bough, with its limbs and twigs. It leaves the trunk to its own side, bends down under its weight when it's old,
     * and looks up again at its end.
     * @param {Object} bough
     * @param {Number} order Each bough leaves the trunk at a golden angle to the one before, so none grows in the shade of another
     * @returns {Object[]} The twigs, as {@link #growTwig} describes them
     * @protected
     */
    growBough(bough, order) {
        let me                                       = this,
            {add, createCurve, pointAt, scale, unit} = TreeLayout,
            {name, rows}                             = bough,
            {birth, day: first}                      = rows[0],
            days                                     = rows.at(-1).day - first + 1,
            age                                      = days / me.age,
            isTrunk                                  = !name,
            foot                                     = isTrunk ? me.fork : me.heightAt(birth) - .02,
            phase                                    = me.random() * fullTurn,
            points                                   = [],
            side                                     = order * goldenAngle + .55,
            span                                     = isTrunk ? .77 : .34 + 1.12 * age ** .8 * (.84 + .16 * Math.min(1, rows.length / 3000)),
            steps                                    = 44,
            fortnights, lift, most, point, to, u;

        point = TreeLayout.axisAt(foot);

        for (let i = 0; i <= steps; i++) {
            u    = i / steps;
            lift = isTrunk ? Math.PI / 2 - .05 * Math.sin(u * 5) :
                .46 + .14 * u - .34 * age * Math.sin(Math.PI * Math.min(1, u * 1.15)) + .16 * Math.sin(u * 6 + phase);
            to   = side + .34 * u * Math.sin(u * 3.1 + phase);

            points.push(point);
            point = add(point, scale([Math.cos(lift) * Math.cos(to), Math.sin(lift), Math.cos(lift) * Math.sin(to)], span / steps))
        }

        Object.assign(bough, {curve: createCurve(points), first, foot, isTrunk, phase, side, span});

        bough.way = {
            birth,
            points: Array.from({length: 25}, (step, i) => {
                let [x, y, z] = pointAt(bough.curve, {along: (i / 24) ** .94});

                return add([x, y, z], scale(unit([x, .35, z]), .03 + .03 * i / 24))
            })
        };

        fortnights = Map.groupBy(rows, ({day}) => Math.floor((day - first) / 14));
        most       = Math.max(...Array.from(fortnights.values(), ({length}) => length));

        return [...fortnights].flatMap(([index, group]) => me.growLimb({bough, days: Math.max(14, days), index, most, rows: group}))
    }

    /**
     * @summary Grows the limb of one fortnight, with a twig per day. The more was opened, the longer it is.
     * @param {Object}   data
     * @param {Object}   data.bough
     * @param {Number}   data.days  The age of the bough
     * @param {Number}   data.index Counts the fortnights of this bough
     * @param {Number}   data.most  The rows of its busiest fortnight
     * @param {Object[]} data.rows
     * @returns {Object[]} The twigs
     * @protected
     */
    growLimb({bough, days, index, most, rows}) {
        let me                                                  = this,
            {add, branchOff, createCurve, pointAt, scale, unit} = TreeLayout,
            {curve, first, isTrunk, phase, span}                = bough,
            along                                               = Math.min(.985, Math.max(.07, ((index + .62) * 14 / days) ** .94)),
            angle                                               = index * goldenAngle + phase,
            direction                                           = branchOff(curve, {along, angle, lift: isTrunk ? .05 : .3, open: along > .93 ? .25 : isTrunk ? 1.12 : .92}),
            length                                              = (.12 + .27 * (rows.length / most) ** .42) * (isTrunk ? .86 : .55 + .45 * Math.sqrt(span)) * (1.12 - .34 * along),
            point                                               = pointAt(curve, {along}),
            points                                              = [],
            limb;

        for (let i = 0; i <= 14; i++) {
            points.push(point);
            direction = unit(add(direction, scale([me.gauss(), me.gauss() + 1, me.gauss()], .035)));
            point     = add(point, scale(direction, length / 14))
        }

        limb = {along, angle, bough, curve: createCurve(points)};

        return [...Map.groupBy(rows, ({day}) => day)].map(([day, group], i) => me.growTwig({
            along: Math.min(1, Math.max(.16, (day - first - index * 14 + .9) / 14.6)),
            angle: i * goldenAngle + angle * 1.7,
            limb,
            rows : group
        }))
    }

    /**
     * @summary Lays the files around the roots, folder by folder. They reach out as long as the trunk grows.
     * @param {Object} files The number of files per folder
     * @param {Number} index Of the first of their lights
     * @protected
     */
    growRoots(files, index) {
        let me    = this,
            total = Object.values(files).reduce((sum, count) => sum + count, 0),
            along, reach, spread, x, y, z;

        for (let i = 0; i < total; i++) {
            along     = Math.min(1.12, Math.max(.05, .16 + .8 * Math.sqrt(me.random()) + me.gauss() * .13));
            reach     = .75 + me.random() * .4;
            spread    = .012 + .052 * along;
            [x, y, z] = me.rootAt(me.roots[Math.floor(i / total * me.rootCount)], along);

            me.addLight(index + i, {
                birth   : me.forkTime * Math.min(1, .05 + .95 * along * reach),
                kind    : 'file',
                point   : [x + me.gauss() * spread, y - Math.abs(me.gauss()) * spread * .55, z + me.gauss() * spread],
                size    : .5 + me.random() * .4,
                strength: .23 + me.random() * .29
            })
        }
    }

    /**
     * @summary Grows the trunk as it was before the fork. The older a day is, the lower it ends and the closer to the bark.
     * @param {Object[][]} days The rows of each day
     * @protected
     */
    growTrunk(days) {
        let me = this;

        days.reverse().forEach((rows, i) => {
            let height          = me.heightAt(rows[0].birth),
                rank            = me.strandCount - days.length + i,
                radius          = me.girth * Math.sqrt((rank + .5) / me.strandCount),
                spin            = me.random(),
                {points, tones} = me.runDownTrunk({angle: spin * fullTurn, height, rank});

            me.addStrand({points, rank, rounds: 3, rows, spin, tones});

            rows.forEach(row => {
                // The bark is a tube, and a tube with an open end looks sawn off. So at its upper end it's filled, and round
                let share = row.birth / me.forkTime,
                    inner = Math.max(0, share - .86) / .14,
                    out   = (1 - inner) * (.9 + .2 * me.random()) + inner * Math.sqrt(me.random());

                me.addRow({
                    point: me.trunkAt({
                        angle : spin * fullTurn + me.gauss() * (.2 + inner * 2),
                        height: Math.max(0, me.heightAt(row.birth) + .05 * inner * (.7 - out * out) + me.gauss() * .006),
                        radius: radius * out
                    }),
                    row,
                    size    : .7,
                    strength: .6
                })
            })
        })
    }

    /**
     * @summary Grows the twig of one day, with its lights around it, like the flowers of a hyacinth.
     * @param {Object}   data
     * @param {Number}   data.along Its place on the limb
     * @param {Number}   data.angle
     * @param {Object}   data.limb
     * @param {Object[]} data.rows
     * @returns {Object} `{along, base, limb, rows, tip}`
     * @protected
     */
    growTwig({along, angle, limb, rows}) {
        let me                                            = this,
            {add, branchOff, cross, pointAt, scale, unit} = TreeLayout,
            count                                         = rows.length,
            base                                          = pointAt(limb.curve, {along}),
            direction                                     = branchOff(limb.curve, {along, angle, lift: .22, open: along > .94 ? .2 : .95}),
            length                                        = .03 + .07 * Math.min(1.5, Math.sqrt(count / 120)),
            side                                          = unit(cross(direction, Math.abs(direction[1]) > .9 ? [1, 0, 0] : [0, 1, 0])),
            across                                        = cross(direction, side),
            width                                         = .016 + .026 * Math.min(1.7, Math.cbrt(count / 260));

        rows.forEach((row, i) => {
            let at     = .12 + 1.02 * (i + .5) / count,
                radius = width * Math.sin(Math.PI * Math.min(.98, at / 1.2)) ** .7 * Math.sqrt(me.random()),
                around = i * goldenAngle + me.random() * .6;

            me.addRow({point: add(add(base, scale(direction, length * at)), add(scale(side, Math.cos(around) * radius), scale(across, Math.sin(around) * radius))), row})
        });

        return {along, base, limb, rows, tip: add(base, scale(direction, length * .96))}
    }

    /**
     * @param {Number} time
     * @returns {Number} How high the trunk was then
     * @protected
     */
    heightAt(time) {
        let {crown, fork, forkTime} = this;

        if (forkTime <= 0) {
            return fork + (crown - fork) * time
        }

        if (forkTime >= 1) {
            return fork * time
        }

        return time < forkTime ? fork * time / forkTime : fork + (crown - fork) * (time - forkTime) / (1 - forkTime)
    }

    /**
     * @returns {Number} At least 0, and less than 1. The next one of a row that starts with `seed`
     * @protected
     */
    random() {
        let state = this.dice = this.dice + 0x6D2B79F5 | 0;

        state = Math.imul(state ^ state >>> 15, 1 | state);
        state = state + Math.imul(state ^ state >>> 7, 61 | state) ^ state;

        return ((state ^ state >>> 14) >>> 0) / 4294967296
    }

    /**
     * @param {Object} root
     * @param {Number} along From 0 at the trunk to 1 at its end
     * @returns {Number[]}
     * @protected
     */
    rootAt({azimuth, length, sway}, along) {
        let angle = azimuth + .42 * along * Math.sin(along * 2.6 + sway),
            reach = .055 + length * along;

        return [Math.cos(angle) * reach, .018 * Math.sin(along * 9 + sway) - .018 - .085 * along - .13 * along * along, Math.sin(angle) * reach]
    }

    /**
     * @summary Draws the strands of all twigs. The ones from above run in the middle, so every fork joins from outside.
     * @param {Object[][]} boughs The twigs of each bough, and the lowest bough comes first
     * @protected
     */
    runDown(boughs) {
        let me                 = this,
            {between, pointAt} = TreeLayout,
            pipe               = me.girth / Math.sqrt(me.strandCount),
            inBough            = 0,
            inLimb             = 0,
            last;

        boughs.reverse().flatMap(twigs => twigs.sort((a, b) => b.limb.along - a.limb.along || b.along - a.along)).forEach((twig, rank) => {
            let {along, base, limb, rows, tip} = twig,
                {bough}                        = limb,
                points                         = [tip, between([tip, base], .5), base],
                spin                           = me.random(),
                steps                          = Math.max(3, Math.round(limb.along * bough.span / .042)),
                tones                          = [.8, .8, .8],
                at, trunk;

            inBough = last?.limb.bough === bough ? inBough + 1 : 0;
            inLimb  = last?.limb       === limb  ? inLimb  + 1 : 0;
            last    = twig;

            for (at = along - .12; at > .02; at -= .14) {
                points.push(pointAt(limb.curve, {along: at, angle: spin * fullTurn, distance: pipe * Math.sqrt(inLimb + .5)}));
                tones.push(.62)
            }

            for (let i = steps; i > 0; i--) {
                at = limb.along * i / steps;
                points.push(pointAt(bough.curve, {along: at, angle: limb.angle + (spin - .5) * 1.5 + (limb.along - at) * 1.4, distance: pipe * Math.sqrt(inBough + .5)}));
                tones.push(.5)
            }

            trunk = me.runDownTrunk({angle: bough.isTrunk ? spin * fullTurn : bough.side + (spin - .5) * 2.1, height: bough.foot, rank});

            me.addStrand({points: [...points, ...trunk.points], rank, rounds: 5, rows, spin, tones: [...tones, ...trunk.tones]})
        })
    }

    /**
     * @summary Runs down the trunk, and winds around it a little. The bark has a side in the light and one in the shade.
     * @param {Object} data
     * @param {Number} data.angle
     * @param {Number} data.height
     * @param {Number} data.rank
     * @returns {{points: Number[][], tones: Number[]}}
     * @protected
     */
    runDownTrunk({angle, height, rank}) {
        let me     = this,
            bark   = Math.min(1, Math.sqrt(rank / me.strandCount) * 1.1),
            points = [],
            radius = me.girth * Math.sqrt((rank + .5) / me.strandCount),
            steps  = Math.max(3, Math.round(height / .03)),
            tones  = [],
            at, light, to;

        for (let i = steps; i >= 0; i--) {
            at    = height * i / steps;
            to    = angle + (height - at) * 2.7;
            light = .16 + 1.55 * Math.max(0, .73 * Math.sin(to) - .63 * Math.cos(to));

            points.push(me.trunkAt({angle: to, height: at, radius}));
            tones.push(.44 * (.8 + (light - .8) * bark))
        }

        return {points, tones}
    }

    /**
     * @summary Runs from the foot of the trunk along the root on its side.
     * @param {Object}   data
     * @param {Number[]} data.foot
     * @param {Number}   data.rank
     * @param {Number}   data.spin
     * @returns {Number[][]}
     * @protected
     */
    runIntoRoot({foot, rank, spin}) {
        let me     = this,
            angle  = Math.atan2(foot[2], foot[0]),
            far    = ({azimuth}) => Math.abs(Math.atan2(Math.sin(azimuth - angle), Math.cos(azimuth - angle))),
            root   = me.roots.reduce((best, other) => far(other) < far(best) ? other : best),
            bend   = me.gauss() * .13,
            deep   = me.random() * .13 - .02,
            end    = .16 + .84 * me.random() ** 1.25,
            points = [],
            thick  = me.girth * Math.sqrt((rank / me.rootCount + 1) / me.strandCount) * (.5 + me.random()),
            wander = me.gauss() * .11,
            aside, x, y, z;

        for (let along = .05; along < end; along += .055) {
            [x, y, z] = me.rootAt(root, along);
            aside     = along * (wander + bend * along + .02 * Math.sin(along * 11 + spin * 40)) + thick * Math.cos(spin * fullTurn) * (1 - along * .6);

            points.push([
                x - Math.sin(root.azimuth) * aside,
                y - deep * along * along + thick * .7 * Math.sin(spin * fullTurn) * (1 - along),
                z + Math.cos(root.azimuth) * aside
            ])
        }

        return points
    }

    /**
     * @summary A place in the trunk, which is wider where it stands on its roots.
     * @param {Object} data
     * @param {Number} data.angle
     * @param {Number} data.height
     * @param {Number} data.radius
     * @returns {Number[]}
     * @protected
     */
    trunkAt({angle, height, radius}) {
        radius *= 1 + .95 * Math.exp(-height / .055);

        return TreeLayout.add(TreeLayout.axisAt(height), [Math.cos(angle) * radius, 0, Math.sin(angle) * radius])
    }
}

export default Neo.setupClass(TreeLayout);
