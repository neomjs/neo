import GridBody from '../grid/Body.mjs';

/**
 * @summary Grid body that retains its Gantt dependency overlay alongside row components.
 * @class Neo.gantt.Body
 * @extends Neo.grid.Body
 */
class Body extends GridBody {
    static config = {
        /**
         * @member {String} className='Neo.gantt.Body'
         * @protected
         */
        className: 'Neo.gantt.Body',
        /**
         * @member {String} ntype='gantt-body'
         * @protected
         */
        ntype: 'gantt-body'
    }

    /**
     * @summary Mounts the chart's {@link Neo.gantt.DependencyLayer} after the center body's pooled rows.
     * @param {Number} [needed=this.items.length]
     * @returns {Boolean}
     */
    createRowPool(needed=this.items.length) {
        let me    = this,
            dirty = super.createRowPool(needed);

        if (me.region !== 'center') {
            return dirty
        }

        let layer  = me.gridContainer.ensureDependencyLayer(),
            rootCn = me.getVdomRoot()?.cn;

        if (layer && Array.isArray(rootCn) && !rootCn.some(node => node?.componentId === layer.id)) {
            rootCn.push(layer.createVdomReference());
            dirty = true
        }

        return dirty
    }

    /**
     * @summary Moving between the timeline's bars keeps their common body focused. Leaving it ends the gesture.
     * @param {Object} data The focus-leave event data, passed on to the grid body
     */
    onFocusLeave(data) {
        super.onFocusLeave(data);
        if (this.region === 'center') this.gridContainer?.cancelKeyboardLink()
    }

    /**
     * @summary Keeps the overlay on the center body's scroll page and retires a recycled link source.
     * @param {Object} options Window projection parameters forwarded to {@link Neo.grid.Body#renderWindow}.
     * @returns {Boolean}
     */
    renderWindow(options) {
        let me    = this,
            dirty = super.renderWindow(options),
            chart = me.gridContainer;

        if (me.region === 'center' && chart) {
            chart.dependencyLayer?.syncScrollPage(me);
            chart.checkKeyboardLinkSource()
        }

        return dirty
    }
}

export default Neo.setupClass(Body);
