import Base from '../../../../src/core/Base.mjs';

/**
 * @summary CPU stable fluids solver and obstacle geometry for the Aether Tunnel example.
 *
 * The WebGL2 renderer uses the obstacle mask from this module for its GPU pipeline. When float
 * render targets are unavailable, the same class also runs a compact CPU solver so the tunnel
 * stays playable in software rendering environments. Coordinates use x to the right and y up,
 * both normalized to the tunnel rectangle.
 *
 * @class Neo.examples.worker.aetherTunnel.canvas.FluidSolver
 */
class FluidSolver extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.canvas.FluidSolver'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.canvas.FluidSolver'
    }

    /**
     * @member {Float32Array|null} dye=null
     * @protected
     */
    dye = null
    /**
     * @member {Number} height=72
     * @protected
     */
    height = 72
    /**
     * @member {Uint8Array|null} mask=null
     * @protected
     */
    mask = null
    /**
     * @member {Float32Array|null} pressure=null
     * @protected
     */
    pressure = null
    /**
     * @member {String} shape='airfoil'
     * @protected
     */
    shape = 'airfoil'
    /**
     * @member {Number} steps=0
     * @protected
     */
    steps = 0
    /**
     * @member {Float32Array|null} u=null
     * @protected
     */
    u = null
    /**
     * @member {Float32Array|null} v=null
     * @protected
     */
    v = null
    /**
     * @member {Number} width=144
     * @protected
     */
    width = 144

    /**
     * @summary Creates a CPU solver grid with laminar inflow already established.
     * @param {Object} config Component config Options object
     * @param {Number} [config.height=72] Grid height in cells
     * @param {Number} [config.width=144] Grid width in cells
     */
    construct(config={}) {
        super.construct(config);

        let me     = this,
            height = config.height || 72,
            width  = config.width || 144;

        me.set({
            dye     : new Float32Array(width * height),
            height,
            mask    : new Uint8Array(width * height),
            pressure: new Float32Array(width * height),
            u       : new Float32Array(width * height),
            v       : new Float32Array(width * height),
            width
        });
        me.reset(1)
    }

    /**
     * @summary Adds dye and momentum inside a circular brush.
     * @param {Object} data Options object
     * @param {Number} [data.amount=1] Dye amount
     * @param {Number} [data.dx=0] Horizontal force
     * @param {Number} [data.dy=0] Vertical force
     * @param {Number} [data.radius=0.035] Brush radius in tunnel units
     * @param {Number} data.x Brush x coordinate
     * @param {Number} data.y Brush y coordinate
     */
    addSplat({amount=1, dx=0, dy=0, radius=0.035, x, y}) {
        let me     = this,
            aspect = me.width / me.height;

        for (let row=0; row < me.height; row++) {
            let cy = 1 - (row + 0.5) / me.height;

            for (let col=0; col < me.width; col++) {
                let cx    = (col + 0.5) / me.width,
                    distX = (cx - x) * aspect,
                    distY = cy - y,
                    fall  = Math.exp(-(distX * distX + distY * distY) / (radius * radius)),
                    idx   = row * me.width + col;

                if (fall > 0.01 && !me.mask[idx]) {
                    me.dye[idx] = Math.min(1.5, me.dye[idx] + amount * fall);
                    me.u[idx]  += dx * fall;
                    me.v[idx]  += dy * fall
                }
            }
        }
    }

    /**
     * @summary Zeroes velocity and dye inside solid cells.
     * @protected
     */
    applyMask() {
        let me = this;

        for (let i=0; i < me.mask.length; i++) {
            if (me.mask[i]) {
                me.dye[i] = 0;
                me.u[i]   = 0;
                me.v[i]   = 0
            }
        }
    }

    /**
     * @summary Applies a compact vorticity confinement force from the curl field.
     * @param {Number} strength Force scale
     * @protected
     */
    applyVorticity(strength) {
        let me   = this,
            w    = me.width,
            h    = me.height,
            curl = new Float32Array(w * h);

        for (let row=1; row < h - 1; row++) {
            for (let col=1; col < w - 1; col++) {
                let idx = row * w + col;

                curl[idx] = (me.v[idx + 1] - me.v[idx - 1] + me.u[idx + w] - me.u[idx - w]) * 0.5
            }
        }

        for (let row=1; row < h - 1; row++) {
            for (let col=1; col < w - 1; col++) {
                let idx = row * w + col,
                    gx  = (Math.abs(curl[idx + 1]) - Math.abs(curl[idx - 1])) * 0.5,
                    gy  = (Math.abs(curl[idx + w]) - Math.abs(curl[idx - w])) * 0.5,
                    len = Math.hypot(gx, gy) + 0.0001;

                me.u[idx] -= strength * (gy / len) * curl[idx];
                me.v[idx] -= strength * (gx / len) * curl[idx]
            }
        }
    }

    /**
     * @summary Builds a solid obstacle mask for the selected tunnel body.
     * @param {Object} data Options object
     * @param {Number} [data.angle=4] Angle of attack in degrees
     * @param {Number} data.height Grid height in cells
     * @param {String} [data.profile='2412'] NACA profile code
     * @param {String} [data.shape='airfoil'] Obstacle shape name
     * @param {Number} data.width Grid width in cells
     * @returns {Uint8Array} Row major mask with the top row first
     */
    static buildMask({angle=4, height, profile='2412', shape='airfoil', width}) {
        let mask   = new Uint8Array(width * height),
            aspect = width / height;

        for (let row=0; row < height; row++) {
            let y = 1 - (row + 0.5) / height;

            for (let col=0; col < width; col++) {
                let x     = (col + 0.5) / width,
                    solid = false;

                if (shape === 'cylinder') {
                    let dx = (x - 0.28) * aspect,
                        dy = y - 0.5;

                    solid = dx * dx + dy * dy < 0.07 * 0.07
                } else if (shape === 'venturi') {
                    let throat = Math.exp(-Math.pow((x - 0.46) / 0.17, 2)),
                        gap    = 0.5 - 0.27 * throat;

                    solid = y > 0.5 + gap * 0.5 || y < 0.5 - gap * 0.5
                } else {
                    solid = FluidSolver.isInsideAirfoil({angle, profile, x, y})
                }

                mask[row * width + col] = solid ? 255 : 0
            }
        }

        return mask
    }

    /**
     * @summary Builds a combined solid obstacle mask from one or more positioned bodies in unified world coordinates.
     * @param {Object}   data
     * @param {Number}   [data.aspect]  Physical desktop aspect ratio (`worldW / worldH`), defaults to `width / height`
     * @param {Number}   data.height    Grid height in cells
     * @param {Object[]} data.obstacles Obstacle descriptors `{angle, chord, cx, cy, profile, radius, shape}`
     * @param {Number}   data.width     Grid width in cells
     * @returns {Uint8Array} Row major mask with the top row first
     */
    static buildMultiMask({aspect, height, obstacles=[], width}) {
        let mask      = new Uint8Array(width * height),
            domAspect = aspect > 0 ? aspect : width / height;

        if (!obstacles.length) {
            return mask
        }

        for (let obs of obstacles) {
            let shape = obs.shape || 'airfoil',
                cx    = obs.cx ?? 0.38,
                cy    = obs.cy ?? 0.5,
                xMin, xMax, yMin, yMax;

            if (shape === 'cylinder') {
                let r  = obs.radius ?? 0.065,
                    rx = r / domAspect;

                xMin = cx - rx;
                xMax = cx + rx;
                yMin = cy - r;
                yMax = cy + r
            } else if (shape === 'venturi') {
                let span  = obs.spanX ?? 0.17,
                    halfY = obs.halfY ?? 0.45,
                    maxDx = span * 2.4;

                xMin = cx - maxDx;
                xMax = cx + maxDx;
                yMin = cy - halfY;
                yMax = cy + halfY
            } else {
                let chord = obs.chord ?? 0.24,
                    halfW = chord * 0.65,
                    halfH = Math.max(chord * domAspect * 0.6, 0.08);

                xMin = cx - halfW;
                xMax = cx + halfW;
                yMin = cy - halfH;
                yMax = cy + halfH
            }

            let colStart = Math.max(0, Math.floor(xMin * width)),
                colEnd   = Math.min(width - 1, Math.ceil(xMax * width)),
                rowStart = Math.max(0, Math.floor((1 - yMax) * height)),
                rowEnd   = Math.min(height - 1, Math.ceil((1 - yMin) * height));

            for (let row = rowStart; row <= rowEnd; row++) {
                let y = 1 - (row + 0.5) / height;

                for (let col = colStart; col <= colEnd; col++) {
                    let idx = row * width + col;

                    if (mask[idx]) {
                        continue
                    }

                    let x     = (col + 0.5) / width,
                        solid = false;

                    if (shape === 'cylinder') {
                        let r  = obs.radius ?? 0.065,
                            dx = (x - cx) * domAspect,
                            dy = y - cy;

                        solid = dx * dx + dy * dy < r * r
                    } else if (shape === 'venturi') {
                        let span     = obs.spanX ?? 0.17,
                            halfY    = obs.halfY ?? 0.45,
                            throat   = Math.exp(-Math.pow((x - cx) / span, 2)),
                            openHalf = halfY * (0.5 - 0.27 * throat);

                        solid = Math.abs(x - cx) <= span * 2.4 && Math.abs(y - cy) <= halfY && Math.abs(y - cy) > openHalf
                    } else {
                        solid = FluidSolver.isInsideAirfoilAt({
                            angle  : obs.angle ?? 4,
                            aspect : domAspect,
                            chord  : obs.chord ?? 0.24,
                            cx,
                            cy,
                            profile: obs.profile || '2412',
                            x,
                            y
                        })
                    }

                    if (solid) {
                        mask[idx] = 255
                    }
                }
            }
        }

        return mask
    }

    /**
     * @summary Returns the NACA four digit camber line height at a chord position.
     * @param {String} profile NACA profile code
     * @param {Number} x Chord position from zero to one
     * @returns {Number}
     */
    static camber(profile, x) {
        let m = Number(profile[0]) / 100,
            p = Number(profile[1]) / 10;

        if (!m || !p) {
            return 0
        }

        return x < p
            ? m / (p * p) * (2 * p * x - x * x)
            : m / Math.pow(1 - p, 2) * ((1 - 2 * p) + 2 * p * x - x * x)
    }

    /**
     * @summary Tests whether a tunnel point lies inside the rotated NACA airfoil.
     * @param {Object} data Options object
     * @param {Number} data.angle Angle of attack in degrees
     * @param {String} data.profile NACA profile code
     * @param {Number} data.x Tunnel x coordinate
     * @param {Number} data.y Tunnel y coordinate
     * @returns {Boolean}
     */
    static isInsideAirfoil({angle, profile, x, y}) {
        return FluidSolver.isInsideAirfoilAt({angle, aspect: 2, chord: 0.36, cx: 0.38, cy: 0.5, profile, x, y})
    }

    /**
     * @summary Tests whether a world point lies inside a rotated NACA airfoil at arbitrary position and scale.
     * @param {Object} data
     * @param {Number} data.angle   Angle of attack in degrees
     * @param {Number} [data.aspect=2] Domain width/height aspect ratio
     * @param {Number} [data.chord=0.36] Airfoil chord normalized to domain width
     * @param {Number} [data.cx=0.38] Airfoil center x in `[0..1]`
     * @param {Number} [data.cy=0.5]  Airfoil center y in `[0..1]`
     * @param {String} [data.profile='2412'] NACA four-digit profile code
     * @param {Number} data.x       World x coordinate in `[0..1]`
     * @param {Number} data.y       World y coordinate in `[0..1]`
     * @returns {Boolean}
     */
    static isInsideAirfoilAt({angle, aspect=2, chord=0.36, cx=0.38, cy=0.5, profile='2412', x, y}) {
        let rad    = -angle * Math.PI / 180,
            dx     = (x - cx) * aspect,
            dy     = y - cy,
            len    = chord * aspect,
            localX = (dx * Math.cos(rad) + dy * Math.sin(rad)) / len + 0.5,
            localY = (-dx * Math.sin(rad) + dy * Math.cos(rad)) / len;

        if (localX < 0 || localX > 1) {
            return false
        }

        let half = FluidSolver.thickness(profile, localX) / 2,
            mid  = FluidSolver.camber(profile, localX);

        return Math.abs(localY - mid) < half
    }

    /**
     * @summary Projects velocity toward an incompressible field with Jacobi pressure iterations.
     * @protected
     */
    project() {
        let me  = this,
            w   = me.width,
            h   = me.height,
            div = new Float32Array(w * h);

        for (let row=1; row < h - 1; row++) {
            for (let col=1; col < w - 1; col++) {
                let idx = row * w + col;

                div[idx] = (me.u[idx + 1] - me.u[idx - 1] + me.v[idx - w] - me.v[idx + w]) * 0.5
            }
        }

        me.pressure.fill(0);

        for (let iter=0; iter < 24; iter++) {
            let next = new Float32Array(me.pressure);

            for (let row=1; row < h - 1; row++) {
                for (let col=1; col < w - 1; col++) {
                    let idx = row * w + col;

                    next[idx] = (me.pressure[idx - 1] + me.pressure[idx + 1] +
                        me.pressure[idx - w] + me.pressure[idx + w] - div[idx]) * 0.25
                }
            }

            me.pressure = next
        }

        for (let row=1; row < h - 1; row++) {
            for (let col=1; col < w - 1; col++) {
                let idx = row * w + col;

                me.u[idx] -= (me.pressure[idx + 1] - me.pressure[idx - 1]) * 0.5;
                me.v[idx] += (me.pressure[idx + w] - me.pressure[idx - w]) * 0.5
            }
        }
    }

    /**
     * @summary Remaps in-flight velocity, dye, and pressure grids across a desktop `worldRect` change so wakes stay fixed in physical desktop space.
     * @param {Object} data
     * @param {{height: Number, width: Number, x: Number, y: Number}} data.nextWorldRect
     * @param {{height: Number, width: Number, x: Number, y: Number}} data.prevWorldRect
     * @param {Number} [data.wind=1]
     */
    remapWorldRect({nextWorldRect, prevWorldRect, wind=1}) {
        let me = this;

        if (!prevWorldRect || !nextWorldRect || prevWorldRect.width <= 0 || prevWorldRect.height <= 0 || nextWorldRect.width <= 0 || nextWorldRect.height <= 0) {
            return
        }

        let w     = me.width,
            h     = me.height,
            uNext = new Float32Array(w * h),
            vNext = new Float32Array(w * h),
            dNext = new Float32Array(w * h),
            pNext = new Float32Array(w * h);

        for (let row = 0; row < h; row++) {
            let nextY  = 1 - (row + 0.5) / h,
                worldY = nextWorldRect.y + (1 - nextY) * nextWorldRect.height,
                prevY  = 1 - (worldY - prevWorldRect.y) / prevWorldRect.height;

            for (let col = 0; col < w; col++) {
                let idx    = row * w + col,
                    nextX  = (col + 0.5) / w,
                    worldX = nextWorldRect.x + nextX * nextWorldRect.width,
                    prevX  = (worldX - prevWorldRect.x) / prevWorldRect.width;

                if (prevX < 0 || prevX > 1 || prevY < 0 || prevY > 1) {
                    uNext[idx] = wind;
                    vNext[idx] = 0;
                    dNext[idx] = 0;
                    pNext[idx] = 0
                } else {
                    uNext[idx] = me.sample({field: me.u,        x: prevX, y: prevY});
                    vNext[idx] = me.sample({field: me.v,        x: prevX, y: prevY});
                    dNext[idx] = me.sample({field: me.dye,      x: prevX, y: prevY});
                    pNext[idx] = me.sample({field: me.pressure, x: prevX, y: prevY})
                }
            }
        }

        me.set({dye: dNext, pressure: pNext, u: uNext, v: vNext});
        me.applyMask()
    }

    /**
     * @summary Renders the CPU fields into an RGBA pixel buffer for the fallback display.
     * @param {Object} data Options object
     * @param {Boolean} [data.light=false] True for the daylight palette
     * @param {String} [data.mode='smoke'] Visualization mode
     * @returns {Uint8Array}
     */
    renderPixels({light=false, mode='smoke'}={}) {
        let me     = this,
            w      = me.width,
            pixels = new Uint8Array(w * me.height * 4);

        for (let idx=0; idx < w * me.height; idx++) {
            let dye   = Math.max(0, Math.min(1, me.dye[idx])),
                speed = Math.min(1, Math.hypot(me.u[idx], me.v[idx]) / 2.2),
                curl  = idx > w && idx < w * (me.height - 1)
                    ? (me.v[idx + 1] - me.v[idx - 1] + me.u[idx + w] - me.u[idx - w]) * 2
                    : 0,
                value = mode === 'velocity' ? speed
                    : mode === 'pressure' ? Math.max(0, Math.min(1, me.pressure[idx] * 4 + 0.5))
                    : mode === 'vorticity' ? Math.min(1, Math.abs(curl))
                    : dye,
                base  = light ? [244, 241, 232] : [5, 9, 18],
                ink   = light ? [8, 92, 110] : [120, 230, 255],
                warm  = light ? [190, 70, 60] : [255, 90, 210],
                mix   = mode === 'vorticity' && curl < 0 ? warm : ink,
                out   = idx * 4;

            if (me.mask[idx]) {
                pixels.set(light ? [35, 48, 70, 255] : [210, 225, 240, 255], out)
            } else {
                pixels[out]     = base[0] + (mix[0] - base[0]) * value;
                pixels[out + 1] = base[1] + (mix[1] - base[1]) * value;
                pixels[out + 2] = base[2] + (mix[2] - base[2]) * value;
                pixels[out + 3] = 255
            }
        }

        return pixels
    }

    /**
     * @summary Resets velocity, pressure and dye to a clean laminar stream.
     * @param {Number} [wind=1] Inflow speed
     */
    reset(wind=1) {
        let me = this;

        me.steps = 0;

        me.dye.fill(0);
        me.pressure.fill(0);
        me.u.fill(wind);
        me.v.fill(0);
        me.applyMask()
    }

    /**
     * @summary Samples a grid field with bilinear interpolation in tunnel coordinates.
     * @param {Object} opts Options object
     * @param {Float32Array} opts.field Grid field
     * @param {Number} opts.x Tunnel x coordinate
     * @param {Number} opts.y Tunnel y coordinate
     * @returns {Number}
     * @protected
     */
    sample({field, x, y}) {
        let me  = this,
            gx  = Math.max(0, Math.min(me.width - 1.001, x * me.width - 0.5)),
            gy  = Math.max(0, Math.min(me.height - 1.001, (1 - y) * me.height - 0.5)),
            x0  = Math.floor(gx),
            y0  = Math.floor(gy),
            fx  = gx - x0,
            fy  = gy - y0,
            i00 = y0 * me.width + x0;

        return field[i00] * (1 - fx) * (1 - fy) + field[i00 + 1] * fx * (1 - fy) +
            field[i00 + me.width] * (1 - fx) * fy + field[i00 + me.width + 1] * fx * fy
    }

    /**
     * @summary Sets the obstacle and clears flow inside it.
     * @param {Object} data Shape data passed to buildMask
     */
    setObstacle(data) {
        let me = this;

        me.set({
            mask : FluidSolver.buildMask({height: me.height, width: me.width, ...data}),
            shape: data.shape || 'airfoil',
            steps: 0
        });
        me.applyMask()
    }

    /**
     * @summary Sets multiple world-positioned obstacles and clears flow inside solid cells without wiping downstream wakes.
     * @param {Object[]} obstacles Normalized world obstacle descriptors
     * @param {Number}   [aspect]  Physical desktop aspect ratio (`worldW / worldH`)
     */
    setObstacles(obstacles=[], aspect) {
        let me = this;

        me.set({
            mask : FluidSolver.buildMultiMask({aspect, height: me.height, obstacles, width: me.width}),
            shape: obstacles[0]?.shape || 'airfoil'
        });
        me.applyMask()
    }

    /**
     * @summary Advances the CPU solver by one stable fluids step.
     * @param {Object} data Options object
     * @param {Number} [data.dt=0.016] Time step in seconds
     * @param {Number} [data.viscosity=0.35] Dissipation control from zero to one
     * @param {Number} [data.vorticity=18] Vorticity confinement strength
     * @param {Number} [data.wind=1] Inflow speed
     */
    step({aspect, dt=0.016, smokeInlets=null, viscosity=0.35, vorticity=18, wind=1}={}) {
        let me        = this,
            w         = me.width,
            h         = me.height,
            uNext     = new Float32Array(me.u),
            vNext     = new Float32Array(me.v),
            dyeNext   = new Float32Array(me.dye),
            domAspect = aspect > 0 ? aspect : w / h,
            keep      = 1 - viscosity * 0.001;

        if (Array.isArray(smokeInlets)) {
            for (let inletY of smokeInlets) {
                me.addSplat({amount: 0.15, radius: 0.012, x: 0.015, y: inletY})
            }
        } else {
            for (let i=0; i < 9; i++) {
                me.addSplat({amount: 0.15, radius: 0.012, x: 0.015, y: 0.12 + i * 0.095})
            }
        }

        for (let row=1; row < h - 1; row++) {
            let y = 1 - (row + 0.5) / h;

            for (let col=1; col < w - 1; col++) {
                let idx   = row * w + col,
                    x     = (col + 0.5) / w,
                    backX = x - me.u[idx] * dt * 0.42 / domAspect,
                    backY = y - me.v[idx] * dt * 0.42;

                uNext[idx]   = me.sample({field: me.u, x: backX, y: backY}) * keep;
                vNext[idx]   = me.sample({field: me.v, x: backX, y: backY}) * keep;
                dyeNext[idx] = me.sample({field: me.dye, x: backX, y: backY}) * 0.994
            }
        }

        me.set({dye: dyeNext, u: uNext, v: vNext});

        me.steps++;

        // Same alternating inflow seed as the GPU path for the first 300 steps only,
        // so the cylinder wake can break symmetry and then shed on its own.
        let perturb = me.shape === 'cylinder' && me.steps <= 300
            ? Math.sin(me.steps * 0.035) * wind * 0.1
            : 0;

        for (let row=0; row < h; row++) {
            me.u[row * w]     = wind;
            me.v[row * w]     = perturb;
            me.u[row * w + 1] = wind;
            me.v[row * w + 1] = perturb
        }

        me.applyVorticity(vorticity * dt * 0.015);
        me.project();
        me.applyMask()
    }

    /**
     * @summary Returns the NACA four digit thickness at a chord position.
     * @param {String} profile NACA profile code
     * @param {Number} x Chord position from zero to one
     * @returns {Number}
     */
    static thickness(profile, x) {
        let t = Number(profile.slice(2)) / 100;

        return 10 * t * (0.2969 * Math.sqrt(Math.max(x, 0)) - 0.1260 * x - 0.3516 * x * x +
            0.2843 * x * x * x - 0.1036 * x * x * x * x)
    }
}

export default Neo.setupClass(FluidSolver);
