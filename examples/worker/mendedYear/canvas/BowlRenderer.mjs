import * as shaders from './shaders.mjs';
import Bowl         from '../Bowl.mjs';
import CanvasBase   from '../../../../src/canvas/Base.mjs';
import Cracks       from '../Cracks.mjs';
import FrameClock   from '../../FrameClock.mjs';
import Mesh         from './Mesh.mjs';

const fullTurn = Math.PI * 2;

/**
 * @summary Draws the bowl of the year on its wheel, in WebGL: glazed clay, and a bead of gold in every crack that was mended.
 *
 * What it shall show lives in the app. `setView()` names it, and the picture follows, like something heavy: it sets off gently, has
 * a greatest speed, and comes to rest. At rest nothing is drawn. What is kept here is only what is on the canvas now.
 *
 * All triangles are made from the bugs, so a lost context costs nothing but the time to hand them over again.
 * @class Neo.examples.worker.mendedYear.canvas.BowlRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class BowlRenderer extends CanvasBase {
    /**
     * Inks for the first frames, before the host has read its theme.
     * @member {Object} colors
     * @static
     */
    static colors = {
        dark : {break: '#ff4b4b', glaze: '#1d2027', gold: '#ffc24f', ground: '#0f0f0f', ink: '#d8cdb8', wood: '#2a211b'},
        light: {break: '#cf1f1f', glaze: '#e3ebe6', gold: '#ffc24f', ground: '#fafafa', ink: '#3a2f25', wood: '#c9b79c'}
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.mendedYear.canvas.BowlRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.mendedYear.canvas.BowlRenderer',
        /**
         * @member {Object} contextAttributes
         */
        contextAttributes: {alpha: false, antialias: true, powerPreference: 'high-performance'},
        /**
         * @member {String} contextType='webgl2'
         */
        contextType: 'webgl2',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph', 'initGraph', 'pause', 'pick', 'resume', 'setBugs', 'setFound', 'setPalette', 'setTheme', 'setView',
                'updateMouseState', 'updateSize', 'whenDrawn', 'whereIs'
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
     * The room by night and by day: where the strong light, the one behind and the pale card stand, their colors, and what the ceiling
     * and the table give back. `shape` is half the width and the height of the strong light, and whether it's a window with bars.
     * @member {Object} rooms
     * @static
     */
    static rooms = {
        dark: {
            above    : [.075, .080, .105],
            back     : [.62, .30, -.72],
            backColor: [1.7, 2.1, 2.9],
            below    : [.046, .036, .028],
            card     : [-.92, -.30, .30],
            cardColor: [.26, .30, .38],
            dark     : .55,
            gloss    : [1, 0],
            key      : [-.55, .74, .42],
            keyColor : [6.4, 4.9, 3.3],
            pool     : [.10, .073, .045],
            shape    : [.34, .34, 0]
        },
        light: {
            above    : [.50, .54, .60],
            back     : [.70, .34, -.55],
            backColor: [1.1, 1.15, 1.25],
            below    : [.36, .33, .28],
            card     : [-.92, -.30, .30],
            cardColor: [2.1, 2.2, 2.3],
            dark     : .26,
            gloss    : [.9, 1],
            key      : [-.62, .66, .40],
            keyColor : [3.9, 3.75, 3.45],
            pool     : [0, 0, 0],
            shape    : [.36, .5, 1]
        }
    }

    /**
     * What breaks the bowl, in the order of the cuts.
     * @member {Object[]} bugs=[]
     */
    bugs = []
    /**
     * The length of the year.
     * @member {Number} days=365
     */
    days = 365
    /**
     * The ids of the bugs a word has found. Null when none is searched.
     * @member {Number[]|null} found=null
     */
    found = null
    /**
     * @member {Neo.examples.worker.FrameClock} clock
     */
    clock = Neo.create(FrameClock, {onFrame: this.onFrame.bind(this)})
    /**
     * @member {Neo.examples.worker.mendedYear.Cracks} cracks
     */
    cracks = Neo.create(Cracks)
    /**
     * Frames drawn so far.
     * @member {Number} frames=0
     */
    frames = 0
    /**
     * What the canvas shall show.
     * @member {Object|null} goal=null
     */
    goal = null
    /**
     * @member {Number|null} lastFrame=null
     * @protected
     */
    lastFrame = null
    /**
     * Ends the listening to the canvas for a lost context.
     * @member {AbortController|null} listening=null
     * @protected
     */
    listening = null
    /**
     * How each value of the picture moves: the greatest speed per second, the time in seconds in which it settles, and how far off its
     * goal it may be and count as there.
     * @member {Object} pace
     */
    pace = {
        date : {most: 420, off: .01,   settle: .12},
        focus: {most: 8,   off: .004,  settle: .1},
        hand : {most: 420, off: .01,   settle: .12},
        reach: {most: 8,   off: .002,  settle: .12},
        tilt : {most: 3,   off: .0005, settle: .16},
        turn : {most: 7,   off: .0005, settle: .22},
        zoom : {most: 9,   off: .001,  settle: .16}
    }
    /**
     * Everything that lives on the graphics card.
     * @member {Object|null} scene=null
     * @protected
     */
    scene = null
    /**
     * What is on the canvas. `focus` is 1 when everything has stepped back behind the seams that are meant. `hand` is the day to which
     * the hand points: `date`, or the one on which the chosen bug was found. `reach` is how far up the wall it goes, 1 is the rim.
     * @member {{date: Number, focus: Number, hand: Number, reach: Number, tilt: Number, turn: Number, zoom: Number}|null} shown=null
     */
    shown = null
    /**
     * How fast the values on the canvas move, per second.
     * @member {Object<String, Number>} speed={}
     * @protected
     */
    speed = {}
    /**
     * The colors of the palette as numbers.
     * @member {Object<String, Number[]>} tones={}
     * @protected
     */
    tones = {}
    /**
     * The day that stands on the edge of the wheel.
     * @member {String|null} today=null
     * @protected
     */
    today = null
    /**
     * Those who wait for the picture to be there.
     * @member {Function[]} waiting=[]
     * @protected
     */
    waiting = []
    /**
     * @member {Number} year=2026
     */
    year = 2026

    /**
     * @summary Tells those who wait whether the picture is there.
     * @param {Boolean} isDrawn False when the canvas went away before, or can't be drawn on
     * @protected
     */
    answer(isDrawn) {
        this.waiting.splice(0).forEach(resolve => resolve(isDrawn))
    }

    /**
     * @summary Looks at the wheel from the front and from above.
     * @returns {{ahead: Number[], eye: Number[], far: Number, over: Number[], right: Number[], scale: Number, x: Number, y: Number}}
     * `scale` are the CSS pixels of a unit in the middle of the bowl, which stands at `x` and `y` of the canvas, `far` away
     * @protected
     */
    camera() {
        let me            = this,
            far           = 7,
            {scale, x, y} = me.constructor.frameOf(me.canvasSize),
            {tilt, zoom}  = me.shown,
            [sin, cos]    = [Math.sin(tilt), Math.cos(tilt)];

        return {ahead: [0, -sin, -cos], eye: [0, .4 + far * sin, far * cos], far, over: [0, cos, -sin], right: [1, 0, 0], scale: scale * zoom, x, y}
    }

    /**
     * @summary Forgets the picture once the parent has let the canvas go.
     * @param {Object} [data] Optional canvas and window guard
     */
    clearGraph(data) {
        let me        = this,
            {context} = me;

        super.clearGraph(data);

        if (!me.canvasId) {
            me.listening?.abort();
            me.clock.cancel();
            me.releaseScene(context);
            me.set({goal: null, lastFrame: null, listening: null, shown: null, speed: {}});
            me.answer(false)
        }
    }

    /**
     * @param {{fragment: String, vertex: String}} source
     * @returns {{program: WebGLProgram, uniforms: Object<String, WebGLUniformLocation>}}
     * @protected
     */
    createProgram(source) {
        let {className, context: gl} = this,
            program                  = gl.createProgram(),
            uniforms                 = {},
            parts                    = [['VERTEX_SHADER', source.vertex], ['FRAGMENT_SHADER', source.fragment]].map(([type, text]) => {
                let shader = gl.createShader(gl[type]);

                gl.shaderSource(shader, text);
                gl.compileShader(shader);
                gl.attachShader(program, shader);
                return shader
            });

        gl.linkProgram(program);

        if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
            throw new Error(`${className}: ${[...parts.map(shader => gl.getShaderInfoLog(shader)), gl.getProgramInfoLog(program)].filter(Boolean).join('\n')}`)
        }

        parts.forEach(shader => gl.deleteShader(shader));

        for (let i = 0, count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i < count; i++) {
            let {name} = gl.getActiveUniform(program, i);
            uniforms[name] = gl.getUniformLocation(program, name)
        }

        return {program, uniforms}
    }

    /**
     * @summary Hands everything to the graphics card.
     * @protected
     */
    createScene() {
        let me            = this,
            {context: gl} = me,
            {bugs}        = me,
            seams         = bugs.length ? Mesh.createSeams({bugs, cracks: me.cracks}) : null;

        me.releaseScene(gl);

        me.scene = {
            clay  : {...me.createProgram(shaders.clay),  ...me.createShape(Mesh.createBowl(),  [3, 3, 1])},
            day   : gl.createTexture(),
            found : gl.createTexture(),
            months: gl.createTexture(),
            sign  : gl.createTexture(),
            seam  : {...me.createProgram(shaders.seam),  ...(seams ? me.createShape(seams, [3, 3, 3, 4, 3, 2]) : null), ranges: seams?.ranges},
            table : {...me.createProgram(shaders.table), ...me.createShape(Mesh.createQuad(), [2])},
            wheel : {...me.createProgram(shaders.wheel), ...me.createShape(Mesh.createWheel(), [3, 3, 1])}
        };

        me.today = null;
        me.writeFound();
        me.writeMonths();
        me.writeSign()
    }

    /**
     * @param {Object}   mesh  As `Mesh` makes it
     * @param {Number[]} parts How many numbers each attribute takes
     * @returns {{array: WebGLVertexArrayObject, buffers: WebGLBuffer[], count: Number}}
     * @protected
     */
    createShape({corners, size, triangles}, parts) {
        let {context: gl} = this,
            array         = gl.createVertexArray(),
            buffers       = [gl.createBuffer(), gl.createBuffer()],
            offset        = 0;

        gl.bindVertexArray(array);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers[0]);
        gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers[1]);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW);

        parts.forEach((count, index) => {
            gl.enableVertexAttribArray(index);
            gl.vertexAttribPointer(index, count, gl.FLOAT, false, size * 4, offset * 4);
            offset += count
        });

        gl.bindVertexArray(null);

        return {array, buffers, count: triangles.length}
    }

    /**
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me = this;

        me.listening?.abort();
        me.releaseScene(me.context);
        me.clock.destroy();
        me.cracks.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Draws the picture as it is shown now.
     */
    draw() {
        let me                               = this,
            {canvasSize, goal, scene, shown} = me,
            {height, width}                  = canvasSize,
            {tones}                          = me,
            gl                               = me.context,
            ratio                            = canvasSize.devicePixelRatio || 1,
            room                             = me.constructor.rooms[me.theme],
            camera                           = me.camera(),
            {ahead, eye, far, over, right}   = camera,
            unit                             = camera.scale * far,
            key                              = me.constructor.toUnit(room.key),
            [wide, high]                     = [width / 2 / unit, height / 2 / unit],
            [near, end]                      = [far - 3, far + 4],
            dot                              = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
            values;

        values = {
            uAbove    : room.above,
            uAhead    : ahead,
            uBack     : me.constructor.toUnit(room.back),
            uBackColor: room.backColor,
            uBand     : [...Mesh.wheel.band, shown.hand / me.days],
            uBelow    : room.below,
            uBreak    : tones.break,
            uCard     : me.constructor.toUnit(room.card),
            uCardColor: room.cardColor,
            uChosen   : goal.chosen,
            uDark     : room.dark,
            uDate     : shown.date,
            uDay      : 2,
            uEye      : eye,
            uFocus    : shown.focus,
            uFound    : 1,
            uGlaze    : tones.glaze,
            uGloss    : room.gloss,
            uGold     : tones.gold,
            uGround   : tones.ground,
            uHalo     : 0,
            uInk      : tones.ink,
            uKey      : key,
            uKeyColor : room.keyColor,
            uKeyShape : room.shape,
            uLens     : [0, 1, 2, 3].flatMap(axis => {
                let [x, y, depth] = [right, over, ahead].map(way => axis < 3 ? way[axis] : -dot(way, eye));
                return [x / wide, y / high, (depth * (end + near) - (axis < 3 ? 0 : 2 * end * near)) / (end - near), depth]
            }),
            uMeant : .9 * ratio,
            uMonths: 0,
            uOver  : over,
            // While the year goes by, a crack opens and gold flows. Once it stands, all is as it was on that day
            uPace  : [3, 7].map(days => Math.max(1e-4, days * Math.min(1, Math.abs(me.speed.date ?? 0) / 26))),
            uPixel : 1 / unit / ratio,
            uPool  : room.pool,
            uReach : ['outside', 'inside'].map(side => Bowl.sample(side, shown.reach).height),
            uRight : right,
            uSearch: me.found ? 1 : 0,
            uShift : [2 * camera.x / width - 1, 1 - 2 * camera.y / height],
            uSign  : 3,
            uTurn  : [Math.cos(shown.turn), Math.sin(shown.turn)],
            uWell  : Bowl.inside[0],
            uWide  : [wide, high],
            uWood  : tones.wood
        };

        me.writeDay();

        gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
        [scene.months, scene.found, scene.day, scene.sign].forEach((texture, unit) => {
            gl.activeTexture(gl[`TEXTURE${unit}`]);
            gl.bindTexture(gl.TEXTURE_2D, texture)
        });

        gl.depthMask(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        me.drawShape({shape: scene.table, values});

        gl.enable(gl.DEPTH_TEST);
        me.drawShape({shape: scene.wheel, values});

        // The seams lie on the clay, so the clay steps back a little
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.5, 3);
        me.drawShape({shape: scene.clay, values});
        gl.disable(gl.POLYGON_OFFSET_FILL);

        if (scene.seam.count) {
            let {seam: shape} = scene,
                {ranges}      = shape,
                chosen        = ranges[goal.chosen];

            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.depthMask(false);

            // First the light around the seams that have some, then the seams, and the chosen one once more on top of all
            me.drawShape({ranges: me.found ? undefined : ranges.filter((range, index) => me.isOpen(index)), shape, values: {...values, uHalo: 6 * ratio}});
            me.drawShape({shape, values});

            if (chosen) {
                me.drawShape({ranges: [chosen], shape, values: {...values, uHalo: 14 * ratio}});
                me.drawShape({ranges: [chosen], shape, values})
            }
        }

        gl.bindVertexArray(null);
        me.frames++
    }

    /**
     * @param {Object}     data
     * @param {Number[][]} [data.ranges] The first corner and the count of each part, when not all of the shape is meant
     * @param {Object}     data.shape
     * @param {Object}     data.values   By the names of the uniforms
     * @protected
     */
    drawShape({shape: {array, count, program, uniforms}, ranges=[[0, count]], values}) {
        let {context: gl} = this;

        gl.useProgram(program);

        Object.entries(uniforms).forEach(([name, place]) => {
            let value = values[name];

            if (['uDay', 'uFound', 'uMonths', 'uSign'].includes(name)) {
                gl.uniform1i(place, value)
            } else if (!Array.isArray(value)) {
                gl.uniform1f(place, value)
            } else if (value.length === 16) {
                gl.uniformMatrix4fv(place, false, value)
            } else {
                gl[`uniform${value.length}fv`](place, value)
            }
        });

        gl.bindVertexArray(array);
        ranges.forEach(([first, count]) => gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, first * 4))
    }

    /**
     * @summary Finds the place of the wheel on the canvas. It takes the room that `Viewport.css` leaves, from the rim of the bowl to the day
     * on the edge of the wheel. On a wide page the words stand to its left and the controls below. On a tall one the words stand above it,
     * and below is a sheet with the bug and the controls.
     * @param {{height: Number, width: Number}} size
     * @returns {{scale: Number, x: Number, y: Number}} In CSS pixels. `scale` is the radius of the bowl
     * @static
     */
    static frameOf({height, width}) {
        let isWide         = width > height,
            room           = isWide ? width - Math.min(380, width * .34) : width,
            [above, below] = isWide ? [0, height - 72] : [height < 760 ? 215 : 262, height - 250],
            scale          = Math.max(60, Math.min(room / (isWide ? 3.1 : 2.8), (below - above) / (isWide ? 2.7 : 2.2)));

        return {scale, x: width - room / 2, y: (above + below) / 2 - scale * .21}
    }

    /**
     * @param {Number} index
     * @returns {Boolean} Whether this bug is open on the day that is shown
     * @protected
     */
    isOpen(index) {
        let {found, mended} = this.bugs[index],
            {date}          = this.shown;

        return found <= date && (mended === null || mended > date)
    }

    /**
     * @summary Takes one value of the picture a step toward its goal, as a spring does that never swings back.
     * @param {String} name    One of `pace`
     * @param {Number} seconds
     * @returns {Boolean} Whether it's still on its way
     * @protected
     */
    move(name, seconds) {
        let {goal, shown, speed} = this,
            {most, off, settle}  = this.pace[name],
            fast                 = speed[name] ?? 0,
            way                  = shown[name] - goal[name],
            near                 = Math.max(-most * settle, Math.min(most * settle, way)),
            pull                 = 2 / settle,
            decay                = Math.exp(-pull * seconds),
            push                 = (fast + pull * near) * seconds,
            next                 = shown[name] - near + (near + push) * decay;

        if (Math.abs(way) < off || (next - goal[name]) * way < 0) {
            shown[name] = goal[name];
            speed[name] = 0;
            return false
        }

        shown[name] = next;
        speed[name] = (fast - pull * push) * decay;
        return true
    }

    /**
     * @summary Brings the picture one step on, and asks for the next frame while it is on its way.
     *
     * A canvas that got no context will never have a picture: this browser has no WebGL 2.
     * @param {Number} time
     * @protected
     */
    onFrame(time) {
        let me = this,
            isMoving, seconds;

        if (me.canvas && !me.context) {
            me.answer(false)
        } else if (me.canRender && me.canvasSize?.width && me.goal && me.scene) {
            seconds  = me.lastFrame === null ? 1 / 60 : Math.min(.05, (time - me.lastFrame) / 1000);
            isMoving = Object.keys(me.pace).filter(name => me.move(name, seconds)).length > 0;

            me.lastFrame = isMoving ? time : null;
            me.draw();
            isMoving ? me.clock.request() : me.answer(true)
        }
    }

    /**
     * @summary Listens for a lost context as soon as the parent has one. It comes back empty, so everything is handed over again.
     * @protected
     */
    onGraphMounted() {
        let me = this;

        me.listening?.abort();
        me.listening = new AbortController();

        me.context.canvas.addEventListener?.('webglcontextlost', event => {
            event.preventDefault();
            me.scene = null
        }, {signal: me.listening.signal});

        me.context.canvas.addEventListener?.('webglcontextrestored', () => {
            me.createScene();
            me.render()
        }, {signal: me.listening.signal});

        me.createScene()
    }

    /**
     * @summary Finds the seam under a place on the canvas.
     * @param {Object} data
     * @param {Number} data.x In CSS pixels
     * @param {Number} data.y
     * @returns {Number|null} The id of the bug. Null beside the bowl
     */
    pick({x, y}) {
        let me = this,
            hit, way;

        if (!me.shown || !me.canvasSize) {
            return null
        }

        let {ahead, eye, far, over, right, scale, ...middle} = me.camera(),
            across                                           = (x - middle.x) / scale / far,
            up                                               = (middle.y - y) / scale / far;

        way = me.constructor.toUnit(ahead.map((value, axis) => value + right[axis] * across + over[axis] * up));
        hit = Bowl.meet({from: eye, way});
        hit = hit && me.cracks.nearest({turn: hit.turn + me.shown.turn, up: hit.up}, index => me.bugs[index].found <= me.shown.date);

        return hit ? me.bugs[hit.index].id : null
    }

    /**
     * @param {WebGL2RenderingContext|null} gl
     * @protected
     */
    releaseScene(gl) {
        let {scene} = this;

        if (scene && gl && !gl.isContextLost()) {
            [scene.day, scene.found, scene.months, scene.sign].forEach(texture => gl.deleteTexture(texture));

            [scene.clay, scene.seam, scene.table, scene.wheel].forEach(({array, buffers=[], program}) => {
                buffers.forEach(buffer => gl.deleteBuffer(buffer));
                array && gl.deleteVertexArray(array);
                gl.deleteProgram(program)
            })
        }

        this.scene = null
    }

    /**
     * @summary Entry of the parent's render loop: a new canvas, or one that was paused.
     */
    render() {
        this.clock?.request()
    }

    /**
     * @summary Takes the bugs of the year and breaks the bowl with them.
     * @param {Object}   data
     * @param {Object[]} data.bugs As `Bugs.createCuts()` orders them
     * @param {Number}   data.days The length of the year
     * @param {Number}   data.year
     */
    setBugs({bugs, days, year}) {
        let me = this;

        me.set({bugs, days, year});
        me.cracks.bugs = bugs;
        me.context && !me.context.isContextLost() && me.createScene();
        me.render()
    }

    /**
     * @summary Lets the seams a word has found stand out.
     * @param {Object}        data
     * @param {Number[]|null} data.ids Null when no word is searched
     */
    setFound({ids}) {
        let me = this;

        me.found = ids;

        if (me.goal) {
            me.goal.focus = ids || me.goal.chosen >= 0 ? 1 : 0
        }

        me.writeFound();
        me.render()
    }

    /**
     * @summary Names what the canvas shall show.
     * @param {Object}      data
     * @param {Number|null} [data.chosen] The id of the bug whose seam glows, and to whose day the hand points
     * @param {Number}      data.date     In days since the year began
     * @param {Boolean}     [data.still]  True to be there at once
     * @param {Number}      data.tilt     The height from which one looks, as an angle
     * @param {Number}      data.turn     The angle that faces the front. The way there is the shorter one
     * @param {Number}      data.zoom
     */
    setView({chosen=null, date, still=false, tilt, turn, zoom}) {
        let me    = this,
            from  = me.goal?.turn ?? turn,
            index = chosen === null ? -1 : me.bugs.findIndex(bug => bug.id === chosen),
            view  = {
                date, tilt, zoom,
                focus: me.found || index >= 0 ? 1 : 0,
                hand : me.bugs[index]?.found ?? date,
                reach: me.whereIs({id: chosen})?.up ?? 1,
                turn : from + ((turn - from + Math.PI) % fullTurn + fullTurn) % fullTurn - Math.PI
            };

        me.goal    = {...view, chosen: index};
        me.shown ??= {...view};

        if (still) {
            me.set({shown: {...view}, speed: {}})
        }

        me.render()
    }

    /**
     * @param {Number[]} way
     * @returns {Number[]} Of length 1
     * @static
     */
    static toUnit(way) {
        let size = Math.hypot(...way);
        return way.map(value => value / size)
    }

    /**
     * @summary Reads the inks of the theme as numbers, and draws again. The months are written with them, too.
     */
    updateResources() {
        let me     = this,
            canvas = new OffscreenCanvas(1, 1),
            pen    = canvas.getContext('2d', {willReadFrequently: true});

        me.tones = Object.fromEntries(Object.entries(me.getColors()).map(([name, color]) => {
            pen.clearRect(0, 0, 1, 1);
            pen.fillStyle = color;
            pen.fillRect(0, 0, 1, 1);

            let parts = [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map(value => value / 255);

            return [name, name === 'ground' ? parts : parts.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)]
        }));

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
            ratio    = Math.min(2, size.devicePixelRatio || 1);

        me.canvasSize = {...size, devicePixelRatio: ratio};

        if (canvas) {
            canvas.height = Math.round(size.height * ratio);
            canvas.width  = Math.round(size.width * ratio);
            me.updateResources()
        }
    }

    /**
     * @summary Waits until the picture has come to rest.
     * @returns {Promise<Boolean>} False when the canvas went away before, or can't be drawn on
     */
    whenDrawn() {
        return new Promise(resolve => {
            this.waiting.push(resolve);
            this.render()
        })
    }

    /**
     * @param {Object} data
     * @param {Number} data.id
     * @returns {{turn: Number, up: Number}|null} Where on the wall the crack of a bug passes its day
     */
    whereIs({id}) {
        let index      = this.bugs.findIndex(bug => bug.id === id),
            [turn, up] = index < 0 ? [] : Cracks.crumple(this.cracks.lines[index].day);

        return index < 0 ? null : {turn, up}
    }

    /**
     * @summary Writes the day of the hand for the edge of the wheel, whenever it's another one: the day the page names, not the one the
     * picture is still on its way from.
     * @protected
     */
    writeDay() {
        let me             = this,
            {chosen, hand} = me.goal,
            day            = new Date(Date.UTC(me.year, 0, 1) + hand * 864e5).toLocaleString('en-GB', {day: 'numeric', month: 'long', timeZone: 'UTC'}),
            today          = chosen < 0 ? day : `Found ${day}`;

        if (me.today !== today) {
            me.today = today;

            me.writeText({height: 128, texture: me.scene.day, unit: 2, width: 832, write: pen => {
                pen.font = '600 74px "Source Sans 3", "Helvetica Neue", Arial, sans-serif';
                pen.fillText(today, 416, 68)
            }})
        }
    }

    /**
     * @summary Notes for each crack whether the searched word finds it.
     * @protected
     */
    writeFound() {
        let me            = this,
            {context: gl} = me,
            data          = new Uint8Array(128 * 128);

        if (gl && me.scene) {
            if (me.found) {
                let ids = new Set(me.found);
                me.bugs.forEach((bug, index) => data[index] = ids.has(bug.id) ? 255 : 0)
            }

            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, me.scene.found);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 128, 128, 0, gl.RED, gl.UNSIGNED_BYTE, data);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
        }
    }

    /**
     * @summary Writes the months around the edge of the wheel, each in the middle of its days.
     * @protected
     */
    writeMonths() {
        let {days, scene, year} = this,
            placeOf             = month => (Date.UTC(year, month, 1) - Date.UTC(year, 0, 1)) / 864e5 / days * 4096;

        this.writeText({height: 128, texture: scene.months, unit: 0, width: 4096, write: pen => {
            pen.font = '600 34px "Source Sans 3", "Helvetica Neue", Arial, sans-serif';

            if ('letterSpacing' in pen) {
                pen.letterSpacing = '7px'
            }

            for (let month = 0; month < 12; month++) {
                let name = new Date(Date.UTC(year, month, 1)).toLocaleString('en-US', {month: 'long', timeZone: 'UTC'}).toUpperCase();

                // One looks at the wheel from the side, so its letters are tall
                pen.save();
                pen.translate((placeOf(month) + placeOf(month + 1)) / 2, 66);
                pen.scale(1, 1.6);
                pen.fillText(name, 0, 0);
                pen.restore()
            }

            // The strip is closed around the wheel, so its first line has one half at either end
            for (let month = 0; month <= 12; month++) {
                pen.fillRect(placeOf(month) - 1, 38, 2, 56)
            }
        }})
    }

    /**
     * @summary Paints the sprig with which the potter signs, for the bottom of the bowl.
     * @protected
     */
    writeSign() {
        this.writeText({height: 256, texture: this.scene.sign, unit: 3, width: 256, write: pen => {
            pen.translate(128, 128);
            pen.lineCap     = 'round';
            pen.lineWidth   = 6;
            pen.strokeStyle = '#fff';

            pen.beginPath();
            pen.moveTo(-14, 92);
            pen.quadraticCurveTo(10, 20, 0, -44);
            pen.stroke();

            // Where each leaf lies, how far it leans, and its length
            [[0, -68, 0, 30], [-24, -28, -.9, 27], [25, -36, .9, 27], [-27, 14, -1, 29], [29, 6, 1, 29], [-28, 58, -1.1, 25], [24, 50, 1.1, 25]].forEach(([x, y, lean, size]) => {
                pen.beginPath();
                pen.ellipse(x, y, size * .36, size, lean, 0, fullTurn);
                pen.fill()
            })
        }})
    }

    /**
     * @summary Hands a piece of writing to the graphics card.
     * @param {Object}       data
     * @param {Number}       data.height
     * @param {WebGLTexture} data.texture
     * @param {Number}       data.unit
     * @param {Number}       data.width
     * @param {Function}     data.write   Gets the pen
     * @protected
     */
    writeText({height, texture, unit, width, write}) {
        let {context: gl} = this,
            canvas        = new OffscreenCanvas(width, height),
            pen           = canvas.getContext('2d');

        pen.fillStyle    = '#fff';
        pen.textAlign    = 'center';
        pen.textBaseline = 'middle';
        write(pen);

        gl.activeTexture(gl[`TEXTURE${unit}`]);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, unit ? gl.CLAMP_TO_EDGE : gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    }
}

export default Neo.setupClass(BowlRenderer);
