import ComponentController from '../../../src/controller/Component.mjs';
import KleinianMath        from './KleinianMath.mjs';

/**
 * @summary Controller for the Indra's Pearls viewport, coordinating curated preset switches, continuous
 * real/imaginary parameter sliders across Grandma and Maskit slices, orbit playback, pearl and isometric
 * circle overlays, keyboard shortcuts, and live `SL(2, C)` telemetry formatting.
 *
 * @class Neo.examples.component.kleinianPearls.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.kleinianPearls.ViewportController'
         * @protected
         */
        className: 'Neo.examples.component.kleinianPearls.ViewportController'
    }

    /**
     * Guards slider value updates during atomic cross-mode bound switches.
     * @member {Boolean} syncingSliders=false
     * @protected
     */
    syncingSliders = false

    /**
     * @summary Applies a parameter slider update (`paramRe` or `paramIm`) onto the reactive StateProvider.
     * @param {Object} data           Slider update payload.
     * @param {Object} data.component Slider instance carrying `paramKey`.
     * @param {Number} data.nextValue Next numeric coordinate value.
     * @protected
     */
    applyParamSliderValue({component, nextValue}) {
        let me  = this,
            key = component?.paramKey;

        if (me.syncingSliders || !key || !Number.isFinite(nextValue)) {
            return
        }

        let sp      = me.getStateProvider(),
            mode    = sp.getData('mode'),
            clamped = KleinianMath.clampParam({
                im: key === 'paramIm' ? nextValue : sp.getData('paramIm'),
                mode,
                re: key === 'paramRe' ? nextValue : sp.getData('paramRe')
            }),
            val     = Number((key === 'paramRe' ? clamped.re : clamped.im).toFixed(3));

        if (Math.abs(sp.getData(key) - val) > 1e-4) {
            sp.setData({[key]: val, playing: false})
        }
    }

    /**
     * @summary Formats a CanvasWorker telemetry snapshot into a concise `SL(2, C)` status readout.
     * @param {Object} data Telemetry payload from {@link Neo.examples.component.kleinianPearls.canvas.Renderer#getTelemetry}.
     * @returns {String}
     * @protected
     */
    formatTelemetry(data) {
        let sliceText = data.mode === 'maskit'
                ? `Maskit μ = ${KleinianMath.formatComplex({im: data.paramIm, re: data.paramRe}, 3)}`
                : `Grandma tₐ = ${KleinianMath.formatComplex({im: data.paramIm, re: data.paramRe}, 2)} · tₐᵦ = ${KleinianMath.formatComplex(data.tab, 2)}`,
            pearlInfo = data.hoveredPearl
                ? ` · hover ${data.hoveredPearl.word || 'H₁'} (r=${data.hoveredPearl.r.toFixed(4)}${data.mode === 'maskit' ? `, κ=${data.hoveredPearl.curvature.toFixed(2)}` : ''})`
                : '';

        return `${sliceText} · tr([a,b]) = −2 · Λ ${data.limitPoints} pts · ${data.pearlCount} pearls · ${data.zoom.toFixed(2)}×${pearlInfo}`
    }

    /**
     * @summary Handles keyboard actions emitted by the focused `KleinianCanvas` (`Space`, `R`, `1`–`6`).
     * @param {Object} data Action event payload.
     */
    async onCanvasKeyAction(data) {
        let me = this;

        if (data.action === 'togglePlay') {
            me.onTogglePlay()
        } else if (data.action === 'reset') {
            await me.onResetClick()
        } else if (data.action === 'presetIndex') {
            let preset = KleinianMath.presets[data.index];

            preset && me.onPresetChange({value: preset.id})
        }
    }

    /**
     * @summary Pauses orbit playback when the user grabs the parameter slice directly.
     */
    onCanvasPointerInteract() {
        let sp = this.getStateProvider();

        if (sp.getData('playing')) {
            sp.setData('playing', false)
        }
    }

    /**
     * @summary Commits a parameter slider value change.
     * @param {Object} data Slider change event payload.
     */
    onParamSliderChange(data) {
        this.applyParamSliderValue({component: data.component, nextValue: data.value})
    }

    /**
     * @summary Streams live parameter updates during continuous slider dragging.
     * @param {Object} data Slider drag event payload.
     */
    onParamSliderDrag(data) {
        this.applyParamSliderValue({component: data.component, nextValue: data.rawValue})
    }

    /**
     * @summary Switches the active Kleinian preset and atomically updates slider bounds, mode, and coordinates.
     * @param {Object} data       Segmented change payload.
     * @param {String} data.value Selected preset id.
     */
    onPresetChange({value}) {
        if (!value) {
            return
        }

        let me     = this,
            preset = KleinianMath.getPreset(value);

        me.syncSliderBounds({mode: preset.mode, paramIm: preset.paramIm, paramRe: preset.paramRe});
        me.getStateProvider().setData({
            announcementText: `Preset ${preset.label}.`,
            mode            : preset.mode,
            paramIm         : preset.paramIm,
            paramRe         : preset.paramRe,
            playing         : preset.playing,
            preset          : preset.id
        })
    }

    /**
     * @summary Resets the active preset back to its canonical parameter coordinates, view zoom, and playback state.
     */
    async onResetClick() {
        let me     = this,
            sp     = me.getStateProvider(),
            preset = KleinianMath.getPreset(sp.getData('preset')),
            data   = await me.getReference('canvas').resetPreset();

        if (data) {
            me.syncSliderBounds({mode: preset.mode, paramIm: preset.paramIm, paramRe: preset.paramRe});
            sp.setData({
                announcementText: `Reset ${preset.label}.`,
                mode            : preset.mode,
                paramIm         : preset.paramIm,
                paramRe         : preset.paramRe,
                playing         : Boolean(data.playing)
            })
        }
    }

    /**
     * @summary Updates telemetry readout and syncs canvas-driven preset clicks, parameter drags, and orbit playback state back to the provider.
     * @param {Object} data           Telemetry event payload.
     * @param {Object} data.telemetry Snapshot from the CanvasWorker.
     */
    onTelemetry({telemetry}) {
        let me       = this,
            sp       = me.getStateProvider(),
            sliderRe = me.getReference('slider-re'),
            sliderIm = me.getReference('slider-im'),
            updates  = {telemetryText: me.formatTelemetry(telemetry)};

        if (telemetry.presetId && telemetry.presetId !== sp.getData('preset')) {
            let preset = KleinianMath.getPreset(telemetry.presetId);

            me.syncSliderBounds({mode: telemetry.mode, paramIm: telemetry.paramIm, paramRe: telemetry.paramRe});
            updates.announcementText = `Preset ${preset.label}.`;
            updates.mode             = telemetry.mode;
            updates.paramIm          = Number(telemetry.paramIm.toFixed(3));
            updates.paramRe          = Number(telemetry.paramRe.toFixed(3));
            updates.playing          = Boolean(telemetry.playing);
            updates.preset           = telemetry.presetId
        } else {
            if (Boolean(telemetry.playing) !== sp.getData('playing')) {
                updates.playing = Boolean(telemetry.playing)
            }

            if (telemetry.mode === sp.getData('mode') && !sliderRe?.activeDrag && !sliderIm?.activeDrag) {
                let nr = Number(telemetry.paramRe.toFixed(3)),
                    ni = Number(telemetry.paramIm.toFixed(3));

                if (Math.abs(sp.getData('paramRe') - nr) > 1e-4) {
                    updates.paramRe = nr
                }

                if (Math.abs(sp.getData('paramIm') - ni) > 1e-4) {
                    updates.paramIm = ni
                }
            }
        }

        sp.setData(updates)
    }

    /**
     * @summary Toggles generator isometric circles `I(a), I(b), I(A), I(B)` and commutator markers.
     */
    onToggleIsometric() {
        let sp = this.getStateProvider();

        sp.setData('showIsometric', !sp.getData('showIsometric'))
    }

    /**
     * @summary Toggles the closed fractal limit curve `Lambda(Gamma)`.
     */
    onToggleLimit() {
        let sp = this.getStateProvider();

        sp.setData('showLimit', !sp.getData('showLimit'))
    }

    /**
     * @summary Toggles the nested Hermitian pearls layer.
     */
    onTogglePearls() {
        let sp = this.getStateProvider();

        sp.setData('showPearls', !sp.getData('showPearls'))
    }

    /**
     * @summary Toggles smooth parameter orbit playback (`Play` / `Pause`).
     */
    onTogglePlay() {
        let sp      = this.getStateProvider(),
            playing = !sp.getData('playing');

        sp.setData({
            announcementText: `Parameter orbit ${playing ? 'running' : 'paused'}.`,
            playing
        })
    }

    /**
     * @summary Atomically updates both sliders' bounds and values before cross-mode `StateProvider` updates so
     * `Slider#reconcileValueWithBounds` never clamps incoming coordinates against stale bounds.
     * @param {Object} data         Target slice state.
     * @param {String} data.mode    Target slice mode.
     * @param {Number} data.paramIm Target imaginary coordinate.
     * @param {Number} data.paramRe Target real coordinate.
     * @protected
     */
    syncSliderBounds({mode, paramIm, paramRe}) {
        let me       = this,
            bounds   = KleinianMath.bounds[mode] || KleinianMath.bounds.grandma,
            sliderRe = me.getReference('slider-re'),
            sliderIm = me.getReference('slider-im');

        me.syncingSliders = true;
        sliderRe?.set({maxValue: bounds.reMax, minValue: bounds.reMin, value: paramRe});
        sliderIm?.set({maxValue: bounds.imMax, minValue: bounds.imMin, value: paramIm});
        me.syncingSliders = false
    }
}

export default Neo.setupClass(ViewportController);
