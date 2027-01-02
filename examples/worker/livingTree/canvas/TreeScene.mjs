import MultiWindowGraphScene             from '../../../../src/canvas/MultiWindowGraphScene.mjs';
import TreeLayout                        from './TreeLayout.mjs';
import {finish, growing, shrink, spread} from './shaders.mjs';

/**
 * @summary The living tree as the canvas worker draws it: one scene on the desktop, behind all windows of the example.
 *
 * It takes the history itself, and {@link Neo.examples.worker.livingTree.canvas.TreeLayout} turns it into a scene. Every point knows
 * when it was born and when it was done, so `time` is all that changes while the tree grows, and nothing is uploaded again.
 *
 * What shines adds up in a picture that can hold more light than a screen can show. From there come the glow and the colours, and the
 * names are written on the finished picture, so no light washes them out.
 *
 * `frame` is the place of the desktop in which the whole tree stands. The windows may lie anywhere: a window that moves shows another
 * part of the picture, and the tree stays where it is.
 * @class Neo.examples.worker.livingTree.canvas.TreeScene
 * @extends Neo.canvas.MultiWindowGraphScene
 */
class TreeScene extends MultiWindowGraphScene {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.canvas.TreeScene'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.canvas.TreeScene',
        /**
         * @member {Object} focusStyle={dim: .3, duration: 400}
         */
        focusStyle: {dim: .3, duration: 400},
        /**
         * @member {Number} fov=.62
         */
        fov: .62,
        /**
         * Where on the desktop the tree stands, in the same CSS pixels as the windows. Null is the whole picture.
         * @member {{height: Number, width: Number, x: Number, y: Number}|null} frame_=null
         * @reactive
         */
        frame_: null,
        /**
         * @member {Object} labelStyle
         */
        labelStyle: {family: 'system-ui, sans-serif', gap: 2, lift: 4, max: 24, outline: 1.5, size: 13, weight: 500},
        /**
         * How the sum of the lights becomes a picture, by night and by day. `weights` are the strengths of the inks: a strand of light is
         * seen in the dark, but on paper it needs a pen.
         * @member {Object} looks
         */
        looks: {
            dark : {exposure: .3,  flare: 5, glow: .02,  spread: .92, weights: {file: 1.7, name: 1, open: 1, pull: 1, ticket: 1, wood: 1}},
            light: {exposure: .22, flare: 2, glow: .003, spread: .85, weights: {file: 3, name: 1, open: 1.4, pull: 1.5, ticket: 1.5, wood: 6}}
        },
        /**
         * @member {Object} sceneStyle
         */
        sceneStyle: {beadAlpha: 0, beadSize: 0, beadsPerLeg: 0, edgeAlpha: .21, nodeAlpha: .95, pathAlpha: 0},
        /**
         * The tree starts as a seed, its rows grow between `0` and `1`: a number, unlike a generic graph scene's
         * `null` that shows every node.
         * @member {Number|null} time=0
         */
        time: 0,
        /**
         * @member {Object} zoom={max: 1.6, min: .12, speed: .0015}
         */
        zoom: {max: 1.6, min: .12, speed: .0015}
    }

    /**
     * @member {Object} camera
     */
    camera = {dist: 3, pitch: .07, target: [0, 0, 0], touched: false, yaw: 2.2}
    /**
     * The pictures between the lights and the screen, and the programs that lead from one to the next.
     * @member {Object|null} film=null
     * @protected
     */
    film = null
    /**
     * The way of the tree to another place on the desktop: where it comes from, and when it set out.
     * @member {{duration: Number, from: Object, start: Number|null}|null} glide=null
     * @protected
     */
    glide = null
    /**
     * The places of the rows at a time, for the next one who asks.
     * @member {{positions: Float32Array, time: Number}|null} grown=null
     * @protected
     */
    grown = null
    /**
     * @member {Neo.examples.worker.livingTree.canvas.TreeLayout} layout
     */
    layout = Neo.create(TreeLayout)
    /**
     * When the time moved last.
     * @member {Number} movedAt=-Infinity
     * @protected
     */
    movedAt = -Infinity
    /**
     * Where the tree stands right now.
     * @member {Object|null} place=null
     * @protected
     */
    place = null
    /**
     * The colours of the palette as the shaders count with them.
     * @member {Object|null} tones=null
     * @protected
     */
    tones = null

    /**
     * @summary The tree turns around its trunk, not around the middle of its boughs.
     * @param {Float32Array} positions
     * @returns {{center: Number[], radius: Number}}
     * @static
     */
    static boundingSphere(positions) {
        let {center, radius} = super.boundingSphere(positions);

        return {center: [0, center[1], 0], radius}
    }

    /**
     * @summary A tree is wide, but it isn't a ball: where there's more width than it needs, its height decides.
     * @param {Object} options
     * @param {Number} options.aspect
     * @param {Number} options.fill
     * @param {Number} options.fov
     * @param {Number} options.radius
     * @returns {Number}
     * @static
     */
    static fitDistance({aspect, fill, fov, radius}) {
        return radius * Math.max(.58, .86 / aspect) / (Math.tan(fov / 2) * fill)
    }

    /**
     * @summary A CSS colour as the computed style has it, in linear light.
     * @param {String} color
     * @returns {Number[]}
     * @static
     */
    static linear(color) {
        let parts = color.match(/[\d.]+/g).slice(0, 3).map(Number);

        return parts.map(part => (color.startsWith('rgb') ? part / 255 : part) ** 2.2)
    }

    /**
     * Triggered after the frame config got changed
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetFrame(value, oldValue) {
        let me = this;

        if (oldValue !== undefined) {
            if (!me.glide) {
                me.place = value
            }

            me.fit();
            me.requestFrame()
        }
    }

    /**
     * @member {Object} look
     * @protected
     */
    get look() {
        let {looks, theme} = this;

        return looks[theme] ?? looks.dark
    }

    /**
     * @member {Object} picture The size of the frame, and where the corner of the picture lies in it
     * @protected
     */
    get picture() {
        let {canvasSize, place, windows} = this,
            ratio                        = canvasSize?.devicePixelRatio || 1,
            height, width, x, y;

        if (!place || !windows) {
            return super.picture
        }

        ({height, width} = place);
        x = windows.world.x - place.x;
        y = windows.world.y - place.y;

        return {css: {height, width, x, y}, height: height * ratio, width: width * ratio, x: x * ratio, y: y * ratio}
    }

    /**
     * Triggered before the focus config gets changed: a light comes with everything of its day, and with the strand that leads from there
     * down to the roots.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @returns {Object|null}
     * @protected
     */
    beforeSetFocus(value, oldValue) {
        let {scene} = this,
            row     = value?.nodes?.[0],
            nodes, strand;

        if (row < scene?.rows) {
            nodes  = [row];
            strand = scene.strands.of[row];

            scene.strands.of.forEach((other, index) => {
                other === strand && index !== row && nodes.push(index)
            });

            for (let joint = scene.strands.starts[strand]; joint < scene.strands.starts[strand + 1]; joint++) {
                nodes.push(joint)
            }

            value = {depth: 0, nodes}
        }

        return super.beforeSetFocus(value, oldValue)
    }

    /**
     * @summary Lets go of the film, too.
     * @param {Object} [data]
     */
    clearGraph(data) {
        this.matchesGraph(data) && this.dropFilm();
        super.clearGraph(data)
    }

    /**
     * @param {Object}   [shaders=growing]
     * @param {String[]} [uniforms]
     * @returns {Object}
     * @protected
     */
    compile(shaders=growing, uniforms=['uAlpha', 'uChosen', 'uDim', 'uDist', 'uFlare', 'uFloor', 'uFocus', 'uFork', 'uInks', 'uLift', 'uMvp', 'uNow', 'uRound', 'uScale', 'uWake']) {
        return super.compile(shaders, uniforms)
    }

    /**
     * @summary Makes an empty picture that can hold more light than a screen.
     * @param {Number} width
     * @param {Number} height
     * @returns {{buffer: WebGLFramebuffer, height: Number, texture: WebGLTexture, width: Number}}
     * @protected
     */
    createLayer(width, height) {
        let {film, gl} = this,
            buffer     = gl.createFramebuffer(),
            texture    = gl.createTexture();

        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, film.format, width, height);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);

        return {buffer, height, texture, width}
    }

    /**
     * @summary Lets go of the layout, too.
     * @param {...*} args
     */
    destroy(...args) {
        this.layout.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Turns the sum of the lights into the picture on the canvas: its glow is the same picture, made smaller seven times and
     * added up again.
     * @protected
     */
    develop() {
        let me                                      = this,
            {film, gl, look, picture, theme, tones} = me,
            {base, chain, samples}                  = film,
            {height, width}                         = base,
            i                                       = 0;

        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, samples);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, base.buffer);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);

        gl.bindVertexArray(film.corners);
        gl.disable(gl.BLEND);

        for (; i < chain.length; i++) {
            me.pass(film.shrink, {source: chain[i - 1] ?? base, target: chain[i], texel: 1})
        }

        gl.enable(gl.BLEND);

        for (i = chain.length - 1; i > 0; i--) {
            me.pass(film.spread, {gain: look.spread, source: chain[i], target: chain[i - 1], texel: .5})
        }

        gl.disable(gl.BLEND);
        gl.useProgram(film.finish.id);
        gl.uniform1i(film.finish.uGlow, 1);
        gl.uniform1f(film.finish.uExposure, look.exposure);
        gl.uniform1f(film.finish.uGlowing, look.glow);
        gl.uniform1f(film.finish.uIsDay, theme === 'light' ? 1 : 0);
        gl.uniform3fv(film.finish.uGround, tones.ground);
        gl.uniform3fv(film.finish.uHaze, tones.haze);
        gl.uniform4f(film.finish.uFrame, picture.width / 2 - picture.x, height - (picture.height / 2 - picture.y), 1 / picture.height, 1 / picture.height);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, chain[0].texture);
        gl.activeTexture(gl.TEXTURE0);
        me.pass(film.finish, {source: base, target: {buffer: null, height, width}});

        gl.bindVertexArray(null);
        gl.enable(gl.BLEND)
    }

    /**
     * @summary Finishes the picture, and writes the names on it.
     * @protected
     */
    drawLabels() {
        let me = this;

        me.surfaces && me.drawStrand();
        me.develop();
        super.drawLabels()
    }

    /**
     * @summary Strings pearls of light along the strand of the chosen light: a line alone would be as thin as a hair.
     * @protected
     */
    drawStrand() {
        let me                             = this,
            {gl, program, scene, surfaces} = me,
            row                            = me.focus?.nodes[0],
            {of, starts}                   = scene.strands;

        if (row < scene.rows) {
            gl.bindVertexArray(surfaces.nodes.vao);
            gl.uniform1f(program.uFloor, 1.9 * me.pointScale());
            gl.drawArrays(gl.POINTS, starts[of[row]], starts[of[row] + 1] - starts[of[row]]);
            gl.bindVertexArray(null)
        }
    }

    /**
     * @summary Lets go of everything the film is made of.
     * @protected
     */
    dropFilm() {
        let me         = this,
            {film, gl} = me;

        if (film && gl && !me.contextLost) {
            me.dropLayers();
            gl.deleteVertexArray(film.corners);
            [film.finish, film.shrink, film.spread].forEach(({id}) => gl.deleteProgram(id))
        }

        me.film = null
    }

    /**
     * @summary Lets go of the pictures the film is as large as.
     * @protected
     */
    dropLayers() {
        let {film, gl} = this;

        [film.base, ...film.chain ?? []].forEach(layer => {
            if (layer) {
                gl.deleteFramebuffer(layer.buffer);
                gl.deleteTexture(layer.texture)
            }
        });

        gl.deleteFramebuffer(film.samples ?? null);
        gl.deleteRenderbuffer(film.store ?? null)
    }

    /**
     * @summary Writes each name at the end of its bough, as far as that has come. A name belongs to the whole picture, not to the frame.
     * @returns {{names: Object[], own: Object[], share: Number}}
     * @protected
     */
    frameLabels() {
        let me                                                           = this,
            {canvasSize, constructor, labelStyle, scene, surfaces, time} = me,
            {height, width}                                              = me.gl.canvas,
            {boxes, origins}                                             = surfaces.labels,
            {nodes, texts}                                               = scene.labels,
            ratio                                                        = canvasSize.devicePixelRatio || 1,
            M                                                            = me.matrix(),
            anchors                                                      = scene.ways.map(({birth, points}, label) => {
                let share = Math.max(0, (time - birth) / (1 - birth));

                return time > birth && origins[label] ? constructor.project(M, ...TreeLayout.pointAt({points}, {along: share}), width, height) : null
            }),
            centres                                                      = constructor.labelCentres({anchors, boxes, lift: labelStyle.lift * ratio}),
            placed                                                       = constructor.placeLabels({anchors: centres, boxes, gap: labelStyle.gap * ratio, height, max: labelStyle.max, width});

        return {
            names: [],
            own  : placed.map(label => ({box: boxes[label], centre: centres[label], label, node: nodes[label], point: anchors[label], text: texts[label]})),
            share: 0
        }
    }

    /**
     * @summary Only the lights born by the current `time` are drawn and pickable, at their grown positions.
     * Root file lights stay out, matching {@link #pick}, and born bough labels are exposed in `labels` at
     * their current tip positions.
     * @returns {{count: Number, kind: String, labels: Map<Number, Number[]>, positions: Float32Array, total: Number}|null}
     * @protected
     */
    getDrawnPoints() {
        let me            = this,
            {scene, time} = me;

        if (!scene) return null;

        let born   = Math.round(time * scene.rows),
            labels = new Map();

        scene.ways?.forEach(({birth, points}, i) => {
            if (time > birth) {
                labels.set(scene.labels.nodes[i], TreeLayout.pointAt({points}, {along: (time - birth) / (1 - birth)}))
            }
        });

        return {
            count    : born,
            kind     : 'nodes',
            labels,
            positions: born ? me.growPositions(born) : new Float32Array(0),
            total    : scene.rows
        }
    }

    /**
     * @summary Reports the scene stats alongside the exact count of repository rows uploaded to the tree.
     * @returns {Object}
     */
    getStats() {
        return {
            ...super.getStats(),
            rows: this.scene?.rows ?? 0
        }
    }

    /**
     * @summary Where the born rows are drawn right now. While the trunk is young it's thin, and its lights are closer to the middle: this
     * is what `grown()` of the shader does, and the two have to agree, or a click finds another light than the one under it.
     * @param {Number} born
     * @returns {Float32Array}
     * @protected
     */
    growPositions(born) {
        let me                    = this,
            {scene, time}         = me,
            {forkTime, positions} = scene,
            safeFork              = Math.max(1e-4, forkTime),
            step                  = (low, high, value) => {
                let share = Math.min(1, Math.max(0, (value - low) / (high - low)));

                return share * share * (3 - 2 * share)
            },
            old                   = step(.9 * safeFork, 1.2 * safeFork, time),
            thick                 = .24 + .76 * step(0, .95, time ** .8),
            tip                   = .6 * Math.min(time / safeFork, 1),
            axisX, axisZ, far, girth, x, y, z;

        if (me.grown?.time !== time) {
            me.grown = {positions: positions.slice(0, born * 3), time};

            for (let i = 0; i < born * 3; i += 3) {
                y     = positions[i + 1];
                axisX = .03 * Math.sin(2.1 * y);
                axisZ = .03 * Math.cos(1.7 * y) - .03;
                x     = positions[i]     - axisX;
                z     = positions[i + 2] - axisZ;
                far   = step(.06, .42, Math.hypot(x, z));
                girth = thick * (1 - .8 * step(tip - .24, tip + .01, y) * (1 - old));
                girth = girth + (1 - girth) * far;

                me.grown.positions[i]     = axisX + x * girth;
                me.grown.positions[i + 2] = axisZ + z * girth
            }
        }

        return me.grown.positions
    }

    /**
     * @summary Lights add up, so their order doesn't count.
     * @protected
     */
    initGl() {
        let me   = this,
            {gl} = me,
            canHold;

        super.initGl();

        canHold = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
        gl.getExtension('OES_texture_float_linear');
        gl.blendFunc(gl.ONE, gl.ONE);

        me.film = {
            corners: gl.createVertexArray(),
            finish : me.compile(finish, ['uExposure', 'uFrame', 'uGlow', 'uGlowing', 'uGround', 'uHaze', 'uIsDay', 'uMap']),
            format : canHold ? gl.RGBA16F : gl.RGBA8,
            shrink : me.compile(shrink, ['uMap', 'uTexel']),
            spread : me.compile(spread, ['uGain', 'uMap', 'uTexel'])
        };

        me.sizeFilm()
    }

    /**
     * @summary The camera sees the frame, and the picture is the part of the desktop around it.
     * @param {Boolean} [crop=true] False is the frame itself
     * @returns {Float32Array}
     * @protected
     */
    matrix(crop=true) {
        let me              = this,
            {picture}       = me,
            {height, width} = me.gl?.canvas ?? picture,
            M               = super.matrix(false);

        return crop ? me.constructor.viewMatrix(M, {full: picture, part: {height, width, x: picture.x, y: picture.y}}) : M
    }

    /**
     * @summary Takes the history, grows it into a tree, and keeps what the base doesn't know: how many of the nodes are rows, the strands,
     * and the ways of the names.
     * @param {Object|null} history
     * @returns {Object|null}
     */
    normalizeScene(history) {
        if (!history?.days?.length) {
            return null
        }

        let {forkTime, lights, strands, ...scene} = this.layout.grow(history);

        this.grown = null;

        return {...super.normalizeScene(scene), forkTime, lights, rows: history.days.length, strands, ways: scene.labels.ways}
    }

    /**
     * @summary A lost context took the film along. The next one makes a new one.
     * @param {Event} event
     * @protected
     */
    onContextLost(event) {
        super.onContextLost(event);
        this.film = null
    }

    /**
     * @summary Draws one picture from another one.
     * @param {Object} program
     * @param {Object} data
     * @param {Number} [data.gain]
     * @param {Object} data.source
     * @param {Object} data.target
     * @param {Number} [data.texel] How far apart the samples are, in pixels of the source
     * @protected
     */
    pass(program, {gain, source, target, texel}) {
        let {gl} = this;

        gl.useProgram(program.id);
        gl.uniform1i(program.uMap, 0);
        gain  && gl.uniform1f(program.uGain, gain);
        texel && gl.uniform2f(program.uTexel, texel / source.width, texel / source.height);
        gl.bindTexture(gl.TEXTURE_2D, source.texture);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.buffer);
        gl.viewport(0, 0, target.width, target.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    /**
     * @summary The frame decides how large a light is, however far the picture reaches.
     * @returns {Number}
     * @protected
     */
    pointScale() {
        let {height, width} = this.picture;

        return Math.min(height, width * 1.4) / 400
    }

    /**
     * @summary One frame. Everything that shines goes to the film first.
     */
    render() {
        let me                                = this,
            {film, gl, program, scene, tones} = me,
            wake                              = 1 - Math.min(1, Math.max(0, (performance.now() - me.movedAt - 60) / 700));

        if (me.canRender && !tones) {
            // Without its colours there's nothing to show. They are on their way
            me.animationId = null;
            return
        }

        if (me.canRender) {
            me.glide && me.stepGlide();
            gl.useProgram(program.id);
            gl.uniform1i(program.uChosen, me.focus?.nodes?.[0] ?? -1);
            gl.uniform3fv(program.uInks, tones.inks);
            gl.uniform1f(program.uFlare, me.look.flare);
            gl.uniform1f(program.uFork, Math.max(1e-4, scene?.forkTime ?? 1));
            gl.uniform1f(program.uLift, me.focused?.length ? me.focusShare : me.focusPlan ? 1 - me.focusShare : 0);
            gl.uniform1f(program.uNow, me.time);
            gl.uniform1f(program.uWake, wake * wake);
            gl.bindFramebuffer(gl.FRAMEBUFFER, film.samples);
            gl.viewport(0, 0, film.base.width, film.base.height)
        }

        super.render();

        // What was born last settles, and a tree on its way goes on
        (me.glide || wake > 0) && me.requestFrame()
    }

    /**
     * @param {Number} time
     */
    setTime(time) {
        if (time !== this.time) {
            this.movedAt = performance.now();
            super.setTime(time)
        }
    }

    /**
     * @summary Says where the windows lie, and where the tree stands.
     * @param {Object} data
     * @param {Object} [data.frame]
     * @param {Number} [data.glide=0] The milliseconds in which the tree goes to another place. Without them it's there at once
     */
    setWindows({frame, glide=0, ...data}) {
        let me = this;

        if (glide && me.place) {
            me.glide = {duration: glide, from: {...me.place}, start: null}
        }

        super.setWindows(data);
        me.frame = frame ?? null
    }

    /**
     * @summary Makes the film as large as the canvas.
     * @protected
     */
    sizeFilm() {
        let me              = this,
            {film, gl}      = me,
            {height, width} = gl.canvas,
            // Where pixels are small, two samples are enough, and the film takes half the memory
            samples         = Math.min(me.canvasSize?.devicePixelRatio >= 2 ? 2 : 4, gl.getParameter(gl.MAX_SAMPLES));

        me.dropLayers();

        film.base    = me.createLayer(width, height);
        film.chain   = Array.from({length: 7}, (layer, i) => me.createLayer(Math.max(2, width >> i + 1), Math.max(2, height >> i + 1)));
        film.samples = gl.createFramebuffer();
        film.store   = gl.createRenderbuffer();

        gl.bindRenderbuffer(gl.RENDERBUFFER, film.store);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, film.format, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, film.samples);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, film.store);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    }

    /**
     * @summary Takes the tree a little further on its way.
     * @protected
     */
    stepGlide() {
        let me             = this,
            {frame, glide} = me,
            share;

        glide.start ??= performance.now();
        share         = Math.min(1, (performance.now() - glide.start) / glide.duration);

        if (share < 1) {
            share    = share * share * (3 - 2 * share);
            me.place = Object.fromEntries(Object.entries(frame).map(([key, value]) => [key, glide.from[key] + (value - glide.from[key]) * share]))
        } else {
            me.set({glide: null, place: frame})
        }

        me.fit()
    }

    /**
     * @summary A theme changed, or its colours arrived. By day an ink is known by what it swallows.
     * @protected
     */
    updateResources() {
        let me        = this,
            colors    = me.getColors(),
            {linear}  = me.constructor,
            isDay     = me.theme === 'light',
            {weights} = me.look,
            inkOf     = name => linear(colors[name]).map(part => (isDay ? -Math.log(Math.max(part, .004)) : part) * weights[name]);

        me.tones = colors?.ground ? {
            ground: linear(colors.ground),
            haze  : linear(colors.haze),
            inks  : Float32Array.from(['wood', 'ticket', 'pull', 'file', 'open', 'name'].flatMap(inkOf))
        } : null;

        me.writeNames();
        me.requestFrame()
    }

    /**
     * @param {Object} size
     */
    updateSize(size) {
        let me = this;

        super.updateSize(size);

        if (me.film && !me.contextLost && (me.film.base.height !== me.gl.canvas.height || me.film.base.width !== me.gl.canvas.width)) {
            me.sizeFilm()
        }
    }

    /**
     * @summary The joints of the strands follow the lights. They are no points of their own.
     * @protected
     */
    upload() {
        let me = this;

        super.upload();
        me.writeNames();

        if (me.surfaces) {
            me.surfaces.nodes.count = me.scene.lights
        }
    }

    /**
     * @summary Gives the names the colour of the words on the page.
     * @protected
     */
    writeNames() {
        let me             = this,
            {ground, name} = me.getColors() ?? {},
            {scene}        = me;

        if (name && scene && scene.labels.color !== name) {
            Object.assign(scene.labels, {color: name, outline: ground});
            me.uploadLabels()
        }
    }
}

export default Neo.setupClass(TreeScene);
