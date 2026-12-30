import Base          from '../../../src/core/Base.mjs';
import ComponentMgr  from '../../../src/manager/Component.mjs';
import State         from './WatcherState.mjs';
import {watcherAppName} from './AppNames.mjs';

/**
 * @summary Watches every component in the App Worker and feeds the watcher's shared stores and counters.
 *
 * Components announce themselves to `Neo.manager.Component` and leave it on destroy. This singleton listens to its
 * `mutate` event, reads the settled component after its construction task, and keeps the component and link stores
 * equal to the watched population. Components of the watcher app are excluded and counted so the page can say so.
 * Messages sent or received by the App Worker and DOM updates that reached the main thread are counted here too.
 *
 * @class Neo.examples.worker.insideNeo.Watcher
 * @extends Neo.core.Base
 * @singleton
 */
class Watcher extends Base {
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.Watcher'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.Watcher',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Ids of watched components, in the order they were first seen.
     * @member {Set<String>} watchedIds=new Set()
     * @protected
     */
    watchedIds = new Set()
    /**
     * Ids of watcher-owned components, so AC-3 can report them.
     * @member {Set<String>} excludedIds=new Set()
     * @protected
     */
    excludedIds = new Set()
    /**
     * Watched window ids mapped to a stable bough slot.
     * @member {Map<String, Number>} windowSlots=new Map()
     * @protected
     */
    windowSlots = new Map()
    /**
     * Pending component ids waiting for their construction task to settle.
     * @member {Set<String>} pendingIds=new Set()
     * @protected
     */
    pendingIds = new Set()
    /**
     * Pending component-sync timer, so a burst of component mutations rebuilds the stores once.
     * @member {Number|null} syncTimer=null
     * @protected
     */
    syncTimer = null
    /**
     * Number of worker messages observed, sent or received.
     * @member {Number} messageCount=0
     */
    messageCount = 0
    /**
     * Number of DOM deltas that reached watched windows.
     * @member {Number} domUpdates=0
     */
    domUpdates = 0
    /**
     * Coalesced provider and progress-line flush timer.
     * @member {Number|null} statsTimer=null
     * @protected
     */
    statsTimer = null
    /**
     * Components that glowed since the last flush.
     * @member {Set<String>} pendingGlow=new Set()
     * @protected
     */
    pendingGlow = new Set()
    /**
     * Message routes seen since the last flush.
     * @member {Object[]} pendingMessages=[]
     * @protected
     */
    pendingMessages = []

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        ComponentMgr.on('mutate', me.onComponentMutate, me);

        Neo.currentWorker?.on({
            connect         : me.onWindowEvent,
            disconnect      : me.onWindowEvent,
            domUpdate       : me.onDomUpdate,
            messageReceived : me.onMessage,
            messageSent     : me.onMessage,
            scope           : me
        });

        me.sync()
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        clearTimeout(me.statsTimer);
        clearTimeout(me.syncTimer);
        me.statsTimer = null;
        ComponentMgr.un('mutate', me.onComponentMutate, me);
        Neo.currentWorker?.un({
            connect         : me.onWindowEvent,
            disconnect      : me.onWindowEvent,
            domUpdate       : me.onDomUpdate,
            messageReceived : me.onMessage,
            messageSent     : me.onMessage,
            scope           : me
        });

        super.destroy(...args)
    }

    /**
     * @summary Flushes the coalesced counters, glow ids and message pulses once per short interval, so a burst of
     * messages costs one watcher update rather than one each.
     * @protected
     */
    flushStats() {
        let me = this;

        me.statsTimer = null;

        if (me.isDestroyed) {
            return
        }

        let glow = [...me.pendingGlow],
            messages = me.pendingMessages;

        me.pendingGlow     = new Set();
        me.pendingMessages = [];

        State.setData({domUpdates: me.domUpdates, messageCount: me.messageCount});
        glow.length && me.fire('componentsChanged', {ids: glow});
        messages.length && me.fire('messages', {messages})
    }

    /**
     * @summary Returns whether a component belongs to the watcher and must not become a light.
     * @param {Object} component
     * @returns {Boolean}
     * @protected
     */
    isExcluded(component) {
        return component.appName === watcherAppName
    }

    /**
     * @summary Records components whose registration or destruction was announced.
     * @param {Object}   data
     * @param {Object[]} [data.addedItems]
     * @param {Object[]} [data.removedItems]
     * @protected
     */
    onComponentMutate({addedItems, removedItems}) {
        let me = this;

        addedItems  ?.forEach(item => item?.id && me.pendingIds.add(item.id));
        removedItems?.forEach(item => item?.id && me.pendingIds.delete(item.id));

        if (me.syncTimer !== null) {
            return
        }

        me.syncTimer = setTimeout(() => {
            me.syncTimer = null;
            !me.isDestroyed && me.sync()
        }, 60)
    }

    /**
     * @param {Object} data
     * @param {Number} data.deltaCount
     * @param {String[]} data.componentIds
     * @protected
     */
    onDomUpdate({componentIds, deltaCount, windowId}) {
        let me      = this,
            watched = (componentIds || []).filter(id => me.watchedIds.has(id));

        if (!watched.length || windowId === me.watcherWindowId()) {
            return
        }

        me.domUpdates += Math.max(1, deltaCount || 0);
        watched.forEach(id => me.pendingGlow.add(id));
        me.scheduleStats()
    }

    /**
     * @param {Object} message
     * @protected
     */
    onMessage({action, destination, origin, windowId}) {
        let me       = this,
            watcher  = me.watcherWindowId(),
            isWatcher = watcher && [destination, origin, windowId].includes(watcher);

        if (isWatcher || destination === 'canvas' && windowId && !me.watchedWindows().has(windowId)) {
            return
        }

        me.messageCount++;
        me.pendingMessages.push({action, destination, origin});
        me.scheduleStats()
    }

    /**
     * @summary Keeps the window counter equal to the watched windows currently holding components.
     * @protected
     */
    onWindowEvent() {
        this.fire('windowEvent')
    }

    /**
     * @summary Schedules one coalesced stats flush, unless one is already pending.
     * @protected
     */
    scheduleStats() {
        let me = this;

        if (me.statsTimer === null) {
            me.statsTimer = setTimeout(() => me.flushStats(), 120)
        }
    }

    /**
     * @summary Brings the stores and counters equal to `Neo.manager.Component`.
     * @protected
     */
    sync() {
        let me            = this,
            components    = ComponentMgr.items || [],
            componentStore = State.getStore('components'),
            linkStore     = State.getStore('links'),
            nextWatched   = new Set(),
            nextExcluded  = new Set(),
            rows          = [],
            links         = [],
            liveWindows   = new Set();

        components.forEach(component => {
            if (me.isExcluded(component)) {
                nextExcluded.add(component.id);
                return
            }

            nextWatched.add(component.id);
            liveWindows.add(component.windowId)
        });

        me.watchedIds  = nextWatched;
        me.excludedIds = nextExcluded;

        [...me.windowSlots.keys()].forEach(windowId => {
            !liveWindows.has(windowId) && me.windowSlots.delete(windowId)
        });

        // Keep each live window's slot; assign the lowest free slot to a window that joined.
        let usedSlots = new Set();

        [...liveWindows].forEach(windowId => {
            if (me.windowSlots.has(windowId) && liveWindows.has(windowId)) {
                usedSlots.add(me.windowSlots.get(windowId))
            }
        });

        let nextSlot = 0;

        [...liveWindows].forEach(windowId => {
            if (!me.windowSlots.has(windowId)) {
                while (usedSlots.has(nextSlot)) nextSlot++;
                me.windowSlots.set(windowId, nextSlot);
                usedSlots.add(nextSlot)
            }
        });

        components.forEach(component => {
            if (!nextWatched.has(component.id)) {
                return
            }

            let parent    = component.parent,
                parentId  = parent?.id || component.parentId || null,
                isWatched = parentId && nextWatched.has(parentId),
                slot      = me.windowSlots.get(component.windowId);

            rows.push({
                id           : component.id,
                className    : component.className || '',
                name         : component.name || component.text || component.title || '',
                parentId     : parentId || null,
                parentName   : isWatched ? (parent.name || parent.className || '') : '',
                parentWatched: Boolean(isWatched),
                windowId     : component.windowId || null,
                windowLabel  : `Window ${slot + 1}`,
                windowSlot   : slot
            });

            isWatched && links.push({
                id    : `${parentId}->${component.id}`,
                source: parentId,
                target: component.id
            })
        });

        componentStore.set({data: rows});
        linkStore.set({data: links});

        State.setData({
            componentCount: nextWatched.size,
            excludedCount : nextExcluded.size,
            windowCount   : liveWindows.size
        });

        me.pendingIds.clear()
    }

    /**
     * @summary Windows that hold watched components.
     * @returns {Set<String>}
     * @protected
     */
    watchedWindows() {
        let windows = new Set();

        this.watchedIds.forEach(id => {
            let windowId = ComponentMgr.get(id)?.windowId;

            windowId && windows.add(windowId)
        });

        return windows
    }

    /**
     * @summary The watcher window's own id, so traffic to it is never counted or drawn as a pulse.
     * @returns {String|null}
     * @protected
     */
    watcherWindowId() {
        return Neo.appsByName?.[watcherAppName]?.[0]?.windowId ?? null
    }
}

/**
 * Fires when components reached the DOM and should glow.
 * @event componentsChanged
 * @param {Object}   data
 * @param {String[]} data.ids The component ids that changed
 */

export default Neo.setupClass(Watcher);
