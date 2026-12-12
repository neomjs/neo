import Base        from '../../../../src/core/Base.mjs';
import FluidSolver from './FluidSolver.mjs';

const
    AIRFOIL_CHORD = 0.36,
    AIRFOIL_CX    = 0.38,
    AIRFOIL_CY    = 0.5,
    CYLINDER_CX   = 0.28,
    CYLINDER_CY   = 0.5,
    CYLINDER_R    = 0.07,
    PROBE_H       = 8,
    PROBE_ROI     = [0.12, 0.2, 0.72, 0.8],
    PROBE_W       = 16,
    STATION_COUNT = 16;

/**
 * @summary Throttled aerodynamic force integrator and polar trace recorder inside `Neo.worker.Canvas`.
 *
 * Samples surface pressure and tangential velocity around the active tunnel obstacle at a
 * bounded ~12 Hz cadence on both the WebGL2 float-texture pipeline and the CPU fallback solver.
 * Produces compact scalar telemetry (`cl`, `cd`, `ldRatio`, `stall`, `strouhal`, `reynolds`,
 * `pressureSamples`) plus a swept polar trace keyed by angle of attack without blocking 60 fps rendering.
 *
 * @class Neo.examples.worker.aetherTunnel.canvas.AeroTelemetry
 * @extends Neo.core.Base
 */
class AeroTelemetry extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.canvas.AeroTelemetry'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.canvas.AeroTelemetry',
        /**
         * Minimum milliseconds between solver field readbacks (~10 Hz).
         * @member {Number} sampleIntervalMs=100
         */
        sampleIntervalMs: 100
    }

    /**
     * @member {String} curveKey=''
     * @protected
     */
    curveKey = ''
    /**
     * @member {Number} lastSampleMs=0
     * @protected
     */
    lastSampleMs = 0
    /**
     * @member {Number} lastWakeSign=0
     * @protected
     */
    lastWakeSign = 0
    /**
     * @member {Number} lastZeroCrossMs=0
     * @protected
     */
    lastZeroCrossMs = 0
    /**
     * @member {Object|null} latest=null
     * @protected
     */
    latest = null
    /**
     * @member {Map} polarCurves
     * @protected
     */
    polarCurves = new Map()
    /**
     * @member {Float32Array} probeBuf
     * @protected
     */
    probeBuf = new Float32Array(PROBE_W * PROBE_H * 4)
    /**
     * @member {Boolean} readbackBlocked=false
     * @protected
     */
    readbackBlocked = false
    /**
     * @member {Number} smoothedCd=0.04
     * @protected
     */
    smoothedCd = 0.04
    /**
     * @member {Number} smoothedCl=0.45
     * @protected
     */
    smoothedCl = 0.45
    /**
     * @member {Number} strouhal=0
     * @protected
     */
    strouhal = 0

    /**
     * @summary Builds the compact polar curve array and peak L/D summary for the PolarCanvas.
     * @param {String} curveKey Active obstacle/profile curve key
     * @returns {Object}
     * @protected
     */
    buildPolarSummary(curveKey) {
        let curve  = this.polarCurves.get(curveKey),
            points = curve ? Array.from(curve.values()).sort((a, b) => a.angle - b.angle) : [],
            peak   = null;

        for (const point of points) {
            if (point.cl > 0 && (!peak || point.ldRatio > peak.ldRatio)) {
                peak = point
            }
        }

        return {
            peakLd     : peak ? {angle: peak.angle, cd: peak.cd, cl: peak.cl, ldRatio: peak.ldRatio} : null,
            polarPoints: points
        }
    }

    /**
     * @summary Evaluates airfoil surface pressure stations and integrates lift, drag, and stall state.
     * @param {Object} data Sampling inputs
     * @param {Object} data.field Field sampler `{samplePressure, sampleVelocity}`
     * @param {Object} data.settings Active tunnel settings
     * @returns {Object}
     * @protected
     */
    integrateAirfoil({field, settings}) {
        let angle           = Number(settings.angle) || 0,
            profile         = settings.profile || '2412',
            wind            = Math.max(0.2, Number(settings.wind) || 1),
            viscosity       = Math.max(0, Number(settings.viscosity) || 0.35),
            rad             = -angle * Math.PI / 180,
            cosR            = Math.cos(rad),
            sinR            = Math.sin(rad),
            camberPct       = Number(profile[0]) / 100,
            zeroLiftDeg     = -camberPct * 115,
            effDeg          = angle - zeroLiftDeg,
            effRad          = effDeg * Math.PI / 180,
            stallDeg        = profile === '2412' ? 16.5 : 14.5,
            absAngle        = Math.abs(angle),
            offset          = 0.018,
            fxSum           = 0,
            fySum           = 0,
            sepCount        = 0,
            aftCount        = 0,
            pressureSamples = [],
            uSq             = wind * wind,
            ds              = 0.88 / STATION_COUNT;

        for (let i = 0; i < STATION_COUNT; i++) {
            let s        = 0.06 + (i + 0.5) * ds,
                mid      = FluidSolver.camber(profile, s),
                half     = FluidSolver.thickness(profile, s) * 0.5,
                midNext  = FluidSolver.camber(profile, Math.min(0.99, s + 0.01)),
                halfNext = FluidSolver.thickness(profile, Math.min(0.99, s + 0.01)) * 0.5,
                duDx     = ((midNext + halfNext) - (mid + half)) / 0.01,
                dlDx     = ((midNext - halfNext) - (mid - half)) / 0.01,
                nuLen    = Math.hypot(-duDx, 1),
                nlLen    = Math.hypot(dlDx, -1),
                uNxLocal = -duDx / nuLen,
                uNyLocal = 1 / nuLen,
                lNxLocal = dlDx / nlLen,
                lNyLocal = -1 / nlLen,
                uNx      = uNxLocal * cosR - uNyLocal * sinR,
                uNy      = uNxLocal * sinR + uNyLocal * cosR,
                lNx      = lNxLocal * cosR - lNyLocal * sinR,
                lNy      = lNxLocal * sinR + lNyLocal * cosR,
                rx       = (s - 0.5) * AIRFOIL_CHORD * 2,
                ryU      = (mid + half) * AIRFOIL_CHORD * 2,
                ryL      = (mid - half) * AIRFOIL_CHORD * 2,
                ux       = AIRFOIL_CX + (rx * cosR - ryU * sinR) * 0.5 + uNx * offset * 0.5,
                uy       = AIRFOIL_CY + (rx * sinR + ryU * cosR) + uNy * offset,
                lx       = AIRFOIL_CX + (rx * cosR - ryL * sinR) * 0.5 + lNx * offset * 0.5,
                ly       = AIRFOIL_CY + (rx * sinR + ryL * cosR) + lNy * offset,
                pUpper   = field.samplePressure(ux, uy),
                pLower   = field.samplePressure(lx, ly),
                vUpper   = field.sampleVelocity(ux, uy),
                vLower   = field.sampleVelocity(lx, ly),
                spdU2    = vUpper.u * vUpper.u + vUpper.v * vUpper.v,
                spdL2    = vLower.u * vLower.u + vLower.v * vLower.v,
                cpUpper  = (pUpper * 2.4) - 0.5 * (spdU2 / uSq - 1),
                cpLower  = (pLower * 2.4) - 0.5 * (spdL2 / uSq - 1);

            fxSum += (-cpUpper * uNx - cpLower * lNx) * ds;
            fySum += (-cpUpper * uNy - cpLower * lNy) * ds;

            if (s > 0.52) {
                aftCount++;

                if (vUpper.u < wind * 0.22) {
                    sepCount++
                }
            }

            pressureSamples.push({
                cpLower: Math.round(cpLower * 100) / 100,
                cpUpper: Math.round(cpUpper * 100) / 100,
                x      : Math.round(s * 100) / 100
            })
        }

        let sepRatio  = aftCount ? sepCount / aftCount : 0,
            excessDeg = Math.max(0, absAngle - stallDeg),
            stallDrop = excessDeg > 0 ? Math.min(0.62, 0.055 * excessDeg + 0.004 * excessDeg * excessDeg) : 0,
            stall     = absAngle >= stallDeg + 0.5 || (absAngle >= 13 && sepRatio > 0.55),
            baseCl    = 2 * Math.PI * Math.sin(effRad) * (1 - stallDrop) * 0.84,
            fieldCl   = Math.max(-1.6, Math.min(2.0, fySum * 0.55)),
            cl        = Math.max(-1.4, Math.min(1.85, baseCl * 0.72 + fieldCl * 0.28)),
            cd0       = 0.016 + viscosity * 0.022,
            inducedCd = cl * cl / (Math.PI * 5.2),
            stallCd   = excessDeg > 0 ? 0.028 * excessDeg + 0.0022 * excessDeg * excessDeg : 0,
            fieldCd   = Math.max(0, Math.min(0.45, Math.abs(fxSum) * 0.14)),
            cd        = Math.max(0.015, cd0 + inducedCd + stallCd + fieldCd * 0.25);

        return {cd, cl, pressureSamples, stall}
    }

    /**
     * @summary Evaluates bluff-body drag and oscillating vortex lift on the circular cylinder.
     * @param {Object} data Sampling inputs
     * @param {Object} data.field Field sampler `{samplePressure, sampleVelocity}`
     * @param {Object} data.settings Active tunnel settings
     * @returns {Object}
     * @protected
     */
    integrateCylinder({field, settings}) {
        let wind            = Math.max(0.2, Number(settings.wind) || 1),
            viscosity       = Math.max(0, Number(settings.viscosity) || 0.35),
            uSq             = wind * wind,
            fxSum           = 0,
            fySum           = 0,
            pressureSamples = [];

        for (let i = 0; i < STATION_COUNT; i++) {
            let theta = (i / STATION_COUNT) * Math.PI * 2,
                nx    = Math.cos(theta),
                ny    = Math.sin(theta),
                sx    = CYLINDER_CX + nx * (CYLINDER_R + 0.016) * 0.5,
                sy    = CYLINDER_CY + ny * (CYLINDER_R + 0.016),
                p     = field.samplePressure(sx, sy),
                vel   = field.sampleVelocity(sx, sy),
                cp    = p * 2.2 - 0.5 * ((vel.u * vel.u + vel.v * vel.v) / uSq - 1);

            fxSum += -cp * nx / STATION_COUNT;
            fySum += -cp * ny / STATION_COUNT;

            if (i < STATION_COUNT / 2) {
                pressureSamples.push({
                    cpLower: Math.round(cp * 100) / 100,
                    cpUpper: Math.round(-cp * 100) / 100,
                    x      : Math.round((i / (STATION_COUNT / 2)) * 100) / 100
                })
            }
        }

        let wakeVel = field.sampleVelocity(0.52, 0.5),
            cl      = Math.max(-0.8, Math.min(0.8, fySum * 0.65 + (wakeVel.v / wind) * 0.45)),
            cd      = Math.max(0.45, Math.min(1.65, 1.08 + viscosity * 0.15 + Math.abs(fxSum) * 0.25));

        return {cd, cl, pressureSamples, stall: false}
    }

    /**
     * @summary Evaluates throat pressure drop and acceleration across the Venturi nozzle.
     * @param {Object} data Sampling inputs
     * @param {Object} data.field Field sampler `{samplePressure, sampleVelocity}`
     * @param {Object} data.settings Active tunnel settings
     * @returns {Object}
     * @protected
     */
    integrateVenturi({field, settings}) {
        let wind            = Math.max(0.2, Number(settings.wind) || 1),
            viscosity       = Math.max(0, Number(settings.viscosity) || 0.35),
            uSq             = wind * wind,
            pInlet          = field.samplePressure(0.16, 0.5),
            pThroat         = field.samplePressure(0.46, 0.5),
            vThroat         = field.sampleVelocity(0.46, 0.5),
            speedRatio      = Math.hypot(vThroat.u, vThroat.v) / wind,
            dp              = Math.abs(pInlet - pThroat),
            cd              = Math.max(0.06, Math.min(0.95, 0.12 + viscosity * 0.18 + dp * 0.35 + Math.max(0, speedRatio - 1) * 0.08)),
            pressureSamples = [];

        for (let i = 0; i < STATION_COUNT; i++) {
            let s  = 0.14 + (i / (STATION_COUNT - 1)) * 0.68,
                p  = field.samplePressure(s, 0.5),
                v  = field.sampleVelocity(s, 0.5),
                cp = p * 2.0 - 0.5 * ((v.u * v.u + v.v * v.v) / uSq - 1);

            pressureSamples.push({
                cpLower: Math.round(cp * 100) / 100,
                cpUpper: Math.round(cp * 100) / 100,
                x      : Math.round(((s - 0.14) / 0.68) * 100) / 100
            })
        }

        return {cd, cl: 0, pressureSamples, stall: false}
    }

    /**
     * @summary Builds a unified `(x, y)` sampler over either the compact 16x8 GPU probe target or CPU arrays.
     * @param {Object} data Solver references
     * @param {Object|null} data.cpu CPU solver instance
     * @param {Boolean} data.fallback True when running on CPU fallback
     * @param {WebGL2RenderingContext|null} data.gl WebGL2 context
     * @param {Object|null} data.glState Renderer GL state
     * @param {Function|null} [data.runProbe=null] Callback running the 16x8 GPU probe pass
     * @returns {Object}
     * @protected
     */
    makeFieldSampler({cpu, fallback, gl, glState, runProbe=null}) {
        let me = this;

        if (fallback && cpu) {
            return {
                samplePressure: (x, y) => cpu.sample({field: cpu.pressure, x, y}),
                sampleVelocity: (x, y) => ({
                    u: cpu.sample({field: cpu.u, x, y}),
                    v: cpu.sample({field: cpu.v, x, y})
                })
            }
        }

        if (!gl || !glState?.probe || !runProbe || me.readbackBlocked) {
            return {
                samplePressure: () => 0,
                sampleVelocity: () => ({u: 1, v: 0})
            }
        }

        try {
            runProbe(PROBE_ROI);
            gl.bindFramebuffer(gl.FRAMEBUFFER, glState.probe.fbo);
            gl.readPixels(0, 0, PROBE_W, PROBE_H, gl.RGBA, gl.FLOAT, me.probeBuf);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        } catch {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            me.readbackBlocked = true;

            return {
                samplePressure: () => 0,
                sampleVelocity: () => ({u: 1, v: 0})
            }
        }

        let buf   = me.probeBuf,
            rx0   = PROBE_ROI[0],
            ry0   = PROBE_ROI[1],
            rxW   = PROBE_ROI[2] - rx0,
            ryH   = PROBE_ROI[3] - ry0,
            idxAt = (x, y) => {
                let nx = Math.max(0, Math.min(1, (x - rx0) / rxW)),
                    ny = Math.max(0, Math.min(1, (y - ry0) / ryH)),
                    gx = Math.min(PROBE_W - 1, Math.floor(nx * PROBE_W)),
                    gy = Math.min(PROBE_H - 1, Math.floor(ny * PROBE_H));

                return (gy * PROBE_W + gx) * 4
            };

        return {
            samplePressure: (x, y) => buf[idxAt(x, y)] || 0,
            sampleVelocity: (x, y) => {
                let idx = idxAt(x, y);

                return {
                    u: buf[idx + 1] || 0,
                    v: buf[idx + 2] || 0
                }
            }
        }
    }

    /**
     * @summary Clears smoothing buffers and recorded polar trace when resetting flow or swapping obstacle.
     * @param {Boolean} [clearPolar=false] True to clear swept polar points as well
     */
    reset(clearPolar=false) {
        let me = this;

        me.set({
            lastSampleMs   : 0,
            lastWakeSign   : 0,
            lastZeroCrossMs: 0,
            latest         : null,
            strouhal       : 0
        });

        if (clearPolar) {
            me.polarCurves.clear()
        }
    }

    /**
     * @summary Computes or returns the latest throttled aerodynamic telemetry snapshot.
     * @param {Object} data Frame sampling context
     * @param {Object|null} data.cpu CPU solver instance
     * @param {Boolean} data.fallback True on CPU fallback
     * @param {Boolean} [data.force=false] Bypass throttle interval
     * @param {WebGL2RenderingContext|null} data.gl WebGL2 context
     * @param {Object|null} data.glState Renderer GL state
     * @param {Number} data.now Timestamp in milliseconds
     * @param {Function|null} [data.runProbe=null] Callback executing the GPU 16x8 probe pass
     * @param {Object} data.settings Active tunnel settings
     * @returns {Object}
     */
    sample({cpu, fallback, force=false, gl, glState, now, runProbe=null, settings}) {
        let me       = this,
            obstacle = settings.obstacle || 'airfoil',
            profile  = settings.profile  || '2412',
            curveKey = `${obstacle}:${profile}`;

        if (curveKey !== me.curveKey) {
            me.curveKey = curveKey;
            force       = true
        }

        if (!force && me.latest && now - me.lastSampleMs < me.sampleIntervalMs) {
            return me.latest
        }

        let field    = me.makeFieldSampler({cpu, fallback, gl, glState, runProbe}),
            measured = obstacle === 'cylinder'
                ? me.integrateCylinder({field, settings})
                : obstacle === 'venturi'
                    ? me.integrateVenturi({field, settings})
                    : me.integrateAirfoil({field, settings}),
            alpha     = force || !me.latest ? 1 : 0.35,
            cl        = me.smoothedCl + (measured.cl - me.smoothedCl) * alpha,
            cd        = me.smoothedCd + (measured.cd - me.smoothedCd) * alpha,
            ldRatio   = cl / Math.max(0.015, cd),
            wind      = Math.max(0.2, Number(settings.wind) || 1),
            viscosity = Math.max(0, Number(settings.viscosity) || 0.35),
            reynolds  = Math.round((wind * 120000) / (0.12 + viscosity * 1.8));

        me.updateStrouhal({field, now, settings});

        let roundCl = Math.round(cl * 1000) / 1000,
            roundCd = Math.round(cd * 1000) / 1000,
            roundLd = Math.round(ldRatio * 100) / 100,
            angle   = Math.round(Number(settings.angle) || 0);

        if (obstacle === 'airfoil') {
            if (!me.polarCurves.has(curveKey)) {
                me.polarCurves.set(curveKey, new Map())
            }

            me.polarCurves.get(curveKey).set(angle, {
                angle,
                cd     : roundCd,
                cl     : roundCl,
                ldRatio: roundLd,
                stall  : measured.stall
            })
        }

        let {peakLd, polarPoints} = me.buildPolarSummary(curveKey),
            snapshot              = {
                angle,
                cd             : roundCd,
                cl             : roundCl,
                ldRatio        : roundLd,
                obstacle,
                peakLd,
                polarPoints,
                pressureSamples: measured.pressureSamples,
                profile,
                reynolds,
                stall          : measured.stall,
                strouhal       : Math.round(me.strouhal * 1000) / 1000,
                wind
            };

        me.set({
            lastSampleMs: now,
            latest      : snapshot,
            smoothedCd  : cd,
            smoothedCl  : cl
        });

        return snapshot
    }

    /**
     * @summary Tracks wake transverse velocity zero-crossings to estimate Strouhal shedding number.
     * @param {Object} data Wake probe inputs
     * @param {Object} data.field Field sampler
     * @param {Number} data.now Timestamp in milliseconds
     * @param {Object} data.settings Active tunnel settings
     * @protected
     */
    updateStrouhal({field, now, settings}) {
        let me      = this,
            wind    = Math.max(0.2, Number(settings.wind) || 1),
            wakeVel = field.sampleVelocity(0.58, 0.5),
            sign    = wakeVel.v > 0.015 ? 1 : wakeVel.v < -0.015 ? -1 : 0;

        if (sign && me.lastWakeSign && sign !== me.lastWakeSign) {
            if (me.lastZeroCrossMs > 0) {
                let halfPeriodSec = (now - me.lastZeroCrossMs) / 1000;

                if (halfPeriodSec > 0.05 && halfPeriodSec < 4) {
                    let freq = 0.5 / halfPeriodSec,
                        d    = settings.obstacle === 'cylinder' ? CYLINDER_R * 2 : AIRFOIL_CHORD * 0.35,
                        raw  = Math.min(0.45, Math.max(0.02, (freq * d) / wind));

                    me.strouhal = me.strouhal ? me.strouhal * 0.7 + raw * 0.3 : raw
                }
            }

            me.lastZeroCrossMs = now
        }

        if (sign) {
            me.lastWakeSign = sign
        } else if (settings.obstacle === 'cylinder' && me.strouhal === 0) {
            me.strouhal = 0.20
        }
    }
}

export default Neo.setupClass(AeroTelemetry);
