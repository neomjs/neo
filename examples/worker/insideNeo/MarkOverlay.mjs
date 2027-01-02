import Component from '../../../src/component/Base.mjs';

/**
 * @summary Outlines the component the watcher marks, in the marked component's own window.
 *
 * The watcher writes `{id, windowId}` to the shared provider. This overlay lives in the watched app, binds that
 * value, measures the target's box through the main thread and places itself over it. It takes no pointer events.
 *
 * @class Neo.examples.worker.insideNeo.MarkOverlay
 * @extends Neo.component.Base
 */
class MarkOverlay extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.MarkOverlay'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.MarkOverlay',
        /**
         * @member {String[]} cls=['inside-neo-mark-overlay']
         */
        cls: ['inside-neo-mark-overlay'],
        /**
         * @member {Boolean} hidden=true
         */
        hidden: true,
        /**
         * The component the watcher marks, `{id, windowId}`, or `null`.
         * @member {Object|null} marked_=null
         * @reactive
         */
        marked_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {style: {inset: 'auto'}}
    }

    /**
     * Guards against a stale measurement landing after a newer mark.
     * @member {Number} markToken=0
     * @protected
     */
    markToken = 0

    /**
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetMarked(value, oldValue) {
        this.place(value)
    }

    /**
     * @summary Measures the marked component and positions the outline over it, hiding it when there is no
     * mounted target in this window.
     * @param {Object|null} value `{id, windowId}`
     * @returns {Promise<void>}
     */
    async place(value) {
        let me       = this,
            {windowId} = me,
            token    = ++me.markToken,
            target   = value?.id && value.windowId === windowId && Neo.getComponent(value.id),
            box      = target?.mounted ? await me.getDomRect(target.id).catch(() => null) : null;

        if (me.isDestroyed || token !== me.markToken) {
            return
        }

        if (box) {
            me.set({
                hidden: false,
                style : {
                    height: `${box.height + 8}px`,
                    left  : `${box.left - 4}px`,
                    top   : `${box.top - 4}px`,
                    width : `${box.width + 8}px`
                }
            })
        } else {
            me.hidden = true
        }
    }
}

export default Neo.setupClass(MarkOverlay);
