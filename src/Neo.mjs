import DefaultConfig  from './DefaultConfig.mjs';
import {isDescriptor} from './core/ConfigSymbols.mjs';

const
    camelRegex   = /-./g,
    configSymbol = Symbol.for('configSymbol'),
    /**
     * Keys that steer a property write onto the prototype chain instead of the object.
     *
     * `__proto__` is the setter; `constructor` and `prototype` are the two-hop route to the same
     * place. A `JSON.parse`d payload carries `__proto__` as an OWN enumerable key, so any traversal
     * that enumerates untrusted input has to refuse them explicitly — the object model will not.
     * @type {Set<String>}
     */
    protoChainKeys = new Set(['__proto__', 'constructor', 'prototype']),
    getSetCache    = Symbol('getSetCache'),
    /**
     * `className#key` pairs whose write after destroy() was already reported, see reportLateSet()
     * @type {Set<String>}
     */
    lateSetReports = new Set(),
    cloneMap       = {
        Array(obj, deep, ignoreNeoInstances, seen) {
            if (!deep) {
                return obj.slice()
            }

            if (seen instanceof WeakMap) {
                if (seen.has(obj)) {
                    return seen.get(obj)
                }
            } else {
                seen = new WeakMap()
            }

            const
                len = obj.length,
                out = new Array(len);

            seen.set(obj, out);

            try {
                for (let i = 0; i < len; i++) {
                    if (i in obj) {
                        out[i] = Neo.clone(obj[i], true, ignoreNeoInstances, seen)
                    }
                }
            } finally {
                seen.delete(obj)
            }

            return out
        },
        Date(obj) {
            return new Date(obj.valueOf())
        },
        Map(obj) {
            return new Map(obj) // shallow copy
        },
        NeoInstance(obj, deep, ignoreNeoInstances) {
            return deep || ignoreNeoInstances ? obj : Neo.cloneNeoInstance(obj)
        },
        Set(obj) {
            return new Set(obj)
        },
        Object(obj, deep, ignoreNeoInstances, seen) {
            if (!deep) {
                const out = {};

                // Use Reflect.ownKeys() to include symbol properties (e.g., for config descriptors)
                for (const key of Reflect.ownKeys(obj)) {
                    if (key === '__proto__') {
                        Object.defineProperty(out, key, {value: obj[key], enumerable: true, configurable: true, writable: true})
                    } else {
                        out[key] = obj[key]
                    }
                }

                return out
            }

            if (seen instanceof WeakMap) {
                if (seen.has(obj)) {
                    return seen.get(obj)
                }
            } else {
                seen = new WeakMap()
            }

            const out = {};

            seen.set(obj, out);

            try {
                // Use Reflect.ownKeys() to include symbol properties (e.g., for config descriptors)
                for (const key of Reflect.ownKeys(obj)) {
                    const value = Neo.clone(obj[key], true, ignoreNeoInstances, seen);

                    if (key === '__proto__') {
                        Object.defineProperty(out, key, {value, enumerable: true, configurable: true, writable: true})
                    } else {
                        out[key] = value
                    }
                }
            } finally {
                seen.delete(obj)
            }

            return out
        }
    },
    typeDetector = {
        function(item) {
            if (item.prototype?.constructor?.isClass) {
                return 'NeoClass'
            }
        },
        object(item) {
            if (item.constructor?.isClass && item instanceof Neo.core.Base) {
                return 'NeoInstance'
            }
        }
    };

/**
 * The base module to enhance classes, create instances and the Neo namespace.
 *
 * `Neo` deliberately exists as both an ES module export and the shared `globalThis.Neo`
 * registry. The dual role is the class-system boundary that lets bundled production code,
 * dynamically loaded ESM modules, workers, and unit-test entry points meet at one namespace.
 * `setupClass()` is the gatekeeper for that registry: the first loaded class wins, later loads
 * resolve to the existing namespace entry, and `unitTestMode` turns accidental duplicate loads
 * into explicit failures. Do not split this registry or decompose `setupClass()` without first
 * proving cold-start neutrality with `ai/scripts/benchmark/setupClass-cold-start.mjs`; it runs
 * once per class during application boot, so helper extraction must account for wall time,
 * allocation pressure, descriptor churn, and mixed-runtime namespace behavior.
 *
 * **Note:** The `Neo` namespace is explicitly augmented by core modules like `src/core/Util.mjs`
 * and `src/core/Compare.mjs`. Global utility methods (e.g. `Neo.isArray`, `Neo.isEqual`) are defined
 * there and mapped here. To ensure these methods are available, make sure to import the core package:
 * `import * as core from '../src/core/_export.mjs';` or the specific modules.
 *
 * @module Neo
 * @singleton
 * @borrows Neo.core.Util.bindMethods       as bindMethods
 * @borrows Neo.core.Util.createStyleObject as createStyleObject
 * @borrows Neo.core.Util.createStyles      as createStyles
 * @borrows Neo.core.Util.decamel           as decamel
 * @borrows Neo.core.Util.isArray           as isArray
 * @borrows Neo.core.Util.isBoolean         as isBoolean
 * @borrows Neo.core.Util.isDefined         as isDefined
 * @borrows Neo.core.Compare.isEqual        as isEqual
 * @borrows Neo.core.Util.isNumber          as isNumber
 * @borrows Neo.core.Util.isRecord          as isRecord
 * @borrows Neo.core.Util.isString          as isString
 * @borrows Neo.core.Util.snakeToCamel      as snakeToCamel
 * @borrows Neo.core.Util.toArray           as toArray
 * @borrows Neo.util.Logger.error           as error
 * @borrows Neo.util.Logger.info            as info
 * @borrows Neo.util.Logger.log             as log
 * @borrows Neo.util.Logger.logError        as logError
 * @borrows Neo.util.Logger.warn            as warn
 * @tutorial 01_Concept
 */
let Neo = globalThis.Neo || {};

Neo = globalThis.Neo = Object.assign({
    /**
     * A map containing ntypes as key and Neo classes or singletons as values
     * @memberOf! module:Neo
     * @protected
     * @type Object
     */
    ntypeMap: {},
    /**
     * Needed for Neo.create. False for the main thread, true for the App, Data & VDom worker
     * @memberOf! module:Neo
     * @protected
     * @type Boolean
     */
    insideWorker: typeof DedicatedWorkerGlobalScope !== 'undefined' || typeof WorkerGlobalScope !== 'undefined',

    /**
     * A symbol to identify if a promise was rejected because the instance got destroyed.
     * @memberOf! module:Neo
     * @type {Symbol}
     */
    isDestroyed: Symbol.for('Neo.isDestroyed'),

    /**
     * Maps methods from one namespace to another one
     * @example
     * // aliases
     * Neo.applyFromNs(Neo, Util, {
     *     createStyleObject: 'createStyleObject',
     *     createStyles     : 'createStyles',
     *     capitalize       : 'capitalize'
     * }, true);
     *
     * // e.g. Neo.core.Util.isObject => Neo.isObject
     * @memberOf module:Neo
     * @param {Neo|Neo.core.Base} target    The target class or singleton Instance or Neo
     * @param {Neo.core.Base}     namespace The class containing the methods
     * @param {Object}            config
     * @param {Boolean}           [bind]    set this to true in case you want to bind methods to the "from" namespace
     * @returns {Object} target
     */
    applyFromNs(target, namespace, config, bind) {
        let fnName;

        if (target && Neo.typeOf(config) === 'Object') {
            for (const key in config) {
                fnName = namespace[config[key]];
                target[key] = bind ? fnName.bind(namespace) : fnName
            }
        }

        return target
    },

    /**
     * Maps a class to the global Neo or App namespace.
     * Can get called for classes and singleton instances
     * @memberOf module:Neo
     * @param {Neo.core.Base} cls
     */
    applyToGlobalNs(cls) {
        let proto     = typeof cls === 'function' ? cls.prototype : cls,
            className = proto.isClass ? proto.config.className : proto.className,
            nsArray   = className.split('.'),
            key       = nsArray.pop(),
            ns        = Neo.ns(nsArray, true);

        ns[key] = cls
    },

    /**
     * Copies all keys of defaults into target, in case they don't already exist
     * @memberOf module:Neo
     * @param {Object} target   The target object
     * @param {Object} defaults The object containing the keys you want to copy
     * @returns {Object} target
     */
    assignDefaults(target, defaults) {
        if (target && Neo.typeOf(defaults) === 'Object') {
            for (const key in defaults) {
                if (!Object.hasOwn(target, key)) {
                    target[key] = defaults[key]
                }
            }
        }

        return target
    },

    /**
     * Assigns a new value to a given nested objects path.
     * It will create the path structure or parts of it, in case it does not exist.
     * @example
     * Neo.assignToNs('annotations.selected', false, record)
     *
     * @memberOf module:Neo
     * @param {String[]|String} path             The path string containing dots or an Array of the string parts
     * @param {*}               value            The new value to assign to the leaf node
     * @param {Object}          scope=globalThis Set a different starting point as globalThis
     * @param {Boolean}         force=true       false will only assign default values (assign if old value === undefined)
     */
    assignToNs(path, value, scope=globalThis, force=true) {
        path = Array.isArray(path) ? path : path.split('.');

        let key;

        if (path.length > 1) {
            key   = path.pop();
            scope = Neo.ns(path, true, scope)
        } else {
            key = path
        }

        if (force || scope[key] === undefined) {
            scope[key] = value
        }
    },

    /**
     * Converts kebab-case strings into camel-case
     * @memberOf module:Neo
     * @param {String} value The target object
     * @returns {String}
     */
    camel(value) {
        if (!value.includes('-')) {
            return value
        }

        return value.replace(camelRegex, match => match[1].toUpperCase())
    },

    /**
     * Makes the first character of a string uppercase
     * @memberOf module:Neo
     * @param {String} value
     * @returns {Boolean|String} Returns false for non-string inputs
     */
    capitalize(value) {
        return value[0].toUpperCase() + value.slice(1)
    },

    /**
     * @summary Clones arrays, plain objects, `Date`, `Map`, `Set`, and (on shallow calls only) `Neo.core.Base` instances.
     *
     * A `Neo.core.Base` instance is cloned via {@link module:Neo.cloneNeoInstance} only when `deep` is `false` and
     * `ignoreNeoInstances` is `false`; a deep clone never clones the Neo instances it meets. Deep walks track only
     * active ancestor `Array` and `Object` references in a `WeakMap`: cyclic back-references resolve to their
     * in-progress ancestor copy, while non-cyclic shared references still produce independent copies.
     * @memberOf module:Neo
     * @param {Object|Array|*} obj
     * @param {Boolean}        [deep=false]               True deep-clones nested arrays/objects while keeping Neo instances
     * @param {Boolean}        [ignoreNeoInstances=false] True returns a top-level Neo instance as-is on a shallow clone
     * @param {WeakMap}        [seen]                     Used internally for ancestor references already being copied
     * @returns {Object|Array|*} the cloned input
     */
    clone(obj, deep=false, ignoreNeoInstances=false, seen) {
        const fn = cloneMap[Neo.typeOf(obj)];

        if (!fn) {
            return obj
        }

        return fn(obj, deep, ignoreNeoInstances, seen)
    },

    /**
     * Creates a new instance of the same class from the configs the given one was created with (`originalConfig`),
     * without its id. Values set after construction do not carry over, and Neo instances inside those configs are
     * shared, not cloned.
     * @memberOf module:Neo
     * @param {Neo.core.Base} instance
     * @param {Object} [config={}] Configs that replace the original ones, such as a new parent
     * @returns {Neo.core.Base} the cloned instance
     */
    cloneNeoInstance(instance, config={}) {
        let original = {...instance.originalConfig};

        delete original._id;
        delete original.id;

        return Neo.create(instance.className, {...original, ...config})
    },

    /**
     * Use Neo.create() instead of "new" to create instances of all Neo classes
     * @example
     * import Button from '../button/Base.mjs';
     *
     * Neo.create(Button, {
     *     iconCls: 'fa fa-home',
     *     text   : 'Home'
     * });
     * @example
     * import Button from '../button/Base.mjs';
     *
     * Neo.create({
     *     module : Button,
     *     iconCls: 'fa fa-home',
     *     text   : 'Home'
     * });
     * @example
     * Neo.create('Neo.button.Base', {
     *     iconCls: 'fa fa-home',
     *     text   : 'Home'
     * });
     * @example
     * Neo.create({
     *     className: 'Neo.button.Base',
     *     iconCls  : 'fa fa-home',
     *     text     : 'Home'
     * });
     * @memberOf module:Neo
     * @param {String|Object|Neo.core.Base} className
     * @param {Object}                      [config]
     * @returns {Neo.core.Base|null} The new class instance
     */
    create(className, config) {
        let type = Neo.typeOf(className),
            cls, instance;

        if (type === 'NeoClass') {
            cls = className
        } else {
            if (type === 'Object') {
                config = className;

                if (!config.className && !config.module) {
                    // using console.error instead of throw to show the config object
                    console.error('Class created with object configuration missing className or module property', config);
                    return null
                }

                className = config.className || config.module.prototype.className
            }

            if (!exists(className)) {
                throw new Error('Class ' + className + ' does not exist')
            }

            cls = Neo.ns(className)
        }

        instance = new cls();

        instance.assertFieldsShadowNoConfig();
        instance.construct(config);
        instance.onConstructed();
        instance.onAfterConstructed();
        instance.init();

        return instance
    },

    /**
     * Defines a reactive configuration property on a target object (prototype or instance).
     * This method creates getters and setters that fully participate in Neo.mjs's reactive config system,
     * including lifecycle hooks.
     *
     * @param {Neo.core.Base}  target        - The instance or prototype on which to define the config.
     * @param {String}         key           - The name of the config property (without the '_' suffix).
     * @param {*}             [initialValue] - The initial value for the config.
     */
    createConfig(target, key, initialValue) {
        if (Neo.hasPropertySetter(target, key)) {
            throw(
`Invalid config in ${target.className}: '${key}_'. The config '${key}' is already defined as reactive by a parent class.
To override the default value, use '${key}' (without the underscore) in your static config.
If you intended to create custom logic, use the 'beforeGet${Neo.capitalize(key)}()', 'beforeSet${Neo.capitalize(key)}()',and 'afterSet${Neo.capitalize(key)}()' hooks instead of redefining the config.`
            )
        }

        const
            _key      = '_' + key,
            uKey      = key[0].toUpperCase() + key.slice(1),
            beforeGet = 'beforeGet' + uKey,
            beforeSet = 'beforeSet' + uKey,
            afterSet  = 'afterSet'  + uKey;

        Neo[getSetCache] ??= {};

        if (!Neo[getSetCache][key]) {
            // Public Descriptor
            Neo[getSetCache][key] = {
                get() {
                    let me     = this,
                        config = me.getConfig(key);

                    // A destroyed instance creates no controller: a config it never initialized reads as undefined
                    if (!config) return;

                    let hasNewKey = Object.hasOwn(me[configSymbol], key),
                        newKey    = me[configSymbol][key],
                        value     = hasNewKey ? newKey : me[_key];

                    if (value instanceof Date) {
                        value = new Date(value.valueOf())
                    }
                    // new, explicit opt-in path
                    else if (config.cloneOnGet) {
                        const {cloneOnGet} = config;

                        if (cloneOnGet === 'deep') {
                            value = Neo.clone(value, true, true)
                        } else if (cloneOnGet === 'shallow') {
                            const type = Neo.typeOf(value);

                            if (type === 'Array') {
                                value = value.slice()
                            } else if (type === 'Object') {
                                value = {...value}
                            }
                        }
                    }
                    // legacy behavior
                    else if (Array.isArray(value)) {
                        value = value.slice()
                    }

                    if (hasNewKey) {
                        me[key] = value;  // We do want to trigger the setter => beforeSet, afterSet
                        value = me[_key]; // Return the value parsed by the setter
                        delete me[configSymbol][key]
                    }

                    if (typeof me[beforeGet] === 'function') {
                        value = me[beforeGet](value)
                    }

                    return value
                },
                set(value) {
                    if (value === undefined) return;

                    // A destroyed instance refuses config writes: a late write runs no hook
                    if (this.isDestroyed) {
                        reportLateSet(this, key);
                        return
                    }

                    const config = this.getConfig(key);
                    if (!config) return;

                    let me              = this,
                        oldValue        = config.get(), // Get the old value from the Config instance
                        {EffectManager} = Neo.core,
                        isNewBatch      = !EffectManager?.isPaused();

                    // If a config change is not triggered via `core.Base#set()`, honor changes inside hooks.
                    isNewBatch && EffectManager?.pause();

                    try {
                        // 1. Prevent infinite loops:
                        // Immediately remove the pending value from the configSymbol to prevent a getter from
                        // recursively re-triggering this setter.
                        delete me[configSymbol][key];

                        switch (config.clone) {
                            case 'deep':
                                value = Neo.clone(value, true, true);
                                break;
                            case 'shallow':
                                value = Neo.clone(value, false, true);
                                break;
                        }

                        // 2. Create a temporary state for beforeSet hooks:
                        // Set the new value directly on the private backing property. This allows any beforeSet
                        // hook to access the new value of this and other configs within the same `set()` call.
                        me[_key] = value;

                        if (typeof me[beforeSet] === 'function') {
                            try {
                                value = me[beforeSet](value, oldValue)
                            } catch (error) {
                                // A hook that rejects by throwing undoes the temporary state before the error leaves
                                me[_key] = oldValue;
                                throw error
                            }

                            // If they don't return a value, that means no change
                            if (value === undefined) {
                                // Restore the original value if the update is canceled.
                                me[_key] = oldValue;
                                return
                            }
                        }

                        // 3. Restore state for change detection:
                        // Revert the private backing property to its original value. This is crucial for the
                        // `config.set()` method to correctly detect if the value has actually changed.
                        me[_key] = oldValue;

                        // 4. Finalize the change:
                        // The config.set() method performs the final check and, if the value changed,
                        // triggers afterSet hooks and notifies subscribers.
                        if (config.set(value)) {
                            me[afterSet]?.(value, oldValue);
                            me.afterSetConfig?.(key, value, oldValue)
                        }
                    } finally {
                        // End the batch only if this setter started it.
                        isNewBatch && EffectManager?.resume()
                    }
                }
            };

            // Private Descriptor
            Neo[getSetCache][_key] = {
                get() {
                    return this.getConfig(key)?.get()
                },
                set(value) {
                    this.isDestroyed || this.getConfig(key)?.setRaw(value)
                }
            }
        }

        Object.defineProperty(target, key,  Neo[getSetCache][key]);
        Object.defineProperty(target, _key, Neo[getSetCache][_key]);

        if (initialValue !== undefined) {
            target[key] = initialValue
        }
    },

    /**
     *
     */
    emptyFn() {},

    /**
     * Ensures a class is assigned to the Neo namespace only once, preventing duplicates.
     * This is a lightweight version of `Neo.setupClass` for simple classes
     * that do not extend `Neo.core.Base`.
     * It follows a "first one wins" strategy.
     *
     * @param {Function|Object} module    - The class constructor or singleton object to register.
     * @param {String}          classPath - The fully qualified name (e.g., 'Neo.core.Config').
     * @param {Function}       [onFirst]  - An optional callback that runs only the first time the class is registered.
     * @returns {Function|Object} The class or singleton from the Neo namespace (either the existing one or the newly set one).
     */
    gatekeep(module, classPath, onFirst) {
        const existingClass = Neo.ns(classPath, false);

        if (existingClass) {
            return existingClass
        }

        const
            nsArray   = classPath.split('.'),
            className = nsArray.pop(),
            parentNs  = Neo.ns(nsArray, true);

        parentNs[className] = module;

        onFirst?.(module);

        return parentNs[className]
    },

    /**
     * Checks if there is a set method for a given property key inside the prototype chain
     * @memberOf module:Neo
     * @param {Neo.core.Base} proto The top level prototype of a class
     * @param {String}        key   The property key to test
     * @returns {Boolean}
     */
    hasPropertySetter(proto, key) {
        let descriptor;

        while (proto.__proto__) {
            descriptor = Object.getOwnPropertyDescriptor(proto, key);

            if (typeof descriptor === 'object' && typeof descriptor.set === 'function') {
                return true
            }

            proto = proto.__proto__
        }

        return false
    },

    /**
     * Deep-merges a source object into a target object.
     *
     * **`__proto__`, `constructor` and `prototype` are skipped.** All three are silently dropped
     * from `source`: they never appear as own properties of the returned target, and they never
     * modify what the target inherits. The skip is unconditional — it does not depend on the
     * value's type, on nesting depth, or on whether the key arrived as an own or inherited one —
     * because a `JSON.parse`d payload carries `__proto__` as an OWN enumerable key and this method
     * is part of the public default export, so its own boundary is the security boundary.
     *
     * A caller that legitimately needs to transport one of those three names must assign it
     * directly rather than merge it; there is no opt-out, deliberately.
     *
     * Branch decisions use `Object.hasOwn(target, key)`, so an INHERITED property on the target is
     * not mistaken for an existing branch to recurse into.
     *
     * @memberOf module:Neo
     * @param {Object} target
     * @param {Object} source
     * @param {Object} defaults
     * @returns {Object} target
     */
    merge(target, source, defaults) {
        if (defaults) {
            return Neo.merge(Neo.merge(target, defaults), source)
        }

        if (!target) {
            return source
        }

        for (const key in source) {
            // `for…in` enumerates inherited keys, and `JSON.parse` produces `__proto__` as an OWN
            // enumerable one — so a parsed payload can steer this loop onto the prototype chain.
            // Skipping the three chain keys is what keeps the write below on the caller's object.
            //
            // The guard lives HERE, in the primitive, because `Neo.merge` is part of the public
            // default export: no census of repository callers can bound who calls it. It is not
            // hypothetical even inside this repository — `ai/mcp/client/config.mjs` passes a
            // `JSON.parse`d file chosen by an `mcp-cli --config` flag straight in, and
            // `src/worker/Base.mjs` merges worker-message payloads into `Neo.config`.
            if (protoChainKeys.has(key)) {
                continue
            }

            const value = source[key];

            if (Neo.typeOf(value) === 'Object') {
                // `Object.hasOwn`, not truthiness: an inherited property would otherwise read as an
                // existing branch and this would recurse into shared state instead of a fresh node.
                target[key] = Neo.merge(Object.hasOwn(target, key) ? target[key] : {}, value)
            } else {
                target[key] = value
            }
        }

        return target
    },

    /**
     * @param {Object} a
     * @param {Object} b
     * @returns {Object}
     */
    mergeDeepArrays(a, b) {
        if (!a) return b;
        if (!b) return a;

        // If both are arrays, we need a smart merge strategy, not index-based merging
        if (Array.isArray(a) && Array.isArray(b)) {
            // Create a map of existing items for faster lookup if they have id/name
            const
                existingMap = new Map(),
                mergedArray = Neo.clone(a, true, true); // Deep clone existing items

            // Helper to generate a key for lookup
            const getItemKey = (item) => {
                if (item && typeof item === 'object') {
                    return item.id ?? item.name ?? null
                }
                return null
            };

            mergedArray.forEach((item, index) => {
                const key = getItemKey(item);
                if (key !== null) existingMap.set(key, index)
            });

            b.forEach(newItem => {
                const
                    itemKey       = getItemKey(newItem),
                    existingIndex = itemKey !== null ? existingMap.get(itemKey) : -1;

                if (existingIndex !== undefined && existingIndex > -1) {
                    // Match found by ID/Name - Deep merge
                    mergedArray[existingIndex] = Neo.mergeDeepArrays(mergedArray[existingIndex], newItem)
                } else {
                    // Check for deep equality for items without ID/Name or primitives
                    const exactMatchIndex = mergedArray.findIndex(existingItem => Neo.isEqual(existingItem, newItem));

                    if (exactMatchIndex === -1) {
                        mergedArray.push(Neo.clone(newItem, true, true))
                    }
                    // If exact match exists, we do nothing (it's a duplicate)
                }
            });

            return mergedArray
        }

        let out = Neo.clone(a, true);

        Object.entries(b).forEach(([key, value]) => {
            if (out[key]) {
                if (Array.isArray(out[key]) && Array.isArray(value)) {
                    out[key] = Neo.mergeDeepArrays(out[key], value) // Recursively call for nested arrays
                } else if (Neo.isObject(out[key]) && Neo.isObject(value)) {
                    out[key] = Neo.mergeDeepArrays(out[key], value)
                } else {
                    out[key] = value
                }
            } else {
                out[key] = value
            }
        });

        return out
    },

    /**
     * Merges a new value into an existing config value based on a specified strategy.
     * This method is used during instance creation to apply merge strategies defined in config descriptors.
     * @param {any} defaultValue - The default value of the config (from static config).
     * @param {any} instanceValue - The value provided during instance creation.
     * @param {string|Function} strategy - The merge strategy: 'shallow', 'deep', 'replace', or a custom function.
     * @returns {any} The merged value.
     */
    mergeConfig(defaultValue, instanceValue, strategy) {
        const
            defaultValueType  = Neo.typeOf(defaultValue),
            instanceValueType = Neo.typeOf(instanceValue);

        if (strategy === 'shallow') {
            if (defaultValueType === 'Object' && instanceValueType === 'Object') {
                return {...defaultValue, ...instanceValue}
            }
        } else if (strategy === 'deep') {
            if (defaultValueType === 'Object' && instanceValueType === 'Object') {
                return Neo.merge(Neo.clone(defaultValue, true), instanceValue)
            }
        } else if (strategy === 'deepArrays') {
            if (defaultValueType === 'Object' && instanceValueType === 'Object') {
                return Neo.mergeDeepArrays(defaultValue, instanceValue)
            } else if (defaultValueType === 'Array' && instanceValueType === 'Array') {
                return Neo.mergeDeepArrays(defaultValue, instanceValue)
            }
        } else if (typeof strategy === 'function') {
            return strategy(defaultValue, instanceValue)
        }

        // Default to 'replace' or if strategy is not recognized
        return instanceValue
    },

    /**
     * Maps a className string into a given or global namespace.
     *
     * With `create`, the path never leaves `scope`. A name which its parent only inherits, such as `constructor`, `map`
     * or `__proto__`, becomes a new level, unless the class of the parent declares a setter for it.
     * @example
     * Neo.ns('Neo.button.Base', true);
     * // =>
     * // globalThis.Neo             = globalThis.Neo             || {};
     * // globalThis.Neo.button      = globalThis.Neo.button      || {};
     * // globalThis.Neo.button.Base = globalThis.Neo.button.Base || {};
     * // return globalThis.Neo.button.Base;
     *
     * @memberOf module:Neo
     * @param {String[]|String} names        The class name string containing dots or an Array of the string parts
     * @param {Boolean}         create=false Set create to true to create empty objects for non-existing parts
     * @param {Object}          [scope]      Set a different starting point as globalThis
     * @returns {Object} reference to the toplevel namespace
     */
    ns(names, create=false, scope) {
        names = Array.isArray(names) ? names : names.split('.');

        return names.reduce((prev, current) => {
            if (create) {
                return ensureLevel(prev, current)
            }

            if (prev) {
                return prev[current]
            }
        }, scope || globalThis)
    },

    /**
     * Extended version of Neo.ns() which supports mapping into arrays.
     * With `create`, the path never leaves `scope` either, array levels included.
     * @memberOf module:Neo
     * @param {Array|String} names        The class name string containing dots or an Array of the string parts
     * @param {Boolean}      create=false Set create to true to create empty objects for non-existing parts
     * @param {Object}       [scope]      Set a different starting point as globalThis
     * @returns {Object} reference to the toplevel namespace
     */
    nsWithArrays(names, create=false, scope) {
        names = Array.isArray(names) ? names : names.split('.');

        return names.reduce((prev, current) => {
            if (prev) {
                if (current.endsWith(']')) {
                    return createArrayNs(create, current, prev)
                }

                return create ? ensureLevel(prev, current) : prev[current]
            }
        }, scope || globalThis)
    },

    /**
     * Creates instances of Neo classes using their ntype instead of the class name
     * @example
     * Neo.ntype('button', {
     *     iconCls: 'fa fa-home',
     *     text   : 'Home'
     * });
     * @example
     * Neo.ntype({
     *     ntype  : 'button',
     *     iconCls: 'fa fa-home',
     *     text   : 'Home'
     * });
     * @memberOf module:Neo
     * @param {String|Object} ntype
     * @param {Object}        [config]
     * @returns {Neo.core.Base}
     * @see {@link module:Neo.create create}
     */
    ntype(ntype, config) {
        if (typeof ntype === 'object') {
            config = ntype;

            if (!config.ntype) {
                throw new Error('Class defined with object configuration missing ntype property. ' + config.ntype)
            }

            ntype = config.ntype
        }

        let className = Neo.ntypeMap[ntype];

        if (!className) {
            throw new Error('ntype ' + ntype + ' does not exist')
        }

        return Neo.create(className, config)
    },

    /**
     * This is the final and most critical step in the Neo.mjs class creation process.
     * It is called at the end of every class module definition.
     *
     * `setupClass` performs several key operations:
     * 1.  **Mixed-Environment Gatekeeper:** It first checks if the class's namespace already exists.
     *     If it does, it immediately returns the existing class. This is the crucial "first comes wins"
     *     strategy that enables Neo.mjs to safely combine environments. For example, a bundled
     *     `dist/production` app can dynamically load an unbundled module from `dist/esm` at runtime.
     *     If that module imports a class already present in the main bundle, this check ensures the
     *     original, bundled class is used, preventing conflicts and maintaining application integrity.
     * 2.  **Configuration Merging:** It traverses the prototype chain to merge `static config`
     *     objects from parent classes into the current class, creating a unified `config`.
     * 3.  **Applying Overwrites:** It calls the static `applyOverwrites()` method on the class,
     *     allowing the global `Neo.overwrites` object to modify the class's default prototype
     *     configs. This is a key mechanism for external theming and configuration.
     * 4.  **Reactive Getter/Setter Generation:** For any config ending with an underscore (e.g., `myConfig_`),
     *     it automatically generates the corresponding public getter and setter. This enables optional
     *     lifecycle hooks that are called automatically if implemented on the class:
     *     - `beforeGetMyConfig(value)`
     *     - `beforeSetMyConfig(newValue, oldValue)`
     *     - `afterSetMyConfig(newValue, oldValue)`
     * 5.  **Prototype-based Configs:** Non-reactive configs (without an underscore) are set
     *     directly on the prototype for memory efficiency.
     * 6.  **Mixin Application:** It processes the `mixins` config to blend in functionality from
     *     other classes.
     * 7.  **Namespace Registration:** It registers the class in the global `Neo` namespace.
     * 8.  **Singleton Instantiation:** If the class is configured as a singleton, it creates the
     *     single instance.
     *
     * @memberOf module:Neo
     * @template T
     * @param {T} cls The class constructor to process.
     * @returns {T} The processed and finalized class constructor or singleton instance.
     */
    setupClass(cls) {
        let baseConfig            = null,
            baseConfigDescriptors = null,
            ntypeChain            = [],
            {ntypeMap}            = Neo,
            proto                 = cls.prototype || cls,
            ns                    = Neo.ns(proto.constructor.config.className, false),
            protos                = [],
            cfg, config, configDescriptors, ctor, hierarchyInfo, ntype;

        /*
         * If the namespace already exists, directly return it.
         * This can happen when using different versions of Neo.mjs
         * => Especially singletons (IdGenerator) must stay unique.
         *
         * This can also happen when using different environments of neo.mjs in parallel.
         * Example: code.LivePreview running inside a dist/production app.
         */
        if (ns) {
            // Exempt (return the already-registered value) ONLY when BOTH the incoming class and the
            // existing registration are singletons — the documented "whichever registers first wins"
            // arbitration (e.g. config.mjs + config.template.mjs, both 'Neo.ai.Config'). A non-singleton
            // registers its class, a singleton its instance; a singleton colliding with a non-singleton on
            // one namespace (in EITHER direction) is two distinct classes sharing a name — a genuine
            // test-isolation leak — and must still fail loud.
            if (Neo.config.unitTestMode) {
                const existingClass       = ns.classConfigApplied ? ns : ns.constructor,
                      incomingIsSingleton = proto.constructor.config.singleton === true,
                      existingIsSingleton = existingClass?.config?.singleton === true;

                if (!(incomingIsSingleton && existingIsSingleton)) {
                    throw new Error('Namespace collision in unitTestMode for ' + proto.constructor.config.className)
                }
            }

            return ns
        }

        // Traverse the prototype chain to collect inherited configs and descriptors
        while (proto.__proto__) {
            ctor = proto.constructor;

            // If a class in the prototype chain has already had its config applied,
            // we can use its pre-processed config and descriptors as a base.
            if (Object.hasOwn(ctor, 'classConfigApplied')) {
                baseConfig            = Neo.clone(ctor.config, true);
                baseConfigDescriptors = Neo.clone(ctor.configDescriptors, true);
                ntypeChain            = [...ctor.ntypeChain];
                break
            }

            protos.unshift(proto);
            proto = proto.__proto__
        }

        // Initialize accumulated config and descriptors
        config            = baseConfig            || {};
        configDescriptors = baseConfigDescriptors || {};

        // Process each class in the prototype chain (from top to bottom)
        protos.forEach(element => {
            let currentConfigDescriptors = {},
                mixins;

            ctor = element.constructor;
            cfg  = ctor.config ? Neo.clone(ctor.config, true) : {};

            if (Neo.overwrites) {
                ctor.applyOverwrites?.(cfg)
            }

            // Process each config property defined in the current class's static config
            Object.entries(cfg).forEach(([key, value]) => {
                const
                    isReactive = key.slice(-1) === '_',
                    baseKey    = isReactive ? key.slice(0, -1) : key;

                // 1. Handle descriptors: If the value is a descriptor object, store it.
                //    The 'value' property of the descriptor is then used as the actual config value.
                if (Neo.isObject(value) && value[isDescriptor] === true) {
                    currentConfigDescriptors[baseKey] = Neo.clone(value, true); // Deep clone to prevent mutation

                    // Without a value, a descriptor adds rules to an inherited config, which keeps its default
                    if (!isReactive && !Object.hasOwn(value, 'value') && Object.hasOwn(config, key)) {
                        delete cfg[key];
                        return
                    }

                    value = value.value; // Use the descriptor's value as the config value

                    if (!isReactive) {
                        cfg[key] = value
                    }
                }

                // 2. Handle reactive vs. non-reactive configs: Generate getters/setters for reactive configs.
                if (isReactive) {
                    delete cfg[key];      // Remove original key with underscore
                    cfg[baseKey] = value; // Use the potentially modified value
                    Neo.createConfig(element, baseKey)
                }
                // This part handles non-reactive configs (including those that were descriptors)
                // If no property setter exists, define it directly on the prototype.
                else if (!Neo.hasPropertySetter(element, key)) {
                    Object.defineProperty(element, key, {enumerable: true, value, writable: true})
                }
            });

            // Merge configDescriptors: Apply "last-defined wins" strategy.
            // If a descriptor for a key already exists (from a parent class), we merge the new one on top.
            if (Object.keys(currentConfigDescriptors).length > 0) {
                for (const key in currentConfigDescriptors) {
                    if (!Object.hasOwn(configDescriptors, key)) {
                        configDescriptors[key] = currentConfigDescriptors[key];
                    } else {
                        Object.assign(configDescriptors[key], currentConfigDescriptors[key]);
                    }
                }
            }

            // Process ntype and ntypeChain
            if (Object.hasOwn(cfg, 'ntype')) {
                ntype = cfg.ntype;

                ntypeChain.unshift(ntype);

                // Running the docs app inside a workspace can pull in the same classes from different roots,
                // so we want to check for different class names as well
                if (Object.hasOwn(ntypeMap, ntype) && cfg.className !== ntypeMap[ntype]) {
                    throw new Error(`ntype conflict for '${ntype}' inside the classes:\n${ntypeMap[ntype]}\n${cfg.className}`)
                }

                ntypeMap[ntype] = cfg.className
            }

            // Process mixins
            mixins = Object.hasOwn(config, 'mixins') && config.mixins || [];

            if (ctor.observable) {
                mixins.push('Neo.core.Observable')
            }

            if (Object.hasOwn(cfg, 'mixins') && Array.isArray(cfg.mixins) && cfg.mixins.length > 0) {
                mixins.push(...cfg.mixins)
            }

            if (mixins.length > 0) {
                applyMixins(ctor, mixins, cfg, configDescriptors);

                if (Neo.ns('Neo.core.Observable', false, ctor.prototype.mixins)) {
                    ctor.observable = true
                }
            }

            delete cfg.mixins;
            delete config.mixins;

            // Hierarchical merging of static config values based on descriptors.
            // This ensures that values are merged (e.g., shallow/deep) instead of simply overwritten.
            Object.entries(cfg).forEach(([key, value]) => {
                const descriptor = configDescriptors[key];

                if (descriptor?.merge) {
                    config[key] = Neo.mergeConfig(config[key], value, descriptor.merge)
                } else {
                    config[key] = value
                }
            });

            // Assign final processed config and descriptors to the class constructor
            Object.assign(ctor, {
                classConfigApplied: true,
                config            : Neo.clone(config,            true), // Deep clone final config for immutability
                configDescriptors : Neo.clone(configDescriptors, true), // Deep clone final descriptors for immutability
                isClass           : true,
                ntypeChain
            });

            // Apply to global namespace if not a singleton
            !config.singleton && this.applyToGlobalNs(cls)
        });

        proto = cls.prototype || cls;

        // Add is<Ntype> flags to the prototype
        ntypeChain.forEach(ntype => {
            proto[`is${Neo.capitalize(Neo.camel(ntype))}`] = true
        });

        // If it's a singleton, create and apply the instance to the global namespace
        if (proto.singleton) {
            cls = Neo.create(cls);
            Neo.applyToGlobalNs(cls)
        }

        // Add class hierarchy information to the manager or a temporary map
        hierarchyInfo = {
            className      : proto.className,
            module         : cls,
            ntype          : Object.hasOwn(proto, 'ntype') ? proto.ntype : null,
            parentClassName: proto.__proto__?.className || null
        };

        if (Neo.manager?.ClassHierarchy) {
            Neo.manager.ClassHierarchy.add(hierarchyInfo)
        } else {
            Neo.classHierarchyMap ??= {};
            Neo.classHierarchyMap[proto.className] = hierarchyInfo
        }

        return cls
    },

    /**
     * @param {*} item
     * @returns {String|null}
     */
    typeOf(item) {
        // Return null for null or undefined
        if (item == null) return null;

        const type = typeDetector[typeof item]?.(item);

        if (type) return type;

        if (Object.getPrototypeOf(item) === Object.prototype && Object.hasOwn(item, 'constructor')) {
            return Object.prototype.constructor.name
        }

        return item.constructor?.name
    }
}, Neo);

/**
 * List of class properties which are not supposed to get mixed into other classes
 * @type {string[]}
 * @private
 */
const ignoreMixin = [
    '_name',
    'classConfigApplied',
    'className',
    'constructor',
    'id',
    'isClass',
    'mixin',
    'ntype',
    'observable',
    'toJSON'
],

    charsRegex         = /\d+/g,
    extractArraysRegex = /^(\w+)\s*((?:\[\s*\d+\s*\]\s*)*)$/;

/**
 * @param {Neo.core.Base} cls
 * @param {Array}         mixins
 * @param {Object}        classConfig
 * @param {Object}        configDescriptors The descriptors of the class, which take those of its mixins
 * @private
 */
function applyMixins(cls, mixins, classConfig, configDescriptors) {
    if (!Array.isArray(mixins)) {
        mixins = [mixins];
    }

    let i            = 0,
        len          = mixins.length,
        mixinClasses = {},
        mixin, mixinCls, mixinProto;

    for (;i < len;i++) {
        mixin = mixins[i];

        if (mixin.isClass) {
            mixinProto = mixin.prototype;
            mixinCls   = Neo.ns(mixinProto.className)
        } else {
            if (!exists(mixin)) {
                throw new Error('Attempting to mixin an undefined class: ' + mixin + ', ' + cls.prototype.className)
            }

            mixinCls   = Neo.ns(mixin);
            mixinProto = mixinCls.prototype
        }

        mixinProto.className.split('.').reduce(mixReduce(mixinCls), mixinClasses);

        Object.entries(Object.getOwnPropertyDescriptors(mixinProto)).forEach(mixinProperty(cls.prototype, mixinProto, classConfig, configDescriptors))
    }

    cls.prototype.mixins = mixinClasses
}

/**
 * @summary Resolves or creates `[index]` array segments; preserves falsy leaf values (`0`, `false`, `''`) and returns `undefined` on missing paths.
 * @param {Boolean} create
 * @param {Object}  current
 * @param {Object}  prev
 * @returns {*}
 */
function createArrayNs(create, current, prev) {
    let arrDetails = parseArrayFromString(current),
        i          = 1,
        len        = arrDetails.length,
        arrRoot    = create ? ensureLevel(prev, arrDetails[0], true) : prev[arrDetails[0]],
        arrItem;

    if (!arrRoot) return;

    for (; i < len; i++) {
        if (arrRoot == null) return;

        arrItem = parseInt(arrDetails[i]);

        if (create) {
            arrRoot[arrItem] = arrRoot[arrItem] || {}
        }

        arrRoot = arrRoot[arrItem]
    }

    return arrRoot
}

/**
 * @summary Returns the level `key` of `parent`, and creates it when it is missing.
 *
 * A path can come from data, such as the name of a form field. So a level is what `parent` owns, or what its class
 * declares with a setter, like a config or the field of a record. Every other inherited name is missing: following
 * it would end in a built-in object which all code shares.
 * @param {Object}  parent
 * @param {String}  key
 * @param {Boolean} isArray=false True creates an array instead of an object
 * @returns {*}
 * @private
 */
function ensureLevel(parent, key, isArray=false) {
    let isOwn = Object.hasOwn(parent, key);

    if (key === '__proto__' && !isOwn) {
        // An assignment would run the setter of `__proto__`
        Object.defineProperty(parent, key, {configurable: true, enumerable: true, value: isArray ? [] : {}, writable: true})
    } else if (!parent[key] || !isOwn && !Neo.hasPropertySetter(parent, key)) {
        parent[key] = isArray ? [] : {}
    }

    return parent[key]
}

/**
 * Checks if the class name exists inside the Neo or app namespace
 * @param {String} className
 * @returns {Boolean}
 * @private
 */
function exists(className) {
    try {
        return !!className.split('.').reduce((prev, current) => {
            return prev[current]
        }, globalThis)
    } catch(e) {
        return false
    }
}

/**
 * @summary Copies one property of a mixin. A config takes its value and its descriptor along, so that the class clones,
 * compares and merges it the way the mixin declares.
 * @param {Neo.core.Base} proto
 * @param {Neo.core.Base} mixinProto
 * @param {Object}        classConfig
 * @param {Object}        configDescriptors
 * @returns {Function}
 * @private
 */
function mixinProperty(proto, mixinProto, classConfig, configDescriptors) {
    return function([key, descriptor]) {
        if (ignoreMixin.includes(key)) return;

        // Mixins must not override existing class properties with a setter
        if (Neo.hasPropertySetter(proto, key)) return;

        // Reactive neo configs, or public class fields defined via get() AND set()
        if (descriptor.get && descriptor.set) {
            Neo.createConfig(proto, key);

            const {config: mixinConfig, configDescriptors: mixinDescriptors} = mixinProto.constructor;

            if (Object.hasOwn(mixinConfig, key)) {
                classConfig[key] = mixinConfig[key]
            }

            if (Object.hasOwn(mixinDescriptors, key)) {
                configDescriptors[key] = Neo.clone(mixinDescriptors[key], true)
            }

            return
        }

        if (proto[key]?._from) {
            if (mixinProto.className === proto[key]._from) {
                console.warn('Mixin set multiple times or already defined on a Base Class', proto.className, mixinProto.className, key);
                return
            }

            throw new Error(
                `${proto.className}: Multiple mixins defining same property (${mixinProto.className}, ${proto[key]._from}) => ${key}`
            )
        }

        proto[key] = mixinProto[key];

        Object.getOwnPropertyDescriptor(proto, key)._from = mixinProto.className;

        if (typeof proto[key] === 'function') {
            proto[key]._name = key
        }
    }
}

/**
 * @param mixinCls
 * @returns {Function}
 * @private
 */
function mixReduce(mixinCls) {
    return (prev, current, idx, arr) => {
        return prev[current] = idx !== arr.length -1 ? prev[current] || {} : mixinCls
    }
}

/**
 * @param {String} str
 * @returns {Function}
 * @private
 */
function parseArrayFromString(str) {
    return (extractArraysRegex.exec(str) || [null]).slice(1).reduce(
        (fun, args) => [fun].concat(args.match(charsRegex))
    )
}

/**
 * @summary Reports a config write the generated setter refused on a destroyed instance.
 *
 * Development reports each class and key once, so the writer stays visible; production stays silent.
 * @param {Neo.core.Base} instance
 * @param {String}        key
 * @private
 */
function reportLateSet(instance, key) {
    const entry = `${instance.className}#${key}`;

    if (Neo.config.environment === 'development' && !lateSetReports.has(entry)) {
        lateSetReports.add(entry);
        console.warn(`${instance.className}: '${key}' was set after destroy(). The write is ignored.`)
    }
}

Neo.hasExplicitRouterBasePath = Boolean(Neo.config && Object.hasOwn(Neo.config, 'routerBasePath'));

Neo.config ??= {};

Neo.assignDefaults(Neo.config, DefaultConfig);

if (typeof globalThis.addEventListener === 'function') {
    // Browsers and Workers
    // Teardown outcomes nobody has to handle: a destroyed instance, and a reply lost to a closed port.
    globalThis.addEventListener('unhandledrejection', e => {
        if (e.reason === Neo.isDestroyed || e.reason?.name === 'PortDisconnectedError') {
            e.preventDefault()
        }
    })
} else if (typeof process !== 'undefined' && typeof process.emit === 'function') {
    // Node.js
    // We need to intercept the emit, since test runners like Playwright
    // will listen to unhandledRejection and fail the test
    const originalEmit = process.emit;

    process.emit = function(name, data, ...args) {
        if (name === 'unhandledRejection' && (data === Neo.isDestroyed || data?.name === 'PortDisconnectedError')) {
            return true
        }

        return originalEmit.apply(this, arguments)
    }
}

export default Neo;
