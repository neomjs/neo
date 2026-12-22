import Resizable from '../../../../plugin/Resizable.mjs';

/**
 * @class Neo.calendar.view.week.plugin.EventResizable
 * @extends Neo.plugin.Resizable
 */
class EventResizable extends Resizable {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.week.plugin.EventResizable'
         * @protected
         */
        className: 'Neo.calendar.view.week.plugin.EventResizable',
        /**
         * @member {String} ntype='plugin-calendar-week-eventresizable'
         * @protected
         */
        ntype: 'plugin-calendar-week-eventresizable'
    }

    /**
     * @param {Object} data
     */
    onDragEnd(data) {
        let me = this;

        me.isDragging = false;
        me.removeBodyCursorCls();
        me.removeAllNodes();
    }

    /**
     * @param {Object} data
     */
    onDragMove(data) {

    }

    /**
     * @param {Object} data
     */
    onDragStart(data) {
        let me = this;

        me.isDragging = true;
        me.addBodyCursorCls();
        me.owner.eventDragZone[me.currentNodeName === 'top' ? 'keepEndDate' : 'keepStartDate'] = true
    }

    /**
     * @summary Shows the resize handles while dragging is enabled, and never on a part of an event split over midnight:
     * a resize keeps an event inside one day.
     * @param {Object} data
     */
    onMouseMove(data) {
        let isPart = data.path.some(node => node.cls.includes('neo-continues-after') || node.cls.includes('neo-continues-before'));

        if (this.owner.enableDrag && !isPart) {
            super.onMouseMove(data)
        }
    }
}

export default Neo.setupClass(EventResizable);
