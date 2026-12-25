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

    /** @member {Object[]|null} #ownerDomListeners=null */
    #ownerDomListeners = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.#ownerDomListeners = [
            {'drop'      : me.onDrop,      scope: me},
            {'drop:enter': me.onDropEnter, scope: me},
            {'drop:leave': me.onDropLeave, scope: me}
        ];
        me.owner?.addDomListeners(me.#ownerDomListeners)
    }

    /**
     * @summary Detaches drop DOM listeners from a live owner before tearing down the zone.
     * @param {...*} args
     */
    destroy(...args) {
        let me      = this,
            {owner} = me;

        owner && !owner.isDestroying && !owner.isDestroyed && me.#ownerDomListeners && owner.removeDomListeners?.(me.#ownerDomListeners);
        me.#ownerDomListeners = null;
        super.destroy(...args)
    }

    /**
     * @summary Forwards drop events to the owner while the zone and owner are live and droppable.
     * @param {String} name
     * @param {Object} data
     */
    fireOwnerEvent(name, data) {
        let me      = this,
            {owner} = me;

        if (!me.isDestroyed && owner && !owner.isDestroying && !owner.isDestroyed && owner.droppable) {
            owner.fire(name, me.getDragData(data.dragZoneId))
        }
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
