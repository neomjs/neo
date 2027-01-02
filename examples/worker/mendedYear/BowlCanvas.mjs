import MotionCanvas from '../../../src/app/MotionCanvas.mjs';

/**
 * @summary The bowl on the page. It hands the bugs and the day to the canvas worker, and takes a hand on the wheel.
 *
 * A drag turns the wheel and lifts the eye, a wheel or two fingers come closer. What is under the pointer or was tapped becomes a
 * bug again: the worker knows the seam, and the page binds its id.
 * @class Neo.examples.worker.mendedYear.BowlCanvas
 * @extends Neo.app.MotionCanvas
 */
class BowlCanvas extends MotionCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.mendedYear.BowlCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.mendedYear.BowlCanvas',
        /**
         * The id of the bug that was tapped, or called in another way.
         * @member {Number|null} chosen_=null
         * @reactive
         */
        chosen_: null,
        /**
         * @member {String[]} cls=['mended-year-bowl']
         * @reactive
         */
        cls: ['mended-year-bowl'],
        /**
         * What breaks the bowl, as `Bugs.createCuts()` works it out.
         * @member {Object[]} cuts_=[]
         * @reactive
         */
        cuts_: [],
        /**
         * The day that is shown, counted from the beginning of the year.
         * @member {Number} date_=0
         * @reactive
         */
        date_: 0,
        /**
         * The length of the year.
         * @member {Number} days=365
         */
        days: 365,
        /**
         * @member {Object[]} domListeners
         * @reactive
         */
        domListeners: [{
            mouseleave   : {fn: 'onPointerLeave', local: true, bubble: false},
            mousemove    : {fn: 'onPointerMove', local: true, bubble: false},
            'pan:end'    : {fn: 'onPan', local: true, bubble: false},
            'pan:move'   : {fn: 'onPan', local: true, bubble: false},
            'pan:start'  : {fn: 'onPan', local: true, bubble: false},
            'pinch:move' : {fn: 'onPinch', local: true, bubble: false},
            'pinch:start': {fn: 'onPinch', local: true, bubble: false},
            tap          : {fn: 'onTap', local: true, bubble: false, contactCount: 1},
            wheel        : {fn: 'onWheel', local: true, passive: false}
        }],
        /**
         * The ids of the bugs a word has found. Null when none is searched.
         * @member {Number[]|null} found_=null
         * @reactive
         */
        found_: null,
        /**
         * @member {Object} keys
         * @reactive
         */
        keys: {
            Down    : 'onKeyDown',
            Escape  : 'onKeyEscape',
            Left    : 'onKeyLeft',
            PageDown: 'onKeyPageDown',
            PageUp  : 'onKeyPageUp',
            Right   : 'onKeyRight',
            Up      : 'onKeyUp'
        },
        /**
         * The id of the bug under the pointer.
         * @member {Number|null} pointed_=null
         * @reactive
         */
        pointed_: null,
        /**
         * @member {String} rendererClassName='Neo.examples.worker.mendedYear.canvas.BowlRenderer'
         */
        rendererClassName: 'Neo.examples.worker.mendedYear.canvas.BowlRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/mendedYear/canvas/BowlRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/mendedYear/canvas/BowlRenderer.mjs',
        /**
         * Whether the year runs. Then a pointer that happens to be there points at nothing.
         * @member {Boolean} running_=false
         * @reactive
         */
        running_: false,
        /**
         * The inks of the picture.
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: [
                '--mended-year-break', '--mended-year-glaze', '--mended-year-gold', '--mended-year-ground', '--mended-year-ink',
                '--mended-year-wood'
            ]
        },
        /**
         * The height from which one looks at the bowl, as an angle.
         * @member {Number} tilt_=.46
         * @reactive
         */
        tilt_: .46,
        /**
         * The angle of the wheel that faces the front.
         * @member {Number} turn_=0
         * @reactive
         */
        turn_: 0,
        /**
         * @member {Number} year=2026
         */
        year: 2026,
        /**
         * @member {Number} zoom_=1
         * @reactive
         */
        zoom_: 1,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', role: 'img', tabIndex: 0, 'aria-label': 'A bowl on a wheel. Every crack in it is a bug, gold once it was mended and red while it is open. Left and right go from bug to bug'}
    }

    /**
     * Counts the choices: a tap, a key, the page, a year that runs. An answer of the worker counts only if no later one was made.
     * @member {Number} choicesMade=0
     * @protected
     */
    choicesMade = 0
    /**
     * Whether the canvas worker has the bugs. Before, it can show no day.
     * @member {Boolean} hasCracks=false
     * @protected
     */
    hasCracks = false
    /**
     * Where the pointer is, as long as nobody has looked there. It moves on while the worker still searches.
     * @member {{x: Number, y: Number}|null} lookAt=null
     * @protected
     */
    lookAt = null
    /**
     * Whether the worker is searching for the seam under the pointer.
     * @member {Boolean} isLooking=false
     * @protected
     */
    isLooking = false
    /**
     * Whether the pointer is over the bowl's canvas. It may have left before the worker answers.
     * @member {Boolean} isPointing=false
     * @protected
     */
    isPointing = false
    /**
     * How far two fingers have gone apart since they came down.
     * @member {Number} pinched=1
     * @protected
     */
    pinched = 1

    /**
     * Triggered after the chosen config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetChosen(value, oldValue) {
        this.choicesMade++;
        this.paint()
    }

    /**
     * Triggered after the cuts config got changed
     * @param {Object[]}      value
     * @param {Object[]|null} oldValue
     * @protected
     */
    afterSetCuts(value, oldValue) {
        value.length && this.open()
    }

    /**
     * Triggered after the date config got changed
     * @param {Number}      value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetDate(value, oldValue) {
        let me = this;

        me.turn = value / me.days * Math.PI * 2;
        me.paint()
    }

    /**
     * Triggered after the found config got changed
     * @param {Number[]|null} value
     * @param {Number[]|null} oldValue
     * @protected
     */
    afterSetFound(value, oldValue) {
        this.light()
    }

    /**
     * Triggered after the isCanvasReady config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);
        this.hasCracks = false;
        value && this.open()
    }

    /**
     * Triggered after the pointed config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetPointed(value, oldValue) {
        this.paint()
    }

    /**
     * Triggered after the running config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetRunning(value, oldValue) {
        if (value) {
            this.choicesMade++;
            this.onPointerLeave()
        }
    }

    /**
     * Triggered after the still config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetStill(value, oldValue) {
        this.paint()
    }

    /**
     * Triggered after the tilt config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetTilt(value, oldValue) {
        this.paint()
    }

    /**
     * Triggered after the turn config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetTurn(value, oldValue) {
        this.paint()
    }

    /**
     * Triggered after the zoom config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetZoom(value, oldValue) {
        this.paint()
    }

    /**
     * Triggered before the tilt config gets changed. One can look from the edge of the wheel up to straight from above.
     * @param {Number} value
     * @param {Number} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetTilt(value, oldValue) {
        return Math.max(.03, Math.min(1.4, value))
    }

    /**
     * Triggered before the zoom config gets changed
     * @param {Number} value
     * @param {Number} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetZoom(value, oldValue) {
        return Math.max(.8, Math.min(6, value))
    }

    /**
     * @param {Object} resolved
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        let palette = {};

        this.themeVariables.colors.forEach(name => {
            palette[name.replace('--mended-year-', '')] = colors[name]
        });

        return palette.ink ? palette : null
    }

    /**
     * @summary Shows the seams a word has found.
     * @protected
     */
    light() {
        let me = this;

        if (me.hasCracks && me.isCanvasReady) {
            me.renderer.setFound({canvasId: me.getCanvasId(), ids: me.found, windowId: me.windowId})
        }
    }

    /**
     * @summary Searches for the seam under the pointer, one place at a time. The last place is never left out.
     * @returns {Promise<void>}
     * @protected
     */
    async look() {
        let me = this,
            id, place;

        if (!me.isLooking) {
            me.isLooking = true;

            while (me.lookAt && me.isCanvasReady && !me.isDestroyed) {
                place     = me.lookAt;
                me.lookAt = null;
                id        = await me.pick(place);

                if (me.isPointing && !me.isDestroyed) {
                    me.pointed = id
                }
            }

            me.isLooking = false
        }
    }

    /**
     * @summary Shows the bug that was found before or after the chosen one. Of two in the same minute, the lower number comes first.
     * @param {Number} step
     * @protected
     */
    next(step) {
        let me    = this,
            cuts  = me.cuts.filter(cut => cut.found <= me.date && (!me.found || me.found.includes(cut.id))),
            index = cuts.sort((a, b) => a.found - b.found || a.id - b.id).findIndex(cut => cut.id === me.chosen);

        if (cuts.length) {
            me.show(cuts[index < 0 ? step > 0 ? 0 : cuts.length - 1 : (index + step + cuts.length) % cuts.length].id)
        }
    }

    /**
     *
     */
    onKeyDown() {
        this.tilt -= .12
    }

    /**
     * @summary Lets the chosen bug go, and a tap the worker hasn't answered yet.
     */
    onKeyEscape() {
        this.choicesMade++;
        this.chosen = null
    }

    /**
     *
     */
    onKeyLeft() {
        this.next(-1)
    }

    /**
     *
     */
    onKeyPageDown() {
        this.fire('grab');
        this.turn -= Math.PI / 6
    }

    /**
     *
     */
    onKeyPageUp() {
        this.fire('grab');
        this.turn += Math.PI / 6
    }

    /**
     *
     */
    onKeyRight() {
        this.next(1)
    }

    /**
     *
     */
    onKeyUp() {
        this.tilt += .12
    }

    /**
     * @summary Turns the wheel with the hand, as if it lay on the wall of the bowl. Let go in a swing, it goes on a little: less than
     * half around, since the worker takes the shorter way.
     * @param {Object} data
     * @param {String} data.phase
     * @param {Number} data.stepX
     * @param {Number} data.stepY
     * @param {Number} data.velocityX In CSS pixels per millisecond
     * @protected
     */
    onPan({phase, stepX, stepY, velocityX}) {
        let me   = this,
            size = Math.min(me.canvasRect?.width ?? 0, (me.canvasRect?.height ?? 0) * 1.1) * .3 * me.zoom || 1,
            by   = ((stepX || 0) + (phase === 'end' && !me.still ? velocityX * 160 : 0)) / size;

        if (phase === 'start') {
            me.pointed = null;
            me.fire('grab')
        }

        me.set({
            tilt: me.tilt + (stepY || 0) * .005,
            turn: me.turn - Math.max(-3, Math.min(3, by))
        })
    }

    /**
     * @summary Two fingers come closer.
     * @param {Object} data
     * @param {String} data.phase
     * @param {Number} data.scale Since the fingers came down
     * @protected
     */
    onPinch({phase, scale}) {
        let me = this;

        if (phase !== 'start') {
            me.zoom *= scale / me.pinched
        }

        me.pinched = scale
    }

    /**
     * @protected
     */
    onPointerLeave() {
        this.set({isPointing: false, lookAt: null, pointed: null})
    }

    /**
     * @param {Object} data
     * @protected
     */
    onPointerMove(data) {
        let me = this;

        // A held button is a hand on the wheel
        if (!data.buttons && !me.running) {
            me.isPointing = true;
            me.lookAt     = me.getPointerPosition(data);
            me.look()
        }
    }

    /**
     * @summary Holds the year, and keeps the seam that was tapped, unless another choice was made before the worker answers.
     * @param {Object} data
     * @param {Number} data.x
     * @param {Number} data.y
     * @returns {Promise<void>}
     * @protected
     */
    async onTap({x, y}) {
        let me = this,
            id, made;

        me.fire('grab');
        made = ++me.choicesMade;
        id   = await me.pick({x, y});

        if (made === me.choicesMade && !me.isDestroyed) {
            me.chosen = id === me.chosen ? null : id
        }
    }

    /**
     * @summary Comes closer, or steps back.
     * @param {Object} data
     * @param {Number} data.deltaMode
     * @param {Number} data.deltaY
     */
    onWheel({deltaMode, deltaY}) {
        this.zoom *= Math.exp(-deltaY * (deltaMode === 1 ? .05 : .002))
    }

    /**
     * @summary Hands the bugs to the canvas worker once both are there, and says when the bowl stands, or that it can't be drawn here.
     * Until `readMotion()` has answered, `still` is true, so it's awaited.
     * @returns {Promise<void>}
     * @protected
     */
    async open() {
        let me              = this,
            {rendererGraph} = me,
            isDrawn;

        if (me.isCanvasReady && me.cuts.length) {
            await me.readMotion();

            if (me.isCanvasReady && !me.isDestroyed) {
                me.renderer.setBugs({
                    bugs    : me.cuts,
                    canvasId: me.getCanvasId(),
                    days    : me.days,
                    windowId: me.windowId,
                    year    : me.year
                });

                me.hasCracks = true;
                me.light();
                me.paint();

                isDrawn = await me.renderer.whenDrawn({canvasId: me.getCanvasId(), windowId: me.windowId});

                // Without a picture the canvas may just have gone away, and then its graph has, too
                if (me.isCanvasReady && me.rendererGraph === rendererGraph && !me.isDestroyed) {
                    isDrawn ? me.fire('stand', {still: me.still}) : me.fire('unsupported')
                }
            }
        }
    }

    /**
     * @summary Tells the canvas worker what to show.
     * @protected
     */
    paint() {
        let me = this;

        if (me.hasCracks && me.isCanvasReady) {
            me.renderer.setView({
                canvasId: me.getCanvasId(),
                chosen  : me.pointed ?? me.chosen,
                date    : me.date,
                still   : me.still,
                tilt    : me.tilt,
                turn    : me.turn,
                windowId: me.windowId,
                zoom    : me.zoom
            })
        }
    }

    /**
     * @param {{x: Number, y: Number}} place In CSS pixels from the corner of the canvas
     * @returns {Promise<Number|null>} The id of the bug whose seam is closest to it. Null where none is near
     */
    async pick({x, y}) {
        let me = this;

        return me.isCanvasReady ? me.renderer.pick({canvasId: me.getCanvasId(), windowId: me.windowId, x, y}) : null
    }

    /**
     * @summary Turns the crack of a bug to the front, holds the year there, and looks at it from its own height. Low on the wall the clay
     * faces the wheel, so one sees most of it from the edge of the wheel. Another choice before the worker answers leaves the bowl where
     * it is.
     * @param {Number} id
     * @returns {Promise<void>}
     */
    async show(id) {
        let me = this,
            made, place;

        me.fire('grab');
        me.set({chosen: id, pointed: null});

        made  = ++me.choicesMade;
        place = me.hasCracks && await me.renderer.whereIs({canvasId: me.getCanvasId(), id, windowId: me.windowId});

        if (place && made === me.choicesMade && !me.isDestroyed) {
            me.set({tilt: .7 * place.up - .1, turn: place.turn})
        }
    }
}

export default Neo.setupClass(BowlCanvas);
