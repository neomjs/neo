import Component from '../../../src/controller/Component.mjs';
import Presets   from './Presets.mjs';

/**
 * @summary Studio controller coordinating presets, live apparatus parameters, pointer mode, and worker telemetry.
 *
 * @class Neo.examples.worker.resonanceTable.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.ViewportController'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.ViewportController'
    }

    /** @member {String} activePresetId='double-slit' */
    activePresetId = 'double-slit'
    /** @member {Number} damping=0.0022 */
    damping = 0.0022
    /**
     * @member {Object[]} elements=[]
     */
    elements = []
    /** @member {Boolean} isPlaying=true */
    isPlaying = true
    /** @member {String} pointerMode='move' */
    pointerMode = 'move'
    /** @member {String|null} selectedId=null */
    selectedId = null
    /** @member {Number|null} statsTimer=null */
    statsTimer = null
    /** @member {Boolean} syncingInspector=false */
    syncingInspector = false
    /** @member {String} vizMode='wave' */
    vizMode = 'wave'

    /**
     * @summary Loads a curated wave-physics preset and pushes its full geometry and wave reset to the Canvas Worker.
     * @param {String} presetId
     */
    applyPreset(presetId) {
        let me      = this,
            preset  = Presets.buildPreset(presetId),
            canvas  = me.getReference('bench-canvas'),
            caption = me.getReference('preset-caption');

        Object.assign(me, {
            activePresetId: preset.id,
            damping       : preset.damping,
            elements      : preset.elements,
            selectedId    : preset.selectedId,
            vizMode       : preset.vizMode
        });

        if (caption) {
            caption.text = preset.summary
        }

        me.syncPresetButtons();
        me.syncVizButtons();
        me.syncElementButtons();
        me.syncInspector();

        if (canvas) {
            canvas.setSimOptions({damping: me.damping, vizMode: me.vizMode});
            canvas.pushScene({clearWave: true, elements: me.elements, selectedId: me.selectedId})
        }
    }

    /**
     * @summary Clears the worker telemetry timer on destroy.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        if (me.statsTimer !== null) {
            clearInterval(me.statsTimer);
            me.statsTimer = null
        }

        super.destroy(...args)
    }

    /**
     * @summary Returns the currently selected tank element descriptor, if any.
     * @returns {Object|null}
     * @protected
     */
    getSelectedElement() {
        return this.elements.find(el => el.id === this.selectedId) || null
    }

    /**
     * @summary Updates the selected rotatable element's angle from the inspector slider.
     * @param {Object} data
     */
    onAngleChange({value}) {
        if (this.syncingInspector) return;
        this.updateSelectedElement({angle: Number(value)})
    }

    /**
     * @summary Handles element selection initiated by pointer click inside `BenchCanvas`.
     * @param {Object} data
     */
    onCanvasElementSelect({id}) {
        let me = this;

        me.selectedId = id;
        me.syncElementButtons();
        me.syncInspector();
        me.getReference('bench-canvas')?.pushScene({elements: me.elements, selectedId: me.selectedId})
    }

    /**
     * @summary Applies continuous drag-move or handle-rotate updates coming from `BenchCanvas`.
     * @param {Object} data
     */
    onCanvasElementTransform({angle, id, x, y}) {
        let me    = this,
            patch = {};

        if (typeof angle === 'number') patch.angle = angle;
        if (typeof x === 'number')     patch.x     = x;
        if (typeof y === 'number')     patch.y     = y;

        me.selectedId = id;
        me.updateSelectedElement(patch)
    }

    /**
     * @summary Calms the wave field without resetting apparatus positions.
     */
    onClearTank() {
        this.getReference('bench-canvas')?.clearWave()
    }

    /**
     * @summary Loads the opening Double-Slit preset and starts the 1 Hz worker stats heartbeat.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me = this;

        me.applyPreset('double-slit');

        me.statsTimer = setInterval(() => {
            me.pollWorkerStats()
        }, 1000)
    }

    /**
     * @summary Updates global wave-tank damping from the inspector slider.
     * @param {Object} data
     */
    onDampingChange({value}) {
        if (this.syncingInspector) return;

        let me      = this,
            dampFld = me.getReference('field-damping');

        me.damping = Number(value) / 2000;

        if (dampFld) {
            dampFld.labelText = `Tank Damping · ${me.damping.toFixed(4)}`
        }

        me.getReference('bench-canvas')?.setSimOptions({damping: me.damping})
    }

    /**
     * @summary Selects an apparatus element from the inspector chip strip.
     * @param {Object} data
     */
    onElementButtonClick({component}) {
        this.onCanvasElementSelect({id: component.elementId})
    }

    /**
     * @summary Updates the selected emitter's drive frequency.
     * @param {Object} data
     */
    onFrequencyChange({value}) {
        if (this.syncingInspector) return;
        this.updateSelectedElement({frequency: Number(value) / 100})
    }

    /**
     * @summary Updates the selected emitter's phase offset (in radians).
     * @param {Object} data
     */
    onPhaseChange({value}) {
        if (this.syncingInspector) return;
        this.updateSelectedElement({phase: Number(value) * (Math.PI / 180)})
    }

    /**
     * @summary Switches canvas pointer mode between `'move'` (move elements + stir open water) and `'stir'` (stir only).
     * @param {Object} data
     */
    onPointerModeClick({component}) {
        let me     = this,
            mode   = component.pointerMode,
            canvas = me.getReference('bench-canvas');

        me.pointerMode = mode;

        if (canvas) {
            canvas.pointerMode = mode
        }

        me.getReference('mode-move')?.set({pressed: mode === 'move'});
        me.getReference('mode-stir')?.set({pressed: mode === 'stir'})
    }

    /**
     * @summary Switches to the clicked preset experiment.
     * @param {Object} data
     */
    onPresetClick({component}) {
        this.applyPreset(component.presetId)
    }

    /**
     * @summary Updates the selected refractive lens index (`1.20..2.30`).
     * @param {Object} data
     */
    onRefractiveIndexChange({value}) {
        if (this.syncingInspector) return;
        this.updateSelectedElement({refractiveIndex: Number(value) / 100})
    }

    /**
     * @summary Updates the selected baffle's slit spacing in millimeters.
     * @param {Object} data
     */
    onSlitGapChange({value}) {
        if (this.syncingInspector) return;
        this.updateSelectedElement({slitGap: Number(value)})
    }

    /**
     * @summary Toggles live PDE time-stepping in `Neo.worker.Canvas`.
     */
    onTogglePlay() {
        let me  = this,
            btn = me.getReference('play-toggle');

        me.isPlaying = !me.isPlaying;
        me.getReference('bench-canvas')?.setPlaying(me.isPlaying);

        btn?.set({
            iconCls: me.isPlaying ? 'fa fa-pause' : 'fa fa-play',
            pressed: !me.isPlaying,
            text   : me.isPlaying ? 'Pause' : 'Play'
        })
    }

    /**
     * @summary Switches the GPU shader display mode (`'wave'`, `'energy'`, `'phase'`).
     * @param {Object} data
     */
    onVizModeClick({component}) {
        let me = this;

        me.vizMode = component.vizMode;
        me.syncVizButtons();
        me.getReference('bench-canvas')?.setSimOptions({vizMode: me.vizMode})
    }

    /**
     * @summary Polls live FPS and solver dimensions from `Neo.worker.Canvas` into the header badge.
     * @protected
     */
    async pollWorkerStats() {
        let me     = this,
            canvas = me.getReference('bench-canvas'),
            badge  = me.getReference('worker-badge');

        if (!canvas || !badge || me.component?.isDestroyed) {
            return
        }

        let stats = await canvas.getStats();

        if (!stats || me.component?.isDestroyed) {
            return
        }

        let backend = stats.gpuFbo ? 'GPU FBO' : 'Worker PDE';
        badge.text = `${stats.fps || 60} fps · ${stats.gridW}×${stats.gridH} ${backend}`
    }

    /**
     * @summary Rebuilds the compact element selector buttons inside the inspector rail.
     * @protected
     */
    syncElementButtons() {
        let me   = this,
            list = me.getReference('element-chips');

        if (!list) {
            return
        }

        list.removeAll();
        list.add(me.elements.map(el => ({
            cls      : ['resonance-chip-btn', ...(el.id === me.selectedId ? ['is-selected'] : [])],
            elementId: el.id,
            flex     : 'none',
            handler  : 'onElementButtonClick',
            ntype    : 'button',
            text     : el.label,
            ui       : 'secondary'
        })))
    }

    /**
     * @summary Syncs inspector slider visibility and values to the currently selected element.
     * @protected
     */
    syncInspector() {
        let me = this,
            el = me.getSelectedElement();

        me.syncingInspector = true;

        let title     = me.getReference('inspector-title'),
            coords    = me.getReference('inspector-coords'),
            freqField = me.getReference('field-frequency'),
            phaseFld  = me.getReference('field-phase'),
            angleFld  = me.getReference('field-angle'),
            slitFld   = me.getReference('field-slit-gap'),
            lensFld   = me.getReference('field-refractive-index'),
            dampFld   = me.getReference('field-damping');

        if (dampFld) {
            let dampVal = Math.max(1, Math.round(me.damping * 2000));
            dampFld.set({
                labelText: `Tank Damping · ${me.damping.toFixed(4)}`,
                value    : dampVal
            })
        }

        if (!el) {
            me.syncingInspector = false;
            return
        }

        if (title)  title.text  = `${el.label} (${el.kind})`;
        if (coords) coords.text = `x: ${Math.round(el.x)} mm · y: ${Math.round(el.y)} mm${el.kind === 'emitter' ? '' : ` · ${Math.round(el.angle || 0)}°`}`;

        if (freqField) {
            let freqVal = Math.round((el.frequency || 0.36) * 100);
            freqField.hidden = el.kind !== 'emitter';
            if (el.kind === 'emitter') {
                freqField.set({labelText: `Emitter Frequency · ${freqVal} Hz`, value: freqVal})
            }
        }

        if (phaseFld) {
            let phaseDeg = Math.round(((el.phase || 0) * 180 / Math.PI + 360) % 360);
            phaseFld.hidden = el.kind !== 'emitter';
            if (el.kind === 'emitter') {
                phaseFld.set({labelText: `Phase Offset · ${phaseDeg}°`, value: phaseDeg})
            }
        }

        if (angleFld) {
            let angleDeg = Math.round(el.angle || 0);
            angleFld.hidden = el.kind === 'emitter';
            if (el.kind !== 'emitter') {
                angleFld.set({labelText: `Rotation Angle · ${angleDeg}°`, value: angleDeg})
            }
        }

        if (slitFld) {
            let slitGap = Math.round(el.slitGap || 120);
            slitFld.hidden = el.kind !== 'baffle';
            if (el.kind === 'baffle') {
                slitFld.set({labelText: `Slit Spacing · ${slitGap} mm`, value: slitGap})
            }
        }

        if (lensFld) {
            let nIndex = el.refractiveIndex || 1.75;
            lensFld.hidden = el.kind !== 'lens';
            if (el.kind === 'lens') {
                lensFld.set({labelText: `Refractive Index · n = ${nIndex.toFixed(2)}`, value: Math.round(nIndex * 100)})
            }
        }

        me.syncingInspector = false
    }

    /**
     * @summary Syncs pressed/active styling on the 5 preset toolbar buttons.
     * @protected
     */
    syncPresetButtons() {
        let me = this;

        for (let preset of Presets.getList()) {
            let btn = me.getReference(`preset-${preset.id}`);
            if (btn) {
                let active = preset.id === me.activePresetId;
                btn.pressed = active;
                btn.toggleCls('is-active', active)
            }
        }
    }

    /**
     * @summary Syncs pressed/active styling on the `Wave / Energy / Phase` buttons.
     * @protected
     */
    syncVizButtons() {
        let me = this;

        for (let mode of ['wave', 'energy', 'phase']) {
            let btn = me.getReference(`viz-${mode}`);
            if (btn) {
                btn.pressed = mode === me.vizMode
            }
        }
    }

    /**
     * @summary Patches the selected element immutably and pushes the updated scene to `BenchCanvas`.
     * @param {Object} patch
     * @protected
     */
    updateSelectedElement(patch) {
        let me = this;

        me.elements = me.elements.map(el => el.id === me.selectedId ? {...el, ...patch} : el);
        me.syncInspector();
        me.getReference('bench-canvas')?.pushScene({elements: me.elements, selectedId: me.selectedId})
    }
}

export default Neo.setupClass(ViewportController);
