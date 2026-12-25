import MotionCanvas from '../../../src/app/MotionCanvas.mjs';
import Sky          from './Sky.mjs';
import Stars        from './Stars.mjs';

/**
 * @summary The sky of the page: it hands the year to the canvas worker, and a hand on the canvas to the year.
 *
 * The pole goes around the middle of the picture, so a drag anywhere turns it like a wheel, and a tap calls it to that side.
 * Both end in `year`, which the page binds.
 * @class Neo.examples.worker.northStar.SkyCanvas
 * @extends Neo.app.MotionCanvas
 */
class SkyCanvas extends MotionCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.northStar.SkyCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.northStar.SkyCanvas',
        /**
         * The times of the north stars. Their stars stand out as points, whatever the shutter does.
         * @member {Object[]} ages_=[]
         * @reactive
         */
        ages_: [],
        /**
         * @member {String[]} cls=['north-star-sky']
         * @reactive
         */
        cls: ['north-star-sky'],
        /**
         * @member {Object[]} domListeners
         * @reactive
         */
        domListeners: [{
            tap        : {fn: 'onTap', local: true, bubble: false, contactCount: 1},
            'pan:start': {fn: 'onPan', local: true, bubble: false},
            'pan:move' : {fn: 'onPan', local: true, bubble: false}
        }],
        /**
         * How long the shutter is open, in hours.
         * @member {Number} exposure_=0
         * @reactive
         */
        exposure_: 0,
        /**
         * Where the flat picture lies on the canvas, as `Sky.frameOf()` has it. The page places its words by it.
         * @member {Object|null} frame_=null
         * @reactive
         */
        frame_: null,
        /**
         * The first year of the picture.
         * @member {Number} from=0
         */
        from: 0,
        /**
         * @member {String} rendererClassName='Neo.examples.worker.northStar.canvas.SkyRenderer'
         */
        rendererClassName: 'Neo.examples.worker.northStar.canvas.SkyRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/northStar/canvas/SkyRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/northStar/canvas/SkyRenderer.mjs',
        /**
         * The catalogue.
         * @member {Neo.examples.worker.northStar.Stars|null} store=null
         */
        store: null,
        /**
         * The inks of the picture.
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: [
                '--north-star-cool', '--north-star-edge', '--north-star-gold', '--north-star-ground', '--north-star-ink',
                '--north-star-leaf', '--north-star-line', '--north-star-muted', '--north-star-warm', '--north-star-white'
            ]
        },
        /**
         * The last year of the picture.
         * @member {Number} to=0
         */
        to: 0,
        /**
         * @member {Number} year_=2000
         * @reactive
         */
        year_: 2000,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', role: 'img', 'aria-label': 'Star trails around the pole of the sky in the chosen year'}
    }

    /**
     * Where the hand was last, as an angle around the middle of the picture.
     * @member {Number|null} grip=null
     * @protected
     */
    grip = null
    /**
     * Whether the canvas worker has the stars. Before, it can show no year.
     * @member {Boolean} hasStars=false
     * @protected
     */
    hasStars = false

    /**
     * Triggered after the ages config got changed
     * @param {Object[]}      value
     * @param {Object[]|null} oldValue
     * @protected
     */
    afterSetAges(value, oldValue) {
        this.open()
    }

    /**
     * Triggered after the exposure config got changed
     * @param {Number}      value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetExposure(value, oldValue) {
        this.paintSky()
    }

    /**
     * Triggered after the isCanvasReady config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);
        this.hasStars = false;
        this.open()
    }

    /**
     * Triggered after the still config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetStill(value, oldValue) {
        this.paintSky()
    }

    /**
     * Triggered after the year config got changed
     * @param {Number}      value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetYear(value, oldValue) {
        this.paintSky()
    }

    /**
     * @param {{x: Number, y: Number}} point In CSS pixels from the corner of the canvas
     * @returns {Number|null} The angle around the middle of the picture. In the middle itself there's none
     * @protected
     */
    angleOf({x, y}) {
        let {frame} = this,
            left    = x - frame.x,
            top     = y - frame.y;

        return Math.hypot(left, top) < frame.scale * .06 ? null : Math.atan2(top, left)
    }

    /**
     * @param {Object} resolved
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        let palette = {};

        this.themeVariables.colors.forEach(name => {
            palette[name.replace('--north-star-', '')] = colors[name]
        });

        return palette.ink ? palette : null
    }

    /**
     * @summary Turns the pole with the hand, by the angle the hand has gone around the middle.
     * @param {Object} data
     * @param {String} data.phase
     * @param {Number} data.x
     * @param {Number} data.y
     * @protected
     */
    onPan({phase, x, y}) {
        let me = this,
            angle, pole;

        if (me.frame) {
            angle = me.angleOf({x, y});

            if (phase !== 'start' && angle !== null && me.grip !== null) {
                pole    = Sky.poleAt(me.year);
                me.year = me.yearAt(Math.atan2(pole[1], pole[0]) + angle - me.grip, me.year)
            }

            me.grip = angle
        }
    }

    /**
     * @summary Calls the pole to the side on which the sky was tapped.
     * @param {Object} data
     * @param {Number} data.x
     * @param {Number} data.y
     * @protected
     */
    onTap({x, y}) {
        let me    = this,
            angle = me.frame ? me.angleOf({x, y}) : null;

        if (angle !== null) {
            me.year = me.yearAt(angle, (me.from + me.to) / 2)
        }
    }

    /**
     * @summary Hands the catalogue to the canvas worker once both are there, and lets the shutter open. That the stars have arrived
     * is told by `ages`, which are worked out from them. Until `readMotion()` has answered, `still` is true and the first picture
     * would stand there at once, so it's awaited.
     * @returns {Promise<void>}
     * @protected
     */
    async open() {
        let me = this,
            drawn;

        if (me.isCanvasReady && me.ages.length) {
            await me.readMotion();

            if (me.isCanvasReady && !me.isDestroyed) {
                me.renderer.setStars({
                    canvasId: me.getCanvasId(),
                    figures : Object.values(Stars.figures).flat(),
                    from    : me.from,
                    named   : me.ages.map(({id}) => id),
                    stars   : me.store.items,
                    to      : me.to,
                    windowId: me.windowId
                });

                me.hasStars = true;
                me.paintSky();

                drawn = await me.renderer.whenDrawn({canvasId: me.getCanvasId(), windowId: me.windowId});

                if (me.isCanvasReady && !me.isDestroyed) {
                    me.drawn = drawn
                }
            }
        }
    }

    /**
     * @summary Tells the canvas worker which year to show, and how long the shutter is open.
     * @protected
     */
    paintSky() {
        let me = this;

        if (me.hasStars && me.isCanvasReady) {
            me.renderer.setSky({
                canvasId: me.getCanvasId(),
                exposure: me.exposure,
                still   : me.still,
                windowId: me.windowId,
                year    : me.year
            })
        }
    }

    /**
     * @summary Finds the picture's place anew when the canvas has another size.
     * @param {...*} args
     * @returns {Promise<void>}
     */
    async updateSize(...args) {
        let me = this;

        await super.updateSize(...args);

        if (me.canvasRect && !me.isDestroyed) {
            me.frame = Sky.frameOf(me.canvasRect)
        }
    }

    /**
     * @param {Number} angle Around the middle of the picture
     * @param {Number} near  The pole comes by there once in a lap. The year closest to this one is meant
     * @returns {Number} A year of the picture in which the pole stands there. A hand that turns on stops at the last one
     * @protected
     */
    yearAt(angle, near) {
        let {from, to} = this;

        return Math.min(to, Math.max(from, Sky.yearToward({x: Math.cos(angle), y: Math.sin(angle)}, near)))
    }
}

export default Neo.setupClass(SkyCanvas);
