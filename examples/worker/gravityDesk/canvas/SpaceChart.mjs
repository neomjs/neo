import Base          from '../../../../src/core/Base.mjs';
import PhysicsEngine from './PhysicsEngine.mjs';

/**
 * @summary The 2D fallback for hosts without WebGL2. It draws the same scene description as
 * `Spacetime`: geometry and palette arrive with the scene, so the two renderers cannot drift apart.
 * @class Neo.examples.worker.gravityDesk.canvas.SpaceChart
 * @extends Neo.core.Base
 */
class SpaceChart extends Base {
    /** @member {Number} particleStride=10 The 2D fallback draws every tenth tracer. */
    static particleStride = 10

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.SpaceChart'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.SpaceChart',
        /** @member {OffscreenCanvasRenderingContext2D|null} context=null */
        context: null,
        /** @member {Class} engineClass The simulation class that sizes and traces orbits. */
        engineClass: PhysicsEngine
    }

    /** @member {Float32Array} path Scratch space for one orbit trace. */
    path = null

    /**
     * @summary Allocate one reusable path for the engine's longest possible trace.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.path = new Float32Array(this.engineClass.trailCapacity * 3)
    }

    /**
     * @summary The drawn radius of a body: a black hole's horizon, otherwise the shared base plus a mass term.
     * @param {Object} body
     * @param {Object} geometry The scene's shared geometry
     * @returns {Number}
     */
    bodyRadius({mass, type}, geometry) {
        if (type === 'blackHole') {
            return this.engineClass.horizonRadius(mass)
        }

        return (type === 'planet' ? geometry.planetBase : geometry.starBase) + mass ** geometry.radiusExponent
    }

    /**
     * @summary Draws one frame of the scene, including when simulation time is stopped.
     * @param {Object} scene The scene description `SpaceSurface#draw` builds for either renderer
     */
    draw(scene) {
        let me              = this,
            {context}       = me,
            {height, width} = context.canvas,
            {camera, pixel} = scene,
            {x: cx, y: cy}  = camera || {x: 0, y: 0},
            scale           = 1 / pixel;

        context.setTransform(scale, 0, 0, scale, width / 2, height / 2);
        context.globalAlpha = 1;
        context.fillStyle   = scene.colors.sky;
        context.fillRect(-width / scale / 2, -height / scale / 2, width / scale, height / scale);
        context.translate(-cx, -cy);

        me.drawBackdrop(scene);
        scene.grid && me.drawGrid(scene, Math.hypot(width, height) / scale + Math.hypot(cx, cy) * 2);
        me.drawParticles(scene);
        me.drawBodies(scene);
        scene.aim && me.drawAim(scene)
    }

    /**
     * @summary The launcher's aim: the press point, the velocity line and its arrow head.
     * @param {Object} scene
     * @protected
     */
    drawAim({aim, colors, pixel}) {
        let {context}      = this,
            {x, y, vx, vy} = aim,
            angle          = Math.atan2(vy, vx);

        context.strokeStyle = colors.aim;
        context.beginPath();
        context.arc(x, y, 8 * pixel, 0, 2 * Math.PI);
        context.moveTo(x, y);
        context.lineTo(x + vx, y + vy);

        for (let offset of [-.45, .45]) {
            context.moveTo(x + vx, y + vy);
            context.lineTo(x + vx - 14 * Math.cos(angle + offset) * pixel, y + vy - 14 * Math.sin(angle + offset) * pixel)
        }

        context.stroke()
    }

    /**
     * @summary Background stars anchored to the desktop grid, including negative origins.
     * @param {Object} scene
     * @protected
     */
    drawBackdrop({camera, colors, pixel}) {
        let {context}       = this,
            {height, width} = context.canvas,
            {x: cx, y: cy}  = camera || {x: 0, y: 0},
            left            = cx - width * pixel / 2,
            top             = cy - height * pixel / 2;

        context.fillStyle = colors.stars;

        for (let x = Math.floor(left / 32) * 32; x < cx * 2 - left; x += 32) {
            for (let y = Math.floor(top / 32) * 32; y < cy * 2 - top; y += 32) {
                let seed = Math.imul(x, 73856093) ^ Math.imul(y, 19349663);

                context.globalAlpha = .2 + (seed >>> 25) / 200;
                context.fillRect(x + (seed >>> 8 & 31), y + (seed >>> 15 & 31), 1.5, 1.5)
            }
        }
    }

    /**
     * @summary Each body with its orbit trace, surface, lensing ring and selection marker.
     * @param {Object} scene
     * @protected
     */
    drawBodies({bodies, colors, geometry, lens, pixel, selectedId}) {
        let {context, engineClass, path} = this;

        context.lineJoin = 'round';

        for (let body of bodies) {
            let {id, mass, type, x, y} = body,
                count                  = engineClass.traceOrbit(body, path),
                planet                 = type === 'planet',
                hole                   = type === 'blackHole',
                color                  = planet ? colors.cyan : colors.gold,
                radius                 = this.bodyRadius(body, geometry);

            context.beginPath();
            context.globalAlpha = .7;
            context.strokeStyle = planet ? colors.planetTrail : colors.starTrail;
            context.lineWidth   = 1.5 * pixel;

            for (let i = 0; i < count * 3; i += 3) {
                context.lineTo(path[i], path[i + 1])
            }

            context.stroke();
            context.globalAlpha = 1;
            context.shadowColor = color;
            context.shadowBlur  = planet ? 7 : 16;
            context.strokeStyle = color;

            if (hole) {
                context.fillStyle = colors.horizon;
                context.beginPath();
                context.ellipse(x, y, radius * 2.5, radius * .45, -.24, 0, 2 * Math.PI);
                context.stroke()
            } else {
                let surface = context.createRadialGradient(x - radius * .38, y - radius * .38, 0, x, y, radius);

                surface.addColorStop(0, planet ? colors.planetLit : colors.starCore);
                surface.addColorStop(.45, color);
                surface.addColorStop(1, planet ? colors.planetShade : colors.starEdge);
                context.fillStyle = surface
            }

            context.beginPath();
            context.arc(x, y, radius, 0, 2 * Math.PI);
            context.fill();
            context.stroke();

            if (hole && lens) {
                context.strokeStyle = colors.lens;
                context.beginPath();
                context.arc(x, y, Math.sqrt(lens * mass), 0, 2 * Math.PI);
                context.stroke()
            }

            context.shadowBlur = 0;

            if (id === selectedId) {
                context.strokeStyle = colors.focus;
                context.beginPath();
                context.arc(x, y, (hole ? radius : geometry.markerBase + mass ** geometry.radiusExponent) + 8 * pixel, 0, 2 * Math.PI);
                context.stroke()
            }
        }
    }

    /**
     * @summary The tilted spacetime sheet, flat in the fallback: same spacing, tilt and squash as the WebGL grid.
     * @param {Object} scene
     * @param {Number} span Half the world-space extent the grid must cover
     * @protected
     */
    drawGrid({colors, geometry, pixel}, span) {
        let {gridSpacing, gridSquash, gridTilt} = geometry,
            {context}                           = this;

        context.save();
        context.scale(1, 1 / gridSquash);
        context.rotate(-gridTilt);
        context.beginPath();
        context.globalAlpha = .14;
        context.strokeStyle = colors.cyan;
        context.lineWidth   = pixel;

        for (let i = -Math.floor(span / gridSpacing) * gridSpacing; i <= span; i += gridSpacing) {
            context.moveTo(-span, i);
            context.lineTo(span, i);
            context.moveTo(i, -span);
            context.lineTo(i, span)
        }

        context.stroke();
        context.restore()
    }

    /**
     * @summary Decimated tracer disks. WebGL draws the entire buffer.
     * @param {Object} scene
     * @protected
     */
    drawParticles({colors, particles, pixel, warmStart}) {
        if (!particles) {
            return
        }

        let {context} = this,
            stride    = this.constructor.particleStride * 4,
            warm      = warmStart * 4;

        context.globalAlpha = .55;

        for (let i = 0; i < particles.length; i += stride) {
            context.fillStyle = i < warm ? colors.cyan : colors.gold;
            context.fillRect(particles[i], particles[i + 1], 1.6 * pixel, 1.6 * pixel)
        }
    }
}

export default Neo.setupClass(SpaceChart);
