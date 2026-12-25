import BaseResizable from '../../../plugin/Resizable.mjs';

/**
 * @summary Enables drag-and-drop right-edge column resizing for `Neo.table.header.Button` instances.
 *
 * Extends `Neo.plugin.Resizable` with `delegationCls: 'neo-table-header-button'`, `directions: ['r']`, and
 * `minWidth: 100`. During a resize gesture (`onDragMove`), updates the owning `Neo.table.header.Button`'s
 * `width` and `<th>` `wrapperStyle` (`maxWidth`, `minWidth`, `width`) so the native `<table>` layout resizes
 * both widening and narrowing columns in real time. On drop (`onDragEnd`), removes temporary proxy coordinates
 * from `wrapperStyle`, recalculates sticky dock offsets on the parent `Neo.table.header.Toolbar`, and restores
 * header drag-reordering (`dragResortable`).
 *
 * @class Neo.table.header.plugin.Resizable
 * @extends Neo.plugin.Resizable
 */
class Resizable extends BaseResizable {
    static config = {
        /**
         * @member {String} className='Neo.table.header.plugin.Resizable'
         * @protected
         */
        className: 'Neo.table.header.plugin.Resizable',
        /**
         * @member {String} ntype='plugin-table-header-resizable'
         * @protected
         */
        ntype: 'plugin-table-header-resizable',
        /**
         * @member {String} delegationCls='neo-table-header-button'
         */
        delegationCls: 'neo-table-header-button',
        /**
         * Restrict resizing to the right edge only
         * @member {String[]} directions=['r']
         * @reactive
         */
        directions: ['r'],
        /**
         * @member {Number} minWidth=100
         */
        minWidth: 100
    }

    /**
     * @member {Boolean|null} previousDragResortable=null
     * @protected
     */
    previousDragResortable = null

    /**
     * @summary Restores toolbar resizing state when a resize gesture is cancelled.
     */
    onDragCancel() {
        if (!this.resizeAbortController) return;
        let me      = this,
            toolbar = me.owner.parent;

        super.onDragCancel();
        if (toolbar && !toolbar.isDestroyed && !toolbar.isDestroying) {
            toolbar.removeCls('neo-is-resizing');
            me.previousDragResortable !== null && (toolbar.dragResortable = me.previousDragResortable)
        }
        me.previousDragResortable = null
    }

    /**
     * @summary Completes the column resize gesture, clears proxy coordinates, and restores toolbar state.
     * @param {Object} data Drag end event payload
     */
    onDragEnd(data) {
        if (!this.resizeAbortController) return;
        let me        = this,
            {owner}   = me,
            dragProxy = me.dragZone?.dragProxy,
            toolbar   = owner.parent,
            newWidth  = dragProxy ? parseInt(dragProxy.wrapperStyle.width, 10) : null;

        super.onDragEnd(data);

        // The base plugin copies absolute coordinates from the proxy to `owner.wrapperStyle`.
        // Clear them so they do not corrupt the `<th>` table-header layout.
        if (newWidth) {
            let style = owner.wrapperStyle;
            style.height    = null;
            style.left      = null;
            style.maxWidth  = `${newWidth}px`;
            style.minWidth  = `${newWidth}px`;
            style.opacity   = null;
            style.position  = null;
            style.top       = null;
            style.transform = null;
            style.width     = `${newWidth}px`;

            owner.wrapperStyle = style;
            owner.width        = newWidth;

            toolbar?.passSizeToBody?.()
        }

        if (toolbar && !toolbar.isDestroyed && !toolbar.isDestroying) {
            toolbar.removeCls('neo-is-resizing');
            me.previousDragResortable !== null && me.timeout(10).then(() => {
                if (!me.isDestroyed && !me.resizeAbortController && me.previousDragResortable !== null) {
                    !toolbar.isDestroyed && !toolbar.isDestroying && (toolbar.dragResortable = me.previousDragResortable);
                    me.previousDragResortable = null
                }
            }, err => {if (err !== Neo.isDestroyed) throw err})
        } else {me.previousDragResortable = null}
    }

    /**
     * Live-updates the owning `Neo.table.header.Button` width and `<th>` wrapper dimensions (`minWidth`,
     * `maxWidth`, `width`) on each drag sample while clearing the initial hardcoded proxy style width.
     * @param {Object} data
     */
    onDragMove(data) {
        let me          = this,
            {dragProxy} = me.dragZone;

        // DragZone applies a hardcoded initial `width` to the proxy's `style`, which overrides `wrapperStyle`.
        // Delete it so the base plugin's `wrapperStyle` updates take effect during the drag.
        if (dragProxy?.style?.width) {
            let proxyStyle = dragProxy.style;
            delete proxyStyle.width;
            dragProxy.style = proxyStyle
        }

        super.onDragMove(data);

        if (dragProxy) {
            let {owner}  = me,
                newWidth = parseInt(dragProxy.wrapperStyle.width, 10);

            if (newWidth && newWidth !== owner.width) {
                owner.set({
                    width       : newWidth,
                    wrapperStyle: {
                        maxWidth: `${newWidth}px`,
                        minWidth: `${newWidth}px`,
                        width   : `${newWidth}px`
                    }
                });

                if (owner.dock) {
                    owner.parent?.passSizeToBody?.()
                }
            }
        }
    }

    /**
     * @summary Saves and disables toolbar drag-reordering before starting a resize gesture.
     * @param {Object} data Drag start event payload
     */
    onDragStart(data) {
        let me      = this,
            toolbar = me.owner.parent;

        if (me.suspended || me.resizeAbortController) return;

        if (toolbar) {
            me.previousDragResortable ??= toolbar.dragResortable ?? null;
            toolbar.addCls('neo-is-resizing');
            toolbar.dragResortable = false
        }

        super.onDragStart(data)
    }

    /**
     * Suppresses resize handle injection when the owning header button has `resizable: false`.
     * @param {Object} data
     */
    onMouseMove(data) {
        if (this.owner.resizable) {
            super.onMouseMove(data)
        }
    }
}

export default Neo.setupClass(Resizable);
