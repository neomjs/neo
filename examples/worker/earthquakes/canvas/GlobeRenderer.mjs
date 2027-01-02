import GraphScene from '../../../../src/canvas/GraphScene.mjs';

const
    glowShaders = {
        vertex: `#version 300 es
layout(location = 0) in vec3  aPos;
layout(location = 1) in float aSize;
layout(location = 2) in float aAlpha;
uniform mat4  uMvp;
uniform float uScale;
out float vAlpha;
void main() {
    gl_Position  = uMvp * vec4(aPos, 1.0);
    gl_PointSize = aSize * uScale * 3.2;
    vAlpha       = aAlpha;
}`,
        fragment: `#version 300 es
precision mediump float;
in float vAlpha;
uniform vec3 uColor;
out vec4 outColor;
void main() {
    vec2  d  = gl_PointCoord - 0.5;
    float r2 = dot(d, d);
    if (r2 > 0.25) discard;
    float ring = smoothstep(0.25, 0.16, r2) * (1.0 - smoothstep(0.10, 0.16, r2));
    float alpha = vAlpha * max(ring, 0.25 * (1.0 - smoothstep(0.04, 0.16, r2)));
    outColor = vec4(uColor * alpha, alpha);
}`
    },
    glowMs = 1600;

/**
 * @summary The earthquake example's renderer: `Neo.canvas.GraphScene` drawing the globe — every quake as a point
 * inside it and the coastlines as paths — plus a ring that glows once around a quake that just arrived.
 *
 * The coastlines and the quakes are one scene, so the coast paths, the nodes, picking and the shown moment all
 * move with the same camera and time. The glow is the only extra program; it draws only while a ring fades.
 * At rest nothing is drawn.
 *
 * @class Neo.examples.worker.earthquakes.canvas.GlobeRenderer
 * @extends Neo.canvas.GraphScene
 * @singleton
 */
class GlobeRenderer extends GraphScene {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.canvas.GlobeRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.canvas.GlobeRenderer',
        /**
         * The globe fills most of the canvas.
         * @member {Number} fill=0.8
         */
        fill: 0.8,
        /**
         * @member {Object} nearStyle={candidates: 0, fade: 1.25, floor: 0, width: 240}
         */
        nearStyle: {candidates: 0, fade: 1.25, floor: 0, width: 240},
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'flyTo',
                'frameScene',
                'getStats',
                'initGraph',
                'markNew',
                'pause',
                'pick',
                'resume',
                'setFocus',
                'setScene',
                'setTheme',
                'setTime',
                'setView',
                'toBlob',
                'updateMouseState',
                'updateSize',
                'whenDrawn'
            ]
        },
        /**
         * @member {Object} sceneStyle={beadAlpha: 0, beadSize: 0, beadsPerLeg: 0, edgeAlpha: 0, nodeAlpha: 0.95, pathAlpha: 0.85}
         */
        sceneStyle: {beadAlpha: 0, beadSize: 0, beadsPerLeg: 0, edgeAlpha: 0, nodeAlpha: 0.95, pathAlpha: 0.85},
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * The nodes that just arrived, with the moment each ring began, newest last. Empty at rest.
     * @member {{node: Number, since: Number}[]} glows=[]
     */
    glows = []
    /**
     * The glow program, its vertex array and its buffer, built with the first context and rebuilt after a loss.
     * @member {Object|null} glowProgram=null
     * @protected
     */
    glowProgram = null

    /**
     * @summary Drops the fading rings with the graph.
     * @param {Object} [data] Optional canvas and window guard
     */
    clearGraph(data) {
        let me = this;

        me.glows = [];
        me.glowProgram = null;
        super.clearGraph(data)
    }
    /**
     * @summary Draws a ring around every quake that just arrived, fading over {@link #glowMs}. Drops the rings
     * that have faded, and owes the next frame unless none is left.
     * @protected
     */
    drawGlows() {
        let me = this, {gl, program, scene} = me, now = performance.now();

        me.glows = me.glows.filter(glow => now - glow.since < glowMs && glow.node < (scene?.count ?? 0));

        if (!me.glows.length || !program || !scene) {
            return
        }

        let points = new Float32Array(me.glows.length * 5);

        me.glows.forEach(({node, since}, index) => {
            let age = (now - since) / glowMs;

            points.set([
                scene.positions[node * 3], scene.positions[node * 3 + 1], scene.positions[node * 3 + 2],
                scene.sizes[node],
                Math.max(0, 1 - age)
            ], index * 5)
        });

        me.glowProgram ??= me.initGlowProgram();

        if (!me.glowProgram) {
            return
        }

        gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
        gl.bindVertexArray(me.glowProgram.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, me.glowProgram.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, points, gl.DYNAMIC_DRAW);
        gl.useProgram(me.glowProgram.id);
        gl.uniformMatrix4fv(me.glowProgram.uMvp, false, me.matrix());
        gl.uniform1f(me.glowProgram.uScale, me.pointScale());
        gl.uniform3f(me.glowProgram.uColor, 1, 0.92, 0.72);
        gl.drawArrays(gl.POINTS, 0, me.glows.length);
        gl.bindVertexArray(null);

        me.requestFrame()
    }
    /**
     * @summary The renderer's stats plus how many rings fade.
     * @returns {Object}
     */
    getStats() {
        return {...super.getStats(), glows: this.glows.length}
    }
    /**
     * @summary Builds the glow program and its vertex array.
     * @returns {Object}
     * @protected
     */
    initGlowProgram() {
        let me      = this, {gl} = me,
            program = me.compile(glowShaders, ['uColor', 'uMvp', 'uScale']),
            vao     = gl.createVertexArray(),
            buffer  = gl.createBuffer();

        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 12);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);
        gl.bindVertexArray(null);

        me.glowProgram = {...program, buffer, vao};
        return me.glowProgram
    }
    /**
     * @summary Marks the nodes of quakes that just arrived, each glowing once.
     * @param {Object} data
     * @param {Number[]} data.nodes Node indices in the current scene
     * @param {String} [data.windowId] Routing only
     */
    markNew({nodes = []}) {
        let me  = this,
            now = performance.now();

        nodes.forEach(node => me.glows.push({node, since: now}));
        me.requestFrame()
    }
    /**
     * @summary Drops the glow program when the context is lost, so it builds again on restore.
     * @param {Event} event
     * @protected
     */
    onContextLost(event) {
        this.glowProgram = null;
        super.onContextLost(event)
    }
    /**
     * @summary Draws the scene, then the fading rings, and owes a frame while any ring fades.
     */
    render() {
        let me = this;

        super.render();

        if (me.canRender && me.gl) {
            me.drawGlows()
        }
    }
}

export default Neo.setupClass(GlobeRenderer);
