import CanvasBase from '../../../../src/canvas/Base.mjs';
import FrameClock from '../../FrameClock.mjs';
import Sky        from '../Sky.mjs';

const fullTurn = Math.PI * 2;

/**
 * @summary Draws the northern sky as a photograph with a long exposure: every star as the arc it runs through around the pole of
 * the year, and the way of the pole itself as a thin line that is gold where the pole has been.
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
        dark : {cool: '#adddff', gold: '#b1a033', ground: '#0f0f0f', ink: '#f2f2f2', leaf: '#6fb171', line: '#707070', muted: '#9e9e9e', warm: '#f8a55d', white: '#d7e8f6'},
        light: {cool: '#0077b0', gold: '#958400', ground: '#fafafa', ink: '#0f0f0f', leaf: '#3f8143', line: '#838383', muted: '#454545', warm: '#a45a00', white: '#123a54'}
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
     * Ids of the stars that stand out as points, however long the shutter is open: the page writes their names.
     * @member {Set<Number>} named
     */
    named = new Set()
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
     * @summary Lays the way of the pole between two years. It doesn't close: past both ends it goes on, and there it will fade.
     * @param {Number} from
     * @param {Number} to
     * @returns {{ends: Object[][], from: Number, points: {x: Number, y: Number}[], step: Number}} A point every `step` years
     * @protected
     */
    createWay(from, to) {
        let line = (first, last, count) => Array.from({length: count + 1}, (value, index) =>
                Sky.project(Sky.poleAt(first + (last - first) * index / count))),
            count = Math.ceil((to - from) / 40);

        return {ends: [line(from, from - 1800, 30), line(to, to + 1800, 30)], from, points: line(from, to, count), step: (to - from) / count}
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
        me.drawStars({...frame, north});

        // The page writes into the middle of the ring, so the sky steps back there, and further the longer its trails are.
        context.globalAlpha = Math.min(1, .5 + shown.exposure / 2);
        context.fillStyle   = me.veil;
        context.fillRect(-frame.scale * .36, -frame.scale * .36, frame.scale * .72, frame.scale * .72);

        me.drawWay(frame.scale);
        me.drawPole({isNorth: north?.isNorth, scale: frame.scale});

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
            context.globalAlpha = alpha * .8;
            context.lineWidth   = 1;
            context.strokeStyle = this.getColors().line;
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
     * short way, so it stands brighter there, as on a photograph. By day the same picture is a fine engraving.
     * @param {Object}      frame
     * @param {Object|null} frame.north The star that is north, or the closest one
     * @param {Number}      frame.scale
     * @param {Number}      frame.x
     * @param {Number}      frame.y
     * @protected
     */
    drawStars({north, scale, x, y}) {
        let me                                  = this,
            {context, named, shown, sky, tints} = me,
            {height, width}                     = me.canvasSize,
            {leaf}                              = me.getColors(),
            {stride}                            = Sky,
            arcs                                = sky.trace(shown.exposure * Math.PI / 12),
            isDay                               = me.theme === 'light',
            light                               = isDay && shown.exposure ? .6 : 1,
            size                                = Math.max(.85, Math.min(1.5, scale / 660)) * (isDay ? .85 : 1),
            o                                   = 0;

        sky.stars.forEach(({bv, id, mag}, index) => {
            o = index * stride;

            let radius  = arcs[o + 4] * scale,
                left    = arcs[o] * scale,
                top     = arcs[o + 1] * scale,
                far     = 2 * radius,
                isNorth = north?.isNorth && north.star.id === id,
                wide    = isNorth ? 2.4 * size : (.5 + 1.8 * 10 ** (-.15 * mag)) * size,
                point   = Math.max(wide * 1.6 * (1 - shown.exposure * 2.5), named.has(id) ? wide * .85 + .6 : 0);

            // A circle that comes nowhere near the canvas
            if (left < -x - far || left > width - x + far || top < -y - far || top > height - y + far) {
                return
            }

            context.globalAlpha = isNorth ? 1 : light * Math.min(1, (.1 + .92 * 10 ** (-.13 * mag)) * (arcs[o + 7] + .06) ** -.3);
            context.fillStyle   = context.strokeStyle = isNorth ? leaf : tints[Math.max(0, Math.min(tints.length - 1, Math.round(bv * 4) + 1))];

            if (shown.exposure > .01) {
                context.lineWidth = wide;
                context.beginPath();
                context.arc(arcs[o + 2] * scale, arcs[o + 3] * scale, radius, arcs[o + 5], arcs[o + 6]);
                context.stroke()
            }

            // The point melts into the arc as the shutter opens. A star that has its time as the north star keeps it
            if (point > 0) {
                context.beginPath();
                context.arc(left, top, point, 0, fullTurn);
                context.fill()
            }
        })
    }

    /**
     * @summary Draws the way of the pole as a thin line, and in gold as far as the pole has gone.
     * @param {Number} scale
     * @protected
     */
    drawWay(scale) {
        let me                     = this,
            {context, mended, way} = me,
            {gold, line}           = me.getColors(),
            [first, last]          = [mended.from, mended.to].map(year => (year - way.from) / way.step),
            [begin, end]           = [mended.from, mended.to].map(year => Sky.project(Sky.poleAt(year))),
            gone                   = [begin, ...way.points.slice(Math.floor(first) + 1, Math.ceil(last)), end];

        me.traceLine({alpha: .8, color: line, points: way.points, scale, wide: 1});

        way.ends.forEach(points => points.slice(1).forEach((point, index) =>
            me.traceLine({alpha: .8 * (1 - index / points.length) ** 1.5, color: line, points: [points[index], point], scale, wide: 1})));

        me.theme === 'dark' && me.traceLine({alpha: .18, color: gold, points: gone, scale, wide: 9});
        me.traceLine({alpha: 1, color: gold, points: gone, scale, wide: 2.5});

        context.globalAlpha = 1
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
            way    : me.createWay(from, to)
        });

        me.render()
    }

    /**
     * @param {Object}   data
     * @param {Number}   data.alpha
     * @param {String}   data.color
     * @param {Object[]} data.points Places in the flat picture
     * @param {Number}   data.scale
     * @param {Number}   data.wide
     * @protected
     */
    traceLine({alpha, color, points, scale, wide}) {
        let {context} = this;

        context.globalAlpha = alpha;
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
        let me                          = this,
            {cool, ground, warm, white} = me.getColors(),
            {scale}                     = Sky.frameOf(me.canvasSize);

        me.tints = [[cool, 45], [white, 0], [warm, 12], [warm, 26], [warm, 40], [warm, 55], [warm, 68], [warm, 80]].map(([color, share]) =>
            `color-mix(in oklab, ${color} ${share}%, ${white})`);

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
