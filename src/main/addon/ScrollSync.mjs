import Base      from './Base.mjs';
import DomAccess from '../DomAccess.mjs';

/**
 * @summary This main thread addon is responsible for synchronizing the scroll positions of two DOM nodes.
 *
 * This addon is a key part of Neo.mjs's strategy for creating high-performance, virtualized components like grids and lists.
 * In a multi-threaded environment, the component that renders the data (e.g., the grid body, running in the app worker)
 * is often decoupled from the element that displays the scrollbar (which might be a custom component).
 *
 * By centralizing the scroll event handling in the main thread, `ScrollSync` can efficiently listen to DOM scroll events
 * and update the scroll position of a target node without the need for expensive, high-frequency communication between workers.
 * This makes it essential for implementing custom scrollbars or linking the scroll behavior of separate UI elements.
 *
 * This class manages registrations for scroll synchronization, allowing for both one-way and two-way binding between elements.
 * It uses a granular locking mechanism (`coordinatingNodes`) to prevent infinite "ping-pong" feedback loops
 * when two-way sync is active or when other programmatic scrolling addons (like `GridDragScroll`) mutate the DOM.
 *
 * The addon listens to the document once, in the capture phase, and routes each scroll by the Neo id of the node that
 * scrolled (`DomAccess.getNodeId()`, for either DOM identity mode). A registration may arrive before its nodes are in
 * the document, since the App worker's call can overtake the VDom worker's delta, and a node replaced later keeps its
 * sync.
 *
 * Key concepts: scroll synchronization, custom scrollbar, virtual scrolling, grid, main thread addon, DOM manipulation, event handling.
 *
 * @class Neo.main.addon.ScrollSync
 * @extends Neo.main.addon.Base

 * @see Neo.grid.Container
 */
class ScrollSync extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.addon.ScrollSync'
         * @protected
         */
        className: 'Neo.main.addon.ScrollSync',
        /**
         * Grace time in ms after the matching native mirror echo is observed. An unobserved echo does not expire
         * by time alone: a busy renderer can defer its dispatch past this interval.
         * @member {Number} lockTimeout=50
         */
        lockTimeout: 50,
        /**
         * Remote method access for other workers
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'register',
                'unregister'
            ]
        }
    }

    /**
     * Holds the actual position written by ScrollSync and a weak reference to the specific DOM element.
     * Only an event reporting that position on that element is a mirror echo. The grace timer starts
     * when the echo actually arrives; a delayed event never rewinds newer input on the other node.
     * An intervening real scroll or replacement element supersedes the pending echo.
     * @member {Map<String, Object>} coordinatingNodes=new Map()
     * @protected
     */
    coordinatingNodes = new Map()
    /**
     * @member {Map<String, Object>} registrations=new Map()
     * @protected
     */
    registrations = new Map()
    /**
     * The links of each source node id: `{isSyncBack, registration, toId}`, one per registration it drives.
     * @member {Map<String, Set<Object>>} sources=new Map()
     * @protected
     */
    sources = new Map()

    /**
     * @summary Listens to the document's scroll events in the capture phase, since a scroll does not bubble.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        Neo.bindMethods(me, ['onDocumentScroll']);

        document.addEventListener('scroll', me.onDocumentScroll, {capture: true})
    }

    /**
     * @summary Stops listening to the document and releases the scroll locks.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        document.removeEventListener('scroll', me.onDocumentScroll, {capture: true});
        me.coordinatingNodes.forEach(({timeoutId}) => clearTimeout(timeoutId));
        me.coordinatingNodes.clear();

        super.destroy(...args)
    }

    /**
     * @summary Adds a source link: a scroll of `nodeId` scrolls the link's target.
     * @param {String} nodeId
     * @param {Object} link {isSyncBack, registration, toId}
     * @protected
     */
    addSource(nodeId, link) {
        let {sources} = this;

        sources.has(nodeId) ? sources.get(nodeId).add(link) : sources.set(nodeId, new Set([link]))
    }

    /**
     * @summary Record the position actually written, including browser clamping or rounding.
     * @param {String} nodeId
     * @param {Object} state The element and actual mirrored scroll coordinates.
     * @protected
     */
    lockNode(nodeId, state) {
        let me = this;

        me.releaseNode(nodeId);

        if (me.sources.has(nodeId)) {
            me.coordinatingNodes.set(nodeId, {
                nodeRef   : new WeakRef(state.node),
                scrollLeft: state.scrollLeft,
                scrollTop : state.scrollTop
            })
        }
    }

    /**
     * @summary Routes a scroll of a registered source node to {@link #onScroll}, once per registration it drives.
     * @param {Event} event
     */
    onDocumentScroll(event) {
        this.sources.get(DomAccess.getNodeId(event.target))?.forEach(({isSyncBack, registration, toId}) => {
            this.onScroll(toId, registration.direction, isSyncBack, event)
        })
    }

    /**
     * The main event handler for scroll events.
     * It programmatically scrolls the target node (`toId`) based on the scroll position of the source node (`event.target`).
     * Uses `coordinatingNodes` to prevent feedback loops.
     * @param {String} toId
     * @param {String} direction
     * @param {Boolean} isSyncBack
     * @param {Event}  event
     */
    onScroll(toId, direction, isSyncBack, event) {
        let me                      = this,
            fromId                  = DomAccess.getNodeId(event.target),
            state                   = me.coordinatingNodes.get(fromId),
            {scrollLeft, scrollTop} = event.target;

        if (state) {
            // The same element can be scrolled by the user before its queued mirror echo fires.
            // Suppress only the exact mirrored position, never a new position or a replacement node.
            if (state.nodeRef.deref() === event.target && state.scrollLeft === scrollLeft && state.scrollTop === scrollTop) {
                // Start the bounded grace only at the actual native echo, not at the earlier write.
                state.timeoutId ??= setTimeout(() => me.releaseNode(fromId), me.lockTimeout);
                return
            }

            me.releaseNode(fromId)
        }

        let node = DomAccess.getElement(toId);

        if (node) {
            me.setPosition({
                nodeId    : toId,
                node,
                scrollLeft: direction === 'horizontal' || direction === 'both' ? scrollLeft : undefined,
                scrollTop : direction === 'vertical'   || direction === 'both' ? scrollTop  : undefined
            })
        }
    }

    /**
     * Registers a scroll synchronization between two DOM nodes. The nodes need not be in the document yet:
     * {@link #onDocumentScroll} finds them by id.
     * The method is idempotent: calling it multiple times with the same `id` will not create duplicate links.
     * If the registration parameters have changed, the old registration will be removed and a new one will be created.
     * @param {Object}  data
     * @param {String}  direction='vertical' 'horizontal', 'vertical' or 'both'
     * @param {String}  fromId
     * @param {String}  id                   A unique identifier for this registration.
     * @param {String}  toId
     * @param {Boolean} twoWay=true          Sync the target's scroll state back to the source node
     */
    register({direction='vertical', fromId, id, toId, twoWay=true}) {
        let me = this,
            registration;

        // Ensure idempotency: if the exact same registration already exists, do nothing.
        // If a registration with the same ID but different parameters exists, unregister the old one first.
        if (me.registrations.has(id)) {
            const oldReg = me.registrations.get(id);
            if (oldReg.direction === direction && oldReg.fromId === fromId && oldReg.toId === toId && oldReg.twoWay === twoWay) {
                return
            }
            me.unregister({id})
        }

        registration = {direction, fromId, id, toId, twoWay};

        me.addSource(fromId, {isSyncBack: false, registration, toId});

        if (twoWay) {
            me.addSource(toId, {isSyncBack: true, registration, toId: fromId})
        }

        me.registrations.set(id, registration)
    }

    /**
     * @summary Retire a mirror echo lock and cancel its timer.
     * @param {String} nodeId
     * @protected
     */
    releaseNode(nodeId) {
        let {coordinatingNodes} = this,
            state               = coordinatingNodes.get(nodeId);

        if (state) {
            clearTimeout(state.timeoutId);
            coordinatingNodes.delete(nodeId)
        }
    }

    /**
     * @summary Mirror a scroll position without acquiring a lock for a no-op.
     * The browser queues native scroll events after the synchronous position write.
     * @param {Object} data
     * @param {String} data.nodeId
     * @param {HTMLElement} data.node
     * @param {Number} [data.scrollLeft]
     * @param {Number} [data.scrollTop]
     * @protected
     */
    setPosition({nodeId, node, scrollLeft, scrollTop}) {
        let me      = this,
            oldLeft = node.scrollLeft,
            oldTop  = node.scrollTop;

        if ((scrollLeft === undefined || scrollLeft === oldLeft) &&
            (scrollTop  === undefined || scrollTop  === oldTop)) {
            return
        }

        if (scrollLeft !== undefined && scrollTop !== undefined) {
            node.scrollTo({behavior: 'instant', left: scrollLeft, top: scrollTop})
        } else if (scrollLeft !== undefined) {
            node.scrollLeft = scrollLeft
        } else {
            node.scrollTop = scrollTop
        }

        let actualLeft = node.scrollLeft,
            actualTop  = node.scrollTop;

        if (actualLeft !== oldLeft || actualTop !== oldTop) {
            me.lockNode(nodeId, {node, scrollLeft: actualLeft, scrollTop: actualTop})
        }
    }

    /**
     * Programmatically drives the scroll state for a registered connection without triggering feedback loops.
     * Expected to be called by other Main Thread Addons (like GridDragScroll).
     * @param {String} id         The registration ID
     * @param {Number} scrollLeft
     * @param {Number} scrollTop
     */
    syncTo(id, scrollLeft, scrollTop) {
        let me           = this,
            registration = me.registrations.get(id);

        if (!registration) {
            return
        }

        let {fromId, toId} = registration,
            fromNode       = DomAccess.getElement(fromId),
            toNode         = DomAccess.getElement(toId);

        if (fromNode) me.setPosition({nodeId: fromId, node: fromNode, scrollLeft, scrollTop});
        if (toNode)   me.setPosition({nodeId: toId, node: toNode, scrollLeft, scrollTop})
    }

    /**
     * Removes a scroll synchronization registration.
     * This method is safe to call even if the DOM nodes have already been removed.
     * @param {Object} data
     * @param {String} data.id The unique identifier for the registration to remove.
     */
    unregister({id}) {
        let me           = this,
            registration = me.registrations.get(id);

        if (registration) {
            [registration.fromId, registration.toId].forEach(nodeId => {
                let links = me.sources.get(nodeId);

                links?.forEach(link => {link.registration === registration && links.delete(link)});
                if (links?.size === 0) {
                    me.sources.delete(nodeId);
                    me.releaseNode(nodeId)
                }
            });

            me.registrations.delete(id)
        }
    }
}

export default Neo.setupClass(ScrollSync);
