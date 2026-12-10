import ElementModel from './ElementModel.mjs';
import Store        from '../../../src/data/Store.mjs';

/**
 * @summary Reactive store backing the Resonance Table apparatus and live hydrophone telemetry grid.
 *
 * Preserves existing records in place during live 8–10 Hz telemetry ticks so row selection and DOM
 * nodes never flicker, while replacing the record set cleanly when a new preset is loaded.
 *
 * @class Neo.examples.worker.resonanceTable.ElementStore
 * @extends Neo.data.Store
 */
class ElementStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.ElementStore'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.ElementStore',
        /**
         * @member {String} keyProperty='id'
         * @reactive
         */
        keyProperty: 'id',
        /**
         * @member {Neo.data.Model} model=ElementModel
         * @reactive
         */
        model: ElementModel
    }

    /**
     * @summary Formats a compact status/parameter cell string for one element + optional probe telemetry.
     * @param {Object}      el    Element descriptor
     * @param {Object|null} probe Live hydrophone telemetry sample for this element, if `el.kind === 'probe'`
     * @returns {String}
     * @protected
     */
    formatParamText(el, probe) {
        if (el.kind === 'probe') {
            let db = typeof probe?.rmsDb === 'number' ? probe.rmsDb : -60;
            return db <= -59.5 ? '−∞ dB' : `${db.toFixed(1)} dB`
        }

        if (el.kind === 'emitter') {
            return `${Math.round((el.frequency || 0.36) * 100)} Hz`
        }

        if (el.kind === 'baffle') {
            return `${Math.round(el.slitGap || 120)} mm`
        }

        if (el.kind === 'lens') {
            return `n=${(el.refractiveIndex || 1.75).toFixed(2)}`
        }

        return `${Math.round(el.angle || 0)}°`
    }

    /**
     * @summary Formats a normalized phase angle readout (`-179°..+180°` or `'—'`) for probe and emitter rows.
     * @param {Object}      el    Element descriptor
     * @param {Object|null} probe Live hydrophone telemetry sample for this element, if `el.kind === 'probe'`
     * @returns {{phase: Number, phaseDeg: Number, phaseText: String}}
     * @protected
     */
    formatPhaseInfo(el, probe) {
        if (el.kind === 'probe') {
            let db = typeof probe?.rmsDb === 'number' ? probe.rmsDb : -60;

            if (!probe || db <= -59.5) {
                return {phase: 0, phaseDeg: 0, phaseText: '—'}
            }

            let rawPhase = Number.isFinite(probe.phase) ? probe.phase : 0,
                wrapped  = Math.atan2(Math.sin(rawPhase), Math.cos(rawPhase)),
                deg      = Number.isFinite(probe.phaseDeg)
                    ? Math.round(probe.phaseDeg)
                    : Math.round(wrapped * (180 / Math.PI)),
                normDeg  = deg === -180 ? 180 : (deg === 0 ? 0 : deg),
                sign     = normDeg > 0 ? '+' : normDeg < 0 ? '−' : '';

            return {
                phase    : wrapped,
                phaseDeg : normDeg,
                phaseText: `${sign}${Math.abs(normDeg)}°`
            }
        }

        if (el.kind === 'emitter') {
            let rawPhase = Number.isFinite(el.phase) ? el.phase : 0,
                deg      = Math.round(((rawPhase * 180 / Math.PI) % 360 + 360) % 360);

            return {
                phase    : rawPhase,
                phaseDeg : deg,
                phaseText: `${deg}°`
            }
        }

        return {phase: 0, phaseDeg: 0, phaseText: '—'}
    }

    /**
     * @summary Synchronizes apparatus elements and live probe telemetry into store records without churn.
     * @param {Object}   data
     * @param {Object[]} data.elements        Current scene elements
     * @param {Object}   [data.probeById={}]  Map of probe id to `{phase, phaseDeg, rms, rmsDb}` sample
     */
    syncElements({elements=[], probeById={}}) {
        let me      = this,
            sameIds = me.count === elements.length && elements.every((el, idx) => me.getAt(idx)?.id === el.id),
            rows    = elements.map(el => {
                let probe     = el.kind === 'probe' ? probeById[el.id] || null : null,
                    phaseInfo = me.formatPhaseInfo(el, probe),
                    x         = Math.round(el.x || 0),
                    y         = Math.round(el.y || 0);

                return {
                    angle    : Math.round(el.angle || 0),
                    channel  : el.channel || '',
                    id       : el.id,
                    kind     : el.kind,
                    label    : el.label || el.id,
                    paramText: me.formatParamText(el, probe),
                    phase    : phaseInfo.phase,
                    phaseDeg : phaseInfo.phaseDeg,
                    phaseText: phaseInfo.phaseText,
                    posText  : `${x}, ${y}`,
                    rms      : probe?.rms || 0,
                    rmsDb    : typeof probe?.rmsDb === 'number' ? probe.rmsDb : -60,
                    x,
                    y
                }
            });

        if (sameIds) {
            for (let row of rows) {
                let rec = me.get(row.id);

                if (rec && (
                    rec.paramText !== row.paramText ||
                    rec.phaseText !== row.phaseText ||
                    rec.phaseDeg  !== row.phaseDeg  ||
                    rec.posText   !== row.posText   ||
                    rec.label     !== row.label     ||
                    rec.angle     !== row.angle     ||
                    Math.abs((rec.rms || 0) - row.rms) > 0.005 ||
                    Math.abs((rec.phase || 0) - row.phase) > 0.005
                )) {
                    rec.set(row)
                }
            }
        } else {
            me.data = rows
        }
    }
}

export default Neo.setupClass(ElementStore);
