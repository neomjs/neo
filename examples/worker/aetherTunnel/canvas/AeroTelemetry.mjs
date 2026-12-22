import Base        from '../../../../src/core/Base.mjs';
import FluidSolver from './FluidSolver.mjs';

const
    AIRFOIL_CHORD      = 0.36,
    AIRFOIL_CX         = 0.38,
    AIRFOIL_CY         = 0.5,
    CYLINDER_CX        = 0.28,
    CYLINDER_CY        = 0.5,
    CYLINDER_R         = 0.07,
    PRESSURE_SCALE_CPU = 6.0,
    PRESSURE_SCALE_GPU = 2.6,
    PROBE_ROI          = [0.12, 0.2, 0.72, 0.8],
    STALL_SPEED_RATIO  = 0.28, // averaged `aftSpeed` below which the airfoil counts as stalled
    STATION_COUNT      = 16;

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
         * Minimum milliseconds between solver field readbacks (~5.5 Hz).
         * @member {Number} sampleIntervalMs=180
         */
        sampleIntervalMs: 180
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
     * Sized to the solver's probe target on the first readback.
     * @member {Float32Array|null} probeBuf=null
     * @protected
     */
    probeBuf = null
    /**
     * @member {Boolean} readbackBlocked=false
     * @protected
     */
    readbackBlocked = false
    /**
     * @member {Number} smoothedAftSpeed=0
     * @protected
     */
    smoothedAftSpeed = 0
    /**
     * @member {Number} smoothedCd=0
     * @protected
     */
    smoothedCd = 0
    /**
     * @member {Number} smoothedCl=0
     * @protected
     */
    smoothedCl = 0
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
     * @summary Computes an independent thin-airfoil analytic reference estimate kept separate from solver telemetry.
     * @param {Object} settings Active tunnel settings
     * @returns {Object|null}
     * @protected
     */
    computeAnalyticReference(settings) {
        if ((settings.obstacle || 'airfoil') !== 'airfoil') {
            return null
        }

        let angle       = Number(settings.angle) || 0,
            profile     = settings.profile || '2412',
            viscosity   = this.resolveViscosity(settings),
            camberPct   = Number(profile[0]) / 100,
            zeroLiftDeg = -camberPct * 115,
            effRad      = (angle - zeroLiftDeg) * Math.PI / 180,
            stallDeg    = profile === '2412' ? 16.5 : 14.5,
            excessDeg   = Math.max(0, Math.abs(angle) - stallDeg),
            stallDrop   = excessDeg > 0 ? Math.min(0.62, 0.055 * excessDeg + 0.004 * excessDeg * excessDeg) : 0,
            cl          = Math.max(-1.4, Math.min(1.85, 2 * Math.PI * Math.sin(effRad) * (1 - stallDrop) * 0.84)),
            cd          = 0.016 + viscosity * 0.022 + (cl * cl) / (Math.PI * 5.2) +
                (excessDeg > 0 ? 0.028 * excessDeg + 0.0022 * excessDeg * excessDeg : 0),
            ldRatio     = cd > 0.001 ? cl / cd : 0;

        return {
            cd     : Math.round(cd * 1000) / 1000,
            cl     : Math.round(cl * 1000) / 1000,
            ldRatio: Math.round(ldRatio * 100) / 100
        }
    }

    /**
     * @summary Integrates airfoil lift, drag, and rear-half flow speed directly from the solver pressure and velocity fields.
     *
     * `aftSpeed` is the mean streamwise speed above the rear half of the slower surface, relative to the wind. It stays
     * high while the flow follows the surface and drops towards zero, or below, once a recirculation bubble sits there.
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
            pressureScale   = field.pressureScale || PRESSURE_SCALE_CPU,
            rad             = -angle * Math.PI / 180,
            cosR            = Math.cos(rad),
            sinR            = Math.sin(rad),
            offset          = 0.024,
            aftOffset       = 0.13,
            fxSum           = 0,
            fySum           = 0,
            aftCount        = 0,
            aftLower        = 0,
            aftUpper        = 0,
            pressureSamples = [],
            uSq             = wind * wind,
            qDyn            = 0.5 * uSq,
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
                cpUpper  = (pUpper / qDyn) * pressureScale,
                cpLower  = (pLower / qDyn) * pressureScale;

            fxSum += (-cpUpper * uNx - cpLower * lNx) * ds;
            fySum += (-cpUpper * uNy - cpLower * lNy) * ds;

            if (s > 0.5) {
                let extra = aftOffset - offset;

                aftCount++;
                aftLower += field.sampleVelocity(lx + lNx * extra * 0.5, ly + lNy * extra).u;
                aftUpper += field.sampleVelocity(ux + uNx * extra * 0.5, uy + uNy * extra).u
            }

            pressureSamples.push({
                cpLower: Math.round(cpLower * 100) / 100,
                cpUpper: Math.round(cpUpper * 100) / 100,
                x      : Math.round(s * 100) / 100
            })
        }

        let wakeDeficit = 0;

        for (let j = 0; j < 12; j++) {
            let wy    = 0.25 + (j / 11) * 0.5,
                wVel  = field.sampleVelocity(0.64, wy),
                ratio = Math.max(0, Math.min(1, wVel.u / wind));

            wakeDeficit += ratio * (1 - ratio) * (0.5 / 11)
        }

        let wakeDrag   = (2 * wakeDeficit) / AIRFOIL_CHORD,
            aftSpeed   = Math.min(aftLower, aftUpper) / (aftCount * wind),
            cl         = Math.max(-1.85, Math.min(1.85, fySum)),
            cdPressure = Math.max(0, fxSum) * 0.85,
            cd         = Math.max(0, Math.min(1.25, cdPressure + wakeDrag * 0.30));

        return {aftSpeed, cd, cl, pressureSamples}
    }

    /**
     * @summary Integrates bluff-body drag and oscillating vortex lift directly from the solver fields around the cylinder.
     * @param {Object} data Sampling inputs
     * @param {Object} data.field Field sampler `{samplePressure, sampleVelocity}`
     * @param {Object} data.settings Active tunnel settings
     * @returns {Object}
     * @protected
     */
    integrateCylinder({field, settings}) {
        let wind            = Math.max(0.2, Number(settings.wind) || 1),
            pressureScale   = field.pressureScale || PRESSURE_SCALE_CPU,
            qDyn            = 0.5 * wind * wind,
            fxSum           = 0,
            fySum           = 0,
            wakeDeficit     = 0,
            pressureSamples = [];

        for (let i = 0; i < STATION_COUNT; i++) {
            let theta = (i / STATION_COUNT) * Math.PI * 2,
                nx    = Math.cos(theta),
                ny    = Math.sin(theta),
                sx    = CYLINDER_CX + nx * (CYLINDER_R + 0.02) * 0.5,
                sy    = CYLINDER_CY + ny * (CYLINDER_R + 0.02),
                p     = field.samplePressure(sx, sy),
                cp    = (p / qDyn) * pressureScale;

            fxSum += (-cp * nx) / STATION_COUNT;
            fySum += (-cp * ny) / STATION_COUNT;

            if (i < STATION_COUNT / 2) {
                pressureSamples.push({
                    cpLower: Math.round(cp * 100) / 100,
                    cpUpper: Math.round(-cp * 100) / 100,
                    x      : Math.round((i / (STATION_COUNT / 2)) * 100) / 100
                })
            }
        }

        for (let j = 0; j < 12; j++) {
            let wy    = 0.3 + (j / 11) * 0.4,
                wVel  = field.sampleVelocity(0.48, wy),
                ratio = Math.max(0, Math.min(1, wVel.u / wind));

            wakeDeficit += ratio * (1 - ratio) * (0.4 / 11)
        }

        let wakeDrag = (2 * wakeDeficit) / (CYLINDER_R * 2),
            wakeVel  = field.sampleVelocity(0.52, 0.5),
            cl       = Math.max(-1.2, Math.min(1.2, fySum + (wakeVel.v / wind) * 0.45)),
            cd       = Math.max(0, Math.min(1.85, Math.max(0, fxSum) * 0.85 + wakeDrag * 1.6));

        return {aftSpeed: 1, cd, cl, pressureSamples}
    }

    /**
     * @summary Integrates throat pressure drop and acceleration directly from the solver fields across the Venturi nozzle.
     * @param {Object} data Sampling inputs
     * @param {Object} data.field Field sampler `{samplePressure, sampleVelocity}`
     * @param {Object} data.settings Active tunnel settings
     * @returns {Object}
     * @protected
     */
    integrateVenturi({field, settings}) {
        let wind            = Math.max(0.2, Number(settings.wind) || 1),
            pressureScale   = field.pressureScale || PRESSURE_SCALE_CPU,
            qDyn            = 0.5 * wind * wind,
            pInlet          = field.samplePressure(0.16, 0.5),
            pThroat         = field.samplePressure(0.46, 0.5),
            vThroat         = field.sampleVelocity(0.46, 0.5),
            speedRatio      = Math.hypot(vThroat.u, vThroat.v) / wind,
            dpNorm          = Math.max(0, pInlet - pThroat) / qDyn,
            accel           = Math.max(0, speedRatio - 1),
            cd              = Math.max(0, Math.min(1.25, dpNorm * pressureScale * 2 + accel * 1.4)),
            pressureSamples = [];

        for (let i = 0; i < STATION_COUNT; i++) {
            let s  = 0.14 + (i / (STATION_COUNT - 1)) * 0.68,
                p  = field.samplePressure(s, 0.5),
                cp = (p / qDyn) * pressureScale;

            pressureSamples.push({
                cpLower: Math.round(cp * 100) / 100,
                cpUpper: Math.round(cp * 100) / 100,
                x      : Math.round(((s - 0.14) / 0.68) * 100) / 100
            })
        }

        return {aftSpeed: 1, cd, cl: 0, pressureSamples}
    }

    /**
     * @summary Builds a unified `(x, y)` sampler over the GPU probe target or CPU arrays, returning `null` when no live probe is available.
     * @param {Object} data Solver references
     * @param {Object|null} data.cpu CPU solver instance
     * @param {Boolean} data.fallback True when running on CPU fallback
     * @param {WebGL2RenderingContext|null} data.gl WebGL2 context
     * @param {Object|null} data.glState Renderer GL state
     * @param {Function|null} [data.runProbe=null] Callback running the GPU probe pass
     * @returns {Object|null}
     * @protected
     */
    makeFieldSampler({cpu, fallback, gl, glState, runProbe=null}) {
        let me = this;

        if (fallback && cpu) {
            return {
                pressureScale : PRESSURE_SCALE_CPU,
                samplePressure: (x, y) => cpu.sample({field: cpu.pressure, x, y}),
                sampleVelocity: (x, y) => ({
                    u: cpu.sample({field: cpu.u, x, y}),
                    v: cpu.sample({field: cpu.v, x, y})
                })
            }
        }

        if (!gl || !glState?.probe || !runProbe || me.readbackBlocked) {
            return null
        }

        let {height, width} = glState.probe,
            size            = width * height * 4;

        if (me.probeBuf?.length !== size) {
            me.probeBuf = new Float32Array(size)
        }

        try {
            runProbe(PROBE_ROI);
            gl.bindFramebuffer(gl.FRAMEBUFFER, glState.probe.fbo);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, me.probeBuf);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        } catch {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            me.readbackBlocked = true;

            return null
        }

        let buf        = me.probeBuf,
            rx0        = PROBE_ROI[0],
            ry0        = PROBE_ROI[1],
            rxW        = PROBE_ROI[2] - rx0,
            ryH        = PROBE_ROI[3] - ry0,
            sampleChan = (x, y, channel) => {
                let nx  = Math.max(0, Math.min(1, (x - rx0) / rxW)),
                    ny  = Math.max(0, Math.min(1, (y - ry0) / ryH)),
                    gx  = Math.max(0, Math.min(width  - 1.0001, nx * width  - 0.5)),
                    gy  = Math.max(0, Math.min(height - 1.0001, ny * height - 0.5)),
                    x0  = Math.floor(gx),
                    y0  = Math.floor(gy),
                    x1  = Math.min(width  - 1, x0 + 1),
                    y1  = Math.min(height - 1, y0 + 1),
                    fx  = gx - x0,
                    fy  = gy - y0,
                    i00 = (y0 * width + x0) * 4 + channel,
                    i10 = (y0 * width + x1) * 4 + channel,
                    i01 = (y1 * width + x0) * 4 + channel,
                    i11 = (y1 * width + x1) * 4 + channel;

                return (buf[i00] || 0) * (1 - fx) * (1 - fy) +
                    (buf[i10] || 0) * fx * (1 - fy) +
                    (buf[i01] || 0) * (1 - fx) * fy +
                    (buf[i11] || 0) * fx * fy
            };

        return {
            pressureScale : PRESSURE_SCALE_GPU,
            samplePressure: (x, y) => sampleChan(x, y, 0),
            sampleVelocity: (x, y) => ({
                u: sampleChan(x, y, 1),
                v: sampleChan(x, y, 2)
            })
        }
    }

    /**
     * @summary Clears smoothing buffers and recorded polar trace when resetting flow or swapping obstacle.
     * @param {Boolean} [clearPolar=false] True to clear swept polar points as well
     */
    reset(clearPolar=false) {
        let me = this;

        me.set({
            lastSampleMs    : 0,
            lastWakeSign    : 0,
            lastZeroCrossMs : 0,
            latest          : null,
            smoothedAftSpeed: 0,
            smoothedCd      : 0,
            smoothedCl      : 0,
            strouhal        : 0
        });

        if (clearPolar) {
            me.polarCurves.clear()
        }
    }

    /**
     * @summary Resolves viscosity while preserving valid zero viscosity (`0`).
     * @param {Object} settings Tunnel settings
     * @returns {Number}
     * @protected
     */
    resolveViscosity(settings) {
        let raw   = settings?.viscosity,
            value = raw === undefined || raw === null || raw === '' ? NaN : Number(raw);

        return Number.isFinite(value) ? Math.max(0, value) : 0.35
    }

    /**
     * @summary Computes or returns the latest throttled aerodynamic telemetry snapshot.
     * @param {Object} data Frame sampling context
     * @param {Object|null} data.cpu CPU solver instance
     * @param {Boolean} data.fallback True on CPU fallback
     * @param {Boolean} [data.force=false] Bypass throttle interval, without restarting the running averages
     * @param {WebGL2RenderingContext|null} data.gl WebGL2 context
     * @param {Object|null} data.glState Renderer GL state
     * @param {Number} data.now Timestamp in milliseconds
     * @param {Function|null} [data.runProbe=null] Callback executing the GPU probe pass
     * @param {Object} data.settings Active tunnel settings
     * @param {Number} [data.settingsRevision=0] Monotonic revision tying this observation to one settings state
     * @returns {Object}
     */
    sample({cpu, fallback, force=false, gl, glState, now, runProbe=null, settings, settingsRevision=0}) {
        let me           = this,
            obstacle     = settings.obstacle || 'airfoil',
            profile      = settings.profile  || '2412',
            curveKey     = `${obstacle}:${profile}`,
            curveChanged = curveKey !== me.curveKey;

        if (curveChanged) {
            me.curveKey = curveKey;
            force       = true
        }

        if (!force && me.latest && me.latest.settingsRevision === settingsRevision && now - me.lastSampleMs < me.sampleIntervalMs) {
            return me.latest
        }

        let wind          = Math.max(0.2, Number(settings.wind) || 1),
            viscosity     = me.resolveViscosity(settings),
            reynolds      = Math.round((wind * 120000) / (0.12 + viscosity * 1.8)),
            angle         = Math.round(Number(settings.angle) || 0),
            reference     = me.computeAnalyticReference(settings),
            settingsClone = {
                angle,
                mode     : settings.mode || 'smoke',
                obstacle,
                profile,
                viscosity,
                vorticity: Number.isFinite(Number(settings.vorticity)) ? Number(settings.vorticity) : 18,
                wind
            },
            field         = me.makeFieldSampler({cpu, fallback, gl, glState, runProbe});

        if (!field) {
            let {peakLd, polarPoints} = me.buildPolarSummary(curveKey),
                unavailable           = {
                    angle,
                    available        : false,
                    cd               : null,
                    cl               : null,
                    ldRatio          : null,
                    obstacle,
                    peakLd,
                    polarPoints,
                    pressureSamples  : [],
                    profile,
                    reference,
                    reynolds,
                    settings         : settingsClone,
                    settingsRevision,
                    stall            : false,
                    strouhal         : null,
                    unavailableReason: me.readbackBlocked ? 'GPU probe readback blocked' : 'Solver probe unavailable',
                    wind
                };

            me.set({
                lastSampleMs: now,
                latest      : unavailable
            });

            return unavailable
        }

        let measured = obstacle === 'cylinder'
                ? me.integrateCylinder({field, settings})
                : obstacle === 'venturi'
                    ? me.integrateVenturi({field, settings})
                    : me.integrateAirfoil({field, settings}),
            restart  = curveChanged || !me.latest?.available || me.latest.settingsRevision !== settingsRevision,
            smooth   = (average, value) => restart ? value : average + (value - average) * 0.35,
            aftSpeed = smooth(me.smoothedAftSpeed, measured.aftSpeed),
            cl       = smooth(me.smoothedCl, measured.cl),
            cd       = smooth(me.smoothedCd, measured.cd),
            ldRatio  = cd > 0.001 ? cl / cd : 0,
            stall    = aftSpeed < STALL_SPEED_RATIO;

        me.updateStrouhal({field, now, settings});

        let roundCl = Math.round(cl * 1000) / 1000,
            roundCd = Math.round(cd * 1000) / 1000,
            roundLd = Math.round(ldRatio * 100) / 100;

        if (obstacle === 'airfoil') {
            if (!me.polarCurves.has(curveKey)) {
                me.polarCurves.set(curveKey, new Map())
            }

            me.polarCurves.get(curveKey).set(angle, {
                angle,
                cd     : roundCd,
                cl     : roundCl,
                ldRatio: roundLd,
                stall
            })
        }

        let {peakLd, polarPoints} = me.buildPolarSummary(curveKey),
            snapshot              = {
                angle,
                available      : true,
                cd             : roundCd,
                cl             : roundCl,
                ldRatio        : roundLd,
                obstacle,
                peakLd,
                polarPoints,
                pressureSamples: measured.pressureSamples,
                profile,
                reference,
                reynolds,
                settings       : settingsClone,
                settingsRevision,
                stall,
                strouhal       : Math.round(me.strouhal * 1000) / 1000,
                wind
            };

        me.set({
            lastSampleMs    : now,
            latest          : snapshot,
            smoothedAftSpeed: aftSpeed,
            smoothedCd      : cd,
            smoothedCl      : cl
        });

        return snapshot
    }

    /**
     * @summary Tracks wake transverse velocity zero-crossings to measure Strouhal shedding number.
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
        }
    }
}

export default Neo.setupClass(AeroTelemetry);
