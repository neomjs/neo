import ElementStore  from './ElementStore.mjs';
import GridContainer from '../../../src/grid/Container.mjs';
import RowModel      from '../../../src/selection/grid/RowModel.mjs';

/**
 * @summary Compact reactive `Neo.grid.Container` displaying live apparatus and hydrophone telemetry.
 *
 * Bound directly to {@link Neo.examples.worker.resonanceTable.ElementStore}, listing every emitter,
 * barrier, mirror, dome, lens, and hydrophone probe with live RMS dB / drive parameters and tank
 * coordinates. Clicking a row selects that element on the WebGL2 bench, and bench selection mirrors
 * back into the grid via {@link #syncSelection}.
 *
 * @class Neo.examples.worker.resonanceTable.TelemetryGrid
 * @extends Neo.grid.Container
 */
class TelemetryGrid extends GridContainer {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.TelemetryGrid'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.TelemetryGrid',
        /**
         * @member {String[]} cls=['resonance-telemetry-grid']
         * @reactive
         */
        cls: ['resonance-telemetry-grid'],
        /**
         * @member {Object[]} columns
         */
        columns: [{
            columnMenu: false,
            dataField : 'label',
            flex      : 1,
            minWidth  : 112,
            renderer  : 'up.renderLabelCell',
            sortable  : false,
            text      : 'Element'
        }, {
            columnMenu: false,
            dataField : 'paramText',
            renderer  : 'up.renderSignalCell',
            sortable  : false,
            text      : 'Value',
            width     : 72
        }, {
            columnMenu: false,
            dataField : 'phaseText',
            renderer  : 'up.renderPhaseCell',
            sortable  : false,
            text      : 'φ°',
            width     : 56
        }, {
            columnMenu: false,
            dataField : 'posText',
            sortable  : false,
            text      : 'Pos',
            width     : 70
        }],
        /**
         * @member {Number} rowHeight=28
         */
        rowHeight: 28,
        /**
         * @member {Object} store={module:ElementStore}
         * @reactive
         */
        store: {
            module: ElementStore
        },
        /**
         * @member {Object} view
         */
        view: {
            selectionModel: {
                module      : RowModel,
                singleSelect: true
            }
        }
    }

    /** @member {Boolean} syncingSelection=false */
    syncingSelection = false

    /**
     * @summary Hooks grid row selection once constructed so row clicks fire `elementSelect`.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.view?.on('select', ({record}) => {
            if (!me.syncingSelection && record?.id) {
                me.fire('elementSelect', {id: record.id})
            }
        })
    }

    /**
     * @summary Renders the Element column with a color-coded swatch dot for probes, emitters, and optics.
     * @param {Object} data
     * @param {Object} data.record
     * @param {String} data.value
     * @returns {Object}
     */
    renderLabelCell({record, value}) {
        let dotCls = record?.kind === 'probe'
            ? (record.channel === 'B' ? 'is-probe-b' : 'is-probe-a')
            : record?.kind === 'emitter' ? 'is-emitter' : 'is-optic';

        return {
            cls: ['resonance-grid-label'],
            cn : [
                {tag: 'span', cls: ['resonance-grid-dot', dotCls]},
                {tag: 'span', cls: ['resonance-grid-name'], text: value || record?.id || ''}
            ]
        }
    }

    /**
     * @summary Renders live probe or emitter phase readout in tabular monospace.
     * @param {Object} data
     * @param {Object} data.record
     * @param {String} data.value
     * @returns {Object}
     */
    renderPhaseCell({record, value}) {
        let cls = ['resonance-grid-phase'];

        if (record?.kind === 'probe' && value && value !== '—') {
            cls.push(record.channel === 'B' ? 'is-probe-b' : 'is-probe-a')
        }

        return {
            cls,
            text: value || '—'
        }
    }

    /**
     * @summary Renders live probe RMS dB with antinode/node contrast styling or apparatus readout.
     * @param {Object} data
     * @param {Object} data.record
     * @param {String} data.value
     * @returns {Object}
     */
    renderSignalCell({record, value}) {
        let cls = ['resonance-grid-signal'];

        if (record?.kind === 'probe') {
            cls.push((record.rms || 0) >= 0.075 ? 'is-antinode' : 'is-node')
        }

        return {
            cls,
            text: value || ''
        }
    }

    /**
     * @summary Mirrors the active bench element selection into the grid selection model without loop-back.
     * @param {String|null} id
     */
    syncSelection(id) {
        let me   = this,
            view = me.view,
            sm   = view?.selectionModel,
            rec  = id ? me.store?.get(id) : null;

        if (!view || !sm) {
            return
        }

        me.syncingSelection = true;

        if (rec) {
            let recordId = view.getRecordId?.(rec);
            if (recordId != null && sm.selectRow) {
                sm.selectRow(recordId)
            }
        } else {
            sm.deselectAllRows?.()
        }

        me.syncingSelection = false
    }
}

export default Neo.setupClass(TelemetryGrid);
