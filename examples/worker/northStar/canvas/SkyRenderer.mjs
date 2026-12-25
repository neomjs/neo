import CanvasBase from '../../../../src/canvas/Base.mjs';
import FrameClock from '../../FrameClock.mjs';
import Sky        from '../Sky.mjs';

const fullTurn = Math.PI * 2;

/**
 * @summary Draws the northern sky as a photograph with a long exposure: every star as the arc it runs through around the pole of
 * the year, and the way of the pole itself as a crack in the sky that is mended with gold where the pole has been.
 *
 * It holds no state of the app. `setSky()` names a year and an exposure, and the picture follows, like something heavy: it sets
 * off gently, has a greatest speed, and comes to rest. So a hand, a jump and the running clock need no words of their own. What
 * is kept here is only what has been drawn: the year on the canvas, and how far the gold goes. At rest nothing is drawn.
 *
 * @class Neo.examples.worker.northStar.canvas.SkyRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class SkyRenderer extends CanvasBase {
    /**
     * Inks for the first frames, before the host has read its theme.
     * @member {Object} colors
     * @static
     */
    static colors = {
        dark : {cool: '#adddff', crack: '#707070', gold: '#b1a033', ground: '#0f0f0f', ink: '#f2f2f2', leaf: '#6fb171', muted: '#9e9e9e', shine: '#e9d86f', warm: '#f8a55d'},
        light: {cool: '#0077b0', crack: '#838383', gold: '#958400', ground: '#fafafa', ink: '#0f0f0f', leaf: '#3f8143', muted: '#454545', shine: '#cebc53', warm: '#a45a00'}
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.northStar.canvas.SkyRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.northStar.canvas.SkyRenderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph', 'getShown', 'initGraph', 'pause', 'resume', 'setPalette', 'setSky', 'setStars', 'setTheme',
                'updateMouseState', 'updateSize', 'whenDrawn'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * @member {String} theme='dark'
         * @reactive
         */
        theme: 'dark'
    }

    /**
     * @member {Neo.examples.worker.FrameClock} clock
     */
    clock = Neo.create(FrameClock, {onFrame: this.onFrame.bind(this)})
    /**
     * The figures by which people find their way: lines from star to star, each named by its place in the catalogue.
     * @member {Number[][]} figures=[]
     */
    figures = []
    /**
     * Frames drawn so far.
     * @member {Number} frames=0
     */
    frames = 0
    /**
     * What the canvas shall show.
     * @member {{exposure: Number, year: Number}|null} goal=null
     */
    goal = null
    /**
     * @member {Number|null} lastFrame=null
     * @protected
     */
    lastFrame = null
    /**
     * The first and the last year in which the pole was drawn. In between, the seam is gold.
     * @member {{from: Number, to: Number}|null} mended=null
     */
    mended = null
    /**
     * Ids of the stars that stand out as points, however long the shutter is open: the page writes their names.
     * @member {Set<Number>} named
     */
    named = new Set()
    /**
     * How each value of the picture moves: the greatest speed per second, the time in seconds in which it settles, and how close
     * to its goal it is there.
     * @member {Object} pace
     */
    pace = {exposure: {close: .001, most: 3, settle: .4}, year: {close: .5, most: 9000, settle: .16}}
    /**
     * The way of the pole, point by point, as `createSeam()` laid it.
     * @member {Object|null} seam=null
     * @protected
     */
    seam = null
    /**
     * What is on the canvas: the exposure in hours, and the year.
     * @member {{exposure: Number, year: Number}|null} shown=null
     */
    shown = null
    /**
     * @member {Neo.examples.worker.northStar.Sky} sky
     */
    sky = Neo.create(Sky)
    /**
     * How fast the values on the canvas move, per second.
     * @member {{exposure: Number, year: Number}} speed
     * @protected
     */
    speed = {exposure: 0, year: 0}
    /**
     * The inks of the stars from the bluest to the reddest. Vega's is the ink itself: colour is measured against hers.
     * @member {String[]} tints=[]
     * @protected
     */
    tints = []
    /**
     * Ground that fades out from the middle of the ring.
     * @member {CanvasGradient|null} veil=null
     * @protected
     */
    veil = null
    /**
     * Those who wait for the picture to be there.
     * @member {Function[]} waiting=[]
     * @protected
     */
    waiting = []

    /**
     * @summary A number from 0 to 1 that looks like chance and is the same every time, so the cracks never move.
     * @param {Number} seed
     * @returns {Number}
     * @static
     */
    static grain(seed) {
        let value = Math.sin(seed * 12.9898 + 4.1414) * 43758.5453;

        return value - Math.floor(value)
    }

    /**
     * @summary Tells those who wait whether the picture is there.
     * @param {Boolean} isDrawn False when the canvas went away before
     * @protected
     */
    answer(isDrawn) {
        this.waiting.splice(0).forEach(resolve => resolve(isDrawn))
    }

    /**
     * @summary Forgets the drawing once the parent has let the canvas go.
     * @param {Object} [data] Optional canvas and window guard
     */
    clearGraph(data) {
        let me = this;

        super.clearGraph(data);

        if (!me.canvasId) {
            me.clock.cancel();
            me.set({goal: null, lastFrame: null, mended: null, shown: null, speed: {exposure: 0, year: 0}});
            me.answer(false)
        }
    }

    /**
     * @summary Lays the way of the pole as a crack: a point every 40 years with the direction across it, and a width that is
     * never quite even. Here and there a finer crack leaves it, and there the gold will pool.
     * @param {Number} from
     * @param {Number} to
     * @returns {{branches: Object[], from: Number, points: Object[], to: Number}}
     * @protected
     */
    createSeam(from, to) {
        let {grain}  = this.constructor,
            branches = [],
            count    = Math.ceil((to - from) / 40),
            points   = Array.from({length: count + 1}, (value, index) => ({
                ...Sky.project(Sky.poleAt(from + (to - from) * index / count)),
                wide: .6 + .3 * Math.sin(index * .41 + 2.2 * Math.sin(index * .097)) * Math.sin(index * .163)
            })),
            step     = 14;

        points.forEach((point, index) => {
            let before = points[Math.max(0, index - 1)],
                after  = points[Math.min(count, index + 1)],
                length = Math.hypot(after.x - before.x, after.y - before.y);

            point.acrossX = (before.y - after.y) / length;
            point.acrossY = (after.x - before.x) / length
        });

        for (; step < count - 8; step += 26 + Math.round(38 * grain(step))) {
            let {acrossX, acrossY} = points[step],
                side               = grain(step + .3) > .5 ? 1 : -1,
                angle              = Math.atan2(acrossY * side, acrossX * side) + (grain(step + .6) > .5 ? 1 : -1) * (.75 + .35 * grain(step + .9)),
                path               = [],
                x                  = 0,
                y                  = 0;

            for (let bend = 0; bend < 3 + 3 * grain(step + .2); bend++) {
                angle += (grain(step + bend * 1.7) - .5) * .9;
                x     += Math.cos(angle) * (4 + 7 * grain(step + bend * 2.3));
                y     += Math.sin(angle) * (4 + 7 * grain(step + bend * 2.3));
                path.push({x, y})
            }

            branches.push({index: step, path});

            for (let near = -5; near <= 5; near++) {
                points[step + near].wide += .42 * Math.exp(-near * near / 6)
            }
        }

        return {branches, from, points, to}
    }

    /**
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        this.clock.destroy();
        this.sky.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Draws the picture as it is shown now.
     */
    draw() {
        let me                           = this,
            {canvasSize, context, shown} = me,
            {height, width}              = canvasSize,
            frame                        = Sky.frameOf(canvasSize),
            ratio                        = canvasSize.devicePixelRatio || 1,
            colors                       = me.getColors();

        me.sky.year = shown.year;

        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.globalAlpha = 1;
        context.lineCap     = 'round';
        context.lineJoin    = 'round';
        context.fillStyle   = colors.ground;
        context.fillRect(0, 0, width, height);

        // From here on 0 is the middle of the picture, and lengths are CSS pixels.
        context.translate(frame.x, frame.y);

        me.drawFigures(frame.scale);
        me.drawStars(frame);

        // The page writes into the middle of the ring, so the sky steps back there.
        context.globalAlpha = 1;
        context.fillStyle   = me.veil;
        context.fillRect(-frame.scale * .36, -frame.scale * .36, frame.scale * .72, frame.scale * .72);

        me.drawSeam(frame.scale);
        me.drawPole(frame.scale);

        me.frames++
    }

    /**
     * @summary Draws the lines of the figures. They belong to the still sky, and leave as the shutter opens.
     * @param {Number} scale
     * @protected
     */
    drawFigures(scale) {
        let {context, figures, shown, sky: {places}} = this,
            alpha                                    = 1 - shown.exposure * 1.5;

        if (alpha > 0) {
            context.globalAlpha = alpha * .55;
            context.lineWidth   = 1;
            context.strokeStyle = this.getColors().crack;
            context.beginPath();

            figures.forEach(line => line.forEach((index, step) => {
                let point = Sky.project(places.subarray(index * 3, index * 3 + 3));

                context[step ? 'lineTo' : 'moveTo'](point.x * scale, point.y * scale)
            }));

            context.stroke()
        }
    }

    /**
     * @summary Marks the pole, and around it the circle within which a star is north. When there is one, the circle is green.
     * @param {Number} scale
     * @protected
     */
    drawPole(scale) {
        let {context, sky} = this,
            [px, py, pz]   = sky.pole,
            colors         = this.getColors(),
            isNorth        = sky.north?.isNorth,
            reach          = Sky.reach * Math.PI / 180,
            size           = 2 / (Math.cos(reach) + pz) * scale,
            {x, y}         = Sky.project(sky.pole);

        context.globalAlpha = isNorth ? 1 : .6;
        context.lineWidth   = isNorth ? 1.75 : 1;
        context.strokeStyle = isNorth ? colors.leaf : colors.muted;
        context.beginPath();
        context.arc(px * size, py * size, Math.sin(reach) * size, 0, fullTurn);
        context.stroke();

        context.globalAlpha = 1;
        context.lineWidth   = 1.75;
        context.strokeStyle = colors.ink;
        context.beginPath();
        context.moveTo(x * scale - 6, y * scale);
        context.lineTo(x * scale + 6, y * scale);
        context.moveTo(x * scale, y * scale - 6);
        context.lineTo(x * scale, y * scale + 6);
        context.stroke()
    }

    /**
     * @summary Draws the way of the pole: a crack in the sky, and gold in it as far as the pole has gone.
     * @param {Number} scale
     * @protected
     */
    drawSeam(scale) {
        let me                           = this,
            {context, mended, seam}      = me,
            {branches, from, points, to} = seam,
            colors                       = me.getColors(),
            perYear                      = (points.length - 1) / (to - from),
            first                        = (mended.from - from) * perYear,
            last                         = (mended.to   - from) * perYear;

        context.globalAlpha = .8;
        context.lineWidth   = 1;
        context.strokeStyle = colors.crack;
        context.beginPath();
        points.forEach(({x, y}, index) => context[index ? 'lineTo' : 'moveTo'](x * scale, y * scale));
        branches.forEach(branch => me.traceBranch(branch, scale));
        context.stroke();

        context.globalAlpha = 1;
        context.fillStyle   = context.strokeStyle = colors.gold;
        context.beginPath();
        me.traceGold({first, last, scale, wide: 2.3});
        context.fill();
        context.stroke();

        context.lineWidth = 1.1;
        context.beginPath();
        branches.forEach(branch => branch.index >= first && branch.index <= last && me.traceBranch(branch, scale));
        context.stroke();

        // Where light falls on the metal
        context.fillStyle = colors.shine;
        context.beginPath();
        me.traceGold({first, last, scale, wide: .8});
        context.fill()
    }

    /**
     * @summary Draws every star as the arc it ran through while the shutter was open. The light of a star near the pole falls on a
     * short way, so it stands brighter there, as on a photograph.
     * @param {Object} frame
     * @param {Number} frame.scale
     * @param {Number} frame.x
     * @param {Number} frame.y
     * @protected
     */
    drawStars({scale, x, y}) {
        let {canvasSize, context, named, shown, sky, tints} = this,
            {stride}                                        = Sky,
            arcs                                            = sky.trace(shown.exposure * Math.PI / 12),
            size                                            = Math.max(.85, Math.min(1.5, scale / 660)),
            o                                               = 0;

        sky.stars.forEach(({bv, id, mag}, index) => {
            o = index * stride;

            let radius = arcs[o + 4] * scale,
                left   = arcs[o] * scale,
                top    = arcs[o + 1] * scale,
                wide   = (.5 + 2.4 * 10 ** (-.17 * mag)) * size;

            // A circle that comes nowhere near the canvas
            if (Math.abs(left) > canvasSize.width / 2 + 2 * radius || Math.abs(top) > y + 2 * radius) {
                return
            }

            context.globalAlpha = Math.min(1, (.1 + .92 * 10 ** (-.13 * mag)) * (arcs[o + 7] + .06) ** -.3);
            context.fillStyle   = context.strokeStyle = tints[Math.max(0, Math.min(tints.length - 1, Math.round(bv * 4) + 1))];

            if (shown.exposure > .01) {
                context.lineWidth = wide;
                context.beginPath();
                context.arc(arcs[o + 2] * scale, arcs[o + 3] * scale, radius, arcs[o + 5], arcs[o + 6]);
                context.stroke()
            }

            if (shown.exposure <= .01 || named.has(id)) {
                context.beginPath();
                context.arc(left, top, wide * .85 + (named.has(id) ? .6 : 0), 0, fullTurn);
                context.fill()
            }
        })
    }

    /**
     * @returns {{exposure: Number, frames: Number, isMoving: Boolean, mended: Object, year: Number}|null} What is on the canvas
     */
    getShown() {
        let {clock, frames, mended, shown} = this;

        return shown && {...shown, frames, isMoving: clock.animationId !== null, mended}
    }

    /**
     * @summary Takes one value of the picture a step toward its goal, as a spring does that never swings back.
     * @param {String} name    `exposure` or `year`
     * @param {Number} seconds
     * @returns {Boolean} Whether it's still on its way
     * @protected
     */
    move(name, seconds) {
        let {goal, shown, speed}  = this,
            {close, most, settle} = this.pace[name],
            way                   = shown[name] - goal[name],
            near                  = Math.max(-most * settle, Math.min(most * settle, way)),
            pull                  = 2 / settle,
            decay                 = Math.exp(-pull * seconds),
            push                  = (speed[name] + pull * near) * seconds,
            next                  = shown[name] - near + (near + push) * decay;

        if (Math.abs(way) < close || (next - goal[name]) * way < 0) {
            shown[name] = goal[name];
            speed[name] = 0;
            return false
        }

        shown[name] = next;
        speed[name] = (speed[name] - pull * push) * decay;
        return true
    }

    /**
     * @summary Brings the picture one step on, and asks for the next frame while it is on its way.
     * @param {Number} time
     * @protected
     */
    onFrame(time) {
        let me          = this,
            {goal, sky} = me,
            isMoving, seconds;

        if (me.canRender && me.canvasSize?.width && goal && sky.stars.length) {
            seconds  = me.lastFrame === null ? 1 / 60 : Math.min(.05, (time - me.lastFrame) / 1000);
            isMoving = ['exposure', 'year'].filter(name => me.move(name, seconds)).length > 0;

            me.lastFrame = isMoving ? time : null;

            me.mended = {
                from: Math.min(me.mended?.from ?? me.shown.year, me.shown.year),
                to  : Math.max(me.mended?.to   ?? me.shown.year, me.shown.year)
            };

            me.draw();
            isMoving ? me.clock.request() : me.answer(true)
        }
    }

    /**
     * @summary Entry of the parent's render loop: a new canvas, or one that was paused.
     */
    render() {
        this.clock?.request()
    }

    /**
     * @summary Names what the canvas shall show.
     * @param {Object}  data
     * @param {Number}  data.exposure      How long the shutter is open, in hours
     * @param {Boolean} [data.still=false] True to be there at once
     * @param {Number}  data.year
     */
    setSky({exposure, still=false, year}) {
        let me = this;

        me.goal    = {exposure, year};
        me.shown ??= {exposure: 0, year};

        if (still) {
            me.set({
                mended: {from: Math.min(me.mended?.from ?? year, year), to: Math.max(me.mended?.to ?? year, year)},
                shown : {...me.goal},
                speed : {exposure: 0, year: 0}
            })
        }

        me.render()
    }

    /**
     * @summary Takes the catalogue and the years of the picture.
     * @param {Object}     data
     * @param {Number[][]} data.figures Lines from star to star, by id
     * @param {Number}     data.from    The first year
     * @param {Number[]}   data.named   Ids of the stars that stand out as points
     * @param {Object[]}   data.stars
     * @param {Number}     data.to      The last year
     */
    setStars({figures, from, named, stars, to}) {
        let me = this;

        me.sky.stars = stars;

        me.set({
            figures: figures.map(line => line.map(id => stars.findIndex(star => star.id === id))),
            named  : new Set(named),
            seam   : me.createSeam(from, to)
        });

        me.render()
    }

    /**
     * @summary Adds a fine crack to the current path.
     * @param {Object} branch
     * @param {Number} scale
     * @protected
     */
    traceBranch({index, path}, scale) {
        let {context, seam} = this,
            left            = seam.points[index].x * scale,
            size            = Math.max(.6, Math.min(1.4, scale / 660)),
            top             = seam.points[index].y * scale;

        context.moveTo(left, top);
        path.forEach(({x, y}) => context.lineTo(left + x * size, top + y * size))
    }

    /**
     * @summary Adds the outline of the mended part of the seam to the current path: up one side of it and back on the other.
     * @param {Object} data
     * @param {Number} data.first Where the gold begins, counted in points of the seam
     * @param {Number} data.last  Where it ends
     * @param {Number} data.scale
     * @param {Number} data.wide  Half its width where it's widest, in CSS pixels
     * @protected
     */
    traceGold({first, last, scale, wide}) {
        let {context, seam: {points}} = this,
            along                     = [first],
            index                     = Math.floor(first) + 1;

        for (; index < last; index++) {
            along.push(index)
        }

        along.push(last);

        [1, -1].forEach(side => {
            along.forEach((position, step) => {
                let whole = Math.min(points.length - 2, Math.floor(position)),
                    part  = position - whole,
                    a     = points[whole],
                    b     = points[whole + 1],
                    away  = side * wide * (a.wide + (b.wide - a.wide) * part);

                context[side === 1 && !step ? 'moveTo' : 'lineTo'](
                    (a.x + (b.x - a.x) * part) * scale + a.acrossX * away,
                    (a.y + (b.y - a.y) * part) * scale + a.acrossY * away
                )
            });

            along.reverse()
        });

        context.closePath()
    }

    /**
     * @summary Mixes what the drawing needs from the inks of the theme, and draws again.
     */
    updateResources() {
        let me                        = this,
            {cool, ground, ink, warm} = me.getColors(),
            {scale}                   = Sky.frameOf(me.canvasSize);

        me.tints = [[cool, 55], [ink, 0], [warm, 12], [warm, 24], [warm, 36], [warm, 50], [warm, 62], [warm, 74]].map(([color, share]) =>
            `color-mix(in oklab, ${color} ${share}%, ${ink})`);

        if (me.context && scale) {
            me.veil = me.context.createRadialGradient(0, 0, 0, 0, 0, scale * .36);

            [[0, 90], [.45, 78], [.75, 40], [1, 1]].forEach(([at, share]) =>
                me.veil.addColorStop(at, `color-mix(in oklab, ${ground} ${share}%, transparent)`))
        }

        me.render()
    }

    /**
     * @summary Sizes the canvas in device pixels.
     * @param {Object} size
     * @param {Number} [size.devicePixelRatio=1]
     * @param {Number} size.height In CSS pixels
     * @param {Number} size.width  In CSS pixels
     */
    updateSize(size) {
        let me       = this,
            {canvas} = me.context || {},
            ratio    = size.devicePixelRatio || 1;

        me.canvasSize = size;

        if (canvas) {
            canvas.height = Math.round(size.height * ratio);
            canvas.width  = Math.round(size.width * ratio);
            me.updateResources()
        }
    }

    /**
     * @summary Waits until the picture has come to rest: the shutter is open, and the pole stands in the year named last.
     * @returns {Promise<Boolean>} False when the canvas went away before
     */
    whenDrawn() {
        return new Promise(resolve => {
            this.waiting.push(resolve);
            this.render()
        })
    }
}

export default Neo.setupClass(SkyRenderer);
