import Base from '../core/Base.mjs';

/**
 * @summary Fires `drop`, `drop:enter` and `drop:leave` on a component which takes what gets dragged onto it.
 *
 * A component creates it, configured by `dropZoneConfig`, when `droppable` is `true`. The drag zone's
 * `dropZoneIdentifier` has to match the component, best by `cls`, since `ids` match only the node under the pointer.
 * The events carry the drag zone's `data`.
 * @class Neo.draggable.DropZone
 * @extends Neo.core.Base
 */
class DropZone extends Base {
    static config = {
        /**
         * @member {String} className='Neo.draggable.DropZone'
         * @protected
         */
        className: 'Neo.draggable.DropZone',
        /**
         * @member {String} ntype='dropzone'
         * @protected
         */
        ntype: 'dropzone',
        /**
         * @member {Neo.component.Base} owner=null
         */
        owner: null
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.owner.addDomListeners([
            {'drop'      : me.onDrop,      scope: me},
            {'drop:enter': me.onDropEnter, scope: me},
            {'drop:leave': me.onDropLeave, scope: me}
        ])
    }

    /**
     * @param {String} name
     * @param {Object} data
     */
    fireOwnerEvent(name, data) {
        this.owner.fire(name, this.getDragData(data.dragZoneId))
    }

    /**
     * @param {String} dragZoneId
     * @returns {Object|null}
     */
    getDragData(dragZoneId) {
        let dragZone = Neo.get(dragZoneId);

        if (dragZone) {
            return dragZone.data
        }

        return null
    }

    /**
     * @param {Object} data
     */
    onDrop(data) {
        this.fireOwnerEvent('drop', data)
    }

    /**
     * @param {Object} data
     */
    onDropEnter(data) {
        this.fireOwnerEvent('drop:enter', data)
    }

    /**
     * @param {Object} data
     */
    onDropLeave(data) {
        this.fireOwnerEvent('drop:leave', data)
    }
}

export default Neo.setupClass(DropZone);
