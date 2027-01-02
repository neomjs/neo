import Base                  from '../core/Base.mjs';
import ClassSystemUtil       from '../util/ClassSystem.mjs';
import Config                from '../core/Config.mjs';
import Effect                from '../core/Effect.mjs';
import EffectManager         from '../core/EffectManager.mjs';
import HierarchicalDataProxy from './HierarchicalDataProxy.mjs';
import Observable            from '../core/Observable.mjs';
import RecordFactory         from '../data/RecordFactory.mjs';
import Store                 from '../data/Store.mjs';
import StoreManager          from '../manager/Store.mjs';
import {isDescriptor}        from '../core/ConfigSymbols.mjs';

const
    codeRE              = /[!?<>=&|+*/(){}[\]]/, // what a condition or a template has, and a data key hardly ever
    dataSymbol          = Symbol.for('data'),
    twoWayBindingSymbol = Symbol.for('twoWayBinding');

/**
 * @summary An optional component state provider for adding bindings to configs.
 * @class Neo.state.Provider
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 */
class Provider extends Base {
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.state.Provider'
         * @protected
         */
        className: 'Neo.state.Provider',
        /**
         * @member {String} ntype='state-provider'
         * @protected
         */
        ntype: 'state-provider',
        /**
         * @member {Neo.component.Base|null} component=null
         * @protected
         */
        component: null,
        /**
         * The core data object managed by this StateProvider.
         * This object holds the reactive state that can be accessed and modified
         * by components and formulas within the provider's hierarchy.
         * Changes to properties within this data object will trigger reactivity.
         * When new data is assigned, it will be deeply merged with existing data.
         * @member {Object|null} data_={}
         * @example
         *     data: {
         *         user: {
         *             firstName: 'John',
         *             lastName : 'Doe'
         *         },
         *         settings: {
         *             theme: 'dark'
         *         }
         *     }
         * @reactive
         */
        data_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {}
        },
        /**
         * Defines computed properties based on other data properties within the StateProvider hierarchy.
         * Each formula is a function that receives a `data` argument, which is a hierarchical proxy
         * allowing access to data from the current provider and all its parent providers.
         * Changes to dependencies (accessed via `data.propertyName`) will automatically re-run the formula.
         * A formula that reads a key which does not exist yet re-runs once that key gets created on this
         * provider or on one of its parents.
         *
         * The closest provider declaring a formula's key in its `data` owns the result, an object as a whole,
         * so deeply nested component trees can keep private inputs low while projecting derived summaries
         * into an ancestor-owned key:
         * - Declare `formulaKey` in this provider's `data` (or ensure no ancestor declares it) to own and
         *   shadow the derived value locally.
         * - Omit `formulaKey` from this provider's `data` while an ancestor declares it to project the
         *   computed value directly onto that ancestor owner.
         * @member {Object|null} formulas_=null
         * @example
         *     data: {
         *         a    : 1,
         *         b    : 2,
         *         total: 50
         *     },
         *     formulas: {
         *         aPlusB : (data) => data.a + data.b,
         *         aTimesB: (data) => data.a * data.b,
         *         // Accessing parent data (assuming a parent provider has a 'taxRate' property)
         *         totalWithTax: (data) => data.total * (1 + data.taxRate)
         *     }
         * @reactive
         */
        formulas_: null,
        /**
         * @member {Neo.state.Provider|null} parent_=null
         * @reactive
         */
        parent_: null,
        /**
         * A collection of Neo.data.Store instances managed by this StateProvider.
         * Stores can be defined as config objects, store classes, or existing instances;
         * config objects omit `module` to default to `Neo.data.Store`.
         * @member {Object|null} stores_=null
         * @example
         *     stores: {
         *         myUsers: {
         *             model: 'MyApp.model.User',
         *             data : [{id: 1, name: 'John'}, {id: 2, name: 'Doe'}]
         *         },
         *         myCustomStore1: MyCustomStoreClass,
         *         myCustomStore2: {
         *             module  : MyCustomStoreClass,
         *             autoLoad: true
         *         }
         *     }
         * @reactive
         */
        stores_: {
            [isDescriptor]: true,
            /**
             * Compares provider store maps by key and instance identity.
             * @summary Allows same-id replacement instances to commit while suppressing identical mappings.
             * @param {Object|null} value
             * @param {Object|null} oldValue
             * @returns {Boolean}
             */
            isEqual(value, oldValue) {
                if (value === oldValue) {
                    return true
                }

                if (!value || !oldValue) {
                    return false
                }

                const keys = Object.keys(value);

                return keys.length === Object.keys(oldValue).length
                    && keys.every(key => value[key] === oldValue[key])
            },
            value: null
        },
        /**
         * @member {String|null} windowId=null
         */
        windowId: null
    }

    /**
     * Tracks per-binding `isDestroying` config observer cleanups keyed by `mapKey` so re-binds,
     * bound component teardown, and provider destruction release every observer immediately.
     * @member {Map.<String, Function>} #bindingCleanups
     * @private
     */
    #bindingCleanups = new Map()
    /**
     * @member {Map} #bindingEffects=new Map()
     * @private
     */
    #bindingEffects = new Map()
    /**
     * @member {Object} #dataConfigs={}
     * @private
     */
    #dataConfigs = {}
    /**
     * Counts data-key structure mutations (creations and removals) on this provider: the plain
     * mirror of `#dataKeyVersion`, so that a bump never registers a read.
     * @member {Number} #dataKeyCount=0
     * @private
     */
    #dataKeyCount = 0
    /**
     * Changes whenever a data property gets created or removed on this provider. An effect that
     * looked up a path while absent or enumerated/checked nested keys depends on it (see `#findDataOwner`).
     * @member {Neo.core.Config} #dataKeyVersion=new Config(0)
     * @private
     */
    #dataKeyVersion = new Config(0)
    /**
     * @member {Map} #formulaEffects=new Map()
     * @private
     */
    #formulaEffects = new Map()
    /**
     * Tracks store instances THIS provider created from `stores` descriptors (class / config
     * shapes). Passed-in instances are never added: the provider shares those, it does not own
     * them. Owned instances get destroyed with the provider.
     * @member {Set} #ownedStores=new Set()
     * @private
     */
    #ownedStores = new Set()
    /**
     * Holds the last state of the providers above while the component has no parent, see {@link #onParentChange}.
     * @member {Neo.state.Provider|null} #standIn=null
     * @private
     */
    #standIn = null
    /**
     * Bumped on every reactive `stores` replacement and suffixed into generated provider-store ids.
     * A fresh generation keeps implicit ids unique; explicit caller-provided ids remain unchanged
     * and replacement identity is detected by the `stores` config's reference comparator.
     * @member {Number} #storesGeneration=0
     * @private
     */
    #storesGeneration = 0
    /**
     * Lazily created reactive dependency points for read Record-field paths, removed once unsubscribed or destroyed.
     * @member {Map<String, Object>} #recordFieldPoints=new Map()
     * @private
     */
    #recordFieldPoints = new Map()
    /**
     * What {@link #reportBindingError} has logged, since `createBindings()` runs twice for a new component.
     * @member {Set.<String>} #reportedErrors=new Set()
     * @private
     */
    #reportedErrors = new Set()
    /**
     * The paths that `setData()` has written into a stand-in, `null` for every other provider.
     * @member {Set<String>|null} #written=null
     * @private
     */
    #written = null

    /**
     * @param {Object} config
     */
    construct(config) {
        Neo.isUsingStateProviders = true;
        super.construct(config)
    }

    /**
     * @param {*} value
     * @returns {*}
     * @protected
     */
    adjustValue(value) {
        if (value instanceof Date) {
            return new Date(value.valueOf())
        }

        return value
    }

    /**
     * Triggered after the data config got changed.
     * This method initializes the internal #dataConfigs map, converting each
     * plain data property into a reactive Neo.core.Config instance.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetData(value, oldValue) {
        value && this.processDataObject(value)
    }

    /**
     * Triggered after the formulas config got changed.
     * Sets up a reactive effect for each formula, which reads through the hierarchical data proxy and writes
     * its result to the provider that owns the key, see {@link #formulas_}.
     * @summary Wires lazy reactive formula effects with untracked closest-owner writes.
     * @param {Object|null} value The new formulas configuration.
     * @param {Object|null} oldValue The old formulas configuration.
     * @protected
     */
    afterSetFormulas(value, oldValue) {
        let me = this;

        // Destroy old formula effects to prevent memory leaks and stale calculations.
        me.#formulaEffects.forEach(effect => effect.destroy());
        me.#formulaEffects.clear();

        if (value) {
            Object.entries(value).forEach(([formulaKey, formulaFn]) => {
                if (!Neo.isFunction(formulaFn)) {
                    me.reportBindingError({configKey: `formulas.${formulaKey}`, id: me.id, message: 'a formula has to be a function'});
                    return
                }

                // Create a new lazy Effect. During construction, onConstructed() runs it after initial data is set.
                let effect = new Effect({
                    fn: () => {
                        // Other providers above mean another owner for the result, whatever the formula reads
                        me.getRootProvider();

                        let
                            hierarchicalData = me.getHierarchyData(),
                            result           = formulaFn(hierarchicalData);

                        EffectManager.pauseTracking();

                        try {
                            // The closest provider declaring formulaKey owns the whole result: declaring it in
                            // child data shadows locally, omitting an ancestor-owned key projects upward.
                            // setData() finds an owner per leaf and can split an object across two providers.
                            me.findWriteOwner(formulaKey).setDataAtSameLevel(formulaKey, result)
                        } finally {
                            EffectManager.resumeTracking()
                        }
                    },
                    lazy: true
                });

                me.#formulaEffects.set(formulaKey, effect)
            });

            if (me.isConstructed) {
                me.#formulaEffects.forEach(effect => effect.run())
            }
        }
    }

    /**
     * Triggered when accessing the data config
     * @param {Object} value
     * @protected
     */
    beforeGetData(value) {
        return this.getHierarchyData()
    }

    /**
     * Triggered before the stores config gets changed.
     * @summary Builds a new store map as one step: the successors first, then the owned stores it replaces retire.
     * A map that throws destroys the successors it built and leaves the previous stores live and registered, so no
     * borrower resolves a destroyed store. Configs get predictable same-provider ids and sibling-key `sourceId`s.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @returns {Object|null}
     * @protected
     */
    beforeSetStores(value, oldValue) {
        let
            me         = this,
            owned      = me.#ownedStores,
            generation = me.#storesGeneration,
            reused     = new Set(Object.values(value || {}).filter(storeValue => Neo.typeOf(storeValue) === 'NeoInstance')),
            // Owned instances the new map no longer hosts; passed-in instances stay externally owned
            retiring   = Object.values(oldValue || {}).filter(store => owned.has(store) && !reused.has(store)),
            created    = [],
            released   = [],
            storeIds   = {},
            unregister = store => {Neo.manager.Instance.unregister(store); StoreManager.unregister(store)},
            // A rollback teardown that throws still frees its registrations, so the restore always runs
            retire     = store => {try {store.destroy()} catch {unregister(store)}};

        let pendingHolder = null,
            pendingId     = null;

        // A fresh generation gives implicit same-key successors fresh predictable ids
        oldValue && me.#storesGeneration++;

        try {
            if (value) {
                let instances = {};

                Object.entries(value).forEach(([key, storeValue]) => {
                    let storeId = me.getProviderStoreId(key, storeValue);

                    if (storeId) {
                        storeIds[key] = storeId
                    }
                });

                // An explicit id the new map reuses leaves its old store, which stays restorable until the map stands
                retiring.forEach(store => {
                    if (Object.values(storeIds).includes(store.id)) {
                        unregister(store);
                        released.push(store)
                    }
                });

                Object.entries(value).forEach(([key, storeValue]) => {
                    let providerCreates = Neo.typeOf(storeValue) !== 'NeoInstance';

                    // Whoever holds the id before the build tells a half-built store apart if the build throws
                    pendingId     = storeIds[key] || null;
                    pendingHolder = pendingId && Neo.get(pendingId);
                    storeValue    = me.normalizeProviderStoreConfig(key, storeValue, storeIds);

                    // support mapping string based listeners into the stateProvider instance
                    Object.entries(storeValue.listeners || {}).forEach(([listenerKey, listener]) => {
                        me.bindCallback(listener, listenerKey, me, storeValue.listeners)
                    });

                    let store = ClassSystemUtil.beforeSetInstance(storeValue, Store);

                    instances[key] = store;

                    // Only an instance this build made is the provider's to own, or to destroy on a rollback
                    providerCreates && Neo.typeOf(store) === 'NeoInstance' && created.push(store)
                });

                Object.assign(value, instances);
                created.forEach(store => owned.add(store))
            }
        } catch (error) {
            // A store that threw while its configs applied took its id, and nothing else reaches it
            let halfBuilt = pendingId && Neo.get(pendingId);

            created.forEach(retire);
            halfBuilt && halfBuilt !== pendingHolder && retire(halfBuilt);

            released.forEach(store => {Neo.manager.Instance.register(store); StoreManager.register(store)});
            me.#storesGeneration = generation;

            throw error
        }

        retiring.forEach(store => {
            owned.delete(store);
            store.destroy()
        });

        return value
    }

    /**
     * Removes descendant `#dataConfigs` under a prefix and notifies subscribers.
     * @summary Clears stale nested configs when a path transitions to a non-object, `{}`, or a replacement Record.
     * @param {String} path Parent path whose `${path}.*` descendants should be cleared
     * @protected
     */
    clearDescendantDataConfigs(path) {
        let me          = this,
            pathWithDot = `${path}.`,
            removed     = [];

        for (let key in me.#dataConfigs) {
            if (key.startsWith(pathWithDot)) {
                let config   = me.#dataConfigs[key],
                    oldValue = me.peekConfig(config);

                delete me.#dataConfigs[key];
                config.setRaw(undefined);
                removed.push([key, config, oldValue])
            }
        }

        if (removed.length > 0) {
            me.#dataKeyVersion.set(++me.#dataKeyCount);
            removed.forEach(([key, config, oldValue]) => {
                config.notify(undefined, oldValue);
                me.syncRecordSlots({hadConfig: false, newValue: undefined, oldValue, path: key})
            })
        }
    }

    /**
     * Resolves the id a provider-local store config will use after instantiation.
     * @summary Store config keys become predictable instance ids unless an explicit id or existing instance id
     * already owns the store identity.
     * @param {String} key
     * @param {Class|Object|Neo.core.Base} storeValue
     * @returns {String|null}
     * @protected
     */
    getProviderStoreId(key, storeValue) {
        let
            type       = Neo.typeOf(storeValue),
            generation = this.#storesGeneration,
            baseId     = generation > 0 ? `${this.id}__${key}__${generation}` : `${this.id}__${key}`;

        if (type === 'NeoInstance') {
            return storeValue.id
        }

        if (type === 'Object') {
            return storeValue.id || baseId
        }

        if (type === 'NeoClass') {
            return baseId
        }

        return null
    }

    /**
     * Normalizes a provider-local store declaration before the ClassSystem creates the instance.
     * @summary Converts class shorthand to config objects, assigns missing predictable ids, and resolves
     * sibling store-key `sourceId` values to their concrete instance ids.
     * @param {String} key
     * @param {Class|Object|Neo.core.Base} storeValue
     * @param {Object} storeIds
     * @returns {Class|Object|Neo.core.Base}
     * @protected
     */
    normalizeProviderStoreConfig(key, storeValue, storeIds) {
        let type = Neo.typeOf(storeValue);

        if (type === 'NeoInstance') {
            return storeValue
        }

        if (type === 'NeoClass') {
            storeValue = {module: storeValue};
            type       = 'Object'
        }

        if (type === 'Object') {
            let config = {...storeValue};

            if (!config.id) {
                config.id = storeIds[key]
            }

            if (Neo.isString(config.sourceId) && storeIds[config.sourceId]) {
                config.sourceId = storeIds[config.sourceId]
            }

            return config
        }

        return storeValue
    }

    /**
     * Creates a new binding for a component's config to a data property.
     * This now uses the Effect-based reactivity system.
     *
     * As long as the value is `undefined`, the component keeps its own. A binding which has written a value
     * writes `null` once it becomes `undefined`, so nothing stays on the screen that has left the state.
     *
     * A text names data and computes nothing. One like `'!ready'` finds none, so the log says what to write instead.
     * @param {String} componentId
     * @param {String} configKey The component config to bind (e.g., 'text').
     * @param {String|Function} formatter The path of the data, or the function that computes the value.
     * @returns {Neo.core.Effect}
     */
    createBinding(componentId, configKey, formatter) {
        let me       = this,
            hasValue = false;

        if (Neo.isString(formatter) && codeRE.test(formatter) && !me.getOwnerOfDataProperty(formatter, false)) {
            me.reportBindingError({
                configKey,
                id     : componentId,
                message: `the state has no "${formatter}". To compute a value, bind a function: data => …`
            })
        }

        return me.createBindingEffect({componentId, configKey, fn: component => {
            let
                hierarchicalData = me.getHierarchyData(),
                newValue         = Neo.isFunction(formatter) ? formatter.call(me, hierarchicalData) : hierarchicalData[formatter];

            // The formatter's reads are this effect's dependencies; the writes below are not.
            // A config's afterSet hooks read other configs of the component on the way to the
            // DOM, and tracking those would re-run the formatter on every unrelated write.
            EffectManager.pauseTracking();

            try {
                component._skipTwoWayPush = configKey;
                // A config ignores undefined, so what has left the state is cleared with null
                component[configKey] = hasValue && newValue === undefined ? null : newValue;
                hasValue ||= newValue !== undefined
            } finally {
                delete component._skipTwoWayPush;
                EffectManager.resumeTracking()
            }
        }})
    }

    /**
     * @summary Runs the effect of one binding until its component gets destroyed, or the config is bound again.
     * @param {Object}   data
     * @param {String}   data.componentId
     * @param {String}   data.configKey
     * @param {Function} data.fn Gets the component.
     * @returns {Neo.core.Effect}
     * @protected
     */
    createBindingEffect({componentId, configKey, fn}) {
        let me     = this,
            mapKey = `${componentId}-${configKey}`,
            cleanup, effect;

        me.destroyBindingEffect(componentId, configKey);

        effect = new Effect(() => {
            let component = Neo.get(componentId);

            component && !component.isDestroyed && fn(component)
        });

        me.#bindingEffects.set(mapKey, effect);

        // The effect observes the component's destruction to clean itself up and detach its observer.
        cleanup = me.observeConfig(componentId, 'isDestroying', value => {
            if (value) {
                cleanup?.();
                me.#bindingCleanups.delete(mapKey);
                effect.destroy();
                me.#bindingEffects.delete(mapKey)
            }
        });

        me.#bindingCleanups.set(mapKey, cleanup);

        // The effect is returned to be managed by the component.
        return effect
    }

    /**
     * Processes a component's `bind` configuration to create reactive bindings.
     * It differentiates between store bindings and data bindings, and sets up two-way binding if specified.
     * @param {Neo.component.Base} component The component instance whose bindings are to be created.
     */
    createBindings(component) {
        let me             = this,
            twoWayBindings = new Map();

        Object.entries(component.bind || {}).forEach(([configKey, value]) => {
            let key    = value,
                twoWay = false;

            // If the binding value is an object, it might contain `twoWay` or a specific `key`.
            if (Neo.isObject(value)) {
                twoWay = Boolean(value.twoWay);
                key    = value.key
            }

            if (twoWay) {
                // The component writes back into what `key` names: nothing for a function, and a store is no data
                if (!Neo.isString(key) || me.isStoreValue(key)) {
                    me.destroyBindingEffect(component.id, configKey);
                    me.reportBindingError({configKey, id: component.id, message: '`twoWay` needs the path of a data property as its `key`'});
                    return
                }

                twoWayBindings.set(configKey, key)
            }

            // Determine if it's a store binding or a data binding.
            if (me.isStoreValue(key)) {
                me.createStoreBinding({component, configKey, storeName: key.substring(7)}) // remove the "stores." prefix
            } else {
                // For data bindings, create an Effect to keep the component config in sync with the data.
                me.createBinding(component.id, configKey, key)
            }
        });

        // Mark the component with its admitted two-way bindings map, or clear it when none remain.
        if (twoWayBindings.size > 0) {
            component[twoWayBindingSymbol] = twoWayBindings
        } else {
            delete component[twoWayBindingSymbol]
        }
    }

    /**
     * @summary Copies the state of this provider and of those above it, for a component that leaves them.
     * @returns {Neo.state.Provider}
     * @protected
     */
    createStandIn() {
        let provider = this,
            standIn  = Neo.create(Provider);

        standIn.#written = new Set();

        while (provider) {
            Object.entries(provider.#dataConfigs).forEach(([path, config]) => {
                standIn.#dataConfigs[path] ??= new Config(config.get())
            });

            // Raw, since the stores stay with their provider
            standIn._stores = {...provider.stores, ...standIn.stores};
            provider        = provider.getParent()
        }

        return standIn
    }

    /**
     * @summary Gives a component config the store of that name, and the next one once there is another.
     *
     * There is another one after a provider replaced its `stores`, and below the providers of another parent.
     * Where no provider has a store of that name, the component keeps its own.
     * @param {Object}             data
     * @param {Neo.component.Base} data.component
     * @param {String}             data.configKey The component config to bind (e.g., 'store').
     * @param {String}             data.storeName
     * @protected
     */
    createStoreBinding({component, configKey, storeName}) {
        let me    = this,
            store = me.getStore(storeName);

        // At once, since a batch delays the effect, and a view needs its store to construct
        if (component[configKey] !== store) {
            component[configKey] = store
        }

        me.createBindingEffect({componentId: component.id, configKey, fn: component => {
            let newStore = me.hasStore(storeName) ? me.getStore(storeName) : store;

            if (newStore !== store) {
                store = newStore;
                EffectManager.pauseTracking();

                try {
                    component[configKey] = store
                } finally {
                    EffectManager.resumeTracking()
                }
            }
        }})
    }

    /**
     * Destroys the state provider and cleans up all associated effects, plus every store instance
     * the provider itself created from a `stores` descriptor (passed-in instances stay alive —
     * shared, not owned).
     */
    destroy() {
        let me = this;

        me.#recordFieldPoints.forEach(slots => slots.forEach(slot => slot.attach(null, true)));

        me.#formulaEffects.forEach(effect => effect.destroy());
        me.#formulaEffects.clear();

        me.#bindingCleanups.forEach(cleanup => cleanup());
        me.#bindingCleanups.clear();

        me.#bindingEffects.forEach(effect => effect.destroy());
        me.#bindingEffects.clear();
        me.#reportedErrors.clear();

        me.#ownedStores.forEach(store => store.destroy());
        me.#ownedStores.clear();

        me.#standIn?.destroy();

        super.destroy()
    }

    /**
     * @summary Destroys the active binding effect and its destruction observer for a component config, if any.
     * @param {String} componentId
     * @param {String} configKey
     * @protected
     */
    destroyBindingEffect(componentId, configKey) {
        let me        = this,
            mapKey    = `${componentId}-${configKey}`,
            oldEffect = me.#bindingEffects.get(mapKey);

        if (oldEffect) {
            me.#bindingCleanups.get(mapKey)?.();
            me.#bindingCleanups.delete(mapKey);
            oldEffect.destroy();
            me.#bindingEffects.delete(mapKey)
        }
    }

    /**
     * Finds the first ancestor prefix of `path` that holds a bound Record on this provider, without tracking.
     * @summary Resolves `{fieldPath, record, recordPath}` when a path crosses a Record stored in provider data.
     * @param {String} path The full data path (e.g., 'selected.address.city').
     * @returns {{fieldPath: String, record: Object, recordPath: String}|null}
     * @protected
     */
    findRecordWriteTarget(path) {
        let me = this;

        for (let i = path.indexOf('.'); i !== -1; i = path.indexOf('.', i + 1)) {
            let recordPath = path.substring(0, i),
                value      = me.peekConfig(me.#dataConfigs[recordPath]);

            if (Neo.isRecord(value)) {
                return {fieldPath: path.substring(i + 1), record: value, recordPath}
            }
        }

        return null
    }

    /**
     * Finds the provider that owns a write to `path`, walking up ancestor prefixes when the exact path is absent.
     * @summary Resolves the closest provider owning `path` or an ancestor prefix, falling back to this provider.
     * @param {String} path The full data path being written (e.g., 'filters.city').
     * @returns {Neo.state.Provider}
     * @protected
     */
    findWriteOwner(path) {
        let me           = this,
            ownerDetails = me.#findDataOwner(path, false);

        while (!ownerDetails && path.includes('.')) {
            path         = path.substring(0, path.lastIndexOf('.'));
            ownerDetails = me.#findDataOwner(path, false)
        }

        return ownerDetails?.owner ?? me
    }

    /**
     * Flushes record-field updates coalesced during an `internalSetData()` pass.
     * @summary Writes all queued fields for each Record in a single `record.set()` call with dependency tracking paused.
     * @param {Map<Object, Object>} recordWrites Map of Record instances to accumulated field-value pairs.
     * @protected
     */
    flushRecordWrites(recordWrites) {
        EffectManager.pauseTracking();

        try {
            for (const [record, fields] of recordWrites) {
                record.set(fields)
            }
        } finally {
            EffectManager.resumeTracking()
        }
    }

    /**
     * Convenience shortcut
     * @param {String} [ntype]
     * @returns {Neo.controller.Component|null}
     */
    getController(ntype) {
        return this.component.getController(ntype)
    }

    /**
     * Access the closest data property inside the parent chain.
     * @param {String} key
     * @returns {*} value
     */
    getData(key) {
        let ownerDetails = this.getOwnerOfDataProperty(key);

        if (ownerDetails) {
            let config = ownerDetails.owner.getDataConfig(ownerDetails.propertyName);

            return config ? config.get() : ownerDetails.owner.getRecordFieldValue(ownerDetails)
        }
    }

    /**
     * Retrieves the underlying core.Config instance for a given data property path.
     * @param {String} path The full path of the data property (e.g., 'user.firstname').
     * @returns {Neo.core.Config|null}
     */
    getDataConfig(path) {
        return this.#dataConfigs[path] || null
    }

    /**
     * Returns the merged, hierarchical data object as a reactive Proxy.
     * @returns {Proxy}
     */
    getHierarchyData() {
        return HierarchicalDataProxy.create(this)
    }

    /**
     * Finds the state.Provider instance that owns a specific data property.
     * @param {String}  path         The full path of the data property.
     * @param {Boolean} [track=true] False on write paths so lookups do not register `#dataKeyVersion` or parent dependencies.
     * @returns {{owner: Neo.state.Provider, propertyName: String}|null}
     */
    getOwnerOfDataProperty(path, track=true) {
        return this.#findDataOwner(path, track)
    }

    /**
     * Walks the parent chain for the provider owning a data path.
     * A miss at a level reads that provider's `#dataKeyVersion`: an active effect which read a path
     * that does not exist yet depends on the key set of every provider it looked in, so it re-runs
     * when the key gets created on any of them (see `#createDataConfig`).
     * @param {String}  path
     * @param {Boolean} track `false` on the write path: a write's owner lookup is not a read
     * @returns {{owner: Neo.state.Provider, propertyName: String}|null}
     * @private
     */
    #findDataOwner(path, track) {
        let me = this;

        if (me.#dataConfigs[path]) {
            return {owner: me, propertyName: path}
        }

        let recordMatch = me.findRecordWriteTarget(path);

        if (recordMatch && me.getRecordFieldKeys(recordMatch.record, recordMatch.fieldPath)) {
            return {owner: me, propertyName: path, ...recordMatch}
        }

        if (track) {
            me.#dataKeyVersion.get();

            let parent = me.getParent();

            return parent ? parent.#findDataOwner(path, true) : null
        }

        EffectManager.pauseTracking();

        try {
            let parent = me.getParent();

            return parent ? parent.#findDataOwner(path, false) : null
        } finally {
            EffectManager.resumeTracking()
        }
    }

    /**
     * The single creation point for a data property's Config. Bumping `#dataKeyVersion` re-runs
     * exactly the effects that read this provider's key set while the path was absent.
     * @param {String} path
     * @param {*}      value
     * @returns {Neo.core.Config}
     * @private
     */
    #createDataConfig(path, value) {
        let config = new Config(value);

        this.#dataConfigs[path] = config;
        this.#dataKeyVersion.set(++this.#dataKeyCount);

        return config
    }

    /**
     * Get the closest stateProvider inside the components parent tree
     * @returns {Neo.state.Provider|null}
     */
    getParent() {
        let me = this;

        // Access the internal value of the parent_ config directly.
        // This avoids recursive calls to the getter.
        if (me._parent) {
            return me._parent
        }

        // If no explicit parent is set, try to find it dynamically via the component.
        // Ensure this.component exists before trying to access its parent.
        if (me.component) {
            return me.component.parent?.getStateProvider() || me.#standIn
        }

        // No explicit parent and no component to derive it from.
        return null
    }

    /**
     * @summary Resolves the non-virtual declared Record field key(s) backing `fieldPath`, or `null`.
     * @param {Object|null} record    The `Record` instance.
     * @param {String}      fieldPath Field or nested path relative to `record`.
     * @returns {String[]|null}
     * @protected
     */
    getRecordFieldKeys(record, fieldPath) {
        if (!Neo.isRecord(record)) return null;

        let proto   = Object.getPrototypeOf(record),
            isField = key => typeof Object.getOwnPropertyDescriptor(proto, key)?.set === 'function';

        if (Object.hasOwn(proto, fieldPath)) return isField(fieldPath) ? [fieldPath] : null;

        let children = Object.keys(proto).filter(key => key.startsWith(`${fieldPath}.`) && isField(key));
        if (children.length > 0) return children;

        for (let i = fieldPath.lastIndexOf('.'); i !== -1; i = fieldPath.lastIndexOf('.', i - 1)) {
            if (isField(fieldPath.substring(0, i))) return [fieldPath.substring(0, i)]
        }

        return null
    }

    /**
     * @summary Reads a Record-backed path, subscribing lazily via `RecordFactory.readField()` inside an active Effect.
     * @param {Object} data
     * @param {String} data.fieldPath  Field or nested scope path relative to `record`.
     * @param {Object} data.record     The `Record` instance at `recordPath`.
     * @param {String} data.recordPath The provider data path holding `record`.
     * @returns {*}
     * @protected
     */
    getRecordFieldValue({fieldPath, record, recordPath}) {
        let me = this;

        if (!EffectManager.isTrackingPaused && EffectManager.getActiveEffect()) {
            let slots = me.#recordFieldPoints.get(recordPath),
                slot  = slots?.get(fieldPath);

            if (!slot) {
                let cleanups = [],
                    subs     = new Set();

                slot = {
                    isEqual: Neo.isEqual,
                    attach(target, drop=false) {
                        cleanups.forEach(fn => fn());
                        cleanups.length = 0;

                        if (drop) {
                            let current = me.#recordFieldPoints.get(recordPath);
                            current?.get(fieldPath) === slot && current.delete(fieldPath);
                            current?.size === 0 && me.#recordFieldPoints.delete(recordPath);
                            return
                        }

                        let fields = me.getRecordFieldKeys(target, fieldPath);
                        if (!fields) return;

                        EffectManager.push({addDependency(dep) {cleanups.push(dep.subscribe({fn: slot.notify, scope: slot}))}});
                        try {
                            fields.forEach(name => RecordFactory.readField(target, name))
                        } finally {
                            EffectManager.pop()
                        }
                    },
                    get() {
                        if (!EffectManager.isTrackingPaused && EffectManager.getActiveEffect()) {
                            if (me.#recordFieldPoints.get(recordPath)?.get(fieldPath) === slot) EffectManager.addDependency(slot);
                            else return me.getData(`${recordPath}.${fieldPath}`)
                        }
                        return me.readRecordValue(me.peekConfig(me.#dataConfigs[recordPath]), fieldPath)
                    },
                    notify() {
                        subs.size > 0 && Neo.batch(() => [...subs].forEach(sub => subs.has(sub) && sub.fn.call(sub.scope || null)))
                    },
                    subscribe({fn, scope}) {
                        let sub = {fn, scope};
                        subs.add(sub);
                        subs.size === 1 && slot.attach(me.peekConfig(me.#dataConfigs[recordPath]));
                        return () => {subs.delete(sub) && subs.size === 0 && slot.attach(null, true)}
                    }
                };

                slots || me.#recordFieldPoints.set(recordPath, slots = new Map());
                slots.set(fieldPath, slot)
            }

            EffectManager.addDependency(slot)
        }

        return me.readRecordValue(record, fieldPath)
    }

    /**
     * @summary The topmost provider above this one, or itself. An effect that asks for it runs again once
     * one of the providers in between gets another parent.
     * @returns {Neo.state.Provider}
     * @protected
     */
    getRootProvider() {
        return this.getParent()?.getRootProvider() || this
    }

    /**
     * Access the closest store inside the VM parent chain.
     * @param {String} key
     * @param {Neo.state.Provider} originStateProvider=this for internal usage only
     * @returns {Neo.data.Store|null}
     */
    getStore(key, originStateProvider=this) {
        let me       = this,
            {stores} = me,
            parentStateProvider;

        if (stores && Object.hasOwn(stores, key)) {
            return stores[key]
        }

        parentStateProvider = me.getParent();

        if (!parentStateProvider) {
            console.error(`store '${key}' not found inside this stateProvider or parents.`, originStateProvider.id);
            return null
        }

        return parentStateProvider.getStore(key, originStateProvider)
    }

    /**
     * Checks if any data property in the hierarchy starts with the given path.
     * This is used by the HierarchicalDataProxy to determine if it should return a nested proxy.
     * @param {String} path The path to check (e.g., 'user').
     * @returns {Boolean}
     */
    hasNestedDataStartingWith(path) {
        let me          = this,
            pathWithDot = `${path}.`;

        me.#dataKeyVersion.get();

        if (Object.keys(me.#dataConfigs).some(key => key.startsWith(pathWithDot))) {
            return true
        }

        let nested = me.readRecordScopeObject(path);
        if (nested && Object.values(nested).some(value => value !== undefined)) return true;

        return me.getParent()?.hasNestedDataStartingWith(path) || false
    }

    /**
     * Returns the top-level data keys for a given path across the parent chain: the keys a read
     * through the hierarchical data proxy resolves, so an enumeration (`Object.keys`, spread,
     * `JSON.stringify`) sees the same object a named read sees. A key declared on several levels
     * appears once; its value still resolves to the closest provider (see `getOwnerOfDataProperty`).
     * @param {String} path The path to get keys for (e.g., 'user.address').
     * @returns {String[]}
     */
    getTopLevelDataKeys(path) {
        let keys = new Set();

        this.#collectTopLevelDataKeys(path ? `${path}.` : '', keys);

        return Array.from(keys)
    }

    /**
     * Adds this provider's top-level keys below a path prefix, then its parent's. An enumeration
     * depends on the key set of every provider it reads, so it re-runs when any of them gains a key
     * (see `#createDataConfig`).
     * @param {String}      pathPrefix `''` for the root, otherwise the path with a trailing dot
     * @param {Set<String>} keys
     * @private
     */
    #collectTopLevelDataKeys(pathPrefix, keys) {
        let me = this;

        me.#dataKeyVersion.get();

        for (const fullPath in me.#dataConfigs) {
            if (fullPath.startsWith(pathPrefix)) {
                let topLevelKey = fullPath.substring(pathPrefix.length).split('.')[0];

                if (topLevelKey) {
                    keys.add(topLevelKey)
                }
            }
        }

        let nested = pathPrefix && me.readRecordScopeObject(pathPrefix.slice(0, -1));
        nested && Object.entries(nested).forEach(([key, value]) => value !== undefined && keys.add(key));

        me.getParent()?.#collectTopLevelDataKeys(pathPrefix, keys)
    }

    /**
     * Checks whether a store with the given key exists on this stateProvider or any ancestor.
     * @param {String} key
     * @returns {Boolean}
     */
    hasStore(key) {
        let me       = this,
            {stores} = me;

        if (stores && Object.hasOwn(stores, key)) {
            return true
        }

        return me.getParent()?.hasStore(key) || false
    }

    /**
     * @summary Applies local or hierarchical data updates, routes record-field writes through `record.set()`, and notifies reactive parent paths.
     * It handles multiple scenarios:
     * 1.  **Object-based updates:** If `key` is an object, it recursively calls itself for each key-value pair.
     * 2.  **Data Records:** If `value` is a `Neo.data.Record`, it is treated as an atomic value and set directly.
     *     When a dotted path crosses a bound Record (e.g., `'selected.name'` or `'selected.address.city'`),
     *     the field writes are coalesced per Record and flushed in a single `record.set({...})` call.
     * 3.  **Bubbling Reactivity:** For a given key (e.g., 'user.name'), it sets the leaf value and then "bubbles up"
     *     the change, creating new parent objects (e.g., 'user') to ensure that effects depending on any part
     *     of the path are triggered.
     *
     * All updates are batched by the public `setData` methods to ensure effects run only once.
     * Use `setData()` or `setDataAtSameLevel()` instead of calling this method directly.
     * @param {Object|String}            key                   The property to set, or an object of key-value pairs.
     * @param {*}                        value                 The new value.
     * @param {Neo.state.Provider}       [originStateProvider] Enables hierarchical owner lookup; absent updates stay local.
     * @param {Map<Object, Object>|null} [recordWrites=null]   Collects coalesced Record field writes for the current batch.
     * @protected
     */
    internalSetData(key, value, originStateProvider, recordWrites=null) {
        let me = this;

        if (Neo.isObject(key)) {
            Object.entries(key).forEach(([dataKey, dataValue]) => {
                me.internalSetData(dataKey, dataValue, originStateProvider, recordWrites)
            });
            return
        }

        let targetProvider;

        if (key.includes('.')) {
            targetProvider = originStateProvider ? originStateProvider.findWriteOwner(key) : me;

            let recordTarget = targetProvider.findRecordWriteTarget(key);

            if (recordTarget && recordTarget.fieldPath in recordTarget.record) {
                let {fieldPath, record} = recordTarget;

                if (recordWrites) {
                    let fields = recordWrites.get(record);

                    if (!fields) {
                        fields = {};
                        recordWrites.set(record, fields)
                    }

                    fields[fieldPath] = value
                } else {
                    me.flushRecordWrites(new Map([[record, {[fieldPath]: value}]]))
                }

                return
            }
        }

        // Now 'key' is a string path not targeting a declared field on a bound Record.
        // Non-empty plain objects drill down to preserve partial-merge semantics; empty `{}` falls
        // through to initialize/reset the path and clear stale descendants. Records stay atomic.
        if (Neo.typeOf(value) === 'Object') {
            let entries = Object.entries(value);

            if (entries.length > 0) {
                entries.forEach(([nestedKey, nestedValue]) => {
                    me.internalSetData(`${key}.${nestedKey}`, nestedValue, originStateProvider, recordWrites)
                });
                return // We've delegated the setting to deeper paths.
            }
        }

        targetProvider ??= originStateProvider ? originStateProvider.findWriteOwner(key) : me;

        me.#setConfigValue(targetProvider, key, value, null);
        originStateProvider && targetProvider.#written?.add(key);

        // This is the "reactivity bubbling" logic. When a leaf property like 'user.name' changes,
        // we must also trigger effects that depend on the parent object 'user'. We do this by
        // creating a new object reference for each parent in the path. The spread syntax
        // `{ ...oldParentValue, [leafKey]: latestValue }` is key, as it creates a new
        // object, which the reactivity system detects as a change.
        let path        = key,
            latestValue = value;

        while (path.includes('.')) {
            let leafKey = path.split('.').pop();
            path = path.substring(0, path.lastIndexOf('.'));

            let parentConfig = targetProvider.getDataConfig(path);

            if (parentConfig) {
                let oldParentValue = targetProvider.peekConfig(parentConfig);

                if (oldParentValue instanceof Object && Neo.typeOf(oldParentValue) !== 'Object') {
                    break // A Record, Array, Date, or class instance is an atomic value, not a plain-object namespace
                }

                let newParentValue = Neo.typeOf(oldParentValue) === 'Object'
                    ? {...oldParentValue, [leafKey]: latestValue}
                    : {[leafKey]: latestValue};

                parentConfig.set(newParentValue);
                latestValue = newParentValue
            } else {
                // If the parent config doesn't exist, we need to create it to support bubbling.
                // This is crucial for creating new nested data structures at runtime.
                let newParentValue = {[leafKey]: latestValue};
                me.#setConfigValue(targetProvider, path, newParentValue);
                latestValue = newParentValue
            }
        }
    }

    /**
     * Internal convenience method to check if a binding value is supposed to match a store
     * @param {String} value
     * @returns {Boolean}
     */
    isStoreValue(value) {
        return Neo.isString(value) && value.startsWith('stores.')
    }

    /**
     * Gets called after all constructors & configs are applied.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        // After the provider is fully constructed and initial data is set,
        // run the formula effects for the first time to compute their initial values.
        this.#formulaEffects.forEach(effect => effect.run())
    }

    /**
     * @param {String} key
     * @param {*} value
     * @param {*} oldValue
     */
    onDataPropertyChange(key, value, oldValue) {
        // Can be overridden by subclasses
    }

    /**
     * @summary Bridges the time in which the component of this provider has no parent, not even the body.
     *
     * A dock workspace with a pane in another window outlives its page, and the reloaded page takes it in again.
     * In between, a stand-in holds the last state of the providers above: bindings and formulas keep their values,
     * and no key of the page gets created here, where it would hide the same key of the next page.
     * What `setData()` writes into the stand-in goes to the next providers.
     * @param {Neo.component.Base|null} oldParent
     */
    onParentChange(oldParent) {
        let me          = this,
            {component} = me,
            standIn     = me.#standIn,
            data        = {};

        // An instance that was passed in belongs to no component, and finds no provider through one
        if (!component) {
            return
        }

        EffectManager.pauseTracking();

        try {
            if (!component.parentComponent && !component.parentId) {
                me.#standIn ??= oldParent?.getStateProvider()?.createStandIn() || null
            } else if (standIn) {
                standIn.#written.forEach(path => {
                    let config = standIn.getDataConfig(path);

                    if (config) {
                        data[path] = config.get()
                    }
                });

                me.#standIn = null;
                standIn.destroy();
                me.setData(data)
            }
        } finally {
            EffectManager.resumeTracking()
        }
    }

    /**
     * @summary Reads a `Config` value with dependency tracking paused.
     * @param {Neo.core.Config|null} config The config to inspect without tracking.
     * @returns {*}
     * @protected
     */
    peekConfig(config) {
        if (!config) return undefined;

        EffectManager.pauseTracking();
        try {
            return config.get()
        } finally {
            EffectManager.resumeTracking()
        }
    }

    /**
     * Recursively processes a data object, creating or updating Neo.core.Config instances
     * for each property and storing them in the #dataConfigs map.
     * @param {Object} obj The data object to process.
     * @param {String} [path=''] The current path prefix for nested objects.
     * @protected
     */
    processDataObject(obj, path = '') {
        let me = this;

        Object.entries(obj).forEach(([key, value]) => {
            let fullPath  = path ? `${path}.${key}` : key,
                config    = me.#dataConfigs[fullPath],
                hasConfig = Boolean(config),
                changed   = false,
                oldValue;

            value = me.adjustValue(value);

            if (hasConfig) {
                oldValue = me.peekConfig(config);
                changed  = config.set(value)
            } else {
                me.#createDataConfig(fullPath, value)
            }

            if (Neo.typeOf(value) === 'Object' && Object.keys(value).length > 0) {
                me.processDataObject(value, fullPath)
            } else if (hasConfig && value !== undefined) {
                me.clearDescendantDataConfigs(fullPath)
            }

            changed && me.syncRecordSlots({newValue: value, oldValue, path: fullPath})
        })
    }

    /**
     * @summary Returns the backing data object for a local Record or nested Record scope at `path`, tracking its `Config`.
     * @param {String} path The provider data path (e.g., `'selected'` or `'selected.address'`).
     * @returns {Object|null}
     * @protected
     */
    readRecordScopeObject(path) {
        let me     = this,
            config = me.#dataConfigs[path],
            value  = me.peekConfig(config),
            match  = Neo.isRecord(value) ? null : me.findRecordWriteTarget(path),
            scope  = match ? Neo.ns(match.fieldPath, false, match.record[dataSymbol]) : (Neo.isRecord(value) ? value[dataSymbol] : null);

        (match || Neo.isRecord(value)) && (match ? me.#dataConfigs[match.recordPath] : config).get();

        return Neo.typeOf(scope) === 'Object' ? scope : null
    }

    /**
     * @summary Reads a Record's non-virtual field value, cloning nested plain-object scopes for snapshot safety.
     * @param {Object|null} record    The `Record` instance.
     * @param {String}      fieldPath The field or nested path relative to `record`.
     * @returns {*}
     * @protected
     */
    readRecordValue(record, fieldPath) {
        let fields = this.getRecordFieldKeys(record, fieldPath);
        if (!fields) return undefined;
        if (fields.length === 1 && fields[0] === fieldPath) return record[fieldPath];

        let value = Neo.ns(fieldPath, false, record[dataSymbol]);
        return Neo.typeOf(value) === 'Object' ? Neo.clone(value, true) : value
    }

    /**
     * @summary Logs what is wrong with one binding or formula, once. The others keep working.
     * @param {Object} data
     * @param {String} data.configKey The bound config, or `formulas.` and the name of the formula
     * @param {String} data.id        The component, or this provider for a formula
     * @param {String} data.message
     * @protected
     */
    reportBindingError({configKey, id, message}) {
        let me   = this,
            text = `${id}.${configKey}: ${message}`;

        if (!me.#reportedErrors.has(text)) {
            me.#reportedErrors.add(text);
            console.error(text)
        }
    }

    /**
     * Helper function to set a config value and trigger reactivity.
     * This method creates a new Config instance if one doesn't exist for the given path,
     * or updates an existing one. It also triggers binding effects and calls onDataPropertyChange.
     * @param {Neo.state.Provider} provider The StateProvider instance owning the config.
     * @param {String}             path     The full path of the data property (e.g., 'user.firstname').
     * @param {*}                  newValue The new value to set.
     * @param {*}                 [oldVal]  The old value (optional, used for initial setup).
     * @private
     */
    #setConfigValue(provider, path, newValue, oldVal) {
        newValue = provider.adjustValue(newValue);

        let currentConfig = provider.getDataConfig(path),
            hadConfig     = Boolean(currentConfig),
            hasChange     = true,
            oldValue      = oldVal;

        if (currentConfig) {
            oldValue = provider.peekConfig(currentConfig);

            if (newValue === undefined) {
                hasChange = oldValue !== undefined;

                if (hasChange) {
                    currentConfig.setRaw(undefined);
                    currentConfig.notify(undefined, oldValue)
                }
            } else {
                hasChange = currentConfig.set(newValue)
            }
        } else {
            currentConfig = provider.#createDataConfig(path, newValue)
        }

        if (hasChange) {
            (Neo.typeOf(newValue) !== 'Object' || Object.keys(newValue).length === 0) && provider.clearDescendantDataConfigs(path);
            provider.syncRecordSlots({hadConfig, newValue, oldValue, path});
            provider.onDataPropertyChange(path, newValue, oldValue)
        }
    }

    /**
     * The method will assign all values to the closest stateProvider where it finds an existing key.
     * In case no match is found inside the parent chain, a new data property will get generated.
     *
     * All updates within a single call are batched to ensure that reactive effects (bindings and formulas)
     * are run only once.
     *
     * @param {Object|String} key
     * @param {*}             value
     */
    setData(key, value) {
        let me           = this,
            recordWrites = new Map();

        EffectManager.pause();
        try {
            me.internalSetData(key, value, me, recordWrites);
            recordWrites.size > 0 && me.flushRecordWrites(recordWrites)
        } finally {
            EffectManager.resume()
        }
    }

    /**
     * Use this method instead of setData() in case you want to enforce
     * setting all keys on this instance instead of looking for matches inside parent stateProviders.
     *
     * All updates within a single call are batched to ensure that reactive effects (bindings and formulas)
     * are run only once.
     *
     * @param {Object|String} key
     * @param {*}             value
     */
    setDataAtSameLevel(key, value) {
        let me           = this,
            recordWrites = new Map();

        EffectManager.pause();
        try {
            me.internalSetData(key, value, undefined, recordWrites);
            recordWrites.size > 0 && me.flushRecordWrites(recordWrites)
        } finally {
            EffectManager.resume()
        }
    }

    /**
     * @summary Rebinds or releases lazy Record field points when `path` changes value or is cleared.
     * @param {Object}  data
     * @param {Boolean} [data.hadConfig=true] True when `#dataConfigs[path]` already existed before this write.
     * @param {*}       data.newValue         The new value stored at `path`.
     * @param {*}       data.oldValue         The previous value stored at `path`.
     * @param {String}  data.path             The provider data path that changed.
     * @protected
     */
    syncRecordSlots({hadConfig=true, newValue, oldValue, path}) {
        let me    = this,
            slots = me.#recordFieldPoints.get(path);

        if (hadConfig && Neo.isRecord(newValue) && (!Neo.isRecord(oldValue) || oldValue.constructor !== newValue.constructor)) {
            me.#dataKeyVersion.set(++me.#dataKeyCount)
        }

        if (!slots) return;

        let isRecord = Neo.isRecord(newValue),
            drop     = !me.#dataConfigs[path] || (!isRecord && Neo.isObject(newValue));

        for (const [fieldPath, slot] of [...slots]) {
            slot.attach(isRecord && !drop ? newValue : null, drop);
            (drop || !Neo.isEqual(me.readRecordValue(oldValue, fieldPath), me.readRecordValue(newValue, fieldPath))) && slot.notify()
        }
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        let
            me     = this,
            stores = {};

        if (me.stores) {
            Object.entries(me.stores).forEach(([key, value]) => {
                stores[key] = value.toJSON()
            })
        }

        return {
            ...super.toJSON(),
            component: me.component?.id,
            data     : me.data,
            parent   : me.parent?.id,
            stores,
            windowId : me.windowId
        }
    }
}

export default Neo.setupClass(Provider);
