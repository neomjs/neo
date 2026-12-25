import Base          from '../../../../plugin/Base.mjs';
import EventDragZone from '../EventDragZone.mjs';
import VDomUtil      from '../../../../util/VDom.mjs';

/**
 * @summary Plugin of the month view which makes its events and bars draggable to other days.
 *
 * {@link Neo.calendar.view.month.Component} adds it when {@link Neo.calendar.view.month.Component#enableDrag} is true.
 * It passes the drag events to a {@link Neo.calendar.view.month.EventDragZone}.
 * @class Neo.calendar.view.month.plugin.DragDrop
 * @extends Neo.plugin.Base
 */
class DragDrop extends Base {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.month.plugin.DragDrop'
         * @protected
         */
        className: 'Neo.calendar.view.month.plugin.DragDrop',
        /**
         * @member {String} ntype='plugin-calendar-month-dragdrop'
         * @protected
         */
        ntype: 'plugin-calendar-month-dragdrop',
        /**
         * @member {Boolean} isDragging=false
         * @protected
         */
        isDragging: false
    }

    /**
     * Stored DOM listener configs registered on `owner`, removed in `destroy()`.
     * @member {Object[]|null} #domListeners=null
     * @private
     */
    #domListeners = null

    /**
     * @summary Listens for drags of the month view's events and all-day bars, which share the handlers.
     * @param {Object} config The plugin config, holding the month view as `owner`
     */
    construct(config) {
        super.construct(config);

        let me        = this,
            barOpts   = {delegate: '.neo-month-bar', scope: me},
            eventOpts = {delegate: '.neo-event',     scope: me};

        me.#domListeners = [
            {'drag:cancel': me.onEventDragCancel, ...barOpts},
            {'drag:cancel': me.onEventDragCancel, ...eventOpts},
            {'drag:end'   : me.onEventDragEnd,    ...barOpts},
            {'drag:end'   : me.onEventDragEnd,    ...eventOpts},
            {'drag:move'  : me.onEventDragMove,   ...barOpts},
            {'drag:move'  : me.onEventDragMove,   ...eventOpts},
            {'drag:start' : me.onEventDragStart,  ...barOpts},
            {'drag:start' : me.onEventDragStart,  ...eventOpts}
        ];

        me.owner.addDomListeners(me.#domListeners)
    }

    /**
     * @summary Tears down active drag state, `owner.eventDragZone`, and DOM listeners when the plugin destroys.
     * @param {...*} args
     */
    destroy(...args) {
        let me         = this,
            {owner}    = me,
            ownerAlive = Boolean(owner && !owner.isDestroying && !owner.isDestroyed);

        me.isDragging = false;

        owner?.eventDragZone?.un('dragCancel', me.onZoneDragCancel, me);
        owner?.eventDragZone?.destroy();

        if (owner) {
            owner.eventDragZone = null
        }

        if (ownerAlive && me.#domListeners) {
            owner.removeDomListeners(me.#domListeners)
        }

        me.#domListeners = null;

        super.destroy(...args)
    }

    /**
     * @summary Lazily creates or reconfigures the month view's EventDragZone with the active scroll container ID.
     * @param {Object} opts
     * @param {Object} opts.dragElement
     * @param {Object} opts.eventRecord
     * @param {String} opts.proxyParentId
     * @returns {Neo.calendar.view.month.EventDragZone}
     */
    getEventDragZone(opts) {
        let me                         = this,
            {appName, owner, windowId} = me,
            {eventDragZone}            = owner,
            scrollContainerId          = owner.getScrollContainer?.()?.id || null,
            config                     = {
                dragElement  : opts.dragElement,
                eventRecord  : opts.eventRecord,
                proxyParentId: opts.proxyParentId,
                scrollContainerId
            };

        if (!eventDragZone) {
            owner.eventDragZone = eventDragZone = Neo.create({
                module: EventDragZone,
                appName,
                owner,
                windowId,
                ...config
            });
            eventDragZone.on('dragCancel', me.onZoneDragCancel, me)
        } else {
            eventDragZone.set(config)
        }

        return eventDragZone
    }

    /**
     * @summary Cancels an active month event drag without mutating `eventRecord`, restoring body cursor classes and resetting `isDragging`.
     * @param {Object} [data]
     */
    onEventDragCancel(data) {
        let me              = this,
            {owner}         = me,
            {eventDragZone} = owner;

        if (me.isDragging) {
            me.isDragging = false;

            if (eventDragZone && (!data?.dragZoneId || Neo.get(data.dragZoneId) !== eventDragZone)) {
                eventDragZone.dragEnd({...data, cancelled: true})
            }
        }
    }

    /**
     * @summary Completes the month event drag gesture, committing the new day and resetting body cursor classes.
     * @param {Object} data
     */
    onEventDragEnd(data) {
        let me              = this,
            {owner}         = me,
            {eventDragZone} = owner;

        if (owner.enableDrag && eventDragZone) {
            eventDragZone.dragEnd(data);
            eventDragZone.removeBodyCursorCls();
            me.isDragging = false
        }
    }

    /**
     * @summary Forwards `drag:move` events to the active month EventDragZone.
     * @param {Object} data
     */
    onEventDragMove(data) {
        let {owner} = this;

        if (owner.enableDrag) {
            owner.eventDragZone?.dragMove(data)
        }
    }

    /**
     * @summary Starts dragging a month event when `owner.enableDrag` is active and its VDOM node exists.
     * @param {Object} data
     */
    onEventDragStart(data) {
        let me      = this,
            {owner} = me,
            dragElement, eventDragZone;

        if (owner.enableDrag) {
            dragElement = VDomUtil.find(owner.vdom, data.path[0].id)?.vdom;

            if (!dragElement) {
                return
            }

            me.isDragging = true;

            eventDragZone = me.getEventDragZone({
                dragElement,
                eventRecord  : owner.eventStore.get(dragElement.flag),
                proxyParentId: data.path[1].id
            });

            eventDragZone.addBodyCursorCls();
            return eventDragZone.dragStart(data)
        }
    }

    /**
     * @summary Resets `isDragging` when `EventDragZone#onDragCancel` handles an Escape cancel outside the delegated
     * nodes.
     */
    onZoneDragCancel() {
        this.isDragging = false
    }
}

export default Neo.setupClass(DragDrop);
