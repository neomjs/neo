import ComponentController from '../../../src/controller/Component.mjs';
import HopfMath            from './HopfMath.mjs';

/**
 * @summary Controller for the Hopf Fibration (`S³ → S²`) viewport, coordinating preset selection,
 * `ψ` and `θ` slider updates, `3D Spin` / `4D Flow` / `Torus` / `Paint S²` toggles, painted-curve
 * clearing, preset reset, keyboard shortcuts, and mathematical telemetry formatting.
 *
 * Keeps the App Worker strictly decoupled from `canvas/*` modules while synchronizing worker-mutated
 * angles and painted counts back into {@link Neo.examples.component.hopfFibration.ViewportStateProvider}.
 *
 * @class Neo.examples.component.hopfFibration.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    /**
     * Upper radius threshold beyond which floating-point pole roundoff displays as an infinite straight pole line.
     * @member {Number} POLE_RADIUS_LIMIT=1e9
     * @static
     */
    static POLE_RADIUS_LIMIT = 1e9

    static config = {
        /**
         * @member {String} className='Neo.examples.component.hopfFibration.ViewportController'
         * @protected
         */
        className: 'Neo.examples.component.hopfFibration.ViewportController'
    }

    /**
     * @summary Applies a `psiDeg` or `thetaDeg` slider mutation onto the reactive StateProvider.
     * @param {Object} data           Slider mutation payload.
     * @param {Object} data.component Source slider component carrying `angleKey`.
     * @param {Number} data.nextValue Numeric slider value in degrees.
     * @protected
     */
    applyAngleSliderValue({component, nextValue}) {
        let key = component?.angleKey;

        if (!key || !Number.isFinite(nextValue)) {
            return
        }

        let sp      = this.getStateProvider(),
            clamped = key === 'psiDeg'
                ? Math.round(HopfMath.clampPsi(nextValue))
                : Math.round(HopfMath.clampTheta(nextValue));

        if (Math.abs(sp.getData(key) - clamped) > 1e-4) {
            sp.setData(key, clamped)
        }
    }

    /**
     * @summary Builds discrete mathematical telemetry segments for orphan-free flex-wrap rendering.
     * @param {Object} data Telemetry snapshot emitted by `HopfCanvas`.
     * @returns {String[]}
     * @protected
     */
    buildTelemetryParts(data) {
        let openCount   = Math.max(0, data.fiberCount - data.closedCount),
            countDetail = openCount > 0
                ? `${data.closedCount} closed ·\u00a0${openCount} pole transit`
                : `${data.closedCount} closed`,
            isTorusPreset = data.presetId === 'cliffordTori' || data.presetId === 'villarceauRibbon',
            isZeroPsi     = Math.abs(data.psiDeg) < 0.5,
            parts         = [
                `${data.presetLabel} (${data.fiberCount} fibers ·\u00a0${countDetail})`,
                `ψ=${Math.round(data.psiDeg)}°`
            ];

        if (data.presetId === 'hopfLink') {
            if (Number.isFinite(data.lk)) {
                parts.push(`lk=${data.lk >= 0 ? '+' : ''}${data.lk.toFixed(6)}`)
            }
        } else {
            parts.push(`θ=${Math.round(data.thetaDeg)}°`);

            if (isTorusPreset && isZeroPsi) {
                if (data.presetId === 'cliffordTori') {
                    parts.push(`mid\u00a0torus\u00a0R=${data.R.toFixed(2)}`, `r=${data.r.toFixed(2)}`)
                } else {
                    parts.push(`R=sec(θ/2)=${data.R.toFixed(2)}`, `r=tan(θ/2)=${data.r.toFixed(2)}`)
                }
            }
        }

        if (data.paintedCount > 0) {
            parts.push(`painted=${data.paintedCount}`)
        }

        if (data.activeInfo) {
            let {radius} = data.activeInfo,
                radTxt   = Number.isFinite(radius) && radius <= this.constructor.POLE_RADIUS_LIMIT
                    ? `ρ=${radius.toFixed(2)}`
                    : 'ρ=∞ (pole line)';

            parts.push(`hover θ=${data.activeInfo.thetaDeg.toFixed(1)}° φ=${data.activeInfo.phiDeg.toFixed(1)}° ${radTxt}`)
        }

        return parts
    }

    /**
     * @summary Formats a CanvasWorker telemetry snapshot into a concise mathematical status line.
     * @param {Object} data Telemetry snapshot emitted by `HopfCanvas`.
     * @returns {String}
     * @protected
     */
    formatTelemetry(data) {
        return this.buildTelemetryParts(data).join(' ·\u00a0')
    }

    /**
     * @summary Commits a `ψ` or `θ` slider change event.
     * @param {Object} data Slider change payload.
     */
    onAngleSliderChange(data) {
        this.applyAngleSliderValue({component: data.component, nextValue: data.value})
    }

    /**
     * @summary Streams live `ψ` or `θ` slider updates during continuous thumb dragging.
     * @param {Object} data Slider drag payload.
     */
    onAngleSliderDrag(data) {
        this.applyAngleSliderValue({component: data.component, nextValue: data.rawValue})
    }

    /**
     * @summary Handles keyboard actions emitted by the focused `HopfCanvas`.
     * @param {Object} data Key action payload.
     */
    async onCanvasKeyAction(data) {
        let me = this;

        if (data.action === 'toggleFlow4d') {
            me.onToggleFlow4d()
        } else if (data.action === 'toggleSpin3d') {
            me.onToggleSpin3d()
        } else if (data.action === 'toggleTorus') {
            me.onToggleTorus()
        } else if (data.action === 'togglePaintMode') {
            me.onTogglePaintMode()
        } else if (data.action === 'clearPainted') {
            await me.onClearPainted()
        } else if (data.action === 'reset') {
            await me.onResetClick()
        } else if (data.action === 'presetIndex') {
            let preset = HopfMath.presets[data.index];

            preset && me.onPresetChange({value: preset.id})
        }
    }

    /**
     * @summary Clears all user-painted `S²` fibers and announces the update.
     */
    async onClearPainted() {
        let me     = this,
            canvas = me.getReference('canvas'),
            data   = canvas ? await canvas.clearPainted() : null;

        me.getStateProvider().setData({
            announcementText: 'Cleared painted S² fibers.',
            paintedCount    : data ? data.paintedCount : 0
        })
    }

    /**
     * @summary Switches the active Hopf fibration preset and restores its canonical angles and torus toggle.
     * @param {Object} data       Preset change payload.
     * @param {String} data.value Target preset id.
     */
    onPresetChange({value}) {
        if (!value) {
            return
        }

        let preset = HopfMath.getPreset(value);

        this.getStateProvider().setData({
            announcementText: `Preset ${preset.label}.`,
            paintedCount    : 0,
            preset          : preset.id,
            psiDeg          : preset.psiDeg,
            showTorus       : preset.showTorus,
            thetaDeg        : preset.thetaDeg
        })
    }

    /**
     * @summary Resets the active preset, camera, angles, toggles, and painted fibers to canonical defaults.
     */
    async onResetClick() {
        let me     = this,
            sp     = me.getStateProvider(),
            preset = HopfMath.getPreset(sp.getData('preset')),
            canvas = me.getReference('canvas'),
            data   = canvas ? await canvas.resetPreset() : null;

        sp.setData({
            announcementText: `Reset ${preset.label}.`,
            flow4d          : false,
            paintedCount    : data ? data.paintedCount : 0,
            paintMode       : false,
            psiDeg          : preset.psiDeg,
            showTorus       : preset.showTorus,
            spin3d          : false,
            thetaDeg        : preset.thetaDeg
        })
    }

    /**
     * @summary Updates telemetry text, orphan-free flex-wrap segments, and worker-mutated angles/painted count.
     * @param {Object} data           Telemetry event payload.
     * @param {Object} data.telemetry Snapshot from `HopfCanvas`.
     */
    onTelemetry({telemetry}) {
        let me      = this,
            sp      = me.getStateProvider(),
            parts   = me.buildTelemetryParts(telemetry),
            updates = {telemetryText: parts.join(' ·\u00a0')};

        if (Number.isFinite(telemetry.psiDeg) && Math.abs(sp.getData('psiDeg') - telemetry.psiDeg) >= 0.05) {
            updates.psiDeg = telemetry.psiDeg
        }

        if (Number.isFinite(telemetry.thetaDeg) && Math.abs(sp.getData('thetaDeg') - telemetry.thetaDeg) >= 0.05) {
            updates.thetaDeg = telemetry.thetaDeg
        }

        if (Number.isFinite(telemetry.paintedCount) && sp.getData('paintedCount') !== telemetry.paintedCount) {
            updates.paintedCount = telemetry.paintedCount
        }

        for (let key of ['flow4d', 'paintMode', 'showTorus', 'spin3d']) {
            if (typeof telemetry[key] === 'boolean' && sp.getData(key) !== telemetry[key]) {
                updates[key] = telemetry[key]
            }
        }

        sp.setData(updates);
        me.syncTelemetryItems(parts)
    }

    /**
     * @summary Toggles continuous 4D left-isoclinic flow (`q_L(ψ)` Clifford torus eversion).
     */
    onToggleFlow4d() {
        let sp     = this.getStateProvider(),
            flow4d = !sp.getData('flow4d');

        sp.setData({
            announcementText: `4D isoclinic flow ${flow4d ? 'running' : 'paused'}.`,
            flow4d
        })
    }

    /**
     * @summary Toggles freehand `Paint S²` mode on the Left Base Sphere plate.
     */
    onTogglePaintMode() {
        let sp        = this.getStateProvider(),
            paintMode = !sp.getData('paintMode');

        sp.setData({
            announcementText: `Paint S² mode ${paintMode ? 'enabled' : 'disabled'}.`,
            paintMode
        })
    }

    /**
     * @summary Toggles continuous 3D camera orbit spin around the stereographic bundle.
     */
    onToggleSpin3d() {
        let sp     = this.getStateProvider(),
            spin3d = !sp.getData('spin3d');

        sp.setData({
            announcementText: `3D bundle spin ${spin3d ? 'running' : 'paused'}.`,
            spin3d
        })
    }

    /**
     * @summary Toggles the dynamic `SO(4)`-everting ghost Clifford torus wireframe mesh.
     */
    onToggleTorus() {
        let sp        = this.getStateProvider(),
            showTorus = !sp.getData('showTorus');

        sp.setData({
            announcementText: `Ghost Clifford torus ${showTorus ? 'shown' : 'hidden'}.`,
            showTorus
        })
    }

    /**
     * @summary Updates the telemetry bar's flex-wrapped `<span>` children so line wraps never start with a leading middot.
     * @param {String[]} parts Discrete telemetry phrases.
     * @protected
     */
    syncTelemetryItems(parts) {
        let bar = this.getReference('telemetry');

        if (bar) {
            bar.vdom.cn = parts.map((text, index) => ({
                cls: ['neo-hopf-fibration-telemetry-item'],
                id : `${bar.id}__seg-${index}`,
                tag: 'span',
                text
            }));
            bar.update()
        }
    }
}

export default Neo.setupClass(ViewportController);
