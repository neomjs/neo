import GridContainer  from '../../../src/grid/Container.mjs';
import RowModel       from '../../../src/selection/grid/RowModel.mjs';
import TelemetryStore from './Store.mjs';

const OBSTACLE_LABELS = {
    airfoil : 'Airfoil',
    cylinder: 'Cylinder',
    venturi : 'Venturi'
};

/**
 * @summary Sortable aerodynamic run-comparison grid for Aether Tunnel.
 *
 * Displays recorded tunnel snapshots bound to `TelemetryStore` so visitors can compare
 * Lift (`Cl`), Drag (`Cd`), `L/D` efficiency, Reynolds number, and stall state across runs.
 *
 * @class Neo.examples.worker.aetherTunnel.TelemetryGrid
 * @extends Neo.grid.Container
 */
class TelemetryGrid extends GridContainer {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.TelemetryGrid'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.TelemetryGrid',
        /**
         * @member {String[]} cls=['aether-telemetry-grid']
         * @reactive
         */
        cls: ['aether-telemetry-grid'],
        /**
         * @member {Object} columnDefaults
         */
        columnDefaults: {
            columnMenu: false,
            sortable  : true
        },
        /**
         * @member {Object[]} columns
         * @reactive
         */
        columns: [{
            dataField: 'label',
            flex     : 1,
            minWidth : 102,
            text     : 'Run'
        }, {
            dataField: 'obstacle',
            renderer : 'up.renderObstacle',
            text     : 'Body',
            width    : 76
        }, {
            align    : 'right',
            dataField: 'angle',
            renderer : 'up.renderAngle',
            text     : 'AoA',
            width    : 58
        }, {
            align    : 'right',
            dataField: 'cl',
            renderer : 'up.renderCoeff',
            text     : 'Cl',
            width    : 54
        }, {
            align    : 'right',
            dataField: 'cd',
            renderer : 'up.renderCoeff',
            text     : 'Cd',
            width    : 54
        }, {
            align    : 'right',
            dataField: 'ldRatio',
            renderer : 'up.renderRatio',
            text     : 'L/D',
            width    : 58
        }, {
            dataField: 'stall',
            renderer : 'up.renderState',
            text     : 'Regime',
            width    : 82
        }],
        /**
         * @member {Number} rowHeight=30
         * @reactive
         */
        rowHeight: 30,
        /**
         * @member {Object} store
         * @reactive
         */
        store: {module: TelemetryStore},
        /**
         * @member {Object} view
         * @reactive
         */
        view: {
            selectionModel: {
                module      : RowModel,
                singleSelect: true
            }
        }
    }

    /**
     * @summary Subscribes to row selection so clicking a recorded run can inspect or restore it.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.view.on({
            select: me.onRowSelect,
            scope : me
        })
    }

    /**
     * @summary Emits `runSelect` when a recorded row is selected.
     * @param {Object} data Selection event payload
     * @protected
     */
    onRowSelect({record}) {
        if (record) {
            this.fire('runSelect', {record})
        }
    }

    /**
     * @summary Formats angle of attack with a degree symbol.
     * @param {Object} data Cell renderer payload
     * @returns {String}
     */
    renderAngle({record, value}) {
        if (record.obstacle !== 'airfoil') {
            return '—'
        }

        return `${Math.round(value)}°`
    }

    /**
     * @summary Formats dimensionless lift and drag coefficients.
     * @param {Object} data Cell renderer payload
     * @returns {String}
     */
    renderCoeff({value}) {
        return Number.isFinite(value) ? value.toFixed(2) : '—'
    }

    /**
     * @summary Formats obstacle type and NACA code when an airfoil is active.
     * @param {Object} data Cell renderer payload
     * @returns {String}
     */
    renderObstacle({record, value}) {
        if (value === 'airfoil') {
            return `NACA ${record.profile}`
        }

        return OBSTACLE_LABELS[value] || value
    }

    /**
     * @summary Formats lift-to-drag ratio.
     * @param {Object} data Cell renderer payload
     * @returns {String}
     */
    renderRatio({value}) {
        return Number.isFinite(value) ? value.toFixed(1) : '—'
    }

    /**
     * @summary Formats aerodynamic flow regime badge text.
     * @param {Object} data Cell renderer payload
     * @returns {Object}
     */
    renderState({record, value}) {
        let isStall = Boolean(value),
            text    = isStall ? 'STALL' : record.obstacle === 'cylinder' ? 'Vortex' : record.obstacle === 'venturi' ? 'Choked' : 'Attached';

        return {
            cls : isStall ? ['aether-regime-stall'] : ['aether-regime-ok'],
            text
        }
    }
}

export default Neo.setupClass(TelemetryGrid);
