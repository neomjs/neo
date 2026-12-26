import Base              from './Base.mjs';
import NeoArray          from '../util/Array.mjs';
import {isDescriptor}    from '../core/ConfigSymbols.mjs';
import {resolveCallback} from '../util/Function.mjs';

/**
 * A unique, non-enumerable key for the internal event map.
 * Using a Symbol prevents property name collisions on the consuming class instance,
 * providing a robust way to manage private state within a mixin.
 * @type {Symbol}
 */
const eventMapSymbol = Symbol('eventMap');

/**
 * @summary Mixin that gives a class events: `on()`, `un()`, `fire()` and the `listeners` config.
 *
 * A class gets it with `static observable = true` or through `mixins`. Components, collections and stores have it.
 * @class Neo.core.Observable
 * @extends Neo.core.Base
 */
class Observable extends Base {
    static config = {
        /**
         * @member {String} className='Neo.core.Observable'
         * @protected
         */
        className: 'Neo.core.Observable',
        /**
         * @member {String} ntype='mixin-observable'
         * @protected
         */
        ntype: 'mixin-observable',
        /**
         * A declarative way to assign event listeners to an instance upon creation.
         * The Engine processes this config and calls `on()` to populate the
         * internal event registry. This config should not be manipulated directly after
         * instantiation; use `on()` and `un()` instead.
         * @member {Object|null} listeners_
         * @example
         * listeners: {
         *     myEvent: 'onMyEvent',
         *     otherEvent: {
         *         fn: 'onOtherEvent',
         *         delay: 100,
         *         once: true
         *     },
         *     scope: this
         * }
         * @reactive
         */
        listeners_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {}
        }
    }

    /**
     * @member {Object} [eventMapSymbol]
     * @private
     */

    /**
     * @param {Object|String} name
     * @param {Object} [opts]
     * @param {Object} [scope]
     * @param {String} [eventId]
     * @param {Object} [data]
     * @param {Number|String} [order]
     * @returns {String|null} eventId null in case an object gets passed as the name (multiple ids)
     */
    addListener(name, opts, scope, eventId, data, order) {
        let me            = this,
            delay         = 0,
            eventIdObject = typeof eventId === 'object',
            nameObject    = typeof name    === 'object',
            once          = false,
            optsType      = typeof opts,
            listener, existing, eventConfig;

        /*
         * let us support the following format too:
         *
         * currentWorker.on('connected', () => {
         *     Base.sendRemotes(className, remote)
         * }, me, {once: true})
         */
        if (eventIdObject && optsType === 'function') {
            eventId.fn = opts;
            opts     = eventId;
            optsType = 'object';
            eventId  = null;
        }

        if (nameObject) {
            // parse a COPY: mutating the caller's object would silently break shared-object
            // usage like `subject.on(listeners)` followed by `otherSubject.un(listeners)`
            name = {...name};

            if (Object.hasOwn(name, 'delay')) {
                delay = name.delay;
                delete name.delay
            }

            if (Object.hasOwn(name, 'once')) {
                once = name.once;
                delete name.once
            }

            if (Object.hasOwn(name, 'order')) {
                order = name.order;
                delete name.order
            }

            if (Object.hasOwn(name, 'scope')) {
                scope = name.scope;
                delete name.scope
            }

            Object.entries(name).forEach(([key, value]) => {
                if (Neo.isObject(value)) {
                    me.addListener(key, {delay, once, order, scope, ...value})
                } else {
                    me.addListener(key, {delay, fn: value, once, order, scope})
                }
            })
        } else if (optsType === 'object') {
            delay    = delay   || opts.delay;
            eventId  = eventId || opts.eventId;
            listener = opts.fn;
            once     = once    || opts.once;
            order    = order   || opts.order;
            scope    = scope   || opts.scope
        } else if (optsType === 'function') {
            listener = opts
        } else if (optsType === 'string') {
            listener = opts // VC hook, can get parsed after onConstructed in case the view uses the parent VC
        } else {
            throw new Error('Invalid addListener call: ' + name)
        }

        if (!nameObject) {
            // LAZY INITIALIZATION: The key to a robust mixin.
            // This ensures the private internal listener store exists on the instance.
            // `eventMapSymbol` is the *actual* registry of handler arrays, and is
            // intentionally separate from the public `listeners_` config.
            me[eventMapSymbol] ??= {};

            eventConfig = {fn: listener, id: eventId || Neo.getId('event')};

            if (data)      {eventConfig.data   = data}
            if (delay > 0) {eventConfig.delay  = delay}
            if (once)      {eventConfig.once   = once}
            if (scope)     {eventConfig.scope  = scope}

            if ((existing = me[eventMapSymbol][name])) {
                existing.forEach(cfg => {
                    if (cfg.id === eventId || (cfg.fn === listener && cfg.scope === scope)) {
                        console.error('Duplicate event handler attached:', name, me)
                    }
                });

                if (typeof order === 'number') {
                    existing.splice(order, 0, eventConfig)
                } else if (order === 'before') {
                    existing.unshift(eventConfig)
                } else {
                    existing.push(eventConfig)
                }
            } else {
                me[eventMapSymbol][name] = [eventConfig] // Use the private eventMapSymbol registry
            }

            return eventConfig.id
        }

        return null
    }

    /**
     * This hook is the bridge between the declarative `listeners_` config and the
     * imperative `on()`/`un()` methods. It's called automatically by the Engine
     * whenever the `listeners` config property is changed.
     * @param {Object} value The new listeners object
     * @param {Object} oldValue The old listeners object
     * @protected
     */
    afterSetListeners(value, oldValue) {
        let me        = this,
            oldConfig = oldValue || {},
            newConfig = value    || {},
            // delay/once/order/scope sit at the config top level and apply to EVERY event entry, so
            // they must travel with each per-event slice — and a change to any of them changes every
            // event's effective registration (→ full re-bind).
            reservedKeys = ['delay', 'once', 'order', 'scope'],
            pickShared   = config => reservedKeys.reduce((opts, key) => {
                if (key in config) {opts[key] = config[key]}
                return opts
            }, {}),
            oldShared    = pickShared(oldConfig),
            newShared    = pickShared(newConfig),
            sharedSame   = reservedKeys.every(key => oldShared[key] === newShared[key]),
            eventNames   = config => Object.keys(config).filter(key => !reservedKeys.includes(key)),
            names        = new Set([...eventNames(oldConfig), ...eventNames(newConfig)]);

        // Diff per event name: only apply the delta. An event whose handler reference AND the shared
        // opts are unchanged keeps its live registration untouched — avoiding the un()+on() churn the
        // prior brute-force rebuild caused, and leaving imperatively-added on() listeners unaffected.
        for (const name of names) {
            let inOld = name in oldConfig,
                inNew = name in newConfig;

            if (inOld && inNew && sharedSame && oldConfig[name] === newConfig[name]) {
                continue
            }

            // Pass FRESH per-event slices (event entry + shared opts): on()/un() delete the reserved
            // keys off the object they receive, so reusing the stored config objects would corrupt them.
            if (inOld) {me.un({[name]: oldConfig[name], ...oldShared})}
            if (inNew) {me.on({[name]: newConfig[name], ...newShared})}
        }
    }

    /**
     * Call the passed function, or a function by *name* which exists in the passed scope's
     * or this component's ownership chain.
     * @param {Function|String} fn A function, or the name of a function to find in the passed scope object.
     * @param {Object} scope       The scope to find the function in if it is specified as a string.
     * @param {Array} args         Arguments to pass to the callback.
     */
    callback(fn, scope=this, args) {
        if (fn) {
            let handler = resolveCallback(fn, scope);
            handler.fn.apply(handler.scope, args)
        }
    }

    /**
     * Internal helper method for events which use the delay option
     * @param {Object} cb
     * @param {Array} args
     * @param {Number} delay
     */
    delayedCallback(cb, args, delay) {
        this.timeout(delay).then(() => {
            if (!cb.scope?.isDestroyed) {
                cb.fn.apply(cb.scope, args)
            }
        })
    }

    /**
     * @summary Calls every listener of an event with the values that follow the name.
     * When the only value is an object, it also gets `source`: the id of the instance that fired.
     * @param {String} name
     */
    fire(name) {
        let me        = this,
            args      = [].slice.call(arguments, 1),
            listeners = me[eventMapSymbol], // Always use the private, structured registry for firing events.
            delay, handler, handlers, i, len;

        if (listeners && listeners[name]) {
            handlers = [...listeners[name]];
            len      = handlers.length;

            for (i = 0; i < len; i++) {
                handler = handlers[i];
                delay   = handler.delay;

                // Resolve function name on the scope (or me), or, if it starts with 'up.'
                // look in the ownership hierarchy from me.
                let cb = resolveCallback(handler.fn, handler.scope || me);

                // remove the listener if the scope has no id or has been destroyed
                if (cb.scope && (!cb.scope.id || cb.scope.isDestroyed)) {
                    NeoArray.remove(listeners[name], handler)
                } else {
                    if (!me.suspendEvents) {
                        // Object event format. Inject firer reference in as 'source'
                        if (args.length === 1 && Neo.isObject(args[0])) {
                            args[0].source = me.id
                        }

                        // remove the listener if it has the once flag
                        handler.once && NeoArray.remove(listeners[name], handler);

                        if (Neo.isNumber(delay) && delay > 0) {
                            me.delayedCallback(cb, handler.data ? args.concat(handler.data) : args, delay)
                        } else {
                            cb.fn.apply(cb.scope, handler.data ? args.concat(handler.data) : args)
                        }
                    }
                }
            }
        }
    }

    /**
     * Alias for addListener
     * @param {Object|String} name
     * @param {Object} [opts]
     * @param {Object} [scope]
     * @param {String} [eventId]
     * @param {Object} [data]
     * @param {Number} [order]
     * @returns {String} eventId
     */
    on(...args) {
        return this.addListener(...args)
    }

    /**
     * @summary Remove listeners by id, handler, or object-valued listener specs.
     *
     * Function selectors match by identity; explicit String selectors can match handler names.
     * A String `eventId` is matched against the listener ids first, then against handler names within `scope`.
     * Removing a listener which does not exist is a no-op.
     *
     * There are different syntax's how you can use this method.
     * Using the eventId:
     * ```
     * this.removeListener('change', 'neo-event-7');
     * ```
     * Passing the handler method:
     * ```
     * this.removeListener('change', this.onChange, this);
     * ```
     * Passing the name of the handler method:
     * ```
     * this.removeListener('change', 'onChange', this);
     * ```
     * Passing an object:
     * ```
     * me.field.un({
     *     change                    : me.onFieldChange,
     *     changeClearToOriginalValue: me.onFieldChange,
     *     scope                     : me
     * });
     * ```
     * @param {Object|String}   name      The event name, or an object with event names as keys
     * @param {Function|String} [eventId] The listener id, the handler method or its name
     * @param {Object}          [scope]   The scope the handler was registered with
     */
    removeListener(name, eventId, scope) {
        let me = this,
            i, len, listener, listeners, match;

        // LAZY INITIALIZATION: Ensure the internal listener store exists.
        me[eventMapSymbol] ??= {};

        if (Neo.isFunction(eventId)) {
            me.removeListener({[name]: eventId, scope});
            return
        }

        if (Neo.isObject(name)) {
            // parse a COPY: mutating the caller's object would silently break shared-object
            // usage like `subject.on(listeners)` followed by `otherSubject.un(listeners)`
            name = {...name};

            if (name.scope) {
                scope = name.scope;
                delete name.scope;
            }

            Object.entries(name).forEach(([key, value]) => {
                let
                    valueObject = Neo.isObject(value),
                    fn          = valueObject ? value.fn : value,
                    entryScope  = valueObject && Object.hasOwn(value, 'scope') ? value.scope : scope;

                listeners = me[eventMapSymbol][key] || [];
                i         = 0;
                len       = listeners.length;

                for (; i < len; i++) {
                    listener = listeners[i];

                    if (
                        (
                            listener.fn === fn ||
                            (Neo.isString(fn) && listener.fn?.name === fn)
                        ) &&
                        listener.scope === entryScope
                    ) {
                        listeners.splice(i, 1);
                        break
                    }
                }
            })
        } else if (Neo.isString(eventId)) {
            listeners = me[eventMapSymbol][name] || [];
            match     = listeners.findIndex(eventConfig => eventConfig.id === eventId);

            if (match < 0) {
                // not a listener id => a handler name, which only counts along with its scope
                match = listeners.findIndex(eventConfig =>
                    (eventConfig.fn === eventId || eventConfig.fn?.name === eventId) && eventConfig.scope === scope
                )
            }

            if (match > -1) {
                listeners.splice(match, 1)
            }
        }
    }

    /**
     * @summary Alias for removeListener.
     * @param {Object|String}   name      The event name, or an object with event names as keys
     * @param {Function|String} [eventId] The listener id, the handler method or its name
     * @param {Object}          [scope]   The scope the handler was registered with
     */
    un(...args) {
        this.removeListener(...args);
    }

    /**
     * Serializes the observable state into a JSON-compatible object.
     * @returns {Object}
     */
    toJSON() {
        let me        = this,
            listeners = {},
            eventMap  = me[eventMapSymbol];

        if (eventMap) {
            Object.entries(eventMap).forEach(([eventName, handlers]) => {
                if (handlers.length > 0) {
                    listeners[eventName] = handlers.map(handler => me.serializeConfig(handler))
                }
            })
        }

        return {
            ...super.toJSON(),
            listeners
        }
    }
}

export default Neo.setupClass(Observable);
