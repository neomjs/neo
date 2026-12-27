import Base             from '../core/Base.mjs';
import ComponentManager from './Component.mjs';
import FocusManager     from './Focus.mjs';
import Logger           from '../util/Logger.mjs';
import VDomUtil         from '../util/VDom.mjs';
import VNodeUtil        from '../util/VNode.mjs';

const eventConfigKeys = [
    'bubble',
    'delegate',
    'local',
    'priority',
    'scope',
    'vnodeId'
];

const handlerMap = {
    change     : 'onChange',
    click      : 'onClick',
    contextmenu: 'onContextMenu',
    dblclick   : 'onDoubleClick',
    focusin    : 'onFocusIn',
    focusout   : 'onFocusOut',
    input      : 'onChange',
    keydown    : 'onKeyDown',
    keyup      : 'onKeyUp',
    mousedown  : 'onMouseDown',
    mouseenter : 'onMouseEnter',
    mouseleave : 'onMouseLeave',
    mousemove  : 'onMouseMove',
    mouseup    : 'onMouseUp',
    scroll     : 'onScroll',
    wheel      : 'onWheel'
};

const gestureEvents = new Set([
    'tap', 'swipe',
    'press:start', 'press:end', 'press:cancel',
    'pan:start', 'pan:move', 'pan:end', 'pan:cancel',
    'pinch:start', 'pinch:move', 'pinch:end', 'pinch:cancel',
    'rotate:start', 'rotate:move', 'rotate:end', 'rotate:cancel'
]);

const maxPressHoldMs = 2_147_483_647;

// Main delivers these from its document.body listeners (TouchDomEvents), so a local mount would double-dispatch
const bodyOnlyTouchEvents = new Set(['touchcancel', 'touchend', 'touchmove', 'touchstart']);

const globalDomEvents = [
    'change',
    'click',
    'contextmenu',
    'dblclick',
    'drag:cancel',
    'drag:end',
    'drag:move',
    'drag:start',
    'focusin',
    'focusout',
    'input',
    'intersect',
    'keydown',
    'keyup',
    'mousedown',
    'mouseenter',
    'mouseleave',
    'mouseup',
    'neonavigate',
    'scroll',
    'selectionchange',
    'touchcancel',
    'touchend',
    'touchmove',
    'touchstart',
    'wheel'
];

/**
 * @summary Distributes DOM events to the matching components, supporting event delegation and logical component bubbling.
 *
 * The DomEvent Manager is responsible for distributing DOM events to the matching components.
 * It supports event delegation and "Logical Component Bubbling", allowing events to bubble up
 * the logical component hierarchy (e.g. `component.parent`) even if the DOM hierarchy is
 * disconnected (e.g. Portals, DragProxies, Multi-Window setups).
 *
 * @class Neo.manager.DomEvent
 * @extends Neo.core.Base
 * @singleton
 */
class DomEvent extends Base {
    static config = {
        /**
         * @member {String} className='Neo.manager.DomEvent'
         * @protected
         */
        className: 'Neo.manager.DomEvent',
        /**
         * @member {Object} items={}
         * @protected
         */
        items: {},
        /**
         * @member {Object} map={}
         * @protected
         */
        map: {},
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Per-event index of component owner IDs with at least one `vnodeId: 'document.body'` listener.
     * Lets `fire()` skip the document-level pass in O(1) when empty instead of scanning `items`.
     * @member {Map<String, Set<String>>} bodyListenerOwners=new Map()
     * @protected
     */
    bodyListenerOwners = new Map()
    /**
     * @member {Object} mountTimeouts={}
     * @private
     */
    mountTimeouts = {}
    /**
     * Parsed string delegates by source string. Delegation matching runs on every delegated DOM
     * event, so a delegate string gets parsed once and the parsed form is shared by every listener
     * using that string. See `parseDelegateSelector()`.
     * @member {Map<String,Object>} delegateSelectorCache
     * @protected
     */
    delegateSelectorCache = new Map()

    /**
     * The desired and acknowledged Main registrations for each mounted component and window.
     * @member {Map} #gestureRegistrations
     * @private
     */
    #gestureRegistrations = new Map()
    /** @member {Number} #nextGestureRegistrationId=0 */
    #nextGestureRegistrationId = 0

    /**
     * Registers a native ResizeObserver for a specific component listener.
     *
     * **Architectural Note on Delegation:**
     * Unlike standard DOM events (click, mouseenter) which support full CSS-selector delegation
     * (e.g., `delegate: '.my-class'`), `resize` event delegation is strictly limited to exact Node IDs
     * (e.g., `delegate: '#my-id'`).
     *
     * **The Intent:**
     * A native `ResizeObserver` must be attached to a specific, existing physical DOM node. If we allowed
     * CSS selectors, the manager would have to recursively scan the DOM on every mutation to find new
     * matching nodes and dynamically attach/detach observers. For highly permutable DOM structures
     * (like virtualized grids or dynamic lists), this continuous polling and observer thrashing
     * would destroy performance. Therefore, observing dynamic children requires manual iteration
     * and explicit ID registration by the parent component.
     *
     * @param {Neo.component.Base} component
     * @param {Object} event
     */
    async addResizeObserver(component, event) {
        let {windowId}     = component,
            targetId       = component.id,
            ResizeObserver = await Neo.currentWorker.getAddon('ResizeObserver', windowId);

        // ResizeObservers need to get registered to a specific target id
        if (event.delegate?.startsWith('#')) {
            targetId = event.delegate.substring(1)
        }

        ResizeObserver.register({componentId: component.id, id: targetId, windowId})
    }

    /**
     * @summary Cancels open gestures when their App registration or the owning window disappears.
     * @param {Object} state
     * @param {Map} desired
     * @protected
     */
    cancelReleasedGestures(state, desired) {
        for (const [gestureId, delivery] of state.active) {
            let {data, eventName}    = delivery,
                {id, registrationId} = data.gestureOwner,
                entry                = desired.get(id),
                family               = eventName.split(':')[0];

            if (entry?.registrationId !== registrationId || ![...entry.events].some(name => name.startsWith(`${family}:`))) {
                let type = `${family}:cancel`;

                state.active.delete(gestureId);

                try {
                    this.invokeGestureListeners(state.component, type, {
                        ...data,
                        cancelBubble: false,
                        changed     : data.contacts.map(contact => contact.id),
                        contacts    : [],
                        phase       : 'cancel',
                        type
                    }, delivery)
                } catch (error) {
                    console.error('DomEvent: Gesture cancellation listener failed', error)
                }
            }
        }
    }

    /**
     * Iterates the event path to find matching listeners on components.
     * It utilizes `ComponentManager.getParentPath()` to construct a logical component path,
     * ensuring events bubble to logical ancestors (like a Dashboard owning a DragProxy)
     * even if they are not physical ancestors in the DOM.
     *
     * @param {Object} event
     * @param {String} event.windowId Originating document from the Main-to-App message envelope
     * @protected
     */
    fire(event) {
        let me          = this,
            bubble      = true,
            data        = event.data || {},
            {eventName} = event;

        if (data.gestureOwner) {
            me.fireGesture(eventName, data, event.windowId);
            return
        }

        // Bypass standard bubbling for explicitly mapped resize events from the Main Thread registry
        if (eventName === 'resize' && Array.isArray(data.componentIds)) {
            data.componentIds.forEach(cmpId => {
                let component = Neo.getComponent(cmpId),
                    listeners = me.items[cmpId]?.[eventName];

                if (component && listeners) {
                    listeners.forEach(listener => {
                        let eventData = Neo.clone(data, true, true);
                        eventData.component = component;
                        eventData.currentTarget = data.id;

                        if (Neo.isString(listener.fn)) {
                            me.bindCallback(listener.fn, 'fn', listener.scope, listener)
                        }
                        listener.fn.apply(listener.scope || globalThis, [eventData]);
                    });
                }
            });
            return
        }

        data = ComponentManager.followRecord(eventName, data);

        let i         = 0,
            listeners = null,
            path      = ComponentManager.getParentPath(data.path?.map(e => e.id)),
            len       = path.length,
            component, id;

        for (; i < len; i++) {
            id        = path[i];
            component = Neo.getComponent(id);

            if (!component || (eventName !== 'resize' && component.disabled)) {
                break
            }

            if (eventName === 'scroll') {
                if (component.saveScrollPosition && typeof component.onScrollCapture === 'function') {
                    component.onScrollCapture(data)
                }
            }

            listeners = me.items[id]?.[eventName];

            if (listeners) {
                bubble = me.invokeListeners(component, listeners, data, path, eventName)
            }

            // we do want to trigger the FocusManager after normal domListeners on these events got executed
            if (eventName === 'focusin' || eventName === 'focusout') {
                FocusManager['on' + Neo.capitalize(eventName)]({
                    componentPath: path,
                    data,
                    windowId     : event.windowId
                });

                break
            }

            // Honor the Event cancelBubble property
            if (!bubble || data.cancelBubble) {
                break
            }
        }

        // Listeners registered with `vnodeId: 'document.body'` observe global events reaching `<body>` even when the
        // target sits outside their component subtree (e.g. `document.body` itself or a sibling toolbar). Components
        // already visited in `path` were invoked during the loop above and are skipped here to prevent double-firing.
        let bodyOwners = me.bodyListenerOwners.get(eventName);

        if (bodyOwners?.size > 0 &&
            bubble &&
            !data.cancelBubble &&
            data.path?.some(node => node.tagName === 'body' || node.id === 'document.body')) {
            let pathSet = path.length > 0 ? new Set(path) : null;

            for (const cmpId of bodyOwners) {
                if (pathSet?.has(cmpId)) {
                    continue
                }

                let eventListeners = me.items[cmpId]?.[eventName];

                if (!eventListeners) {
                    continue
                }

                component = Neo.getComponent(cmpId);

                if (!component ||
                    component.isDestroyed ||
                    (eventName !== 'resize' && component.disabled) ||
                    (event.windowId && component.windowId && component.windowId !== event.windowId)) {
                    continue
                }

                bubble = me.invokeListeners(component, eventListeners, data, path, eventName, listener => listener.vnodeId === 'document.body');

                if (!bubble || data.cancelBubble) {
                    break
                }
            }
        }

        if (eventName === 'contextmenu' && data.ctrlKey) {
            Neo.util?.Logger?.onContextMenu(data)
        } else if (eventName.startsWith('drag:') || eventName.startsWith('drop')) {
            let dragZone = data.dragZoneId && Neo.get(data.dragZoneId);

            if (dragZone) {
                if (eventName.startsWith('drag:')) {
                    dragZone[{
                        'drag:cancel': 'onDragCancel',
                        'drag:end'   : 'onDragEnd',
                        'drag:move'  : 'onDragMove'
                    }[eventName]]?.(data)
                } else {
                    dragZone.fire(eventName, data);
                    dragZone[{
                        'drop'      : 'onDrop',
                        'drop:enter': 'onDropEnter',
                        'drop:leave': 'onDropLeave',
                    }[eventName]].call(dragZone, data)
                }
            } else if (eventName === 'drag:cancel' && data.crossWindow) {
                // Escape in a window that owns no gesture: a cross-window drag may belong to another one
                Neo.manager.DragCoordinator?.cancelCrossWindowGesture({windowId: event.windowId})
            }
        }
    }

    /**
     * @summary Validates the single Main owner before delivering a semantic phase to App listeners.
     * @param {String} eventName
     * @param {Object} data
     * @param {String} windowId
     * @protected
     */
    fireGesture(eventName, data, windowId) {
        let {componentId, id, registrationId} = data.gestureOwner,
            state                             = this.#gestureRegistrations.get(JSON.stringify([componentId, windowId])),
            entry                             = state?.desired.get(id),
            {gestureId, phase}                = data;

        if (!entry || entry.registrationId !== registrationId) {
            return
        }

        let {active, component} = state;

        // Native overscroll is an observation on the registered component. It does not start a gesture delivery.
        if (eventName === 'nativeScrollPull' && entry.events.has('pan:start') && !component.isDestroyed) {
            component.fire(eventName, {distance: data.distance, phase});
            return
        }

        if (!gestureEvents.has(eventName)) return;

        let delivery = active.get(gestureId),
            isLive;

        if (phase === 'start') {
            if (delivery || component.disabled) {
                return
            }

            delivery = {data, eventName, recipients: new Set()};
            active.set(gestureId, delivery)
        } else if (phase) {
            if (!delivery) {
                return
            }

            if (phase === 'end' || phase === 'cancel') {
                active.delete(gestureId)
            } else {
                Object.assign(delivery, {data, eventName})
            }
        }

        if (phase === 'start' || phase === 'move') {
            isLive = () => active.get(gestureId) === delivery
        }

        try {
            this.invokeGestureListeners(component, eventName, data, delivery, isLive)
        } finally {
            if (phase === 'start') {
                delivery.recipients = null
            }
        }
    }

    /**
     * @summary Serializes registration and release across async addon loading and component remounts.
     * @param {String} key
     * @param {Object} state
     * @protected
     */
    async flushGestureRegistrations(key, state) {
        let me                               = this,
            {applied, componentId, windowId} = state,
            worker                           = Neo.currentWorker,
            desired;

        // A listener can disappear before the lazy import starts or while it is pending.
        await Promise.resolve();

        try {
            do {
                if (me.#gestureRegistrations.get(key) !== state) {
                    return
                }

                if (worker?.isWindowDeparted?.(windowId)) {
                    me.#gestureRegistrations.delete(key);
                    return
                }

                if (!state.addon && state.desired.size > 0) {
                    state.addon = await worker.getAddon('Gesture', windowId);

                    if (!state.addon) {
                        throw new Error('Gesture addon was not registered in Main')
                    }

                    continue
                }

                desired = state.desired;

                for (const [id, existing] of applied) {
                    if (!desired.has(id)) {
                        await state.addon.unregister({componentId, id, registrationId: existing.registrationId, windowId});
                        applied.delete(id)
                    }
                }

                for (const [id, {events, panOptions, pressOptions, registrationId}] of desired) {
                    let existing = applied.get(id);

                    if (desired !== state.desired) {
                        break
                    }

                    if (existing?.registrationId !== registrationId || existing.events.size !== events.size || [...events].some(name => !existing.events.has(name))) {
                        await state.addon.register({
                            componentId, events: [...events], id, registrationId, windowId,
                            ...((panOptions || pressOptions) && {gestureOptions: {
                                ...(panOptions && {pan: panOptions}),
                                ...(pressOptions && {press: pressOptions})
                            }})
                        });
                        applied.set(id, {events, registrationId})
                    }
                }
            } while (desired !== state.desired);

            if (applied.size === 0 && state.desired.size === 0) {
                me.#gestureRegistrations.delete(key)
            }
        } catch (error) {
            if (!worker?.isWindowDeparted?.(windowId)) {
                console.error('DomEvent: Could not reconcile gesture listeners', error)
            }
        } finally {
            state.flight = null
        }
    }

    /**
     * @param config
     * @param scope
     * @returns {Object}
     */
    generateListenerConfig(config, scope) {
        return {
            bubble   : config.bubble,
            delegate : config.delegate,
            eventName: config.eventName,
            id       : scope.id,
            opts     : config,
            priority : config.priority,
            scope    : config.scope   || scope,
            vnodeId  : config.vnodeId || scope.vdom.id
        };
    }

    /**
     * @summary Extracts the DOM event name key from a listener config object, ignoring reserved config keys.
     * @param {Object} config Listener configuration object containing an event name key
     * @returns {String|null} The extracted event name, or `null` if none is present
     */
    getEventName(config) {
        let eventName = null;

        if (Neo.isObject(config)) {
            Object.keys(config).forEach(key => {
                if (!eventConfigKeys.includes(key)) {
                    eventName = key
                }
            })
        }

        return eventName
    }

    /**
     * @param {Object} config
     * @param {Boolean} config.bubble
     * @param {String} config.delegate
     * @param {String} config.eventName
     * @param {String} config.id
     * @param {Object} config.opts
     * @param {Object} config.scope
     * @param {String} config.vnodeId
     * @returns {Object}
     */
    getListener(config) {
        let listeners = this.items,
            event;

        if (listeners?.[config.id]) {
            event = listeners[config.id][config.eventName];

            return event || null
        }
    }

    /**
     * @summary Starts at the recognition owner and preserves logical delegation and bubbling.
     * @param {Neo.component.Base} component
     * @param {String} eventName
     * @param {Object} data
     * @param {Object} [delivery]
     * @param {Function} [isLive] Rechecked after each callback that can revoke the owner.
     * @protected
     */
    invokeGestureListeners(component, eventName, data, delivery, isLive) {
        if (component.isDestroyed) {
            return
        }

        let path       = ComponentManager.getParentPath(data.path.map(node => node.id)),
            ownerIndex = path.indexOf(component.id),
            owners     = ownerIndex === -1 ? [component.id, ...ComponentManager.getParentPath([component.id]).slice(1)] : path.slice(ownerIndex);

        for (const componentId of owners) {
            if (isLive?.() === false) {
                break
            }

            // Synchronous release inside start only cancels recipients reached so far.
            if (data.phase === 'cancel' && delivery?.recipients && !delivery.recipients.has(componentId)) {
                continue
            }

            let isOwner = componentId === component.id,
                target  = isOwner ? component : Neo.getComponent(componentId);

            if (!target || (target.disabled && data.phase !== 'cancel')) {
                break
            }

            if (data.phase === 'start') {
                delivery.recipients.add(componentId)
            }

            let predicate = listener => {
                let filters = eventName === 'tap' ? listener.gestureOptions : undefined;

                return isLive?.() !== false && (!isOwner || listener.vnodeId === data.gestureOwner.id) && !filters?.invalid &&
                    (filters?.count === undefined || filters.count === data.count) &&
                    (filters?.contactCount === undefined || filters.contactCount === data.contactCount)
            };

            if (!this.invokeListeners(target, this.items[componentId]?.[eventName], data, path, eventName, predicate) || data.cancelBubble) {
                break
            }
        }
    }

    /**
     * @summary Invokes matching listeners for a component against the serialized DOM path and returns updated bubble state.
     * @param {Neo.component.Base} component
     * @param {Object[]} listeners
     * @param {Object} data
     * @param {String[]} path
     * @param {String} eventName
     * @param {Function} [predicate]
     * @returns {Boolean} false if a matching listener specified `bubble: false`
     * @protected
     */
    invokeListeners(component, listeners, data, path, eventName, predicate) {
        let bubble = true,
            delegationTargetId, preventFire;

        if (!Array.isArray(listeners)) {
            return bubble
        }

        // Stop iteration if a handler returns false
        listeners.every(listener => {
            let result;

            if (listener?.fn && (!predicate || predicate(listener))) {
                delegationTargetId = this.verifyDelegationPath(listener, data.path, path);

                if (delegationTargetId !== false) {
                    preventFire = false;

                    // we only want mouseenter & leave to fire on their top level nodes, not for children
                    if (eventName === 'mouseenter' || eventName === 'mouseleave') {
                        preventFire = !DomEvent.verifyMouseEnterLeave(component, data, delegationTargetId, eventName)
                    }

                    if (!preventFire) {
                        // multiple listeners would change the reference of data.component
                        let eventData = Neo.clone(data, true, true);

                        eventData.component = component;

                        // Handler needs to know which actual target matched the delegate
                        eventData.currentTarget = delegationTargetId;

                        if (Neo.isString(listener.fn)) {
                            this.bindCallback(listener.fn, 'fn', listener.scope, listener)
                        }

                        result = listener.fn.apply(listener.scope || globalThis, [eventData]);

                        if (eventData.cancelBubble) {
                            data.cancelBubble = true
                        }

                        if (listener.bubble === false) {
                            bubble = false
                        }
                    }
                }
            }

            // If a listener returns false, we stop iterating the listeners
            return result !== false
        });

        return bubble
    }

    /**
     * @summary Matches a bracketed attribute selector (`[attr=value]` or `[attr]`) against a serialized DOM path node.
     * Supports `data-*` (`node.data`), `aria-*` (`node.aria`), `role` (`node.role`), and `tabindex` (`node.tabIndex`).
     * @param {Object} node     Serialized event path node from `Neo.main.DomEvents#getTargetData`
     * @param {String} selector Bracketed attribute selector, e.g. `'[data-ref=foo]'` or `'[role=button]'`
     * @returns {Boolean}
     */
    matchesAttributeTarget(node, selector) {
        let content  = selector.slice(1, -1).trim(),
            eqIndex  = content.indexOf('='),
            hasValue = eqIndex !== -1,
            attrName = (hasValue ? content.slice(0, eqIndex) : content).trim(),
            expected = hasValue ? content.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '') : null,
            actual, camelKey, rawKey;

        if (!attrName || !node) {
            return false
        }

        if (attrName.startsWith('data-')) {
            rawKey   = attrName.substring(5);
            camelKey = Neo.camel(rawKey);
            actual   = node.data?.[camelKey] ?? node.data?.[rawKey] ?? node.data?.[attrName]
        } else if (attrName.startsWith('aria-')) {
            rawKey   = attrName.substring(5);
            camelKey = Neo.camel(rawKey);
            actual   = node.aria?.[rawKey] ?? node.aria?.[camelKey] ?? node.aria?.[attrName]
        } else if (attrName === 'role') {
            actual = node.role
        } else if (attrName === 'tabindex') {
            actual = node.tabIndex
        } else {
            return false
        }

        if (hasValue) {
            return actual !== undefined && actual !== null && String(actual) === expected
        }

        return actual !== undefined && actual !== null
    }

    /**
     * @summary Matches one parsed compound selector against one serialized DOM path entry.
     *
     * Every part of the compound must match the same entry: the type selector against `tagName`
     * (case-insensitively, since producers serialize it in either case), `#id` against `id`, each
     * `.cls` part against `cls`, each attribute part via `matchesAttributeTarget()`, and each
     * `:not()` argument must not match the entry. The App worker has no DOM, so there is no element
     * to call `matches()` on — the serialized fields are all there is.
     *
     * Entries are not guaranteed to carry every field: an id-only entry (e.g. the `neonavigate`
     * path `Navigator#setActiveItem` emits) fails a class, tag or attribute part quietly and never
     * throws. A compound holding a part outside the grammar never matches; `register()`
     * reports such parts when the listener registers.
     * @param {Object} node     Serialized event path node from `Neo.main.DomEvents#getTargetData`
     * @param {Object} selector One parsed compound selector from `parseDelegateSelector()`
     * @returns {Boolean}
     */
    matchesCompoundSelector(node, selector) {
        if (!node || selector.invalid.length > 0) {
            return false
        }

        if (selector.tag && node.tagName?.toLowerCase() !== selector.tag) {
            return false
        }

        if (selector.id && node.id !== selector.id) {
            return false
        }

        for (const cls of selector.classes) {
            if (!node.cls?.includes(cls)) {
                return false
            }
        }

        for (const attribute of selector.attributes) {
            if (!this.matchesAttributeTarget(node, attribute)) {
                return false
            }
        }

        for (const notSelector of selector.nots) {
            if (this.matchesCompoundSelector(node, notSelector)) {
                return false
            }
        }

        return true
    }

    /**
     * Mounts local domEvent listeners for a given component
     *
     * Every caller reaches this after a delay — `updateDomListeners()` defers 50ms, `mixin.DomEvents`
     * 150ms — so the window can close between the decision to mount and this. `component.mounted`
     * cannot report that: the App Worker's model outlives its window's port and stays `true`. The
     * check therefore belongs HERE, at the single point both schedulers funnel through, rather than
     * at each of them; a third scheduler inherits it instead of having to remember it.
     *
     * Failing toward mounting is deliberate. A worker without the predicate behaves exactly as it did
     * before this guard existed — absence must never silently skip a mount, which is the opposite
     * direction from a release guard, where absence must never skip the release.
     *
     * @param {Neo.component.Base} component
     * @protected
     */
    mountDomListeners(component) {
        let me          = this,
            listeners   = me.items[component.id],
            localEvents = [];

        if (Neo.currentWorker?.isWindowDeparted?.(component.windowId)) {
            return
        }

        if (listeners) {
            if (component.mounted && !component.isDestroying && !component.isDestroyed) {
                me.syncGestureRegistrations(component, listeners, true)
            }

            Object.entries(listeners).forEach(([eventName, value]) => {
                value.forEach(event => {
                    eventName = event.eventName;

                    if (eventName === 'resize') {
                        me.addResizeObserver(component, event)
                    } else if (eventName && !gestureEvents.has(eventName) && !bodyOnlyTouchEvents.has(eventName) && !event.mounted && (event.local || !globalDomEvents.includes(eventName))) {
                        event.mounted = true;

                        let options = {};

                        if (event.opts) {
                            if (Object.hasOwn(event.opts, 'capture')) {
                                options.capture = event.opts.capture
                            }
                            if (Object.hasOwn(event.opts, 'once')) {
                                options.once = event.opts.once
                            }
                            if (Object.hasOwn(event.opts, 'passive')) {
                                options.passive = event.opts.passive
                            }
                        }

                        localEvents.push({
                            name   : eventName,
                            handler: handlerMap[eventName] || 'domEventListener',
                            options,
                            vnodeId: event.vnodeId
                        })
                    }
                })
            });

            if (localEvents.length > 0) {
                Neo.worker.App.promiseMessage(component.windowId, {
                    action : 'addDomListener',
                    appName: component.appName,
                    events : localEvents
                }).then(data => {
                    // console.log('added domListener', data);
                }).catch(err => {
                    console.log('App: Got error attempting to add a domListener', err)
                })
            }
        }
    }

    /**
     * @summary Normalizes gesture filters and recognition policy independently of callback identity.
     * Main supplies press defaults. Only an omitted tap filter acts as a wildcard.
     * @param {String} eventName
     * @param {Object|Function|String} opts
     * @returns {Object|undefined}
     * @protected
     */
    normalizeGestureOptions(eventName, opts) {
        if (Neo.isObject(opts)) {
            if (eventName === 'tap') {
                let {count, contactCount} = opts;

                if ((count !== undefined && (!Number.isSafeInteger(count) || count <= 0)) ||
                    (contactCount !== undefined && (!Number.isSafeInteger(contactCount) || contactCount <= 0))) {
                    return {invalid: true}
                }

                if (count !== undefined || contactCount !== undefined) {
                    return {count, contactCount}
                }
            } else if (eventName === 'press:start') {
                let {holdMs, moveTolerance} = opts,
                    hasHold                 = Number.isFinite(holdMs) && holdMs > 0 && holdMs <= maxPressHoldMs,
                    hasMoveTolerance        = Number.isFinite(moveTolerance) && moveTolerance >= 0;

                if (hasHold || hasMoveTolerance) {
                    return {
                        ...(hasHold && {holdMs}),
                        ...(hasMoveTolerance && {moveTolerance})
                    }
                }
            } else if (eventName === 'pan:start' && opts.atScrollStart === true) {
                return {atScrollStart: true}
            }
        }
    }

    /**
     * @summary Parses one token of a string delegate into a compound selector object.
     *
     * A token combines an optional type selector, `#id`, any number of `.cls` parts, attribute
     * selectors, and `:not(<selector list>)` parts whose comma-separated arguments are compound
     * selectors themselves (parsed recursively). A token consisting of a single bare word stays a
     * class name, as it was before compound selectors existed — delegates like `'neo-event'` or
     * `'fa fa-play'` rely on it. Anything outside this grammar (another pseudo-class, a combinator,
     * a stray character) lands in the result's `invalid` list instead of throwing, so `register()`
     * can name the offending part and a token holding one can simply never match.
     * @param {String} token One whitespace-delimited delegate token
     * @returns {Object} `{tag, id, classes, attributes, nots, invalid}`
     * @protected
     */
    parseCompoundSelector(token) {
        let me       = this,
            compound = {attributes: [], classes: [], id: null, invalid: [], nots: [], tag: null},
            i        = 0,
            len      = token.length,
            readName = () => {
                let start = i;

                while (i < len && /[\w-]/.test(token[i])) {
                    i++
                }

                return token.slice(start, i)
            };

        // A punctuation-free token is a bare class name (the pre-compound grammar), whatever it starts with
        if (!/[#.\[:>+~*]/.test(token)) {
            compound.classes.push(token);
            return compound
        }

        // An optional leading type selector — only when a selector part actually follows it. A leading
        // word followed by anything else keeps the legacy reading as a class name, and the rest of the
        // token gets scanned (and reported) part by part.
        if (/[a-zA-Z]/.test(token[0])) {
            let word = readName();

            if ('#.[:'.includes(token[i])) {
                compound.tag = word.toLowerCase()
            } else {
                compound.classes.push(word)
            }
        }

        while (i < len) {
            let char = token[i];

            if (char === '#' || char === '.') {
                i++;

                let name = readName();

                if (!name) {
                    compound.invalid.push(char)
                } else if (char === '#') {
                    compound.id = name
                } else {
                    compound.classes.push(name)
                }
            } else if (char === '[') {
                let end = token.indexOf(']', i);

                if (end === -1) {
                    compound.invalid.push(token.slice(i));
                    i = len
                } else {
                    compound.attributes.push(token.slice(i, end + 1));
                    i = end + 1
                }
            } else if (char === ':' && token.startsWith(':not(', i)) {
                let depth = 1,
                    end   = i + 5,
                    start = end;

                while (end < len && depth > 0) {
                    if (token[end] === '"' || token[end] === "'") {
                        // A quoted attribute value is data: a parenthesis inside it
                        // does not close the :not() argument
                        end = me.skipQuotedString(token, end);
                        continue
                    }

                    if (token[end] === '(')      depth++;
                    else if (token[end] === ')') depth--;

                    end++
                }

                if (depth > 0) {
                    compound.invalid.push(token.slice(i));
                    i = len
                } else {
                    let args     = [],
                        argStart = 0,
                        argDepth = 0,
                        brackets = 0,
                        inner    = token.slice(start, end - 1),
                        k;

                    for (k = 0; k < inner.length; k++) {
                        if (inner[k] === '"' || inner[k] === "'") {
                            // A quoted attribute value is data: brackets and commas
                            // inside it do not split the argument list
                            k = me.skipQuotedString(inner, k) - 1;
                            continue
                        }

                        if (inner[k] === '[') {
                            brackets++
                        } else if (inner[k] === ']') {
                            brackets--
                        } else if (brackets === 0 && inner[k] === '(') {
                            argDepth++
                        } else if (brackets === 0 && inner[k] === ')') {
                            argDepth--
                        } else if (inner[k] === ',' && argDepth === 0 && brackets === 0) {
                            args.push(inner.slice(argStart, k));
                            argStart = k + 1
                        }
                    }

                    args.push(inner.slice(argStart));
                    args = args.map(arg => arg.trim()).filter(arg => arg.length > 0);

                    if (args.length === 0) {
                        compound.invalid.push(':not()')
                    }

                    args.forEach(arg => {
                        let parsed = me.parseCompoundSelector(arg);

                        compound.nots.push(parsed);
                        compound.invalid.push(...parsed.invalid)
                    });

                    i = end
                }
            } else if (char === ':') {
                // Another pseudo-class is outside the grammar: consume `:name` plus an optional
                // balanced argument list, so the reported part is the whole pseudo-class
                let start = i;

                i++;
                readName();

                if (token[i] === '(') {
                    let depth = 1;

                    i++;

                    while (i < len && depth > 0) {
                        if (token[i] === '(') {
                            depth++
                        } else if (token[i] === ')') {
                            depth--
                        }

                        i++
                    }
                }

                compound.invalid.push(token.slice(start, i))
            } else {
                // A combinator or any other stray run: consume up to the next part start
                let start = i;

                while (i < len && !['#', '.', '[', ':'].includes(token[i])) {
                    i++
                }

                compound.invalid.push(token.slice(start, i))
            }
        }

        return compound
    }

    /**
     * @summary Parses a string delegate into compound selector tokens, once per unique string.
     *
     * The result is cached in `delegateSelectorCache`: delegation matching runs on every delegated
     * DOM event and must never re-parse. Tokens split on whitespace, except that whitespace inside
     * `[...]` (a quoted attribute value may contain spaces) and inside `:not(...)` does not split.
     * A quoted attribute value is data in every scan: delimiters inside it (parentheses, brackets,
     * commas) are never selector structure.
     * The returned `invalid` list holds every part outside the grammar, in source order;
     * `register()` reports them, and a token holding one never matches.
     * @param {String} delegate The delegate string of a DOM listener
     * @returns {Object} `{tokens, invalid}` — the parsed compound selectors in source order
     */
    parseDelegateSelector(delegate) {
        let me     = this,
            cached = me.delegateSelectorCache.get(delegate);

        if (cached) {
            return cached
        }

        let tokenStrings = [],
            bracketDepth = 0,
            parenDepth   = 0,
            start        = 0,
            char, i;

        for (i = 0; i <= delegate.length; i++) {
            char = delegate[i];

            if (char === '"' || char === "'") {
                // A quoted attribute value is data: step over it, so its delimiters
                // never reach the depth counters below
                i    = me.skipQuotedString(delegate, i) - 1;
                char = delegate[i]
            }

            if (char === '[') {
                bracketDepth++
            } else if (char === ']') {
                bracketDepth--
            } else if (char === '(') {
                parenDepth++
            } else if (char === ')') {
                parenDepth--
            }

            if (i === delegate.length || (bracketDepth === 0 && parenDepth === 0 && /\s/.test(char))) {
                if (i > start) {
                    tokenStrings.push(delegate.slice(start, i))
                }

                start = i + 1
            }
        }

        let tokens = tokenStrings.map(token => me.parseCompoundSelector(token)),
            parsed = {invalid: tokens.flatMap(token => token.invalid), tokens};

        me.delegateSelectorCache.set(delegate, parsed);

        return parsed
    }

    /**
     * @param {Object}  config
     * @param {Boolean} config.bubble
     * @param {String}  config.delegate
     * @param {String}  config.eventName
     * @param {String}  config.id
     * @param {Boolean} config.local Ignored for touchstart, touchmove, touchend and touchcancel: the body listener delivers them
     * @param {Number}  config.opts
     * @param {Number}  config.originalConfig
     * @param {String}  config.ownerId
     * @param {Number}  config.priority=1
     * @param {Object}  config.scope
     * @param {String}  config.vnodeId
     * @returns {Boolean} true if the listener got registered successfully (false in case it was already there)
     */
    register(config) {
        let me                           = this,
            alreadyRegistered            = false,
            {eventName, id, opts, scope} = config,
            listeners                    = me.items,
            fnType                       = typeof opts,
            fn, listener, listenerConfig, listenerId;

        // Ensure we register the listener under the component ID, even if it is a wrapper node
        if (config.ownerId) {
            id = config.ownerId
        }

        if (fnType === 'function' || fnType === 'string') {
            fn = opts
        } else {
            fn    = opts.fn;
            scope = opts.scope || scope
        }

        let optionedGesture = eventName === 'tap' || eventName === 'press:start' || eventName === 'pan:start',
            gestureOptions  = optionedGesture ? me.normalizeGestureOptions(eventName, opts) : undefined,
            vnodeId         = config.vnodeId || (Neo.isObject(opts) && opts.vnodeId) || config.id,
            delegate        = config.delegate || (Neo.isObject(opts) && opts.delegate) || (vnodeId === 'document.body' ? DomEvent.documentBodyDelegate : '#' + config.id),
            priority        = config.priority || (Neo.isObject(opts) && opts.priority) || 1;

        if (!listeners[id]) {
            listeners[id] = {}
        }

        if (listeners[id][eventName]) {
            listener = listeners[id][eventName];

            alreadyRegistered = listener.some(entry =>
                entry.fn.toString() === fn.toString() && // todo: add a better check
                entry.scope         === scope &&
                (optionedGesture
                    ? entry.delegate === delegate && entry.vnodeId === vnodeId &&
                      (eventName === 'tap' || entry.priority === priority) &&
                      Neo.isEqual(entry.gestureOptions, gestureOptions)
                    : entry.delegate === config.delegate)
            )
        } else {
            listeners[id][eventName] = []
        }

        if (alreadyRegistered === true) {
            return false
        }

        listenerId = Neo.getId('dom-event');

        config.listenerId = listenerId;

        let local = Object.hasOwn(config, 'local') ? config.local : (Neo.isObject(opts) && opts.local) || false;

        listenerConfig = {
            bubble        : Object.hasOwn(config, 'bubble') ? config.bubble : (Neo.isObject(opts) && Object.hasOwn(opts, 'bubble')) ? opts.bubble : true,
            delegate,
            eventName,
            fn,
            id            : listenerId,
            local,
            mounted       : !local && globalDomEvents.includes(eventName),
            originalConfig: config.originalConfig,
            ownerId       : config.ownerId,
            priority,
            scope,
            vnodeId,
            ...(gestureOptions && {gestureOptions})
        };

        me.map[listenerId] = listenerConfig;

        listeners[id][eventName].push(listenerConfig);

        listeners[id][eventName].sort((a, b) => b.priority - a.priority);

        // A delegate part outside the grammar can never match. Report it now, at registration,
        // instead of letting the listener silently never fire.
        if (Neo.isString(delegate)) {
            me.parseDelegateSelector(delegate).invalid.forEach(part => {
                Logger.logError(
                    `Neo.manager.DomEvent: the ${eventName} listener on ${id} has a delegate part outside ` +
                    `the supported grammar: "${part}" in "${delegate}". The part will never match.`
                )
            })
        }

        if (listenerConfig.vnodeId === 'document.body') {
            let owners = me.bodyListenerOwners.get(eventName);

            if (!owners) {
                owners = new Set();
                me.bodyListenerOwners.set(eventName, owners)
            }

            owners.add(id)
        }

        return true
    }

    /**
     * @summary Ends App-side gesture state when Main can no longer deliver a window's terminal phase.
     * @param {String} windowId
     */
    releaseWindowGestures(windowId) {
        let me = this;

        for (const [key, state] of me.#gestureRegistrations) {
            if (state.windowId === windowId) {
                state.desired = new Map();
                me.#gestureRegistrations.delete(key);
                me.cancelReleasedGestures(state, state.desired)
            }
        }
    }

    /**
     * Resets the mounted flag for local domEvent listeners
     * @param {Neo.component.Base} component
     * @protected
     */
    resetMountedDomListeners(component) {
        let me        = this,
            listeners = me.items[component.id];

        me.syncGestureRegistrations(component);

        if (listeners) {
            Object.entries(listeners).forEach(([eventName, value]) => {
                value.forEach(event => {
                    eventName = event.eventName;

                    if (eventName !== 'resize' && eventName && (event.local || !globalDomEvents.includes(eventName))) {
                        event.mounted = false
                    }
                })
            })
        }
    }

    /**
     * @summary Returns the index just past the quoted string that starts at `index` in `str`.
     *
     * The character at `index` is the opening quote; the result is `str.length` when the string
     * never closes. A backslash escapes the following character, so an escaped quote does not
     * close the string. The selector scans use this to step over a quoted attribute value: its
     * delimiters are data, not selector structure.
     * @param {String} str
     * @param {Number} index
     * @returns {Number}
     * @protected
     */
    skipQuotedString(str, index) {
        let quote = str[index],
            i     = index + 1;

        while (i < str.length) {
            if (str[i] === '\\') {
                i += 2
            } else if (str[i] === quote) {
                return i + 1
            } else {
                i++
            }
        }

        return str.length
    }

    /**
     * @summary Reconciles gesture phase listeners with one registration per component and DOM node.
     * Removal takes effect on the current registrations immediately. Adding a node or phase waits for
     * the normal DOM mount path. A changed recognition policy retires the current registration.
     * @param {Neo.component.Base} component
     * @param {Object} [listeners] Omit to release the component's registrations.
     * @param {Boolean} [mount=false] Allow new registrations on the DOM mount path.
     * @protected
     */
    syncGestureRegistrations(component, listeners, mount=false) {
        let me                          = this,
            {id: componentId, windowId} = component,
            key                         = JSON.stringify([componentId, windowId]),
            previous                    = me.#gestureRegistrations.get(key),
            replacing                   = previous && previous.component !== component,
            desired                     = new Map();

        if (replacing && !mount) {
            return
        }

        if (listeners && (mount || previous)) {
            for (const [eventName, handlers] of Object.entries(listeners)) {
                if (!gestureEvents.has(eventName)) {
                    continue
                }

                for (const {gestureOptions, vnodeId} of handlers) {
                    if (mount || previous.desired.get(vnodeId)?.events.has(eventName)) {
                        let entry = desired.get(vnodeId);

                        if (!entry) {
                            entry = {events: new Set()};
                            desired.set(vnodeId, entry)
                        }

                        // The first start handler in priority order supplies its family's policy.
                        if (!entry.events.has(eventName)) {
                            if (eventName === 'press:start') {
                                entry.pressOptions = gestureOptions
                            } else if (eventName === 'pan:start') {
                                entry.panOptions = gestureOptions
                            }
                        }

                        entry.events.add(eventName)
                    }
                }
            }
        }

        for (const [vnodeId, entry] of desired) {
            let prior = previous?.desired.get(vnodeId);

            entry.registrationId = !replacing && prior && Neo.isEqual(prior.pressOptions, entry.pressOptions) &&
                Neo.isEqual(prior.panOptions, entry.panOptions)
                ? prior.registrationId
                : ++me.#nextGestureRegistrationId
        }

        if (!previous && desired.size === 0) {
            return
        }

        let state = previous ?? {active: new Map(), applied: new Map(), component, componentId, windowId};

        state.desired = desired;
        me.#gestureRegistrations.set(key, state);
        me.cancelReleasedGestures(state, desired);
        state.component = component;

        state.flight ??= me.flushGestureRegistrations(key, state)
    }

    /**
     * @summary Removes a matching DOM event listener from `items`, `map`, and `bodyListenerOwners`.
     * @param {Object} config
     * @param {String} [config.delegate]
     * @param {String} [config.eventName]
     * @param {Function|String} [config.fn]
     * @param {String} [config.id]
     * @param {String} [config.listenerId]
     * @param {Function|Object|String} [config.opts]
     * @param {Object} [config.originalConfig]
     * @param {String} [config.ownerId]
     * @param {Object} [config.scope]
     * @param {String} [config.vnodeId]
     * @param {Object} [scope]
     * @returns {Boolean} true in case the listener did exist and got removed
     */
    unregister(config, scope) {
        if (!Neo.isObject(config)) {
            return false
        }

        let me          = this,
            eventName   = config.eventName || me.getEventName(config),
            ownerId     = config.ownerId || scope?.id || config.id,
            listeners   = ownerId && eventName ? me.items[ownerId]?.[eventName] : null,
            opts        = config.opts ?? (eventName ? config[eventName] : undefined),
            fn          = typeof opts === 'function' || typeof opts === 'string' ? opts : opts?.fn ?? config.fn,
            targetScope = (Neo.isObject(opts) && opts.scope) || config.scope || scope,
            vnodeId     = config.vnodeId || (Neo.isObject(opts) && opts.vnodeId),
            delegate    = config.delegate || (Neo.isObject(opts) && opts.delegate),
            index;

        if (!Array.isArray(listeners) || listeners.length === 0) {
            return false
        }

        index = listeners.findIndex(listener => {
            if (config.listenerId) {
                return listener.id === config.listenerId
            }

            if (config.originalConfig) {
                return listener.originalConfig === config.originalConfig
            }

            return (!fn || listener.fn === fn || listener.fn?.toString() === fn?.toString()) &&
                   (!targetScope || listener.scope === targetScope) &&
                   (!vnodeId || listener.vnodeId === vnodeId) &&
                   (!delegate || listener.delegate === delegate)
        });

        if (index === -1) {
            return false
        }

        let [removed] = listeners.splice(index, 1);

        delete me.map[removed.id];

        if (removed.vnodeId === 'document.body' && !listeners.some(item => item.vnodeId === 'document.body')) {
            let owners = me.bodyListenerOwners.get(eventName);

            if (owners) {
                owners.delete(ownerId);

                if (owners.size === 0) {
                    me.bodyListenerOwners.delete(eventName)
                }
            }
        }

        return true
    }

    /**
     * @param {Neo.component.Base} component
     * @param {Object[]} domListeners
     * @param {Object[]} oldDomListeners
     */
    updateDomListeners(component, domListeners, oldDomListeners) {
        let me = this;

        if (Array.isArray(domListeners)) {
            if (Array.isArray(oldDomListeners)) {
                oldDomListeners.forEach(oldDomListener => {
                    // find & remove no longer existing listeners
                    if (!domListeners.includes(oldDomListener)) {
                        Object.keys(oldDomListener).forEach(key => {
                            if (!eventConfigKeys.includes(key)) {
                                me.unregister({
                                    eventName     : key,
                                    originalConfig: oldDomListener,
                                    ownerId       : component.id
                                })
                            }
                        })
                    }
                })
            }

            // add new listeners
            domListeners.forEach(domListener => {
                Object.entries(domListener).forEach(([key, value]) => {
                    if (!eventConfigKeys.includes(key)) {
                        let vnodeId = domListener.vnodeId || value.vnodeId || component.vdom?.id || component.id;

                        me.register({
                            bubble        : Object.hasOwn(domListener, 'bubble') ? domListener.bubble : (value && Object.hasOwn(value, 'bubble')) ? value.bubble : true,
                            delegate      : domListener.delegate || value.delegate || (vnodeId === 'document.body' ? DomEvent.documentBodyDelegate : '#' + (component.vdom.id || component.id)),
                            eventName     : key,
                            id            : component.vdom.id || component.id, // honor wrapper nodes
                            local         : Object.hasOwn(domListener, 'local') ? domListener.local : (Neo.isObject(value) && Object.hasOwn(value, 'local')) ? value.local : false,
                            opts          : value,
                            originalConfig: domListener,
                            ownerId       : component.id,
                            priority      : domListener.priority || value.priority || 1,
                            scope         : domListener.scope    || component,
                            vnodeId
                        })
                    }
                })
            });

            me.syncGestureRegistrations(component, me.items[component.id]);

            if (component.mounted && domListeners?.length > 0) {
                if (me.mountTimeouts[component.id]) {
                    clearTimeout(me.mountTimeouts[component.id])
                }

                me.mountTimeouts[component.id] = setTimeout(() => {
                    // Freed before the work, not after: the slot describes a PENDING mount, and a
                    // mount that declines to run still ends the pending state.
                    delete me.mountTimeouts[component.id];

                    me.mountDomListeners(component)
                }, 50)
            }
        } else {
            Logger.logError('Component.domListeners have to be an array', component)
        }
    }

    /**
     * @summary Matches delegates within physical/logical ancestry; ID-only paths need no class data.
     * This check supports two modes:
     * 1. **DOM Ancestry (Standard):** Checks if the target is physically inside the listener's DOM node.
     * 2. **Logical Ancestry (Fallback):** If the DOM check fails, it checks the `componentPath` to see if the
     *    target belongs to a component that is logically a descendant of the listener component.
     *    This is crucial for handling events from detached components (Portals/Proxies).
     *
     * String `delegate` grammar: space-separated tokens with descendant semantics — each token matches a
     * path entry at or after the previous token's match. Each token is one compound selector on a single
     * node: an optional type selector, `#id`, any number of `.cls` parts, attribute selectors (`[attr]`,
     * or `[attr=value]` with an optionally quoted value that may contain spaces but not `]`), and
     * `:not(<selector list>)` whose comma-separated arguments are compound selectors themselves. A node
     * matches a token when every part matches that same entry (see `matchesCompoundSelector()`).
     * Supported attribute names are `data-*`, `aria-*`, `role`, and `tabindex`. A token consisting of a
     * single bare word stays a class name, as it was before compound selectors existed. Parts outside
     * this grammar (other pseudo-classes, combinators) never match and get reported when the listener
     * registers (see `register()`).
     *
     * @param {Object} listener
     * @param {Array} path            The raw DOM path from the event
     * @param {Array} [componentPath] The logical component ID path
     * @returns {Boolean|String} true/targetId in case the delegation string matches the event path
     */
    verifyDelegationPath(listener, path, componentPath) {
        let {delegate} = listener,
            j          = 0,
            pathLen    = path.length,
            targetId;

        if (typeof delegate === 'function') {
            j = delegate(path);

            if (j == null) {
                return false
            }

            targetId = path[j].id
        } else {
            let {tokens} = this.parseDelegateSelector(delegate),
                len      = tokens.length,
                hasMatch, i;

            for (i=len-1; i >= 0; i--) {
                hasMatch = false;

                for (; j < pathLen; j++) {
                    if (this.matchesCompoundSelector(path[j], tokens[i])) {
                        hasMatch = true;
                        targetId = path[j].id;
                        break
                    }
                }

                if (!hasMatch) {
                    return false
                }
            }
        }

        // Phase 1: Physical Boundary Check (The Fast Path)
        // Ensure the delegation path is a child of the owner component's root node in the physical DOM.
        // This covers standard inline components and is O(N).
        for (let k = j; k < pathLen; k++) {
            if (path[k].id === listener.vnodeId || (listener.vnodeId === 'document.body' && path[k].tagName === 'body')) {
                return targetId || (listener.vnodeId === 'document.body' ? 'document.body' : targetId)
            }
        }

        // Phase 2: Physical Anchor Verification (The Logical Fallback)
        // If the physical check fails (listener not in path), we check the logical `componentPath`.
        // The `componentPath` starts with the "Anchor Component" - the first component found in the physical path.
        // We must verify that our `targetId` is physically inside this Anchor Component.
        // If it is, and the Anchor is logically below the Listener (guaranteed if we are here), then the delegation is valid.
        //
        // This handles:
        // - Portals: Anchor is the Portal Child. Target is inside Portal Child. Anchor -> Parent (Listener). Valid.
        // - Menus: Anchor is SubMenu. Target is inside SubMenu. Anchor -> Menu (Listener). Valid.
        // - Multi-Window: Anchor is ViewB. Target is inside ViewB. Anchor -> ViewA (Listener). Valid.
        if (componentPath?.length > 0) {
            let anchorId = componentPath[0];

            // Verify target is physically inside the Anchor
            for (let k = j; k < pathLen; k++) {
                if (path[k].id === anchorId) {
                    return targetId
                }
            }
        }

        return false
    }

    /**
     * @summary Matches the `<body>` node in serialized DOM event paths for listeners scoped to `vnodeId: 'document.body'`.
     * @param {Object[]} path
     * @returns {Number|null}
     */
    static documentBodyDelegate(path) {
        let index = path?.findIndex(node => node.tagName === 'body' || node.id === 'document.body') ?? -1;

        return index === -1 ? null : index
    }

    /**
     * @summary Returns `true` when a delegated `mouseenter` or `mouseleave` crosses the `delegationTargetId` boundary,
     * and `false` when `fromElementId` / `toElementId` stays on or inside `delegationTargetId` (including
     * child↔delegate crossings across `VDomUtil.find`-expanded `{componentId}` subtrees).
     * @param {Neo.component.Base} component
     * @param {Object} data
     * @param {String} delegationTargetId
     * @param {String} eventName
     * @returns {Boolean} `true` to fire the delegated listener; `false` to suppress an internal transition
     */
    static verifyMouseEnterLeave(component, data, delegationTargetId, eventName) {
        let targetId = eventName === 'mouseenter' ? data.fromElementId : data.toElementId,
            delegationVdom;

        if (targetId) {
            delegationVdom = VDomUtil.find(component.vdom, delegationTargetId);

            // delegationVdom can be undefined when dragging a proxy over the node.
            // see issues/1137 for details.
            if (!delegationVdom || delegationVdom.vdom && VDomUtil.find(delegationVdom.vdom, targetId)) {
                return false
            }
        }

        return true
    }
}

export default Neo.setupClass(DomEvent);
