import BodyStore     from './Store.mjs';
import GridContainer from '../../../src/grid/Container.mjs';
import RowModel      from '../../../src/selection/grid/RowModel.mjs';

/**
 * @summary Live orbital measurements. Row selection follows body identity across snapshots.
 * @class Neo.examples.worker.gravityDesk.EphemerisGrid
 * @extends Neo.grid.Container
 */
class EphemerisGrid extends GridContainer {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.EphemerisGrid'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.EphemerisGrid',
        /**
         * @member {String[]} cls=['gravity-grid-view']
         * @reactive
         */
        cls: ['gravity-grid-view'],
        /**
         * @member {Object} columnDefaults
         */
        columnDefaults: {columnMenu: false, sortable: false},
        /**
         * @member {Object[]} columns
         * @reactive
         */
        columns: [
            {dataField: 'name',         text: 'Name',         flex: 1, minWidth: 112},
            {dataField: 'type',         text: 'Role',         width: 108, renderer: 'up.renderRole'},
            {dataField: 'mass',         text: 'Mass',         width: 85,  renderer: 'up.renderNumber'},
            {dataField: 'speed',        text: 'Speed',        width: 88,  renderer: 'up.renderNumber'},
            {dataField: 'distance',     text: 'Distance',     width: 113, renderer: 'up.renderNumber'},
            {dataField: 'eccentricity', text: 'Eccentricity', width: 132, renderer: 'up.renderNumber'},
            {dataField: 'kinetic',      text: 'Kinetic E',    width: 126, renderer: 'up.renderEnergy'},
            {dataField: 'potential',    text: 'Potential E',  width: 126, renderer: 'up.renderEnergy'}
        ],
        /**
         * @member {Number} rowHeight=30
         * @reactive
         */
        rowHeight: 30,
        /**
         * @member {Object} store
         * @reactive
         */
        store: {module: BodyStore},
        /**
         * @member {Object} view
         * @reactive
         */
        view: {selectionModel: {module: RowModel, singleSelect: true}}
    }

    /**
     * @summary Subscribes once to the view that owns the row selection.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.view.on({deselect: me.onRowDeselect, select: me.onRowSelect, scope: me})
    }

    /**
     * @summary Releases the inspector when the selected row toggles off.
     */
    onRowDeselect() {
        this.fire('bodySelect', {})
    }

    /**
     * @summary Relays keyboard and pointer selection to the inspector.
     * @param {Object} event
     */
    onRowSelect({record}) {
        this.fire('bodySelect', {record})
    }

    /**
     * @summary Keeps both signs and large energies within a fixed-width column.
     * @param {Object} cell
     * @returns {String}
     */
    renderEnergy({value}) {
        return Number.isFinite(value) ? value.toExponential(4) : '—'
    }

    /**
     * @summary Keeps raw numbers in the store and rounds only the painted value.
     * @param {Object} cell
     * @returns {String}
     */
    renderNumber({value}) {
        return Number.isFinite(value) ? Number(value.toFixed(3)).toString() : '—'
    }

    /**
     * @summary Names the body's physical role.
     * @param {Object} cell
     * @returns {String}
     */
    renderRole({value}) {
        return {blackHole: 'Black hole', planet: 'Planet', star: 'Star'}[value]
    }

    /**
     * @summary Selects a surviving body after a structural change and clears an obsolete selection.
     * @param {Object[]} rows
     * @param {Number|null} selectedId
     */
    syncBodies(rows, selectedId) {
        let {store, view} = this,
            sm            = view.selectionModel;

        store.syncBodies(rows);

        let record = selectedId && store.get(selectedId);

        if (record) {
            let id = view.getRecordId(record);

            if (!sm.isSelectedRow(id)) {
                sm.selectRow(id)
            }
        } else if (sm.selectedRows.length) {
            sm.deselectAllRows()
        }
    }
}

export default Neo.setupClass(EphemerisGrid);
