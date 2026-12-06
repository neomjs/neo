import Column from '../../grid/column/Base.mjs';

/**
 * @summary Displays all resources assigned to a Gantt task (`type: 'assignedResources'`).
 * @description Reads explicit {@link Neo.gantt.AssignmentStore} entries via `gridContainer.getTaskAssignments(record)`
 * (falling back to a single implicit `record.resourceId` assignment when none exist), resolves labels through
 * `gridContainer.resourceStore`, and appends non-100% allocation units as `Name (50%)`.
 * @class Neo.gantt.column.AssignedResources
 * @extends Neo.grid.column.Base
 * @see Neo.gantt.Container
 * @see Neo.gantt.AssignmentStore
 * @see Neo.gantt.ResourceStore
 */
class AssignedResources extends Column {
    static config = {
        /**
         * @member {String} className='Neo.gantt.column.AssignedResources'
         * @protected
         */
        className: 'Neo.gantt.column.AssignedResources',
        /**
         * @member {String} dataField='assignedResources'
         * @reactive
         */
        dataField: 'assignedResources',
        /**
         * @member {Function|null} exportRenderer
         */
        exportRenderer({gridContainer, record}) {
            return this.formatAssignments(gridContainer || this.parent, record)
        },
        /**
         * Controls whether allocation percentages are formatted beside each resource name:
         * `null` (default) displays `(units%)` when `units !== 100`, `true` always shows units, `false` hides units.
         * @member {Boolean|null} showUnits=null
         */
        showUnits: null,
        /**
         * Assignments are relational rather than a scalar task field.
         * @member {Boolean} sortable=false
         */
        sortable: false,
        /**
         * @member {String} text='Resources'
         */
        text: 'Resources',
        /**
         * @member {String} type='assignedResources'
         * @protected
         */
        type: 'assignedResources'
    }

    /**
     * @summary Formats the task's assigned resources from `assignmentStore`, `resourceStore`, and implicit `resourceId`.
     * @param {Object}             data
     * @param {Neo.grid.Container} data.gridContainer
     * @param {Object}             data.record
     * @returns {String}
     */
    cellRenderer({gridContainer, record}) {
        return this.formatAssignments(gridContainer, record)
    }

    /**
     * @summary Resolves a task's explicit or implicit assignments and formats resource names with optional units.
     * @param {Neo.gantt.Container|Neo.grid.Container|null} gridContainer
     * @param {Neo.data.Model|Object|null}                  record
     * @returns {String}
     * @protected
     */
    formatAssignments(gridContainer, record) {
        if (!record) {
            return ''
        }

        const
            resourceStore = gridContainer?.resourceStore,
            assignments   = typeof gridContainer?.getTaskAssignments === 'function'
                ? gridContainer.getTaskAssignments(record)
                : record.resourceId != null ? [{resourceId: record.resourceId, units: 100}] : [];

        return assignments.map(assignment => {
            if (!assignment || assignment.resourceId == null) {
                return ''
            }

            const
                resource = resourceStore?.get(assignment.resourceId),
                name     = resource?.name || String(assignment.resourceId),
                units    = assignment.units,
                hasUnits = units != null && Number.isFinite(Number(units)),
                showUnit = this.showUnits === true
                    ? hasUnits
                    : this.showUnits === false
                        ? false
                        : hasUnits && Number(units) !== 100;

            return showUnit ? `${name} (${Number(units)}%)` : name
        }).filter(Boolean).join(', ')
    }
}

export default Neo.setupClass(AssignedResources);
