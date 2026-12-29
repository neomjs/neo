import {buffer, debounce, intercept, resolveCallback, throttle} from '../util/Function.mjs';
import Blueprint                                                from './Blueprint.mjs';
import Compare                                                  from '../core/Compare.mjs';
import Util                                                     from '../core/Util.mjs';
import Config                                                   from './Config.mjs';
import {isDescriptor, mergeFrom, ownerConfig}                   from './ConfigSymbols.mjs';
import IdGenerator                                              from './IdGenerator.mjs';
import EffectManager                                            from './EffectManager.mjs';

const configSymbol       = Symbol.for('configSymbol'),
      forceAssignConfigs = Symbol('forceAssignConfigs'),
      isInstance         = Symbol('isInstance');

/**
 * @summary The base class for (almost) all classes inside the Neo namespace.
 *
 * The base class for (almost) all classes inside the Neo namespace
 * Exceptions are e.g. core.IdGenerator, vdom.VNode
 *
 * `className` and `ntype` intentionally live on instances as well as on static class config.
 * This costs a few prototype slots, but it keeps Chrome DevTools and Neural Link inspection
 * direct: expanding an instance immediately reveals its class name and creation
 * shortcut without walking the constructor or prototype chain. That ergonomics choice is part
 * of the core debugging contract; do not demote these values to static-only metadata without
 * measuring the runtime/debugging trade-off and updating every consumer that serializes,
 * routes, or instantiates by class identity.
 *
 * @class Neo.core.Base
 */
class Base {
    /**
     * You can define methods which should get delayed.
     * Types are buffer, debounce & throttle.
     * @example
     *  delayable: {
     *      fireChangeEvent: {
     *          type : 'debounce',
     *          timer: 300
     *      }
     *  }
     * @member {Object} delayable={}
     * @protected
     * @static
     */
    static delayable = {}
    /**
     * Flag which will get set to true once manager.Instance got created
     * @member {Boolean} instanceManagerAvailable=false
     * @static
     */
    static instanceManagerAvailable = false
    /**
     * Regex to grab the MethodName from an error
     * which is a second generation function
     * @member {RegExp} methodNameRegex
     * @static
     */
    static methodNameRegex = /\n.*\n\s+at\s+.*\.(\w+)\s+.*/
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=false
     * @static
     */
    static observable = false
    /**
     * Keep the overwritten methods
     * @member {Object} overwrittenMethods={}
     * @protected
     * @static
     */
    static overwrittenMethods = {}
    /**
     * Defines the default configuration properties for the class. These configurations are
     * merged throughout the class hierarchy and can be overridden at the instance level.
     *
     * There are two main types of configs:
     *
     * 1.  **Reactive Configs:** Property names ending with a trailing underscore (e.g., `myConfig_`).
     *     The Engine automatically generates a public getter and setter, removing the underscore
     *     from the property name (e.g., `this.myConfig`). This system enables powerful, optional
     *     lifecycle hooks that are called automatically if they are implemented on the class:
     *     - `beforeGetMyConfig(value)`: Executed before the getter returns. Can be used to dynamically modify the returned value.
     *     - `beforeSetMyConfig(newValue, oldValue)`: Executed before a new value is set. Can be used for validation or transformation. Returning `undefined` from this hook will cancel the update.
     *     - `afterSetMyConfig(newValue, oldValue)`: Executed after a new value has been successfully set. Ideal for triggering side effects.
     *
     *     **The `undefined` Sentinel Value:**
     *     In Neo.mjs, `undefined` is used as a strict, immutable sentinel value representing "initial instantiation".
     *     When an `afterSet` hook runs for the very first time during component creation, its `oldValue` will ALWAYS be `undefined`.
     *     This allows developers to easily skip logic that should not run during setup using a simple `if (oldValue !== undefined)`.
     *     Because of this architecture, **you should never set a config to `undefined` later in its lifecycle.**
     *     If you need to clear or reset a config's state, explicitly set it to `null`.
     *
     * 2.  **Non-Reactive (Prototype-based) Configs:** Property names without a trailing underscore.
     *     These are applied directly to the class's **prototype** during the `Neo.setupClass`
     *     process. This is highly memory-efficient as the value is shared across all instances.
     *     It also allows for powerful, application-wide modifications of default behaviors
     *     by using the `Neo.overwrites` mechanism, which modifies these prototype values at
     *     load time.
     *
     *     **vs. Class Fields:**
     *     Use a non-reactive config when you want the property to be eligible for the `Neo.overwrites`
     *     mechanism. This allows external code (like themes or application-level overrides) to change
     *     the default value for the class, which then propagates to all subclasses and instances
     *     globally. Use standard class fields for internal state that should not be globally reconfigured.
     *     A class extension never replaces a class field with a config, or a config with a field: a field
     *     is an own data property, and a name it shares with a config anywhere in the prototype chain
     *     shadows the config instead of overriding it. `Neo.create` refuses it right after `new`.
     *
     * @returns {Object} config
     */
    static config = {
        /**
         * The class name which will get mapped into the Neo or app namespace
         * @member {String} className='Neo.core.Base'
         * @protected
         */
        className: 'Neo.core.Base',
        /**
         * The class shortcut-name to use for e.g. creating child components inside a JSON-format
         * @member {String} ntype='base'
         * @protected
         */
        ntype: 'base',
        /**
         * While it is recommended to change the static delayable configs on class level,
         * you can change it on instance level too. If not null, we will do a deep merge.
         * @member {Object} delayable=null
         */
        delayable: null,
        /**
         * The unique component id
         * @member {String|null} id_=null
         * @reactive
         */
        id_: null,
        /**
         * An array of remote method names that should be intercepted.
         * Names used here must be present inside the `remote_` config.
         * If a remote call for one of these methods arrives, `onInterceptRemotes()` will be called.
         * @member {String[]|null} interceptRemotes=null
         * @protected
         */
        interceptRemotes: null,
        /**
         * Neo.create() will change this flag to true after the onConstructed() chain is done.
         * @member {Boolean} isConstructed={[isDescriptor]: true, blueprint: false, value: false}
         * @protected
         */
        isConstructed: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * This config will be set to `true` as the very first action within the `destroy()` method.
         * Effects can observe this config to clean themselves up.
         * @member {Boolean} isDestroying_={[isDescriptor]: true, blueprint: false, value: false}
         * @protected
         * @reactive
         */
        isDestroying_: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * The config will get set to `true` once the Promise of `async initAsync()` is resolved.
         * You can use `afterSetIsReady()` to get notified once the ready state is reached.
         * For observable classes, this will also fire a `ready` event.
         * @member {Boolean} isReady_={[isDescriptor]: true, blueprint: false, value: false}
         * @reactive
         */
        isReady_: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * Add mixins as an array of classNames, imported modules or a mixed version
         * @member {String[]|Neo.core.Base[]|null} mixins=null
         */
        mixins: null,
        /**
         * You can create a new instance by passing an imported class (JS module default export)
         * @member {Class} module=null
         * @protected
         */
        module: null,
        /**
         * Remote method access for other threads. Example use case:
         * remote: {app: ['myRemoteMethod']}
         *
         * ONLY supported for singletons.
         *
         * @member {Object|null} remote_={[isDescriptor]: true, blueprint: false, merge: 'deepArrays', value: null}
         * @protected
         * @reactive
         */
        remote_: {
            [isDescriptor]: true,
            blueprint     : false,
            merge         : 'deepArrays',
            value         : null
        }
    }

    /**
     * Internal cache for all async reject functions (timeouts, remote calls, promises).
     * @member {Map<Number|Object|Symbol, Function>} #asyncRejects=new Map()
     * @private
     */
    #asyncRejects = new Map()
    /**
     * A private field to store the Config controller instances.
     * @member {Object} #configs={}
     * @private
     */
    #configs = {}
    /**
     * How many config-notification deferral windows are open on this instance. While above zero, config
     * changes update values without notifying subscribers; the outermost close publishes one coalesced
     * notification per changed config or discards the window silently.
     * @member {Number} #configNotifyDepth=0
     * @private
     */
    #configNotifyDepth = 0
    /**
     * Internal cache for all active config subscription cleanup functions.
     * Each returned disposer deletes itself on invocation so early cleanups release retained closures immediately.
     * @member {Set.<Function>} #configSubscriptionCleanups
     * @private
     */
    #configSubscriptionCleanups = new Set()
    /**
     * The names of the fields somebody passed in which the class does not declare, such as the `flex` of a container item.
     * @member {Set<String>|null} #passedFields=null
     * @private
     */
    #passedFields = null
    /**
     * The names somebody passed in which the class does not declare at all, such as a mistyped config.
     * @member {Set<String>|null} #unknownFields=null
     * @private
     */
    #unknownFields = null
    /**
     * A promise that resolves when the instance is fully initialized (after initAsync() completes).
     * @member {Promise<void>|null} #readyPromise
     * @private
     */
    #readyPromise = null
    /**
     * A resolver function for the ready promise.
     * @member {Function|null} #readyResolver
     * @private
     */
    #readyResolver = null
    /**
     * A promise that resolves when the remote methods are registered.
     * @member {Promise<void>|null} #remotesReadyPromise
     * @private
     */
    #remotesReadyPromise = null
    /**
     * A resolver function for the remotesReady promise.
     * @member {Function|null} #remotesReadyResolver
     * @private
     */
    #remotesReadyResolver = null

    /**
     * The main initializer for all Neo.mjs classes, invoked by `Neo.create()`.
     * NOTE: This is not the native `constructor()`, which is called without arguments by `Neo.create()` first.
     *
     * This method orchestrates the entire instance initialization process, including
     * the setup of the powerful and flexible config system.
     *
     * The `config` parameter is a single object that can contain different types of properties,
     * which are processed in a specific order to ensure consistency and predictability:
     *
     * 1.  **Public Class Fields & Other Properties:** Any key in the `config` object that is NOT
     *     defined in the class's `static config` hierarchy is considered a public field or a
     *     dynamic property. These are assigned directly to the instance (`this.myField = value`)
     *     at the very beginning. This is crucial so that subsequent config hooks (like `afterSet*`)
     *     can access their latest values.
     *
     * 2.  **Reactive Configs:** A property is considered reactive if it is defined with a trailing
     *     underscore (e.g., `myValue_`) in the `static config` of **any class in the inheritance
     *     chain**. Subclasses can provide new default values for these configs without the
     *     underscore, and they will still be reactive. Their values are applied via generated
     *     setters, triggering `beforeSet*` and `afterSet*` hooks, and they are wrapped in a
     *     `Neo.core.Config` instance to enable subscription-based reactivity.
     *
     * 3.  **Non-Reactive Configs:** Properties defined in `static config` without a trailing
     *     underscore in their entire inheritance chain. Their default values are applied directly
     *     to the class **prototype**, making them shared across all instances and allowing for
     *     run-time modifications (prototypal inheritance). When a new value is passed to this
     *     method, it creates an instance-specific property that shadows the prototype value.
     *
     * This method also initializes the observable mixin (if applicable) and schedules asynchronous
     * logic like `initAsync()` (which handles remote method access) to run after the synchronous
     * construction chain is complete.
     *
     * @param {Object} config={} The initial configuration object for the instance.
     */
    construct(config={}) {
        let me = this;

        Object.defineProperties(me, {
            [configSymbol]: {
                configurable: true,
                enumerable  : false,
                value       : {},
                writable    : true
            },
            [isInstance]: {
                enumerable: false,
                value     : true
            }
        });

        me.id = config.id || me.constructor.config.id || IdGenerator.getId(this.getIdKey());
        delete config.id;

        // Assign class field values prior to configs
        config = me.setFields(config);

        me.initConfig(config);

        Object.defineProperty(me, 'configsApplied', {
            enumerable: false,
            value     : true
        });

        me.applyDelayable();

        /*
         * We do not want to force devs to check for the `isDestroyed` flag in every possible class extension.
         * So, we are intercepting the top-most `destroy()` call to check for the flag there.
         * Rationale: `destroy()` must only get called once.
         */
        intercept(me, 'destroy', me.#preDestroyHook, me);

        // Storing a resolver to execute inside `afterSetIsReady`.
        me.#readyPromise = new Promise(resolve => {
            me.#readyResolver = resolve
        });

        me.#remotesReadyPromise = new Promise(resolve => {
            me.#remotesReadyResolver = resolve
        });

        // Triggers async logic after the construction chain is done.
        Promise.resolve().then(async () => {
            await me.initAsync();
            // An instance destroyed meanwhile takes no late write, yet its ready() still settles
            me.isDestroyed ? me.#readyResolver() : me.isReady = true
        })
    }

    /**
     * Triggered after the id config got changed.
     * You can dynamically change instance ids if needed. They need to stay unique at any given point.
     * Use case: e.g. component based lists, where you want to re-use item instances.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetId(value, oldValue) {
        let me         = this,
            hasManager = Base.instanceManagerAvailable === true;

        if (oldValue) {
            if (hasManager) {
                Neo.manager.Instance.unregister(oldValue)
            } else if (Neo.idMap) {
                delete Neo.idMap[oldValue]
            }
        }

        if (value) {
            if (hasManager) {
                Neo.manager.Instance.register(me)
            } else {
                Neo.idMap ??= {};
                Neo.idMap[value] = me
            }
        }
    }

    /**
     * Triggered after the isReady config gets changed.
     * Resolves the ready() promise and fires the ready event for observable classes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsReady(value, oldValue) {
        if (value) {
            let me = this;

            me.#readyResolver?.();

            // We can only fire the event in case the Observable mixin is included.
            me.getStaticConfig('observable') && me.fire('ready')
        }
    }

    /**
     * Adjusts all methods inside static delayable
     */
    applyDelayable() {
        let me            = this,
            ctorDelayable = me.constructor.delayable,
            delayable     = me.delayable ? Neo.merge({}, me.delayable, ctorDelayable) : ctorDelayable;

        Object.entries(delayable).forEach(([key, value]) => {
            if (value) {
                let map = {
                    buffer()   {me[key] = new buffer(me[key],   me, value.timer)},
                    debounce() {me[key] = new debounce(me[key], me, value.timer)},
                    throttle() {me[key] = new throttle(me[key], me, value.timer)}
                };

                map[value.type]?.()
            }
        })
    }

    /**
     * This static method is called by `Neo.setupClass()` during the class creation process.
     * It allows for modifying a class's default prototype-based configs from outside the
     * class hierarchy, which is a powerful way to avoid boilerplate code.
     *
     * It looks for a matching entry in the global `Neo.overwrites` object based on the
     * class's `className`. If found, it merges the properties from the overwrite object
     * into the class's static `config`. This provides a powerful mechanism for theming
     * or applying application-wide customizations to classes of the Engine or of a library without
     * needing to extend them.
     *
     * @example
     * // Imagine you have hundreds of buttons in your app, and you want all of them
     * // to have `labelPosition: 'top'` instead of the default `'left'`.
     * // Instead of configuring each instance, you can define an overwrite.
     *
     * // inside an Overwrites.mjs file loaded by your app:
     * Neo.overwrites = {
     *     Neo: {
     *         button: {
     *             Base: {
     *                 labelPosition: 'top'
     *             }
     *         }
     *     }
     * };
     *
     * // Now, every `Neo.button.Base` (and any class that extends it) will have this
     * // new default value on its prototype.
     *
     * @param {Object} cfg The static `config` object of the class being processed.
     * @protected
     * @static
     */
    static applyOverwrites(cfg) {
        let overwrites = Neo.ns(cfg.className, false, Neo.overwrites),
            cls, item;

        if (overwrites) {
            // Apply all methods
            for (item in overwrites) {
                if (Neo.isFunction(overwrites[item])) {
                    // Already existing ones
                    cls = this.prototype;

                    if (cls[item]) {
                        // Add to overwrittenMethods
                        cls.constructor.overwrittenMethods[item] = cls[item]
                    }
                }
            }

            // Apply configs to prototype
            Object.assign(cfg, overwrites)
        }
    }

    /**
     * Convenience method for beforeSet functions which test if a given value is inside a static array
     * @param {String|Number} value
     * @param {String|Number} oldValue
     * @param {String} name config name
     * @param {Array|String} [staticName=name + 's'] name of the static config array
     * @returns {String|Number} value or oldValue
     */
    beforeSetEnumValue(value, oldValue, name, staticName = name + 's') {
        let me     = this,
            values = Array.isArray(staticName) ? staticName : me.getStaticConfig(staticName);

        if (!values.includes(value)) {
            console.error(`Supported values for ${name} are:`, ...values, me);

            if (oldValue === undefined && Object.hasOwn(me.constructor.config, name)) {
                let defaultValue = me.constructor.config[name];

                if (defaultValue === null || ['boolean', 'number', 'string'].includes(typeof defaultValue)) {
                    return defaultValue
                }
            }

            return oldValue
        }

        return value
    }

    /**
     * @param {String} fn               The name of a function to find in the passed scope object.
     * @param {Object} originName       The name of the method inside the originScope.
     * @param {Object} scope            The scope to find the function in if it is specified as a string.
     * @param {Object} originScope=this The scope where the function is located.
     */
    bindCallback(fn, originName, scope=this, originScope=this) {
        if (fn && Neo.isString(fn)) {
            let handler  = resolveCallback(fn, scope),
                callback = handler.fn.bind(handler.scope);

            // The config holds the function from now on. toConfig() still says the name.
            callback.callbackName   = fn;
            originScope[originName] = callback
        }
    }

    /**
     * From within an overwrite, a method can call a parent method, by using callOverwritten.
     *
     * We create an error to get the caller.name and then run that method on the constructor.
     * This is based on the following error structure, e.g. afterSetHeight:
     *
     * ```text
     * Error
     *     at Base.callOverwritten (Base.mjs:176:21)
     *     at Base.afterSetHeight (Overrides.mjs:19:26)
     * ```
     *
     * @example
     * afterSetHeight(value, oldValue) {
     *     // do the standard
     *     this.callOverwritten(...arguments);
     *     // do your own stuff
     * }
     *
     * @param args
     */
    callOverwritten(...args) {
        let stack      = new Error().stack,
            methodName = stack.match(Base.methodNameRegex)[1];

        this.__proto__.constructor.overwrittenMethods[methodName].call(this, ...args)
    }

    /**
     * @summary Cancels pending delayable calls, unregisters this instance and removes its object entries.
     * Afterwards, its configs keep their last values readable, and a config write runs no hook.
     * Only this instance's own registration goes: a successor that reused its id stays registered.
     */
    destroy() {
        let me = this;

        Object.keys({...me.constructor.delayable, ...me.delayable}).forEach(key => {
            me[key]?.cancel?.()
        });

        me.#asyncRejects.forEach((reject, id) => {
            if (typeof id !== 'symbol') {
                clearTimeout(id)
            }

            reject(Neo.isDestroyed)
        });

        me.#asyncRejects.clear();

        me.#configSubscriptionCleanups.forEach(cleanup => {
            cleanup()
        });

        me.#configSubscriptionCleanups.clear();

        if (Base.instanceManagerAvailable === true) {
            Neo.manager.Instance.unregister(me)
        } else if (Neo.idMap?.[me.id] === me) {
            delete Neo.idMap[me.id]
        }

        Object.keys(me).forEach(key => {
            if (Object.getOwnPropertyDescriptor(me, key).writable) {
                // We must not delete the custom destroy() interceptor
                if (key !== 'destroy' && key !== '_id') {
                    delete me[key]
                }
            }
        });

        delete me[ownerConfig];

        // We do want to prevent delayed event calls after an observable instance got destroyed.
        if (Neo.isFunction(me.fire)) {
            me.fire = Neo.emptyFn
        }

        me.isDestroyed = true
    }

    /**
     * @summary Keeps an id that somebody chose.
     *
     * One from the generator is a new one next time, and so is an id that a class builds on it, such as
     * `neo-textfield-1-trigger-clear` or `neo-state-provider-1__people`.
     * @param {String|null} value
     * @returns {String|null|undefined}
     * @protected
     */
    getAuthoredId(value) {
        return IdGenerator.isGenerated(value) ? undefined : value
    }

    /**
     * @summary The values this instance has when nobody sets any. {@link #toConfig} leaves out what equals them.
     *
     * What an owner added when it created this instance is one of them, such as the `store` of a pipeline, see
     * {@link Neo.util.ClassSystem#beforeSetInstance}.
     * @param {Object} [config] What the owner's default says about this instance
     * @returns {Object} `className` is `null` unless the owner knows the class, so an instance says what it is
     * @protected
     */
    getBlueprintBaseline(config) {
        return {...this.constructor.config, className: null, ...this[ownerConfig]?.defaultValues, ...config}
    }

    /**
     * @summary The keys that {@link #toConfig} looks at: the configs of the class, and the fields somebody passed in.
     *
     * A config with `blueprint: false` in its descriptor belongs to the runtime and stays out. So do `module` and
     * `ntype`, since `className` names the class.
     * @returns {String[]}
     * @protected
     */
    getBlueprintKeys() {
        let {config, configDescriptors} = this.constructor;

        return [...Object.keys(config), ...this.#passedFields || []].filter(key =>
            key !== 'module' && key !== 'ntype' && configDescriptors[key]?.blueprint !== false)
    }

    /**
     * @summary What a key says in {@link #toConfig}: the stored value, as its hook returns it.
     *
     * A class that writes something of its own into a config defines `getAuthored<Key>(value)` and returns only what
     * somebody chose, such as {@link Neo.container.Base#getAuthoredItems}. `undefined` leaves the key out. Something that
     * was taken away is `null` or empty, so it stays away where a default would bring it back.
     *
     * The public getter is not involved, since a `beforeGet` hook may create an instance.
     * @param {String} key
     * @returns {*}
     * @protected
     */
    getBlueprintValue(key) {
        let me    = this,
            hook  = `getAuthored${Neo.capitalize(key)}`,
            value = me.isConfig(key) ? me[`_${key}`] : me[key] ?? null;

        return me[hook] ? me[hook](value) : value
    }

    /**
     * A public method to access the underlying Config controller.
     * This enables advanced interactions like subscriptions.
     * A destroyed instance creates no new controller.
     * @param {String} key The name of the config property (e.g., 'items').
     * @returns {Config|undefined} The Config instance, or undefined if not found.
     */
    getConfig(key) {
        let me = this;

        if (!me.#configs[key] && !me.isDestroyed && me.isConfig(key)) {
            me.#configs[key] = new Config(me.constructor.configDescriptors?.[key]);

            // A controller created inside an open deferral window inherits the window depth, so a config
            // first read mid-window cannot notify subscribers of speculative intermediate values either.
            if (me.#configNotifyDepth > 0) {
                me.#configs[key].pauseNotify(me.#configNotifyDepth)
            }
        }

        return me.#configs[key]
    }

    /**
     * Used inside createId() as the default value passed to the IdGenerator.
     * Override this method as needed.
     * @returns {String}
     */
    getIdKey() {
        return this.ntype
    }

    /**
     * Returns the value of a static config key or the staticConfig object itself in case no value is set
     * @param {String} key The key of a staticConfig defined inside static getStaticConfig
     * @returns {*}
     */
    getStaticConfig(key) {
        return this.constructor[key]
    }

    /**
     * @summary The names somebody passed which the class does not declare, such as a mistyped config.
     * @returns {String[]}
     * @protected
     */
    getUnknownFields() {
        return [...this.#unknownFields || []]
    }

    /**
     * Check if a given ntype exists inside the proto chain, including the top level class
     * @param {String} ntype
     * @returns {Boolean}
     */
    hasNtype(ntype) {
        return this.constructor.ntypeChain.includes(ntype)
    }

    /**
     * Gets triggered after onConstructed() is done
     */
    init() {}

    /**
     * You can use this method in subclasses to perform asynchronous initialization logic.
     * Make sure to use the parent call `await super.initAsync()` at the beginning of their implementations,
     * or the registration of remote methods will get delayed.
     *
     * **[WARNING] DO NOT AWAIT THIS METHOD EXTERNALLY**
     * The `initAsync()` method is automatically triggered by the Engine during `Neo.create()`.
     * Calling it externally (e.g. `await myInstance.initAsync()`) will execute it twice, leading to fatal duplication bugs.
     * If you need to wait for a class to finish initializing, **always** use `await myInstance.ready()` instead.
     *
     * A common use case is requiring conditional or optional dynamic imports or fetching initial data.
     *
     * Once the promise returned by this method is fulfilled, the `isReady` config will be set to `true`.
     * @returns {Promise<void>} A promise that resolves when the asynchronous initialization is complete.
     */
    async initAsync() {
        let me = this;

        if (me.remote) {
            await me.initRemote()
        }

        me.#remotesReadyResolver()
    }

    /**
     * Applies all class configs to this instance
     * @param {Object} config
     * @param {Boolean} [preventOriginalConfig] True prevents the instance from getting an originalConfig property
     * @protected
     */
    initConfig(config, preventOriginalConfig) {
        let me = this;

        me.isConfiguring = true;
        Object.assign(me[configSymbol], me.mergeConfig(config, preventOriginalConfig));
        delete me[configSymbol].id;
        me.processConfigs();
        me.isConfiguring = false
    }

    /**
     * Does get triggered with a delay to ensure that Neo.workerId & Neo.worker.Manager are defined
     * Remote method access via promises
     * @protected
     */
    async initRemote() {
        let me                  = this,
            {className, remote} = me,
            {currentWorker}     = Neo;

        if (!Neo.config.isMiddleware && !Neo.config.unitTestMode) {
            // SetupClass applies `singleton` to the instance prototype if configured.
            // Main thread addons are also treated as singletons for remote method access.
            if (me.singleton === true || me.isMainThreadAddon === true) {
                // Singleton Routing (Namespace-Driven)
                if (Neo.workerId !== 'main' && currentWorker.isSharedWorker) {
                    if (remote.main) {
                        currentWorker.remotesToRegister.push({className, methods: remote.main})
                    }

                    if (!currentWorker.isConnected) {
                        await new Promise(resolve => {
                            currentWorker.on('connected', () => resolve(), me, {once: true})
                        })
                    }
                } else if (Neo.workerId === 'service') {
                    if (remote.app) {
                        currentWorker.remotesToRegister.push({className, methods: remote.app})
                    }
                }

                await Base.promiseRemotes(className, remote)
            } else {
                // Instance-to-Instance Routing (ID-Driven)
                // Unlike Singletons which broadcast their existence globally via 'registerRemote',
                // instances dynamically build a `me.remote` object containing pre-bound proxy functions.
                // This establishes a localized IPC channel for cross-thread architecture (e.g. data.Pipeline).
                let remoteObj = {};

                Object.entries(remote).forEach(([worker, methods]) => {
                    remoteObj[worker] = {};

                    methods.forEach(method => {
                        remoteObj[worker][method] = (data, buffer) => {
                            let origin = Neo.workerId === 'main' ? Neo.worker.Manager : Neo.currentWorker,
                                opts   = {
                                    action         : 'remoteMethod',
                                    data,
                                    destination    : worker,
                                    remoteClassName: className,
                                    remoteMethod   : method
                                };

                            // The destination ID is resolved at execution time. This accommodates
                            // the "Handshake" pattern where `me.remoteId` is populated asynchronously
                            // after the target instance is created in the remote thread.
                            if (me.remoteId) {
                                opts.remoteId = me.remoteId
                            } else if (data?.remoteId) {
                                opts.remoteId = data.remoteId
                            }

                            if (worker === 'main' && data?.windowId) {
                                opts.destination = data.windowId
                            }

                            if (origin.isSharedWorker) {
                                origin.assignPort(data, opts)
                            }

                            return origin.promiseMessage(opts.destination, opts, buffer)
                        }
                    })
                });

                me.remote = remoteObj
            }
        }
    }

    /**
     * @param {String} key
     * @returns {Boolean}
     */
    isConfig(key) {
        let me = this;
        // If a `core.Config` controller is already created, return true (fastest possible check).
        // If not, a config is considered "reactive" if it has a generated property setter
        // AND it is present as a defined config in the merged static config hierarchy.
        // Neo.setupClass() removes the underscore from the static config keys.
        return me.#configs[key] || (Neo.hasPropertySetter(me, key) && (key in me.constructor.config))
    }

    /**
     * @summary Tells whether a config builds this instance as it is now. {@link #toConfig} asks it for an instance that
     * came from a default. Override it where a class may be written in a short form.
     * @param {Neo.core.Base|Object|String|null} config
     * @param {Object}                           [options]
     * @returns {Boolean}
     * @protected
     */
    matchesConfig(config, options) {
        return Blueprint.matchesConfig(this, config, options)
    }

    /**
     * Override this method to change the order configs are applied to this instance.
     * @param {Object} config
     * @param {Boolean} [preventOriginalConfig] True prevents the instance from getting an originalConfig property
     * @returns {Object} config
     * @protected
     */
    mergeConfig(config, preventOriginalConfig) {
        let me   = this,
            ctor = me.constructor,
            configDescriptors, staticConfig;

        if (!ctor.config) {
            throw new Error('Neo.applyClassConfig has not been run on ' + me.className)
        }

        if (!preventOriginalConfig) {
            me.originalConfig = Neo.clone(config, true, true)
        }

        configDescriptors = ctor.configDescriptors;
        staticConfig      = ctor.config;

        if (configDescriptors) {
            Object.entries(config).forEach(([key, instanceValue]) => {
                let descriptor = configDescriptors[key];

                if (descriptor?.merge) {
                    config[key] = Neo.mergeConfig(staticConfig[key], instanceValue, descriptor.merge)
                }
            })
        }

        return {...staticConfig, ...config}
    }

    /**
     * Subscribes *this* instance (the subscriber) to changes of a specific config property on another instance (the publisher).
     * Ensures automatic cleanup when *this* instance (the subscriber) is destroyed.
     *
     * @param {String|Neo.core.Base} publisher  - The ID of the publisher instance or the instance reference itself.
     * @param {String}               configName - The name of the config property on the publisher to subscribe to (e.g., 'myConfig').
     * @param {Function}             fn         - The callback function to execute when the config changes.
     * @returns {Function} A cleanup function to manually unsubscribe if needed before this instance's destruction.
     *
     * @example
     * // Subscribing to a config on another instance
     * this.observeConfig(someOtherInstance, 'myConfig', (newValue, oldValue) => {
     *     console.log('myConfig changed:', newValue);
     * });
     *
     * // Discouraged: Self-observation. Use afterSet<ConfigName>() hooks instead.
     * this.observeConfig(this, 'myOwnConfig', (newValue, oldValue) => {
     *     console.log('myOwnConfig changed:', newValue);
     * });
     */
    observeConfig(publisher, configName, fn) {
        let publisherInstance = publisher;

        if (Neo.isString(publisher)) {
            publisherInstance = Neo.get(publisher);
            if (!publisherInstance) {
                console.warn(`Publisher instance with ID '${publisher}' not found. Cannot subscribe.`);
                return Neo.emptyFn
            }
        }

        if (!(publisherInstance instanceof Neo.core.Base)) {
            console.warn(`Invalid publisher provided. Must be a Neo.core.Base instance or its ID.`);
            return Neo.emptyFn
        }

        let configController = publisherInstance.getConfig(configName);

        if (!configController) {
            console.warn(`Config '${configName}' not found on publisher instance ${publisherInstance.id}. Cannot subscribe.`);
            return Neo.emptyFn
        }

        let me         = this,
            rawCleanup = configController.subscribe({id: me.id, fn}),
            disposed   = false;

        let cleanup = () => {
            if (!disposed) {
                disposed = true;
                me.#configSubscriptionCleanups.delete(cleanup);
                rawCleanup()
            }
        };

        me.#configSubscriptionCleanups.add(cleanup);

        return cleanup
    }

    /**
     *
     */
    onAfterConstructed() {
        let me = this;

        me.isConstructed = true;

        // We can only fire the event in case the Observable mixin is included.
        me.getStaticConfig('observable') && me.fire('constructed', me)
    }

    /**
     * Gets triggered after all constructors are done
     */
    onConstructed() {}

    /**
     * Placeholder method for intercepting remote calls.
     * Subclasses can override this method to implement custom interception logic.
     * @param {Object} msg The remote message object.
     */
    onInterceptRemotes(msg) {
        // No-op in base class
    }

    /**
     * Helper method to replace string-based values containing "@config:" with the matching config value
     * of this instance.
     * @param {Object|Object[]} items
     */
    parseItemConfigs(items) {
        let me = this,
            ns, nsArray, nsKey, symbolNs;

        if (items) {
            if (!Array.isArray(items)) {
                if (Neo.isObject(items)) {
                    Object.keys(items).forEach(key => {
                        let item = items[key];

                        if (item) {
                            if (item[mergeFrom]) {
                                if (me[item[mergeFrom]]) {
                                    items[key] = Neo.mergeConfig(me[item[mergeFrom]], item, 'deep');
                                    item = items[key];
                                    delete item[mergeFrom]
                                }
                            }

                            me.parseItemConfigs([item])
                        }
                    });
                    return
                }
                items = [items]
            }

            items.forEach((item, index) => {
                if (item) {
                    if (item[mergeFrom]) {
                        if (me[item[mergeFrom]]) {
                            items[index] = Neo.mergeConfig(me[item[mergeFrom]], item, 'deep');
                            item = items[index];
                            delete item[mergeFrom]
                        }
                    }

                    Object.entries(item).forEach(([key, value]) => {
                        if (Array.isArray(value)) {
                            me.parseItemConfigs(value);
                        } else if (Neo.isObject(value) && key === 'items') {
                            me.parseItemConfigs(value)
                        } else if (typeof value === 'string' && value.startsWith('@config:')) {
                            nsArray = value.substring(8).trim().split('.');
                            nsKey   = nsArray.pop();
                            ns      = Neo.ns(nsArray, false, me);

                            if (ns[nsKey] === undefined) {
                                console.error('The used @config does not exist:', nsKey, nsArray.join('.'))
                            } else {
                                symbolNs = Neo.ns(nsArray, false, me[configSymbol]);

                                // The config might not be processed yet, especially for configs
                                // not ending with an underscore, so we need to check the configSymbol first.
                                if (symbolNs && Object.hasOwn(symbolNs, nsKey)) {
                                    item[key] = symbolNs[nsKey]
                                } else {
                                    item[key] = ns[nsKey]
                                }
                            }
                        }
                    })
                }
            })
        }
    }

    /**
     * Intercepts destroy() calls to ensure they will only get called once
     * @returns {Boolean}
     * @private
     */
    #preDestroyHook() {
        // A repeated call must not write to the destroyed instance
        if (this.isDestroyed) return false;

        this.isDestroying = true;
        return true
    }

    /**
     * When using set(), configs without a trailing underscore can already be assigned,
     * so the Object.hasOwn() check will return true.
     * @param {Boolean} [forceAssign=false] Force assignment even if an own property already exists
     * @protected
     */
    processConfigs(forceAssign=false) {
        let me     = this,
            symbol = me[configSymbol],
            keys   = Object.keys(symbol);

        me[forceAssignConfigs] = forceAssign;

        // We do not want to iterate over the keys, since 1 config can remove more than 1 key (beforeSetX, afterSetX)
        if (keys.length > 0) {
            // The Object.hasOwn check is intended for configs without a trailing underscore
            // => they could already have been assigned inside an afterSet-method
            if (forceAssign || !Object.hasOwn(me, keys[0])) {
                me[keys[0]] = symbol[keys[0]]
            }

            // there is a delete-call inside the config getter as well (Neo.mjs => autoGenerateGetSet())
            // we need to keep this one for configs, which do not use getters (no trailing underscore)
            delete symbol[keys[0]];

            me.processConfigs(forceAssign)
        }
    }

    /**
     * Returns a promise that resolves when the instance is fully initialized (after initAsync).
     * Use case: alternative way to subscribe to the ready state, especially for classes which are not observable.
     *
     * **[CRITICAL]** This is the correct, architecture-compliant way to wait for an instance to spin up externally.
     * Never call `initAsync()` externally!
     *
     * @example await ChromaManager.ready();
     * @example await orchestrator.ready();
     * @returns {Promise<void>}
     */
    ready() {
        return this.#readyPromise
    }

    /**
     * Returns a promise that resolves when the remote methods are registered.
     * @returns {Promise<void>}
     */
    remotesReady() {
        return this.#remotesReadyPromise
    }

    /**
     * Sends remote method registration messages to other threads (workers or main-threads).
     * This method is crucial for enabling cross-worker communication and remote method invocation
     * for singleton instances. It ensures that methods defined in the `remote` config
     * are properly registered in the target realm.
     * @param {String} className - The class name of the instance sending the remote messages.
     * @param {Object} remote    - The remote config object, specifying target threads and methods.
     * @protected
     * @static
     */
    static async promiseRemotes(className, remote) {
        let origin, promises = [];

        Object.entries(remote).forEach(([worker, methods]) => {
            if (Neo.workerId !== worker) {
                origin = Neo.workerId === 'main' ? Neo.worker.Manager : Neo.currentWorker;

                if (origin.hasWorker(worker)) {
                    promises.push(origin.promiseMessage(worker, {action: 'registerRemote', className, methods}))
                }
            }
        });

        await Promise.all(promises)
    }

    /**
     * Closes one config-notification deferral window. The outermost close either publishes one coalesced
     * notification per changed config (the validated final value against the value the window opened
     * with) or discards the window silently, so a refused write never notifies readers of its
     * speculative intermediate states. Subscriber callbacks run with the window already closed, so
     * mutations they make notify normally; one throwing subscriber is contained per config and rethrown
     * after every config was resumed, so no config is left stranded inside a window.
     * @param {Object} [options]
     * @param {Boolean} [options.publish=true] True to notify subscribers of the net changes, false to discard
     * @protected
     */
    resumeConfigNotifications({publish=true}={}) {
        let me = this;

        if (me.#configNotifyDepth === 0) {
            return
        }

        me.#configNotifyDepth--;

        if (me.#configNotifyDepth > 0) {
            return
        }

        let firstError;

        for (let key of Object.keys(me.#configs)) {
            try {
                me.#configs[key].resumeNotify({publish})
            } catch (error) {
                firstError ??= error
            }
        }

        if (firstError) {
            throw firstError
        }
    }

    /**
     * Serializes a config object/array to be JSON-compatible.
     * Use this method when a config might contain references to Neo classes (constructors)
     * which need to be converted to their className strings for serialization.
     * @param {Array|Object} config
     * @returns {Array|Object}
     */
    serializeConfig(config) {
        let me   = this,
            type = Neo.typeOf(config);

        if (type === 'Array') {
            return config.map(item => me.serializeConfig(item))
        }

        if (type === 'NeoInstance') {
            return {
                className: config.className,
                id       : config.id
            }
        }

        if (type !== 'Object') {
            return type === 'NeoClass' ? config.prototype.className : config
        }

        let out = {};

        Object.entries(config).forEach(([key, value]) => {
            type = Neo.typeOf(value);

            if (type === 'NeoClass') {
                if (key === 'module') {
                    out.className = value.prototype.className
                } else {
                    out[key] = value.prototype.className
                }
            } else if (type === 'NeoInstance') {
                out[key] = {
                    className: value.className,
                    id       : value.id
                }
            } else if (type === 'Object' || type === 'Array') {
                out[key] = me.serializeConfig(value)
            } else if (type !== 'Function') {
                out[key] = value
            } else {
                out[key] = '[Function]'
            }
        });

        return out
    }

    /**
     * @summary Applies one batch of fields and configs without draining outer queued keys, cleaning up own unprocessed keys on throw or destroy.
     * set() accepts the following input as keys:
     * 1. Non-reactive configs
     * 2. Reactive configs
     * 3. Class fields defined via value
     * 4. Class fields defined via get() & set()
     * 5. "Anything else" will get directly get assigned to the instance
     *
     * The logic resolves circular dependencies as good as possible and ensures that config related hooks:
     * - beforeGet<Config>
     * - beforeSet<Config>
     * - afterSet<Config>
     * can access all new values from the batch operation.
     *
     * Each call processes only its own keys so a nested `set()` inside an `afterSet*` hook does not drain an outer
     * batch ahead of schedule. If a hook throws or destroys the instance, remaining keys queued by that call are
     * dropped from `configSymbol` in `finally` (note: an inner failing batch that shadowed an outer key has already
     * replaced the outer queued value in `configSymbol`).
     * @param {Object} values={}
     */
    set(values={}) {
        let me                = this,
            classFieldsViaSet = {},
            keys              = null,
            symbol            = me[configSymbol];

        // Prevent Effects from running for bulk changes
        EffectManager.pause();

        try {
            values = me.setFields(values);

            // Store class fields which are defined via get() & set() and ensure they won't get added to the config symbol.
            Object.entries(values).forEach(([key, value]) => {
                if (!me.isConfig(key)) {
                    classFieldsViaSet[key] = value;
                    delete values[key]
                }
            });

            keys = Object.keys(values);

            if (keys.length === 0 && Object.keys(classFieldsViaSet).length === 0) {
                return
            }

            // If the initial config processing is still running,
            // finish this one first before dropping new values into the configSymbol.
            // See: https://github.com/neomjs/neo/issues/2201
            if (me[forceAssignConfigs] !== true && Object.keys(symbol).length > 0) {
                me.processConfigs()
            }

            // Add reactive configs to the configSymbol
            me[forceAssignConfigs] = true;
            Object.assign(symbol, values);

            // Process class fields which are defined via get() & set() => now they can access the latest values
            // for reactive and non-reactive configs, as well as class fields defined with values.
            Object.entries(classFieldsViaSet).forEach(([key, value]) => {
                if (!me.isDestroyed) {
                    me[key] = value
                }
            });

            // Process only this batch's configs so nested set() calls do not drain an outer batch early
            for (let key of keys) {
                if (me.isDestroyed) {
                    break
                }

                if (Object.hasOwn(symbol, key)) {
                    me[key] = symbol[key];
                    delete symbol[key]
                }
            }
        } finally {
            // Drop any keys this batch queued but did not process (e.g. a throwing hook or mid-batch destroy)
            keys?.forEach(key => {
                delete symbol[key]
            });

            // Trigger the skipped Effect, if needed
            EffectManager.resume()
        }
    }

    /**
     * @summary Refuses the collision behind the rule that a class extension never replaces a class
     * field with a config, or a config with a field. `Neo.create` calls this right after `new`, when
     * the instance owns exactly its class fields and no `construct()` has run: an own data property
     * whose key is a config of the class shadows that config for the instance's lifetime — a plain
     * config's value never applies, a reactive config's `beforeSet` / `afterSet` never run. Own
     * accessors are ordinary overrides and pass, and a `construct()` that assigns a plain config before
     * `super.construct()` runs after this check and passes too. `Neo.createConfig` refuses the setter
     * flavour of the same rule at setup time; fields exist only after `new`.
     * @throws {Error} Naming the field, the instance class and, for a reactive config, the class whose accessor it shadows.
     * @protected
     */
    assertFieldsShadowNoConfig() {
        let me = this, cls = me.constructor;

        Object.getOwnPropertyNames(me).forEach(key => {
            if (!Object.hasOwn(cls.config, key) || !('value' in Object.getOwnPropertyDescriptor(me, key))) return;

            let proto = Object.getPrototypeOf(me);

            while (proto && typeof Object.getOwnPropertyDescriptor(proto, key)?.set !== 'function') {
                proto = Object.getPrototypeOf(proto)
            }

            let owner = proto && (proto.constructor.config?.className ?? proto.constructor.name),
                uKey  = key[0].toUpperCase() + key.slice(1),
                what  = owner
                    ? `the reactive config '${key}_' declared by ${owner}: the config's accessor never runs and afterSet${uKey}() never fires`
                    : `the config '${key}': its value in static config never applies`;

            throw new Error(
`Invalid class field '${key}' in ${cls.config.className}: it shadows ${what}.
A class extension never replaces a class field with a config, or a config with a field.
Give the config its default with a plain '${key}' entry in static config, or rename one of them.`
            )
        })
    }

    /**
     * We want to assign class fields first and remove them from the config object,
     * so that afterSet(), beforeGet() and beforeSet() methods can get the new values right away
     * @param {Object} config
     * @returns {Object}
     * @protected
     */
    setFields(config) {
        let me = this;

        Object.entries(config).forEach(([key, value]) => {
            if (!me.isConfig(key)) {
                if (!Object.hasOwn(me.constructor.config, key) && !key.startsWith('_')) {
                    (me.#passedFields ??= new Set()).add(key);

                    if (!(key in me)) {
                        (me.#unknownFields ??= new Set()).add(key)
                    }
                }

                if (!Neo.hasPropertySetter(me, key)) {
                    me[key] = value;
                    delete config[key]
                }
            }
        });

        return config
    }

    /**
     * Sets the value of a static config by a given key
     * @param {String} key The key of a staticConfig defined inside static getStaticConfig
     * @param {*} value
     * @returns {Boolean} true in case the config exists and got changed
     */
    setStaticConfig(key, value) {
        let staticConfig = this.constructor.staticConfig;

        if (Object.hasOwn(staticConfig, key)) {
            staticConfig[key] = value;
            return true
        }

        return false
    }

    /**
     * Opens a config-notification deferral window on this instance. While open, config changes update
     * values without notifying subscribers; the outermost {@link #resumeConfigNotifications} close either
     * publishes one coalesced notification per changed config or discards the window silently. Nested
     * windows nest by depth; only the outermost close acts.
     * @protected
     */
    suspendConfigNotifications() {
        let me = this;

        me.#configNotifyDepth++;

        for (let key of Object.keys(me.#configs)) {
            me.#configs[key].pauseNotify()
        }
    }

    /**
     * @summary Waits for a delay owned by this instance, optionally cancellable by its caller.
     * Abort rejects with the signal's reason; destruction rejects with Neo.isDestroyed.
     * Every terminal removes the abort listener and async registration. A pre-aborted signal
     * creates no timer. A destroyed owner also rejects without scheduling a timer.
     * Omitting the signal retains the ordinary timeout contract.
     * @param {Number} time Delay in milliseconds
     * @param {Object} [options={}]
     * @param {AbortSignal} [options.signal] Cancels this wait while leaving its owner alive
     * @returns {Promise<void>}
     */
    timeout(time, {signal}={}) {
        let me = this;

        return new Promise((resolve, reject) => {
            if (signal?.aborted) {
                reject(signal.reason);
                return
            }

            if (me.isDestroyed) {
                reject(Neo.isDestroyed);
                return
            }

            let cleanup = () => {
                me.unregisterAsync(id);
                signal?.removeEventListener('abort', onAbort)
            }, fail = reason => {
                cleanup();
                reject(reason)
            }, onAbort = () => {
                clearTimeout(id);
                fail(signal.reason)
            }, id = setTimeout(() => {
                cleanup();
                resolve()
            }, time);

            me.registerAsync(id, fail);
            signal?.addEventListener('abort', onAbort, {once: true})
        })
    }

    /**
     * @summary Waits for a synchronous predicate using this instance's cancellable timeouts.
     * Samples immediately and once more after the retry budget is exhausted. Predicate errors
     * propagate; destruction during a pending timeout rejects with `Neo.isDestroyed`.
     * @param {Function} predicate Synchronous readiness check
     * @param {Object} [options={}]
     * @param {Number} [options.attempts=120] Maximum number of waits
     * @param {Number} [options.delay=16] Delay between samples in milliseconds
     * @returns {Promise<Boolean>}
     */
    async waitFor(predicate, {attempts=120, delay=16}={}) {
        let me = this;

        for (let attempt = 0; attempt <= attempts && !me.isDestroyed; attempt++) {
            if (predicate()) return true;

            attempt < attempts && await me.timeout(delay)
        }

        return Boolean(predicate())
    }

    /**
     * Wraps a promise to ensure it rejects if the component is destroyed before completion.
     * @param {Promise} promise - The promise to wrap.
     * @returns {Promise}
     */
    trap(promise) {
        let me = this;

        return new Promise((resolve, reject) => {
            let id = Symbol();

            me.registerAsync(id, reject);

            promise.then(val => {
                me.unregisterAsync(id);
                resolve(val)
            }).catch(err => {
                me.unregisterAsync(id);
                reject(err)
            })
        })
    }

    /**
     * Unregisters an async operation.
     * @param {Number|Object|Symbol} id - The unique ID for the async operation.
     */
    unregisterAsync(id) {
        this.#asyncRejects.delete(id)
    }

    /**
     * Registers an async operation (via its reject function) to be cancelled (rejected)
     * when the component is destroyed.
     * @param {Number|Object|Symbol} id - The unique ID for the async operation.
     * @param {Function} reject - The reject function of the promise.
     */
    registerAsync(id, reject) {
        this.#asyncRejects.set(id, reject)
    }

    /**
     * Recursive helper to extract all mixin classes from the mixins object
     * @param {Object} [obj=this.mixins]
     * @param {Array} [res=[]]
     * @returns {Array}
     * @protected
     */
    getMixins(obj=this.mixins, res=[]) {
        if (obj) {
            Object.values(obj).forEach(value => {
                if (value && value.prototype) {
                    res.push(value)
                } else if (Neo.isObject(value)) {
                    this.getMixins(value, res)
                }
            })
        }

        return res
    }

    /**
     * @summary Reads this instance back as the data that builds it: its class, and every config that somebody chose.
     *
     * The result is plain JSON, so it can be stored, sent and handed to `Neo.create()` again. It shows the instance as
     * it is now, changes at runtime included. {@link #toJSON} is the other view: it describes a live instance for
     * inspection, and nothing can be built from it.
     *
     * Data has no word for a function that was passed in, unless a config names a method. Such a value stays out, and
     * `options.missing` gets its path.
     * @example
     * const missing = [], data = JSON.stringify(view.toConfig({missing}));
     * // later, or in another app which has loaded the same classes
     * container.add(JSON.parse(data));
     * @param {Object}   [options={}]
     * @param {String[]} [options.missing] Collects the paths of the values which data cannot say
     * @returns {Object}
     */
    toConfig(options) {
        return Blueprint.read(this, options)
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * Subclasses should override this to include their specific relevant state.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        // Recursion guard: If a mixin calls super.toJSON(), it hits this method again.
        // We return the base object to break the loop.
        if (me.__inToJSON) {
            return {
                className  : me.className,
                id         : me.id,
                isDestroyed: me.isDestroyed,
                ntype      : me.ntype,
                remote     : me.remote
            }
        }

        me.__inToJSON = true;

        try {
            let out = {
                className  : me.className,
                id         : me.id,
                isDestroyed: me.isDestroyed,
                ntype      : me.ntype,
                remote     : me.remote
            };

            me.getMixins().forEach(mixin => {
                if (mixin.prototype.toJSON) {
                    Object.assign(out, mixin.prototype.toJSON.call(me))
                }
            });

            return out
        } finally {
            delete me.__inToJSON
        }
    }

    /**
     * <p>Enhancing the toString() method, e.g.</p>
     * `Neo.create('Neo.button.Base').toString() => "[object Neo.button.Base]"`
     * @returns {String}
     */
    get [Symbol.toStringTag]() {
        return this.className
    }

    /**
     * <p>Enhancing the instanceof method. Without this change:</p>
     * `Neo.collection.Base.prototype instanceof Neo.core.Base => true`
     * <p>With this change:</p>
     * `Neo.collection.Base.prototype instanceof Neo.core.Base => false`<br>
     * `Neo.create(Neo.collection.Base) instanceof Neo.core.Base => true`
     * @returns {Boolean}
     */
    static [Symbol.hasInstance](instance) {
        if (!instance) {
            return false
        }

        return instance[isInstance] === true ? super[Symbol.hasInstance](instance) : false
    }
}

/**
 * Fires once, after the constructor and {@link #onConstructed} ran. Only classes with
 * {@link Neo.core.Observable} fire events; all components and stores have it.
 * @event constructed
 * @param {Neo.core.Base} instance
 */

/**
 * Fires once, after {@link #initAsync} finished and {@link #isReady} turned true. Carries no data.
 * @event ready
 */

export default Neo.setupClass(Base);
