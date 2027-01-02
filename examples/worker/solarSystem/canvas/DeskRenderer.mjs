import Base          from '../../../../src/core/Base.mjs';
import SolarGeometry from '../SolarGeometry.mjs';

const
    earthId   = 'earth',
    jupiterId = 'jupiter',
    sunId     = 'sun';

/**
 * @summary Draws the one solar system onto the canvas slice each browser window shows.
 *
 * The App Worker sends one desk state: the day, the distance scale, the Sun's desk point and every window's
 * desktop rectangle. Each registered `OffscreenCanvas` gets the part of the desk its window covers, at its own
 * device pixel ratio. The renderer owns no clock: it draws only when `setDeskState()`, `updateSize()` or
 * `setTheme()` arrives, so standing still draws nothing. A body crossing a window border is clipped by both
 * canvases and lands in both, and never twice within one window.
 *
 * @class Neo.examples.worker.solarSystem.canvas.DeskRenderer
 * @extends Neo.core.Base
 * @singleton
 */
class DeskRenderer extends Base {
    /**
     * Inks per color scheme, before the host sends its theme. `orbit` is the line of each planet's path,
     * `body` a planet's fill, `sun` the Sun's glow and `text` the planet labels.
     * @member {Object} colors
     * @static
     */
    static colors = {
        dark: {
            background: '#070b16',
            body      : '#8fd0ff',
            earth     : '#67b7ff',
            moon      : '#b8c7de',
            orbit     : '#2a3b59',
            selected  : '#ffd27a',
            sun       : '#ffb347',
            text      : '#e7edf8'
        },
        light: {
            background: '#f4f7fd',
            body      : '#1f5fa8',
            earth     : '#1a6fd1',
            moon      : '#5b6c86',
            orbit     : '#b8c5dc',
            selected  : '#a65a00',
            sun       : '#e8891c',
            text      : '#15213a'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.solarSystem.canvas.DeskRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.solarSystem.canvas.DeskRenderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'getStats',
                'initGraph',
                'pause',
                'resume',
                'setDeskState',
                'setTheme',
                'updateMouseState',
                'updateSize',
                'whenDrawn'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Number of complete desk drawings since construction.
     * @member {Number} draws=0
     */
    draws = 0
    /**
     * The latest desk state from the App Worker, or `null` before the first one.
     * @member {Object|null} state=null
     * @protected
     */
    state = null
    /**
     * Registered per-window canvases keyed by `canvasId`.
     * @member {Map<String, Object>} surfaces
     * @protected
     */
    surfaces = new Map()
    /**
     * Color scheme name, `'dark'` or `'light'`.
     * @member {String} theme='dark'
     * @protected
     */
    theme = 'dark'

    /**
     * @summary Clears the cached desk state and draws the current scoped body.
     * @param {OffscreenCanvasRenderingContext2D} ctx Drawing context
     * @param {Object} body Body position from SolarGeometry
     * @param {Object} colors Palette
     * @protected
     */
    drawBody(ctx, body, colors) {
        let selected = this.state?.selectedId === body.id,
            fill     = body.id === earthId ? colors.earth : colors.body;

        ctx.beginPath();
        ctx.arc(body.x, body.y, body.radius, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();

        if (selected) {
            ctx.beginPath();
            ctx.arc(body.x, body.y, body.radius + 4, 0, Math.PI * 2);
            ctx.lineWidth   = 2;
            ctx.strokeStyle = colors.selected;
            ctx.stroke()
        }

        if (body.id !== earthId) {
            ctx.font         = '12px system-ui, sans-serif';
            ctx.textAlign    = 'center';
            ctx.textBaseline = 'top';
            ctx.fillStyle    = selected ? colors.selected : colors.text;
            ctx.fillText(body.name, body.x, body.y + body.radius + 6)
        }
    }

    /**
     * @summary Draws the Sun and its soft disc on the desk.
     * @param {OffscreenCanvasRenderingContext2D} ctx Drawing context
     * @param {Object} body Sun position from SolarGeometry
     * @param {Object} colors Palette
     * @protected
     */
    drawSun(ctx, body, colors) {
        ctx.beginPath();
        ctx.arc(body.x, body.y, body.radius + 8, 0, Math.PI * 2);
        ctx.globalAlpha = 0.18;
        ctx.fillStyle   = colors.sun;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(body.x, body.y, body.radius, 0, Math.PI * 2);
        ctx.fillStyle = colors.sun;
        ctx.fill()
    }

    /**
     * @summary Draws one window's desk slice: background, orbits, Sun, planets, Jupiter's moons and labels.
     * @param {Object} surface Registered surface
     * @protected
     */
    drawSurface(surface) {
        let me            = this,
            {state}       = me,
            {ctx, canvas} = surface;

        if (!ctx || !canvas || !state) {
            return
        }

        let viewRect = surface.viewRect,
            dpr      = surface.dpr || 1,
            width    = Math.max(1, Math.round((surface.width  || viewRect.width)  * dpr)),
            height   = Math.max(1, Math.round((surface.height || viewRect.height) * dpr)),
            colors   = me.constructor.colors[me.theme] || me.constructor.colors.dark;

        if (canvas.width !== width || canvas.height !== height) {
            canvas.width  = width;
            canvas.height = height
        }

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalAlpha = 1;
        ctx.fillStyle   = colors.background;
        ctx.fillRect(0, 0, viewRect.width, viewRect.height);

        ctx.save();
        ctx.translate(-viewRect.x, -viewRect.y);

        let positions = SolarGeometry.positions(state.bodies || [], state.day, {
                scaleMode   : state.scaleMode,
                sun         : state.sun,
                visibleScale: state.visibleScale
            }),
            byId        = new Map(positions.map(body => [body.id, body])),
            layer       = viewRect,
            jupiter     = byId.get(jupiterId);

        surface.bodies = [];

        (state.bodies || []).forEach(body => {
            let orbit = SolarGeometry.orbitPoints(body, state.day, {
                scaleMode   : state.scaleMode,
                sun         : state.sun,
                visibleScale: state.visibleScale
            });

            ctx.beginPath();

            orbit.forEach((point, index) => {
                index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)
            });

            ctx.lineWidth   = 1;
            ctx.strokeStyle = body.id === state.selectedId ? colors.selected : colors.orbit;
            ctx.globalAlpha = body.id === state.selectedId ? 0.85 : 0.6;
            ctx.stroke()
        });

        ctx.globalAlpha = 1;

        if (SolarGeometry.intersects(layer, SolarGeometry.bodyRect(byId.get(sunId), SolarGeometry.radiusOf(sunId)))) {
            me.drawSun(ctx, byId.get(sunId), colors);
            surface.bodies.push(sunId)
        }

        positions.forEach(body => {
            if (body.id === sunId) {
                return
            }

            if (SolarGeometry.intersects(layer, SolarGeometry.bodyRect(body, body.radius))) {
                me.drawBody(ctx, body, colors);
                surface.bodies.push(body.id)
            }
        });

        if (jupiter) {
            let moons = SolarGeometry.moons(state.day, jupiter);

            moons.forEach(moon => {
                if (!SolarGeometry.intersects(layer, SolarGeometry.bodyRect(moon, moon.orbitRadius + moon.radius))) {
                    return
                }

                ctx.beginPath();
                ctx.arc(jupiter.x, jupiter.y, moon.orbitRadius, 0, Math.PI * 2);
                ctx.lineWidth   = 1;
                ctx.strokeStyle = colors.orbit;
                ctx.globalAlpha = 0.8;
                ctx.stroke();

                ctx.beginPath();
                ctx.arc(moon.x, moon.y, moon.radius, 0, Math.PI * 2);
                ctx.fillStyle   = colors.moon;
                ctx.globalAlpha = 1;
                ctx.fill()
            })
        }

        ctx.restore();
        ctx.setTransform(1, 0, 0, 1, 0, 0);

        surface.drawn = true;
        me.draws++;
        me.resolveWaiters(surface, true)
    }

    /**
     * @summary Unregisters one window's canvas (or all of a window's canvases) and resolves its waiters false.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    clearGraph(data={}) {
        let me = this;

        if (data.canvasId) {
            let surface = me.surfaces.get(data.canvasId);

            if (surface) {
                surface.gen++;
                me.resolveWaiters(surface, false);
                me.surfaces.delete(data.canvasId)
            }

            return
        }

        for (let [id, surface] of [...me.surfaces]) {
            if (!data.windowId || surface.windowId === data.windowId) {
                surface.gen++;
                me.resolveWaiters(surface, false);
                me.surfaces.delete(id)
            }
        }
    }

    /**
     * @summary Returns the renderer's draw and surface counters, per-surface drawn body ids, useful for tests and diagnostics.
     * @returns {{draws: Number, surfaces: Number, bySurface: Object}}
     */
    getStats() {
        let bySurface = {};

        this.surfaces.forEach((surface, canvasId) => {
            bySurface[canvasId] = {bodies: [...(surface.bodies || [])], drawn: surface.drawn, windowId: surface.windowId}
        });

        return {draws: this.draws, surfaces: this.surfaces.size, bySurface}
    }

    /**
     * @summary Registers a window's transferred canvas and waits for it to arrive in this worker.
     * @param {Object} data
     * @param {String} data.canvasId
     * @param {String} [data.windowId]
     */
    initGraph({canvasId, windowId}) {
        let me = this;

        me.clearGraph({canvasId});

        let surface = {
            bodies  : [],
            canvas  : null,
            canvasId,
            ctx     : null,
            dpr     : 1,
            drawn   : false,
            gen     : 1,
            height  : 0,
            viewRect: {height: 360, width: 360, x: 0, y: 0},
            waiters : [],
            width   : 0,
            windowId
        };

        me.surfaces.set(canvasId, surface);
        me.waitForSurface(surface, surface.gen)
    }

    /**
     * @summary Accepts pointer reports for compatibility; selection is resolved in the App Worker.
     */
    updateMouseState() {}

    /**
     * @summary Pauses drawing for this renderer; frames are drawn only on explicit state changes.
     */
    pause() {}

    /**
     * @summary Draws every registered surface whose canvas is ready, after a host resumed its loop.
     */
    resume() {
        let me = this;

        if (me.state) {
            me.surfaces.forEach(surface => me.drawSurface(surface))
        }
    }

    /**
     * @summary Resolves all `whenDrawn()` waiters of one surface.
     * @param {Object} surface Registered surface
     * @param {Boolean} result Whether the surface was drawn
     * @protected
     */
    resolveWaiters(surface, result) {
        let waiters = surface.waiters.splice(0);

        waiters.forEach(resolve => resolve(result))
    }

    /**
     * @summary Stores a new desk state and redraws every registered surface.
     * @param {Object} data
     * @param {Object[]} [data.bodies=[]]
     * @param {Number} [data.day]
     * @param {String} [data.scaleMode='visible']
     * @param {String|null} [data.selectedId=null]
     * @param {{x: Number, y: Number}} [data.sun]
     * @param {Number} [data.visibleScale=32] Pixels per square-root AU in visible mode
     * @param {Object[]} [data.views=[]]
     */
    setDeskState(data={}) {
        let me = this;

        me.state = {
            bodies      : data.bodies || [],
            day         : data.day ?? 0,
            scaleMode   : data.scaleMode || 'visible',
            selectedId  : data.selectedId ?? null,
            sun         : data.sun || {x: 0, y: 0},
            visibleScale: data.visibleScale || 32,
            views       : data.views || []
        };

        let views = new Map(me.state.views.map(view => [view.canvasId, view]));

        me.surfaces.forEach((surface, canvasId) => {
            let view = views.get(canvasId);

            if (view?.viewRect) {
                surface.viewRect = {...view.viewRect}
            }

            me.drawSurface(surface)
        })
    }

    /**
     * @summary Applies the color scheme and redraws every surface with it.
     * @param {Object} data
     * @param {String} data.theme `'dark'` or `'light'`
     */
    setTheme({theme}) {
        this.theme = theme === 'light' ? 'light' : 'dark';

        if (this.state) {
            this.surfaces.forEach(surface => this.drawSurface(surface))
        }
    }

    /**
     * @summary Updates one surface's CSS size and pixel ratio, then redraws it.
     * @param {Object} data
     * @param {String} [data.canvasId]
     * @param {Number} [data.devicePixelRatio=1]
     * @param {Number} data.height CSS pixels
     * @param {Number} data.width CSS pixels
     */
    updateSize({canvasId, devicePixelRatio=1, height, width}={}) {
        let surface = canvasId ? this.surfaces.get(canvasId) : null;

        if (surface && width > 0 && height > 0) {
            surface.dpr    = devicePixelRatio || 1;
            surface.height = height;
            surface.width  = width;

            if (this.state) {
                this.drawSurface(surface)
            }
        }
    }

    /**
     * @summary Polls `canvasWindowMap` until the window's `OffscreenCanvas` reaches this worker.
     * @param {Object} surface Registered surface
     * @param {Number} gen Surface generation
     * @protected
     */
    waitForSurface(surface, gen) {
        let me = this;

        if (surface.gen !== gen || me.surfaces.get(surface.canvasId) !== surface) {
            return
        }

        let canvas = Neo.currentWorker?.canvasWindowMap?.[surface.canvasId]?.[surface.windowId];

        if (canvas) {
            surface.canvas = canvas;
            surface.ctx    = canvas.getContext('2d');

            if (me.state) {
                me.drawSurface(surface)
            }

            return
        }

        setTimeout(() => me.waitForSurface(surface, gen), 40)
    }

    /**
     * @summary Resolves true once the surface has painted a frame, or false when it leaves first.
     * @param {Object} data
     * @param {String} data.canvasId
     * @returns {Promise<Boolean>}
     */
    whenDrawn({canvasId}) {
        let surface = this.surfaces.get(canvasId);

        if (!surface) {
            return Promise.resolve(false)
        }

        if (surface.drawn) {
            return Promise.resolve(true)
        }

        return new Promise(resolve => surface.waiters.push(resolve))
    }
}

export default Neo.setupClass(DeskRenderer);
