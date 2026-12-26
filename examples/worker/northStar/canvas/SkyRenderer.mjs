import CanvasBase from '../../../../src/canvas/Base.mjs';
import FrameClock from '../../FrameClock.mjs';
import Sky        from '../Sky.mjs';

const fullTurn = Math.PI * 2;

/**
 * @summary Draws the northern sky as a photograph with a long exposure: every star as the arc it runs through around the pole of
 * the year, and the way of the pole itself, gold where the pole has been. Around it stand the stars that have their time, tied to
 * the places where it comes closest to them.
 *
 * The year that counts lives in the app. `setSky()` names it, and the picture follows, like something heavy: it sets off gently,
 * has a greatest speed, and comes to rest. So a drag, a jump and the running clock are all the same call. What is kept here is the
 * year on the canvas, and how far the gold goes. At rest nothing is drawn.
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
        dark : {cool: '#6dc4ff', edge: '#0f0f0f', gold: '#b1a033', ground: '#0f0f0f', ink: '#f2f2f2', leaf: '#6fb171', line: '#b9b9b9', muted: '#9e9e9e', warm: '#f8a55d', white: '#c2e0f9'},
        light: {cool: '#006191', edge: '#0f0f0f', gold: '#e9d86f', ground: '#e6f4ff', ink: '#0f0f0f', leaf: '#276831', line: '#3b3e41', muted: '#454545', warm: '#7f4600', white: '#004a70'}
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
                'clearGraph', 'initGraph', 'pause', 'resume', 'setPalette', 'setSky', 'setStars', 'setTheme',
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
     * The times of the north stars: the star by its place in the catalogue, and the place of the pole when it's closest to it.
     * @member {{index: Number, pole: {x: Number, y: Number}}[]} ages=[]
     */
    ages = []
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
     * The first and the last year in which the pole was drawn. In between, its way is gold.
     * @member {{from: Number, to: Number}|null} mended=null
     */
    mended = null
    /**
     * Two inks that are clear beside Vega, and full a twelfth of a turn away from her.
     * @member {{ground: CanvasGradient, line: CanvasGradient}|null} ring=null
     * @protected
     */
    ring = null
    /**
     * How each value of the picture moves: the greatest speed per second, the time in seconds in which it settles, and how far off
     * its goal it may be and count as there.
     * @member {Object} pace
     */
    pace = {exposure: {most: 3, off: .001, settle: .4}, year: {most: 9000, off: .5, settle: .16}}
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
     * The inks of the stars from the bluest to the reddest. The second one is Vega's: colour is measured against hers.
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
     * The way of the pole, as `createWay()` laid it.
     * @member {Object|null} way=null
     * @protected
     */
    way = null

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
     * @summary Lays the way of the pole between two years.
     * @param {Number} from
     * @param {Number} to
     * @returns {{from: Number, points: {x: Number, y: Number}[], step: Number}} A point every `step` years
     * @protected
     */
    createWay(from, to) {
        let count = Math.ceil((to - from) / 40),
            step  = (to - from) / count;

        return {from, points: Array.from({length: count + 1}, (value, index) => Sky.project(Sky.poleAt(from + index * step))), step}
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
            colors                       = me.getColors(),
            north;

        me.sky.year = shown.year;
        north       = me.sky.north;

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

        // The page writes into the middle of the ring, so the trails step back there
        context.globalAlpha = Math.min(1, shown.exposure / 2);
        context.fillStyle   = me.veil;
        context.fillRect(-frame.scale * .36, -frame.scale * .36, frame.scale * .72, frame.scale * .72);

        me.drawWay(frame.scale);
        me.drawNorthStars({north, scale: frame.scale});
        me.drawPole({isNorth: north?.isNorth, scale: frame.scale});

        me.frames++
    }

    /**
     * @summary Draws the lines of the figures. They belong to the still sky, and leave as the shutter opens.
     * @param {Number} scale
     * @protected
     */
    drawFigures(scale) {
        let me                        = this,
            {context, figures, shown} = me,
            alpha                     = 1 - shown.exposure * 1.5;

        if (alpha > 0) {
            context.globalAlpha = alpha * .55;
            context.lineWidth   = 1;
            context.strokeStyle = me.getColors().white;
            context.setLineDash([2, 4]);
            context.beginPath();

            figures.forEach(line => line.forEach((index, step) => {
                let {x, y} = me.placeOf(index);

                context[step ? 'lineTo' : 'moveTo'](x * scale, y * scale)
            }));

            context.stroke();
            context.setLineDash([])
        }
    }

    /**
     * @summary Draws the stars that have their time as points: the page writes their names beside them. The one that is north is green,
     * whether it's one of them or not.
     * @param {Object}      data
     * @param {Object|null} data.north The star that is north, or the closest one
     * @param {Number}      data.scale
     * @protected
     */
    drawNorthStars({north, scale}) {
        let me            = this,
            {leaf, white} = me.getColors();

        me.ages.forEach(({index}) => me.drawPoint({color: white, index, scale}));

        north?.isNorth && me.drawPoint({color: leaf, index: me.sky.stars.indexOf(north.star), scale})
    }

    /**
     * @summary Draws a star as a point with a dark edge.
     * @param {Object} data
     * @param {String} data.color
     * @param {Number} data.index Its place in the catalogue
     * @param {Number} data.scale
     * @protected
     */
    drawPoint({color, index, scale}) {
        let me    = this,
            place = me.placeOf(index),
            size  = 4.2 - .45 * me.sky.stars[index].mag;

        me.traceDisc({color: me.getColors().edge, place, scale, size: size + 1.5});
        me.traceDisc({color, place, scale, size})
    }

    /**
     * @summary Marks the pole, and around it the circle within which a star is north. When there is one, the circle is green.
     * @param {Object}  data
     * @param {Boolean} data.isNorth
     * @param {Number}  data.scale
     * @protected
     */
    drawPole({isNorth, scale}) {
        let {context, sky} = this,
            [px, py, pz]   = sky.pole,
            colors         = this.getColors(),
            reach          = Sky.reach * Math.PI / 180,
            size           = 2 / (Math.cos(reach) + pz) * scale,
            {x, y}         = Sky.project(sky.pole);

        context.globalAlpha = isNorth ? 1 : .6;
        context.lineWidth   = isNorth ? 1.75 : 1;
        context.strokeStyle = isNorth ? colors.leaf : colors.muted;
        context.beginPath();
        context.arc(px * size, py * size, Math.sin(reach) * size, 0, fullTurn);
        context.stroke();

        // Open in the middle, where a star may stand
        context.globalAlpha = 1;
        context.lineWidth   = 1.5;
        context.strokeStyle = colors.ink;
        context.beginPath();

        [[1, 0], [0, 1], [-1, 0], [0, -1]].forEach(([right, down]) => {
            context.moveTo(x * scale + right * 5,  y * scale + down * 5);
            context.lineTo(x * scale + right * 10, y * scale + down * 10)
        });

        context.stroke()
    }

    /**
     * @summary Draws every star as the arc it ran through while the shutter was open. The light of a star near the pole falls on a
     * short way, so it stands brighter there, as on a photograph. A small picture leaves out the faintest, as a small telescope does:
     * all of their trails side by side would hide the ring.
     * @param {Object} frame
     * @param {Number} frame.scale
     * @param {Number} frame.x
     * @param {Number} frame.y
     * @protected
     */
    drawStars({scale, x, y}) {
        let me                           = this,
            {context, shown, sky, tints} = me,
            {height, width}              = me.canvasSize,
            {stride}                     = Sky,
            arcs                         = sky.trace(shown.exposure * Math.PI / 12),
            depth                        = Math.max(4.75, Math.min(6, 4.75 + (scale - 400) / 40)),
            size                         = Math.max(.85, Math.min(1.5, scale / 660)),
            still                        = Math.max(0, 1 - shown.exposure * 2.5),
            o                            = 0;

        sky.stars.forEach(({bv, mag}, index) => {
            o = index * stride;

            let fade   = Math.min(1, 1 + 2 * (depth - mag)),
                radius = arcs[o + 4] * scale,
                left   = arcs[o] * scale,
                top    = arcs[o + 1] * scale,
                far    = 2 * radius,
                wide   = (.5 + 1.5 * 10 ** (-.13 * mag)) * size;

            // Too faint for this picture, or a circle that comes nowhere near the canvas
            if (fade <= 0 || left < -x - far || left > width - x + far || top < -y - far || top > height - y + far) {
                return
            }

            context.globalAlpha = fade * Math.min(.8 + .2 * still, (.1 + .92 * 10 ** (-.13 * mag)) * (arcs[o + 7] + .06) ** -.3 * (1 + .6 * still));
            context.fillStyle   = context.strokeStyle = tints[Math.max(0, Math.min(tints.length - 1, Math.round(bv * 4) + 1))];

            if (shown.exposure > .01) {
                context.lineWidth = wide;
                context.beginPath();
                context.arc(arcs[o + 2] * scale, arcs[o + 3] * scale, radius, arcs[o + 5], arcs[o + 6]);
                context.stroke()
            }

            // The point melts into the arc as the shutter opens
            if (still > 0) {
                context.beginPath();
                context.arc(left, top, wide * 1.7 * still, 0, fullTurn);
                context.fill()
            }
        })
    }

    /**
     * @summary Draws the way of the pole, gold as far as the pole has gone. It doesn't close, so it fades away on both sides of Vega.
     * The stars between her two times are tied to where the pole is closest to them.
     * @param {Number} scale
     * @protected
     */
    drawWay(scale) {
        let me                         = this,
            {ages, mended, sky, way}   = me,
            {edge, gold, ground, line} = me.getColors(),
            {from, points, step}       = way,
            years                      = [mended.from, mended.to],
            [first, last]              = years.map(year => (year - from) / step),
            [begin, end]               = years.map(year => Sky.project(Sky.poleAt(year))),
            gone                       = [begin, ...points.slice(Math.floor(first) + 1, Math.ceil(last)), end],
            ties                       = ages.slice(1, -1).map(({index, pole}) => [me.placeOf(index), pole]);

        // Ground on both sides keeps the trails off
        [
            ...ties.map(tie => [tie, ground, 5]),
            [points, me.ring.ground, 7],
            ...ties.map(tie => [tie, line, 1]),
            [points, me.ring.line, 2],
            [gone, edge, 5],
            [gone, gold, 3]
        ].forEach(([points, color, wide]) => me.traceLine({color, points, scale, wide}));

        // Room for the mark of the pole
        me.traceDisc({color: ground, place: Sky.project(sky.pole), scale, size: 12})
    }

    /**
     * @summary Takes one value of the picture a step toward its goal, as a spring does that never swings back.
     * @param {String} name    `exposure` or `year`
     * @param {Number} seconds
     * @returns {Boolean} Whether it's still on its way
     * @protected
     */
    move(name, seconds) {
        let {goal, shown, speed} = this,
            {most, off, settle}  = this.pace[name],
            way                  = shown[name] - goal[name],
            near                 = Math.max(-most * settle, Math.min(most * settle, way)),
            pull                 = 2 / settle,
            decay                = Math.exp(-pull * seconds),
            push                 = (speed[name] + pull * near) * seconds,
            next                 = shown[name] - near + (near + push) * decay;

        if (Math.abs(way) < off || (next - goal[name]) * way < 0) {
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
     * @param {Number} index The place of a star in the catalogue
     * @returns {{x: Number, y: Number}} Its place in the flat picture, in the year that is shown
     * @protected
     */
    placeOf(index) {
        return Sky.project(this.sky.places.subarray(index * 3, index * 3 + 3))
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
     * @param {Object[]}   data.ages    The times of the north stars, each with the `id` of the star and the year as its `value`
     * @param {Number[][]} data.figures Lines from star to star, by id
     * @param {Number}     data.from    The first year
     * @param {Object[]}   data.stars
     * @param {Number}     data.to      The last year
     */
    setStars({ages, figures, from, stars, to}) {
        let me     = this,
            findBy = id => stars.findIndex(star => star.id === id);

        me.sky.stars = stars;

        me.set({
            ages   : ages.map(({id, value}) => ({index: findBy(id), pole: Sky.project(Sky.poleAt(value))})),
            figures: figures.map(line => line.map(findBy)),
            way    : me.createWay(from, to)
        });

        me.render()
    }

    /**
     * @param {Object} data
     * @param {String} data.color
     * @param {Object} data.place In the flat picture
     * @param {Number} data.scale
     * @param {Number} data.size  Its radius in CSS pixels
     * @protected
     */
    traceDisc({color, place, scale, size}) {
        let {context} = this;

        context.globalAlpha = 1;
        context.fillStyle   = color;
        context.beginPath();
        context.arc(place.x * scale, place.y * scale, size, 0, fullTurn);
        context.fill()
    }

    /**
     * @param {Object}   data
     * @param {String}   data.color
     * @param {Object[]} data.points Places in the flat picture
     * @param {Number}   data.scale
     * @param {Number}   data.wide
     * @protected
     */
    traceLine({color, points, scale, wide}) {
        let {context} = this;

        context.globalAlpha = 1;
        context.lineWidth   = wide;
        context.strokeStyle = color;
        context.beginPath();
        points.forEach(({x, y}, index) => context[index ? 'lineTo' : 'moveTo'](x * scale, y * scale));
        context.stroke()
    }

    /**
     * @summary Mixes what the drawing needs from the inks of the theme, and draws again.
     */
    updateResources() {
        let me                                = this,
            {context}                         = me,
            {cool, ground, line, warm, white} = me.getColors(),
            {scale}                           = Sky.frameOf(me.canvasSize);

        me.tints = [[cool, 45], [white, 0], [warm, 12], [warm, 26], [warm, 40], [warm, 55], [warm, 68], [warm, 80]].map(([color, share]) =>
            `color-mix(in oklab, ${color} ${share}%, ${white})`);

        if (context && scale) {
            me.ring = Object.fromEntries(Object.entries({ground, line}).map(([name, color]) => {
                let ink = context.createConicGradient(-Math.PI / 2, 0, 0);

                [[0, 1], [.02, 1], [.085, 100], [.915, 100], [.98, 1], [1, 1]].forEach(([at, share]) =>
                    ink.addColorStop(at, `color-mix(in oklab, ${color} ${share}%, transparent)`));

                return [name, ink]
            }));

            me.veil = context.createRadialGradient(0, 0, 0, 0, 0, scale * .36);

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
