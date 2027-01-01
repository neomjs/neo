import Base       from '../core/Base.mjs';
import EventStore from './store/Events.mjs';
import StringUtil from '../util/String.mjs';
import Tooltip    from '../tooltip/Base.mjs';

/**
 * @summary Gives a timeline one delegated tooltip over its virtualized bars.
 * @class Neo.timeline.BarTooltip
 * @extends Neo.core.Base
 */
class BarTooltip extends Base {
    static config = {
        /**
         * @member {String} className='Neo.timeline.BarTooltip'
         * @protected
         */
        className: 'Neo.timeline.BarTooltip',
        /**
         * Optional tooltip configs and a content `renderer(record)`. Set to `false` to disable bar tooltips.
         * @member {Object|Boolean} barTooltip_=false
         * @reactive
         */
        barTooltip_: false,
        /**
         * The delegated tooltip owned by the chart.
         * @member {Neo.tooltip.Base|null} barTooltipInstance=null
         * @protected
         */
        barTooltipInstance: null
    }

    /**
     * @summary Reconciles the tooltip and the native-title fallback on mounted rows.
     * @protected
     */
    afterSetBarTooltip() {
        let me = this;

        if (me.isConstructed) {
            me.syncBarTooltip();
            me.timelineColumn?.refreshMountedRows()
        }
    }

    /**
     * @summary Retires stale details when rows or bookings change, including replacement with the same keys.
     * @param {Neo.data.Store|null} store
     * @param {Neo.data.Store|null} [oldStore]
     * @protected
     */
    bindBarTooltipStore(store, oldStore) {
        let me        = this,
            hide      = me.hideBarTooltip,
            listeners = {filter: hide, load: hide, mutate: hide, recordChange: hide, scope: me};

        if (oldStore) {
            me.hideBarTooltip();
            oldStore.un({...listeners})
        }
        store?.on(listeners)
    }

    /**
     * @summary Releases the chart's tooltip and its delegated listeners.
     * @protected
     */
    destroyBarTooltip() {
        let me      = this,
            tooltip = me.barTooltipInstance;

        if (!tooltip) return;

        me.bindBarTooltipStore(null, me.store);
        me.bindBarTooltipStore(null, me.eventStore);
        if (!tooltip.isDestroyed) tooltip.destroy(tooltip.mounted);
        me.barTooltipInstance = null
    }

    /**
     * @summary Retires a pending or visible tooltip before its row is recycled.
     * @protected
     */
    hideBarTooltip() {
        let tooltip = this.barTooltipInstance;

        if (tooltip?.activeTargetId) tooltip.hide()
    }

    /**
     * @summary Resolves the hovered VDOM bar key through the current store.
     * @param {Object} data Delegated event data.
     * @param {Function} [renderer] Custom bar renderer.
     * @protected
     */
    onBarTooltipTargetOver(data, renderer) {
        let me     = this,
            node   = data.path?.find(item => item.id === data.currentTarget) ?? data.target,
            record = me.resolveEventRecord(node?.data?.eventId);

        me.barTooltipInstance.html = record
            ? typeof renderer === 'function' ? renderer(record) : me.renderBarTooltip(record)
            : ''
    }

    /**
     * @summary Shows the booking and resource with the same date range as the accessible bar label.
     * @param {Neo.data.Model} record
     * @returns {String}
     * @protected
     */
    renderBarTooltip(record) {
        let me           = this,
            store        = me.store,
            column       = me.timelineColumn,
            {resourceId} = record,
            start        = record[me.startDateField],
            end          = record[me.endDateField],
            title        = `<strong>${StringUtil.escapeHtml(String(record[me.titleField] ?? ''))}</strong>`;

        if (!start || !end || resourceId == null || !store) return title;

        let resource = (me.resourceIdField === store.keyProperty && store.get(resourceId)) ||
                store.items.find(row => EventStore.sameResourceId(column.getResourceId(row), resourceId)),
            name     = resource?.name ?? resource?.title;

        return name ? `${title}${StringUtil.escapeHtml(String(name))}<br>${column.formatBarDates(start, end)}` : title
    }

    /**
     * @summary Creates the single delegated tooltip for the chart's current configuration.
     * @protected
     */
    syncBarTooltip() {
        let me = this;

        me.destroyBarTooltip();
        if (me.barTooltip === false) return;

        let {renderer, ...config} = me.barTooltip || {};

        me.barTooltipInstance = Neo.create(Tooltip, {
            anchor     : false,
            appName    : me.appName,
            componentId: me.id,
            delegate   : path => {
                let {eventDragZone, eventEditor} = me;

                if (eventDragZone?.isDragStarting || eventDragZone?.initialSnapshot || eventEditor && !eventEditor.hidden) return;

                let index = path.findIndex(node => node.cls?.includes('neo-timeline-bar'));

                if (index >= 0 && me.resolveEventRecord(path[index].data?.eventId)) return index
            },
            height     : 'auto',
            showDelay  : 300,
            stayOnHover: false,
            windowId   : me.windowId,
            ...config
        });

        let tooltip = me.barTooltipInstance,
            hide    = me.hideBarTooltip.bind(me);

        tooltip.observeConfig(me.view, 'scrollTop', hide);
        tooltip.observeConfig(me.headerToolbar, 'scrollLeft', hide);

        for (let key of ['store', 'eventStore']) {
            me.bindBarTooltipStore(me[key]);
            tooltip.observeConfig(me, key, me.bindBarTooltipStore.bind(me))
        }

        tooltip.on({
            scope     : me,
            targetOver: ({data}) => me.onBarTooltipTargetOver(data, renderer)
        })
    }
}

export default Neo.setupClass(BarTooltip);
