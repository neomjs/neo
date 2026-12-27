import Base from '../core/Base.mjs';

/**
 * @summary Single booking selection for {@link Neo.scheduler.Container}, independent of grid row selection.
 * @class Neo.scheduler.EventSelection
 * @extends Neo.core.Base
 */
class EventSelection extends Base {
    static config = {
        /**
         * @member {String} className='Neo.scheduler.EventSelection'
         * @protected
         */
        className: 'Neo.scheduler.EventSelection',
        /**
         * Whether the current press crossed the drag threshold.
         * @member {Boolean} barDragged=false
         * @protected
         */
        barDragged: false,
        /**
         * Allow a click or an otherwise unassigned Enter or Space to choose one booking.
         * @member {Boolean} selectableEvents_=false
         * @reactive
         */
        selectableEvents_: false,
        /**
         * Event-store key of the chosen booking, or null to clear the choice.
         * @member {String|Number|null} selectedEventId_=null
         * @reactive
         */
        selectedEventId_: null
    }

    /**
     * @summary Updates mounted bars when selection is enabled or disabled.
     */
    afterSetSelectableEvents() {
        this.timelineColumn?.refreshMountedRows()
    }

    /**
     * @summary Projects the selected key into the current rows.
     */
    afterSetSelectedEventId() {
        this.timelineColumn?.refreshMountedRows()
    }

    /**
     * @summary A replacement store starts a new selection even if it reuses a key.
     * @param {Neo.timeline.store.Events|null} store
     * @param {Neo.timeline.store.Events|null} oldStore
     */
    bindEventSelection(store, oldStore) {
        let me = this;

        if (store === oldStore) return;
        if (oldStore) {
            me.unbindEventSelection(oldStore);
            me.selectedEventId = null
        }
        store?.on('mutate', me.onEventStoreMutate, me)
    }

    /**
     * @summary Chooses a booking from its bar or label without claiming nested controls or resize handles.
     * @param {Object} data
     */
    onBarClick(data) {
        let me = this;

        if (!me.selectableEvents || me.barDragged) return;

        let path                  = data.path || data.targetPath || [],
            {barNode, resizeEdge} = me.extractBarTarget(path);

        if (!barNode || resizeEdge || (path[0] !== barNode && path[0]?.id !== barNode.id + '__label')) return;

        me.selectEvent(barNode.data?.eventId)
    }

    /**
     * @summary Starts a fresh press even if pointer capture consumed the previous drag's click.
     */
    onBarMouseDown() {
        this.barDragged = false
    }

    /**
     * @summary Retires removed keys while retaining bookings outside the filtered view.
     * @param {Object} data
     */
    onEventStoreMutate({removedItems}) {
        let {eventStore, selectedEventId} = this;

        if (selectedEventId == null) return;

        let retained = eventStore.getRow(selectedEventId);

        if (!retained || removedItems?.some(item => item !== retained && eventStore.getKey(item) === selectedEventId)) {
            this.selectedEventId = null
        }
    }

    /**
     * @summary Resolves a serialized bar identifier back to the store's typed key.
     * @param {String|Number} eventId
     */
    selectEvent(eventId) {
        let me     = this,
            record = me.resolveEventRecord(eventId);

        if (record && me.eventStore) me.selectedEventId = me.eventStore.getKey(record)
    }

    /**
     * @summary Detaches the selection listener from a borrowed or owned store.
     * @param {Neo.timeline.store.Events|null} store
     */
    unbindEventSelection(store) {
        store?.un('mutate', this.onEventStoreMutate, this)
    }
}

export default Neo.setupClass(EventSelection);
