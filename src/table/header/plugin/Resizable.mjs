import BaseResizable from '../../../plugin/Resizable.mjs';

/**
 * @summary Enables drag-and-drop right-edge column resizing for `Neo.table.header.Button` instances.
 *
 * Extends `Neo.plugin.Resizable` with `delegationCls: 'neo-table-header-button'`, `directions: ['r']`, and
 * `minWidth: 100`. During a resize gesture (`onDragMove`), updates the owning `Neo.table.header.Button`'s
 * `width` and `<th>` `wrapperStyle` (`maxWidth`, `minWidth`, `width`) so the native `<table>` layout resizes
 * both widening and narrowing columns in real time. On drop (`onDragEnd`), removes temporary proxy coordinates
 * from `wrapperStyle` and recalculates sticky dock offsets on the parent `Neo.table.header.Toolbar`; on cancel
 * (`onDragCancel`), restores the pre-drag column geometry.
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
     * Owner geometry snapshotted on drag start so cancelling the resize restores the column.
     * @member {Object|null} initialGeometry=null
     * @protected
     */
    initialGeometry = null

    /**
     * @summary Releases the active resize marker on the header toolbar after the matching drag:end settles.
     * @param {Object} style         Owner style config
     * @param {Object} [ownerConfig] Additional owner configs forwarded to the batched `set()` call
     * @protected
     */
    closeGesture(style, ownerConfig) {
        let me = this;

        me.initialGeometry = null;

        super.closeGesture(style, ownerConfig);

        // The sort zone hears the same drag:end, so the mark goes a moment later
        me.timeout(10).then(() => {
            let toolbar = me.owner?.parent;

            if (!me.resizeAbortController && toolbar && !toolbar.isDestroyed && !toolbar.isDestroying) {
                toolbar.removeCls('neo-is-resizing')
            }
        }, err => {
            if (err !== Neo.isDestroyed) throw err
        })
    }

    /**
     * @summary Restores the pre-drag column geometry and docked offsets when a resize gesture is cancelled.
     */
    onDragCancel() {
        let me       = this,
            geometry = me.initialGeometry;

        if (!me.resizeAbortController) return;

        super.onDragCancel();

        if (geometry) {
            let {owner} = me,
                toolbar = owner.parent;

            owner.set(geometry);

            if (owner.dock && toolbar && !toolbar.isDestroyed && !toolbar.isDestroying) {
                toolbar.passSizeToBody?.()
            }
        }
    }

    /**
     * @summary Completes the column resize gesture, stripping absolute proxy coordinates from the `<th>` wrapper.
     * @param {Object} data Drag end event payload
     */
    onDragEnd(data) {
        let me = this;

        if (!me.resizeAbortController) return;

        let {owner}   = me,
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
     * @summary Snapshots pre-drag column geometry and marks the header toolbar as resizing when a gesture starts.
     * @param {Object} data Drag start event payload
     */
    onDragStart(data) {
        let me     = this,
            active = me.resizeAbortController;

        super.onDragStart(data);

        if (!active && me.resizeAbortController) {
            let {owner} = me,
                style   = owner.wrapperStyle;

            me.initialGeometry = {
                width       : owner.width,
                wrapperStyle: {
                    maxWidth: style.maxWidth ?? null,
                    minWidth: style.minWidth ?? null,
                    width   : style.width    ?? null
                }
            };

            owner.parent?.addCls('neo-is-resizing')
        }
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
