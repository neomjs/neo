import EffectManager from './EffectManager.mjs';
import {ownerConfig} from './ConfigSymbols.mjs';

/**
 * @summary Reads a live instance back into the data that builds it, the way back from `Neo.create()`.
 *
 * {@link Neo.core.Base#toConfig} is the entry point. A default is often written as a config while the instance holds
 * what became of it: a layout, a store, the children of a container. {@link #matches} compares the two without creating
 * anything, so the result names only what somebody chose.
 * @class Neo.core.Blueprint
 */
class Blueprint {
    /**
     * @summary The configs of an instance that say something else than its defaults.
     *
     * A default can also name a plain field, such as the `flex` of the items in a container. An instance without it says so.
     * @param {Neo.core.Base} instance
     * @param {Object}        [config]  What the owner's default says about this instance
     * @param {Object}        [options] Read options (e.g. `{storeRowCounts}` to omit store rows before reading them)
     * @returns {Array<[String, *]>} Pairs of a key and its value
     */
    static getChanges(instance, config, options) {
        let baseline = instance.getBlueprintBaseline(config, options),
            fields   = Object.keys(baseline).filter(key => key !== 'module' && !(key in instance.constructor.config));

        return [...new Set([...instance.getBlueprintKeys(options), ...fields])]
            .map(key => [key, instance.getBlueprintValue(key)])
            .filter(([key, value]) => value !== undefined && !Blueprint.matches(value, baseline[key], options))
    }

    /**
     * @summary True for a value that says nothing: `null`, `undefined`, an empty array or an empty object.
     * @param {*} value
     * @returns {Boolean}
     */
    static isBlank(value) {
        return value == null || (Neo.isArray(value) || Neo.isObject(value)) && Object.keys(value).length === 0
    }

    /**
     * @summary Compares what an instance holds with a default, which may be the config it was created from.
     * @param {*}      value
     * @param {*}      baseline
     * @param {Object} [options] Read options forwarded to nested {@link Neo.core.Base#matchesConfig} calls
     * @returns {Boolean}
     */
    static matches(value, baseline, options) {
        if (Neo.isEqual(value, baseline) || Blueprint.isBlank(value) && Blueprint.isBlank(baseline)) {
            return true
        }

        if (Neo.typeOf(value) === 'NeoInstance') {
            // A class makes itself a selection model or a store if nobody asks for one. That says nothing until it changes.
            return value.matchesConfig(baseline ?? (value[ownerConfig]?.isRequested === false ? {} : null), options)
        }

        return Neo.isArray(value) && Neo.isArray(baseline) && value.length === baseline.length &&
            value.every((item, index) => Blueprint.matches(item, baseline[index], options))
    }

    /**
     * @summary Compares an instance with the class, the class name or the config object it may have been created from.
     *
     * The class comes first, named by the config, by the owner that created the instance or by the slot that holds it.
     * Instances refer to each other in circles and a config does not, so the comparison ends where the config ends.
     * @param {Neo.core.Base}                    instance
     * @param {Neo.core.Base|Object|String|null} config
     * @param {Object}                           [options] Read options forwarded to {@link #getChanges}
     * @returns {Boolean} `false` as well when nothing names a class
     */
    static matchesConfig(instance, config, options) {
        let given     = Neo.isObject(config) && config,
            className = Blueprint.resolveClass(config)?.prototype.className ?? (given &&
                (instance[ownerConfig]?.DefaultClass?.prototype.className ?? instance.getBlueprintBaseline(given, options).className));

        return className === instance.className && Blueprint.getChanges(instance, {...given, className}, options).length === 0
    }

    /**
     * @summary Reads an instance: its class, and every config whose value differs from the default.
     *
     * The stored values are read with tracking paused, so a surrounding effect does not start to depend on them.
     * @param {Neo.core.Base}   instance
     * @param {Object}          [options={}]
     * @param {String[]}        [options.missing=[]]     Collects the paths of the values which data cannot say
     * @param {Neo.core.Base[]} [options.owners=[]]      The instances being read around this one
     * @param {String}          [options.path='']        Where this instance stands inside the result
     * @param {Function}        [options.readItems]      Overrides how authored `items` are serialized (e.g. depth-bounded trees)
     * @param {Object}          [options.storeRowCounts] When provided, stores omit their `data` rows and record `{[path]: count}` here
     * @returns {Object}
     */
    static read(instance, {missing=[], owners=[], path='', readItems, storeRowCounts}={}) {
        let {config, configDescriptors} = instance.constructor,
            data                        = {},
            nextOptions                 = storeRowCounts ? {storeRowCounts} : undefined;

        EffectManager.pauseTracking();

        try {
            Blueprint.getChanges(instance, undefined, nextOptions).forEach(([key, value]) => {
                if (readItems && key === 'items') return;

                let itemPath = path ? `${path}.${key}` : key;

                // Plain fields have no beforeSet hook to rebuild a NeoInstance from config data.
                if (configDescriptors[key]?.blueprint === 'reference' ||
                    !(key in config) && Neo.typeOf(value) === 'NeoInstance') {
                    missing.push(itemPath)
                } else {
                    value = Blueprint.toData(value, {missing, owners: [...owners, instance], path: itemPath, storeRowCounts});

                    if (value !== undefined) {
                        data[key] = value
                    }
                }
            });

            if (readItems && instance.getBlueprintKeys(nextOptions).includes('items')) {
                let items = readItems(instance, {missing, owners: [...owners, instance], path, storeRowCounts});

                if (items !== undefined) {
                    data.items = items
                }
            }
        } finally {
            EffectManager.resumeTracking()
        }

        return data
    }

    /**
     * @summary Finds the class that `Neo.create()` or `Neo.ntype()` would take for a config, as far as it is loaded.
     * @param {Neo.core.Base|Object|String|null} config
     * @returns {Neo.core.Base|null}
     */
    static resolveClass(config) {
        let cls = Neo.isObject(config) ? config.module || config.className || Neo.ntypeMap[config.ntype] : config;

        if (Neo.isString(cls)) {
            cls = Neo.ns(cls)
        }

        return cls?.isClass ? cls : null
    }

    /**
     * @summary Turns a value into JSON. A class becomes its name, an instance its own data, a date an ISO string.
     *
     * Data builds instances, so it cannot say one that exists already: a singleton, a `scope`, or an instance around the
     * value. An object or an array of which nothing can be said is left out as a whole.
     * @param {*}               value
     * @param {Object}          [options={}]
     * @param {String[]}        [options.missing=[]]     Collects the paths of the values which data cannot say
     * @param {Neo.core.Base[]} [options.owners=[]]      The instances being read around this value
     * @param {String}          [options.path='']        Where this value stands inside the result
     * @param {Object}          [options.storeRowCounts] When provided, stores omit their `data` rows and record `{[path]: count}` here
     * @returns {*} `undefined` for what data cannot say
     */
    static toData(value, {missing=[], owners=[], path='', storeRowCounts}={}) {
        let type = Neo.typeOf(value),
            data;

        if (value === null || type === 'Boolean' || type === 'String' || Number.isFinite(value)) {
            return value
        }

        if (type === 'NeoClass') {
            return value.prototype.className
        }

        if (type === 'Date' && !Number.isNaN(value.valueOf())) {
            return value.toISOString()
        }

        if (type === 'NeoInstance' && !value.singleton && !owners.includes(value)) {
            return value.toConfig({missing, owners, path, storeRowCounts})
        }

        if (type === 'Array') {
            data = value
                .map((item, index) => Blueprint.toData(item, {missing, owners, path: `${path}[${index}]`, storeRowCounts}))
                .filter(item => item !== undefined);

            return data.length > 0 || value.length === 0 ? data : undefined
        }

        if (type === 'Object') {
            data = {};

            Object.entries(value).filter(([, item]) => item !== undefined).forEach(([key, item]) => {
                let itemPath = `${path}.${key}`,
                    itemType = Neo.typeOf(item);

                if (key === 'scope' && itemType === 'NeoInstance') {
                    missing.push(itemPath)
                } else {
                    item = Blueprint.toData(item, {missing, owners, path: itemPath, storeRowCounts});

                    if (item !== undefined) {
                        // Neo.create() takes a name as className and a class as module
                        data[key === 'module' && itemType === 'NeoClass' ? 'className' : key] = item
                    }
                }
            });

            return Blueprint.isBlank(data) && !Blueprint.isBlank(value) ? undefined : data
        }

        if (value?.callbackName) {
            return value.callbackName
        }

        missing.push(path)
    }
}

export default Neo.gatekeep(Blueprint, 'Neo.core.Blueprint');
