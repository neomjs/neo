import {isDescriptor}  from '../core/ConfigSymbols.mjs';
import Base            from '../core/Base.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import Filter          from './Filter.mjs';
import Logger          from '../util/Logger.mjs';
import Observable      from '../core/Observable.mjs';
import Sorter          from './Sorter.mjs';

const
    countMutations     = Symbol.for('countMutations'),
    initialIndexSymbol = Symbol.for('initialIndex'),
    isFiltered         = Symbol.for('isFiltered'),
    isSorted           = Symbol.for('isSorted'),
    projectionTx       = Symbol('projectionTx'),
    silentUpdateMode   = Symbol.for('silentUpdateMode'),
    sortPosition       = Symbol.for('sortPosition'),
    toAddArray         = Symbol.for('toAddArray'),
    toRemoveArray      = Symbol.for('toRemoveArray'),
    updatingIndex      = Symbol.for('updatingIndex');

/**
 * @summary An observable list of items with unique keys, which can be sorted and filtered.
 *
 * `get()` finds an item by its `keyProperty` (default `id`), and `add()`, `remove()` and `splice()` fire `mutate`.
 * {@link Neo.data.Store} extends it with records, a `model` and loading.
 * @class Neo.collection.Base
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 */
class Collection extends Base {
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.collection.Base'
         * @protected
         */
        className: 'Neo.collection.Base',
        /**
         * @member {String} ntype='collection'
         * @protected
         */
        ntype: 'collection',
        /**
         * When filtering the collection for the first time, allItems will become a new collection for the unfiltered
         * state, using this id as the sourceCollectionId
         * @member {Neo.collection.Base|null} allItems=null
         * @protected
         */
        allItems: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * True to sort the collection items when adding / inserting new ones
         * @member {Boolean} autoSort=true
         */
        autoSort: true,
        /**
         * Stores the items.length of the items array in use
         * @member {Number} count_=0
         * @reactive
         */
        count_: {[isDescriptor]: true, blueprint: false, value: 0},
        /**
         * Use 'primitive' for default filters, use 'advanced' for filters using a filterBy method
         * which need to iterate over other collection items
         * @member {String} filterMode='primitive'
         */
        filterMode: 'primitive',
        /**
         * An Array containing Neo.util.Filter config objects or instances
         * @member {Array} filters_=[]
         * @reactive
         */
        filters_: [],
        /**
         * A map containing the internalId & reference of each collection item for faster access.
         * Only populated if trackInternalId is true.
         * @member {Map} internalIdMap_=null
         * @protected
         * @reactive
         */
        internalIdMap_: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Object[]|null} items_=null
         * @reactive
         */
        items_: {
            [isDescriptor]: true,
            clone         : 'shallow',
            value         : null
        },
        /**
         * The unique(!) key property of each collection item
         * @member {String} keyProperty='id'
         */
        keyProperty: 'id',
        /**
         * Starting point for the next generated key. Counts down past keys already in use.
         * @member {Number} keyPropertyIndex=-1
         */
        keyPropertyIndex: -1,
        /**
         * A map containing the key & reference of each collection item for faster access
         * @member {Map} map_=null
         * @protected
         * @reactive
         */
        map_: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * An internal Array of the sort directions for faster access
         * @member {Array} sortDirections=null
         * @protected
         */
        sortDirections: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * An internal Array of the sort properties for faster access
         * @member {Array} sortProperties=null
         * @protected
         */
        sortProperties: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * An Array containing Neo.util.Sorter config objects or instances
         * @member {Array} sorters_=[]
         * @reactive
         */
        sorters_: [],
        /**
         * The id of another collection instance to use as this data source
         * @member {String|null} sourceId_=null
         * @reactive
         */
        sourceId_: null,
        /**
         * True to track internalIds in a separate map for O(1) lookup
         * @member {Boolean} trackInternalId=false
         */
        trackInternalId: false,
        /**
         * Array of strings for fields that should use value banding (consecutive identical values toggle a boolean flag).
         * @member {String[]|null} valueBandingFields_=null
         * @reactive
         */
        valueBandingFields_: null
    }

    /**
     * @member {Number} initialIndexCounter=0
     */
    initialIndexCounter = 0

    /**
     * @param config
     */
    construct(config) {
        let me           = this,
            symbolConfig = {enumerable: false, writable: true};

        Object.defineProperties(me, {
            [countMutations]  : {...symbolConfig, value: false},
            [isFiltered]      : {...symbolConfig, value: false},
            [isSorted]        : {...symbolConfig, value: false},
            [projectionTx]    : {...symbolConfig, value: []},
            [silentUpdateMode]: {...symbolConfig, value: false},
            [toAddArray]      : {...symbolConfig, value: []},
            [toRemoveArray]   : {...symbolConfig, value: []},
            [updatingIndex]   : {...symbolConfig, value: 0}
        });

        super.construct(config);

        me.items = me.items || [];

        if (me.autoSort && me._sorters.length > 0) {
            me.doSort()
        }
    }

    /**
     * Adds one or more items to the end of the collection
     * @param {Array|Object} item The item(s) to add
     * @returns {Object[]} an array containing all added items
     */
    add(item) {
        return this.splice(null, null, item).addedItems
    }

    /**
     * Triggered after the filters config got changed
     * @param {Array} value
     * @param {Array} oldValue
     * @protected
     */
    afterSetFilters(value, oldValue) {
        let me = this;

        value.forEach(filter => {
            if (filter.listenerApplied === false) {
                filter.on('change', me.onFilterChange, me);
                filter.listenerApplied = true
            }
        });

        oldValue && me.filter()
    }

    /**
     * Triggered after the items config got changed
     * @param {Array} value
     * @param {Array} oldValue
     * @protected
     */
    afterSetItems(value, oldValue) {
        if (value) {
            let me  = this,
                i   = 0,
                len = value.length,
                item;

            for (; i < len; i++) {
                item = value[i];

                me.assignInternalId?.(item);

                if (item) me.registerItem({item})
            }

            me.count = len
        }
    }

    /**
     * Triggered after the sorters config got changed
     * @param {Array} value
     * @param {Array} oldValue
     * @protected
     */
    afterSetSorters(value, oldValue) {
        let me = this;

        me.applySorterConfigs();

        value.forEach(sorter => {
            if (sorter.listenerApplied === false) {
                sorter.on('change', me.onSorterChange, me);
                sorter.listenerApplied = true
            }
        });

        oldValue && me.autoSort && me.doSort()
    }

    /**
     * @summary Moves the borrowed mutation subscription when the source changes, including clearing it.
     * @param {Number|String} value
     * @param {Number|String} oldValue
     * @protected
     */
    afterSetSourceId(value, oldValue) {
        let me = this;

        oldValue && Neo.get(oldValue)?.un('mutate', me.onMutate, me);

        if (value) {
            let source = Neo.get(value);

            me._items = source._items.slice();
            me.map    = new Map(source.map); // creates a clone of the original map
            me.count  = me._items.length;

            if (me.trackInternalId && source.trackInternalId) {
                me.internalIdMap = new Map(source.internalIdMap)
            }

            let listenersConfig = {
                mutate: me.onMutate,
                scope : me
            };

            source.on(listenersConfig);
        }
    }

    /**
     * Triggered after the valueBandingFields config got changed
     * @param {String[]|null} value
     * @param {String[]|null} oldValue
     * @protected
     */
    afterSetValueBandingFields(value, oldValue) {
        if (value) {
            this.calcValueBands()
        }
    }

    /**
     * Saves the sort property & direction multiplier of each sorter inside 2 arrays for faster access when sorting
     * @protected
     */
    applySorterConfigs() {
        let me = this;

        me.sortDirections = [];
        me.sortProperties = [];

        me.sorters.forEach(sorter => {
            me.sortDirections.push(sorter.directionMultiplier);
            me.sortProperties.push(sorter.property)
        })
    }

    /**
     * @summary Reconciles complete predicate configurations without exchanging logical contribution identities.
     * @param {Array} value
     * @param {Array} oldValue
     * @protected
     */
    beforeSetFilters(value, oldValue) {
        if (!Array.isArray(value)) {
            value = value ? [value] : []
        }

        let me       = this,
            tuples   = new Map(), previous = oldValue?.slice() || [], created = [],
            getClass = ({className, module}) => module || (className ? Neo.ns(className) : Filter),
            // `module` selects the class at creation; matching compares the constructor instead.
            runtimeConfigs = new Set(['id', 'isConstructed', 'isDestroying', 'isReady', 'listenerApplied', 'listeners', 'module']),
            matchesConfig  = (filter, name, expected) => {
                let current = filter[name];
                // Array getters copy values; include-set equality still keeps each entry's strict identity.
                if (name === 'value' && !filter.filterBy && ['included', 'excluded', 'typedIncluded'].includes(filter.operator) &&
                    Array.isArray(current) && Array.isArray(expected)) {
                    return current.length === expected.length && current.every((item, index) => item === expected[index] ||
                        filter.operator === 'typedIncluded' && item instanceof Date && expected[index] instanceof Date &&
                        item.valueOf() === expected[index].valueOf())
                }
                if (name === 'fields' && Array.isArray(current) && Array.isArray(expected)) {
                    return current.length === expected.length && current.every((item, index) => item === expected[index])
                }
                return current === expected
            };

        try {
            let instances = new Set();
            value = value.slice();
            value.forEach(key => {
                // An instance joins once, and only if it is live and either unattached or already this collection's.
                if (key instanceof Filter) {
                    if (key.isDestroyed || instances.has(key) || key.listenerApplied && !previous.includes(key)) {
                        throw new TypeError('A Filter instance must be live, listed once, and unattached or already in this collection')
                    }
                    instances.add(key)
                }
                if (!(getClass(key) === Filter || Filter.isPrototypeOf(getClass(key)))) {
                    throw new TypeError('Filter module must be Neo.collection.Filter or a subclass')
                }
                // The key resolves the property its Filter will expose: an explicit null stays null (a columnless
                // contribution), and an absent or undefined property takes the class default.
                let role     = key.ownerRole ?? null,
                    property = key.property !== undefined ? key.property : getClass(key).config.property;
                if (role !== null) {
                    if (typeof role !== 'string' || !role.length) throw new TypeError('Filter ownerRole must be a nonempty string or null');
                    let fields = tuples.get(role) || new Set();
                    if (fields.has(property)) throw new Error('Duplicate owned filter contribution: ' + role + '/' + property);
                    fields.add(property);
                    tuples.set(role, fields)
                }
            });

            value = value.map(key => {
                // Instances keep their identity; only configs are matched by value.
                if (key instanceof Filter) {
                    let index = previous.indexOf(key);
                    return index === -1 ? key : previous.splice(index, 1)[0]
                }
                // A config may name a Filter subclass as `module` or `className`; its merged config defines what matches.
                let {className, module, ...config} = key,
                    cls                            = getClass(key);
                if (config.property === undefined) delete config.property;
                let index = previous.findIndex(filter => filter.constructor === cls &&
                    Object.entries(cls.config).every(([name, fallback]) => runtimeConfigs.has(name) ||
                        matchesConfig(filter, name, name in config ? config[name] : fallback)) &&
                    Object.keys(config).every(name => matchesConfig(filter, name, config[name])));
                if (index !== -1) return previous.splice(index, 1)[0];
                let filter = ClassSystemUtil.beforeSetInstance({module: cls, ...config}, Filter);
                created.push(filter);
                return filter
            })
        } catch (error) {
            // The reactive setter stages the input before this hook; refusal restores its backing value.
            this._filters = oldValue;
            created.forEach(filter => filter.destroy());
            throw error
        }

        if (me[projectionTx].length > 0) {
            me[projectionTx].at(-1).retiredFilters.push(...previous)
        } else {
            previous.forEach(filter => filter.destroy())
        }

        return value
    }

    /**
     * @param {Map|null} value
     * @param {Map|null} oldValue
     * @protected
     */
    beforeSetInternalIdMap(value, oldValue) {
        return !value && this.trackInternalId ? new Map() : value
    }

    /**
     * @param {Map|null} value
     * @param {Map|null} oldValue
     * @protected
     */
    beforeSetMap(value, oldValue) {
        return !value ? new Map() : value
    }

    /**
     * @summary Reconciles sorter configs without mutating the caller's array, preserving live instances and changed options.
     * @param {Array} value
     * @param {Array} oldValue
     * @protected
     */
    beforeSetSorters(value, oldValue) {
        value = Array.isArray(value) ? value.slice() : (value ? [value] : []);

        let me            = this,
            previous      = oldValue?.slice() || [],
            created       = [],
            sortOptions   = ['direction', 'property', 'reapplyOnRecordChange', 'sortBy', 'useTransformValue'],
            matchesConfig = (sorter, config) => sortOptions.every(name => (
                sorter[name] === (config[name] !== undefined ? config[name] : Sorter.config[name])
            ));

        try {
            value = value.map(key => {
                if (key instanceof Sorter) {
                    let index = previous.indexOf(key);

                    if (index !== -1) previous.splice(index, 1);

                    return key
                }

                let index = previous.findIndex(sorter => matchesConfig(sorter, key));

                if (index !== -1) {
                    return previous.splice(index, 1)[0]
                }

                let sorter = ClassSystemUtil.beforeSetInstance(key, Sorter);

                created.push(sorter);

                return sorter
            });
        } catch (error) {
            // The reactive setter stages the input before this hook; refusal restores its backing value.
            // Sorters created before the throw must not stay registered.
            this._sorters = oldValue;
            created.forEach(sorter => sorter.destroy());
            throw error
        }

        if (me[projectionTx].length > 0) {
            me[projectionTx].at(-1).retiredSorters.push(...previous)
        } else {
            previous.forEach(sorter => sorter.destroy())
        }

        return value
    }

    /**
     * @param opts
     * @protected
     */
    cacheUpdate(opts) {
        // disabled for now
        // console.log('cacheUpdate', opts, this[toAddArray]);
        return;

        let me            = this,
            {keyProperty} = me,
            index, toAddMap, toRemoveMap;

        if (!me[silentUpdateMode]) {
            toAddMap    = me[toAddArray]   .map(e => e[keyProperty]);
            toRemoveMap = me[toRemoveArray].map(e => e[keyProperty]);

            opts.addedItems.forEach(item => {
                if (index = toRemoveMap.indexOf(item[keyProperty]) > - 1) {
                    me[toRemoveArray].splice(index, 1)
                } else if (toAddMap.indexOf(item[keyProperty]) < 0) {
                    me[toAddArray].push(item)
                }
            });

            opts.removedItems.forEach(item => {
                if (index = toAddMap.indexOf(item[keyProperty]) > - 1) {
                    me[toAddArray].splice(index, 1)
                } else if (toRemoveMap.indexOf(item[keyProperty]) < 0) {
                    me[toRemoveArray].push(item)
                }
            })
        }
    }

    /**
     * Calculates the valueBands object for each item.
     * This is useful for UI grids to alternating highlight cells with the same value.
     * @param {Number} [startIndex=0] Optimization to only recalculate from a specific index downwards
     * @protected
     */
    calcValueBands(startIndex=0) {
        let me     = this,
            fields = me.valueBandingFields;

        if (!fields || fields.length === 0) {
            me.valueBandsMap?.clear();
            return;
        }

        let items = me._items;

        if (!me.valueBandsMap) {
            me.valueBandsMap = new Map()
        }

        if (startIndex === 0) {
            me.valueBandsMap.clear()
        }

        if (items) {
            let i     = startIndex,
                len   = items.length,
                bands = {},
                prev  = {},
                item, isRecord, key, val;

            if (startIndex > 0 && startIndex <= len) {
                let prevItem = items[startIndex - 1];

                if (prevItem) {
                    let prevKey      = me.getKey(prevItem),
                        prevMap      = me.valueBandsMap.get(prevKey),
                        prevIsRecord = Neo.isRecord(prevItem);

                    if (prevMap) {
                        fields.forEach(f => {
                            bands[f] = prevMap[f];
                            prev[f]  = prevIsRecord ? prevItem.get(f) : prevItem[f]
                        })
                    } else {
                        startIndex = 0; // Fallback if previous state is missing
                        i = 0;
                        me.valueBandsMap.clear()
                    }
                } else {
                    startIndex = 0;
                    i = 0;
                    me.valueBandsMap.clear()
                }
            }

            for (; i < len; i++) {
                item = items[i];

                if (!item) {
                    continue
                }

                key      = me.getKey(item);
                isRecord = Neo.isRecord(item);

                if (i === 0 || Object.keys(prev).length === 0) {
                    fields.forEach(f => {
                        bands[f] = true;
                        prev[f]  = isRecord ? item.get(f) : item[f]
                    })
                } else {
                    fields.forEach(f => {
                        val = isRecord ? item.get(f) : item[f];
                        if (val !== prev[f]) {
                            bands[f] = !bands[f];
                            prev[f]  = val
                        }
                    })
                }

                me.valueBandsMap.set(key, {...bands})
            }
        }
    }

    /**
     * @summary Captures the visible row order as a flat key sequence — the local evidence an exact projection replay needs.
     *
     * A filter or sorter change re-derives membership from the unfiltered projection and re-applies the *current*
     * sorters, which cannot reproduce an order a since-replaced sorter produced (tied values keep their prior
     * arrangement). The undo writer therefore captures this sequence before a projection write and restores it
     * after the replay. Ordinary filter / sort calls never invoke either hook.
     *
     * Overridable: a collection whose visible order is not a flat item sequence returns null, which makes the
     * writer refuse the reversible projection write before any mutation.
     * @returns {Array|null} The visible keys in order, or null when the order is not a flat key sequence
     * @protected
     */
    captureProjectionOrder() {
        return this._items.map(item => this.getKey(item))
    }

    /**
     * Removes all items and clears the map
     * @param {Boolean} [reset=true] True to also clear the allItems collection.
     * This is useful for filtering: You can clear the filtered state (the collection items),
     * but keep the unfiltered source (allItems) intact.
     * This enables re-filtering the dataset.
     */
    clear(reset=true) {
        let me = this;

        if (reset) {
            me.allItems?.clear();
        } else if (me.allItems) {
            // clear(false) must empty the filtered view without deleting those rows from the
            // unfiltered snapshot — splice() would otherwise mirrorMutation() them out of allItems.
            // Ordinary splice()/remove() still mirror.
            me.skipAllItemsMirror = true
        }

        try {
            me.splice(0, me.count)
        } finally {
            delete me.skipAllItemsMirror
        }

        me.initialIndexCounter = 0
    }

    /**
     * Clears all current filters and optionally restores the original ones in case they existed.
     * @param {boolean} [restoreOriginalFilters=false]
     */
    clearFilters(restoreOriginalFilters) {
        this.filters = restoreOriginalFilters ? Neo.clone(this.originalConfig.filters, true, true) : null
    }

    /**
     * Removes all items and clears the map, without firing a mutate event
     * @param {Boolean} [reset=true] True to also clear the allItems collection.
     * This is useful for filtering: You can clear the filtered state (the collection items),
     * but keep the unfiltered source (allItems) intact.
     * This enables re-filtering the dataset.
     */
    clearSilent(reset=true) {
        let me = this;

        if (reset) {
            me.allItems?.clearSilent();
        }

        let removedItems = me._items.splice(0),
            unfiltered   = !me.allItems;

        unfiltered && removedItems.length && me.onItemsRemoved?.(removedItems);
        me.map.clear();
        me.internalIdMap?.clear();
        me._count = 0;
        me.initialIndexCounter = 0
    }

    /**
     * Clears all current sorters and optionally restores the original ones in case they existed.
     * Without restoreInitialState as true this will not affect the current sorting of this collection.
     * @param {boolean} [restoreOriginalSorters=false]
     */
    clearSorters(restoreOriginalSorters) {
        this.sorters = restoreOriginalSorters ? Neo.clone(this.originalConfig.sorters, true, true) : null
    }

    /**
     * @returns {Neo.collection.Base} The cloned collection
     */
    clone() {
        let me      = this,
            config  = Neo.clone(me.originalConfig, true),
            filters = me._filters || [],
            sorters = me._sorters || [];

        // Ensure the keyProperty does not get lost.
        config.keyProperty = me.keyProperty;

        delete config.id;
        delete config.filters;
        delete config.items;
        delete config.sorters;

        if (me._items.length > 0) {
            config.items  = me._items.slice();
            config.count = config.items.length;
        }

        config.filters = [];
        config.sorters = [];

        // todo: filters & sorters should push their current state and not the original one

        filters.forEach((filter) => {
            config.filters.push(filter.originalConfig)
        });

        sorters.forEach((sorter) => {
            config.sorters.push(sorter.originalConfig)
        });

        return Neo.create(Collection, config)
    }

    /**
     * @summary Creates an unconstrained unfiltered projection, overriding subclass filter defaults.
     * Creates the allItems collection used for filtering.
     * Can be overridden by subclasses.
     * @param {Object} config
     * @returns {Neo.collection.Base}
     * @protected
     */
    createAllItems(config) {
        let allItems = Neo.create(this.constructor, {...config, filters: []});

        if (this.suspendEvents) {
            allItems.suspendEvents = true
        }

        return allItems
    }

    /**
     * @summary Detaches the borrowed source and clears owned maps and items before retirement.
     */
    destroy() {
        let me = this;

        me.getSource()?.un('mutate', me.onMutate, me);
        me.allItems?.destroy();

        me.filters?.forEach(item => item?.destroy());
        me.sorters?.forEach(item => item?.destroy());

        me._items.splice(0, me._items.length);
        me.map.clear();
        me.internalIdMap?.clear();

        super.destroy()
    }

    /**
     * @summary Applies the collection's sorters to `items` in place, then fires `sort` unless silenced.
     *
     * Two paths, one ordering rule: with a custom `sortBy` in play this delegates per pair to
     * {@link Neo.collection.Sorter#defaultSortBy}, otherwise it compares the mapped values itself. Both read
     * {@link Neo.collection.Sorter#compareValues}, which owns the rule so the paths cannot drift: `null` /
     * `undefined` sink on ASC and DESC alike, and values that convert to a number lead text on ASC and trail
     * it on DESC.
     *
     * @param {Object[]} items=this._items
     * @param {Boolean} silent=false
     * @protected
     */
    doSort(items=this._items, silent=false) {
        let me            = this,
            previousItems = items.slice(),
            countSorters  = me.sortProperties.length || 0;

        if (countSorters > 0) {
            me.sortArray(items);
            me._items = items
        }

        me[isSorted] = countSorters > 0;

        me.calcValueBands();

        if (!silent && me[updatingIndex] === 0) {
            me.fire('sort', {
                items: me._items,
                previousItems,
                scope: me
            })
        }
    }

    /**
     * @summary Finishes a scoped projection write, committing retired rules or restoring the pre-write projection.
     * @param {Object} state State returned by {@link #startProjectionTransaction}
     * @param {Boolean} [commit=false] True to retire replaced rules, false to roll the projection back
     * @returns {Boolean} True when the state belonged to this collection
     * @protected
     */
    endProjectionTransaction(state, commit=false) {
        let me    = this,
            stack = me[projectionTx],
            index = stack.indexOf(state);

        if (index < 0) {
            return false
        }

        stack.splice(index, 1);

        if (commit) {
            state.retiredFilters.forEach(filter => !me._filters.includes(filter) && !filter.isDestroyed && filter.destroy());
            state.retiredSorters.forEach(sorter => !me._sorters.includes(sorter) && !sorter.isDestroyed && sorter.destroy());

            // The projection is validated and committed: publish the deferred config notifications as one
            // coalesced change per config, so reactive readers see the final state only, never the
            // speculative intermediate states the write passed through. Subscriber callbacks run with the
            // window closed; a mutation they make is caught by the writer's post-publication checks.
            me.resumeConfigNotifications({publish: true});
            return true
        }

        let currentAllItems = me.allItems,
            currentFilters  = me._filters.slice(),
            currentSorters  = me._sorters.slice(),
            retiredFilters  = new Set([...currentFilters, ...state.retiredFilters]),
            retiredSorters  = new Set([...currentSorters, ...state.retiredSorters]);

        me.allItems = state.allItems;

        if (currentAllItems && currentAllItems !== state.allItems) {
            currentAllItems.destroy()
        }

        me.restoreProjectionItems(me, state.items);

        if (state.allItems) {
            me.restoreProjectionItems(state.allItems, state.allItemsItems);
            state.allItems._count = state.allItemsCount;
            state.allItems.initialIndexCounter = state.allItemsInitialIndexCounter
        }

        me._filters = state.filters;
        me._sorters = state.sorters;
        me._count   = state.count;
        me[isFiltered] = state.isFiltered;
        me[isSorted]   = state.isSorted;
        me.initialIndexCounter = state.initialIndexCounter;

        if (state.currentPage !== undefined) {
            // Silent restore: the reactive setter would reload a remote-paged Store (afterSetCurrentPage).
            me._currentPage = state.currentPage
        }

        me.applySorterConfigs();

        retiredFilters.forEach(filter => !state.filters.includes(filter) && !filter.isDestroyed && filter.destroy());
        retiredSorters.forEach(sorter => !state.sorters.includes(sorter) && !sorter.isDestroyed && sorter.destroy());

        // The projection was rolled back: discard the deferred config notifications silently, so readers
        // never saw the speculative states of a write that was refused.
        me.resumeConfigNotifications({publish: false});

        return true
    }

    /**
     * Resumes the collection events.
     * If you started an update using the startSilentUpdateMode flag,
     * you must use the endSilentUpdateMode param for this call.
     * Using the endSilentUpdateMode param will not fire a mutation event.
     * @param {Boolean} [endSilentUpdateMode]
     * @see {@link Neo.collection.Base#startUpdate startUpdate}
     */
    endUpdate(endSilentUpdateMode) {
        let me = this;

        if (me[updatingIndex] > 0) {
            me[updatingIndex]--
        }

        // `splice()` assigns `count` only when no bracket is open, so the outermost close owns the
        // assignment: the bracket defers events, never the `count_` cache that the class documents as
        // `items.length`. Silent batches included — silence suppresses events, not the item count.
        if (me[updatingIndex] === 0) {
            me.count = me._items.length
        }

        if (endSilentUpdateMode) {
            me[silentUpdateMode] = false
        } else {
            me.calcValueBands();

            me.fire('mutate', {
                addedItems  : me[toAddArray],
                removedItems: me[toRemoveArray]
            });

            me[toAddArray]   .splice(0, me[toAddArray]   .length);
            me[toRemoveArray].splice(0, me[toRemoveArray].length)
        }
    }

    /**
     * @summary Shares predicate cohorts between observational queries and the filtering writer.
     * Only the writer supplies onInclude, preserving its progressive primitive-map publication.
     * @param {Neo.collection.Filter|null} excludeFilter
     * @param {Function|null} onInclude=null
     * @returns {Array}
     * @protected
     */
    evaluateFilters(excludeFilter, onInclude=null) {
        let me         = this,
            items      = me.allItems?._items || me._items,
            evaluators = me.filters.filter(filter => filter !== excludeFilter).map(filter => filter.createEvaluator()),
            filtered;

        if (me.filterMode === 'primitive') {
            filtered = [];
            for (let i = 0; i < items.length; i++) {
                let included = true;
                for (let j = 0; j < evaluators.length; j++) {
                    if (evaluators[j](items[i], items, items)) {
                        included = false;
                        break
                    }
                }
                if (included) {
                    filtered.push(items[i]);
                    onInclude?.(items[i])
                }
            }
        } else {
            filtered = items.slice();
            for (const evaluate of evaluators) {
                let next = [];
                for (let i = 0; i < filtered.length; i++) {
                    if (!evaluate(filtered[i], filtered, items)) next.push(filtered[i])
                }
                filtered = next
            }
            onInclude && filtered.forEach(onInclude)
        }

        return filtered
    }

    /**
     * Needed for remote filtering
     * @returns {Object[]}
     */
    exportFilters() {
        let me      = this,
            filters = [],
            filter;

        me.filters?.forEach(key => {
            filter = key.export();

            filter && filters.push(filter)
        });

        return filters
    }

    /**
     * Needed for remote sorting
     * @returns {Object[]}
     */
    exportSorters() {
        let me      = this,
            sorters = [],
            sorter;

        me.sorters?.forEach(key => {
            sorter = key.export();

            sorter && sorters.push(sorter)
        });

        return sorters
    }

    /**
     * @summary Applies the same predicate evaluation as getFilteredItems, re-applies the sorters, then commits membership
     * and events.
     * @param {Boolean} [silent=false]
     * @protected
     */
    filter(silent=false) {
        let me              = this,
            filters         = me._filters,
            countAllFilters = filters.length,
            countFilters    = 0,
            i               = 0,
            // `allItems` keeps the order it had when it was created, so either branch re-applies the sorters
            needsSorting    = me.sorters.length > 0,
            oldItems        = me._items.slice(),
            config;

        for (; i < countAllFilters; i++) {
            if (!filters[i].disabled) {
                countFilters++
            }
        }

        if (countFilters === 0 && me.allItems) {
            // We cannot use clearSilent() here, since it would clear allItems as well
            me._items.splice(0, me.count);
            me.map.clear();
            me.internalIdMap?.clear();
            me.initialIndexCounter = 0;

            me.items = me.allItems._items.slice()
        } else {
            if (!me.allItems) {
                config = {...me.originalConfig};

                delete config.filters;
                delete config.items;
                delete config.sorters;
                delete config.sourceId;

                // When a collection is filtered, it clones itself to create an `allItems` collection
                // which stores the unfiltered data. It is crucial to use `me.constructor` here.
                // If we hardcode `Collection`, subclasses like `data.Store` would lose their specific
                // functionalities (e.g., lazy record instantiation on `get()`) for the `allItems` collection.
                // Not a `sourceId` collection: that would subscribe it to `mutate` as one listener
                // among others, ordered by registration. `splice` writes into it inline instead —
                // see `mirrorMutation` — so the projection needs neither a subscription nor a source.
                me.allItems = me.createAllItems({
                    ...Neo.clone(config, true, true),
                    id         : me.id + '-all',
                    keyProperty: me.keyProperty
                });

                me.allItems.items = me._items.slice();
            }

            me.map.clear();
            me.internalIdMap?.clear();

            let filteredItems = me.evaluateFilters(null, item => me.registerItem({item}));
            if (me.filterMode === 'primitive') me._items = filteredItems;
            else me.items = filteredItems;
        }

        me[isFiltered] = countFilters !== 0;

        // doSort() recalculates the value bands itself
        if (needsSorting) {
            me.doSort(me.items, true)
        } else {
            me.calcValueBands()
        }

        me.count = me.items.length;

        if (!silent) {
            me.fire('filter', {
                isFiltered: me[isFiltered],
                items     : me.items,
                oldItems,
                scope     : me
            })
        }
    }

    /**
     * Returns items which match the property and value.
     * Properties can contain dots for namespaces => find('vdom.id', 'neo-vnode-1')
     * @param {Object|String} property
     * @param {String|Number} [value] Only required in case the first param is a string
     * @param {Boolean} returnFirstMatch=false
     * @returns {Object|Object[]}
     *     returnFirstMatch=false: Returns an empty Array in case no items are found
     *     returnFirstMatch=true:  Returns the first found item or null
     */
    find(property, value, returnFirstMatch=false) {
        let me               = this,
            items            = [],
            isObjectProperty = me.isItem(property),
            item, matchArray, propertiesArray, propertiesLength;

        if (isObjectProperty) {
            propertiesArray  = Object.entries(property);
            propertiesLength = propertiesArray.length;
        }

        for (item of me.items) {
            if (isObjectProperty) {
                matchArray = [];

                propertiesArray.forEach(([key, value]) => {
                    if (Sorter.getValue(item, key) === value) {
                        matchArray.push(true)
                    }
                });

                if (matchArray.length === propertiesLength) {
                    if (returnFirstMatch) {
                        return item
                    }

                    items.push(item)
                }
            } else if (Sorter.getValue(item, property) === value) {
                if (returnFirstMatch) {
                    return item
                }

                items.push(item)
            }
        }

        return returnFirstMatch ? null : items
    }

    /**
     * Returns all items in the collection for which the passed function returns true
     * @param {function} fn The function to run for each item inside the start-end range. Return true for a match.
     * @param {Object} fn.item The current collection item
     * @param {Object} scope=this The scope in which the passed function gets executed
     * @param {Number} start=0 The start index
     * @param {Number} end=this.count The end index (up to, last value excluded)
     * @returns {Array} Returns an empty Array in case no items are found
     */
    findBy(fn, scope=this, start=0, end) {
        let me    = this,
            items = [],
            i     = start;

        if (end === undefined) end = me.count;

        // `_items`, not `items`: the getter returns a copy of the whole array on every read
        for (; i < end; i++) {
            if (fn.call(scope, me._items[i])) {
                items.push(me._items[i])
            }
        }

        return items
    }

    /**
     * Returns the first item which matches the property and value
     * @param {Object|String} property
     * @param {Number|String} [value] Only required in case the first param is a string
     * @returns {Object} Returns the first found item or null
     */
    findFirst(property, value) {
        return this.find(property, value, true)
    }

    /**
     * Returns the first item inside the collection
     * @returns {Object}
     */
    first() {
        return this.getAt(0)
    }

    /**
     * Executes a provided function once for each array element.
     * @param {Function} fn The function to execute for each element.
     * @param {Object} [scope] Value to use as `this` when executing `fn`.
     */
    forEach(fn, scope) {
        this._items.forEach(fn, scope);
    }

    /**
     * Returns the object associated to the key, or null if there is none.
     * @param {Number|String} key
     * @returns {Object|null}
     */
    get(key) {
        let me = this;
        return me.map.get(key) || (me.trackInternalId && me.internalIdMap?.get(key)) || null
    }

    /**
     * Returns the item for a given index
     * @param {Number} index
     * @returns {Object|undefined}
     */
    getAt(index) {
        return this._items[index]
    }

    /**
     * @summary Says the fields if somebody passed some in. A grid writes the ones that its columns ask for.
     * @param {String[]|null} value
     * @returns {String[]|null|undefined}
     * @protected
     */
    getAuthoredValueBandingFields(value) {
        return Object.hasOwn(this.originalConfig || {}, 'valueBandingFields') ? value : undefined
    }

    /**
     * Returns the object associated to the internalId, or null if there is none.
     * @param {String} internalId
     * @returns {Object|null}
     */
    getByInternalId(internalId) {
        return this.internalIdMap?.get(internalId) || null
    }

    /**
     * @summary Resolves the key a lookup by `value` reaches, e.g. for the id fragment a list item renders.
     *
     * A collection declares no key type, so it reads one from its first item ({@link #getKeyType}): an
     * integer-keyed collection parses the value, and every other keeps it as received. `Neo.data.Store`
     * overrides this with the type its key field declares.
     * @param {*} value The key as it was received
     * @returns {*|undefined} The canonical key, or `undefined` for an absent value or one an integer-keyed
     * collection cannot parse
     */
    getCanonicalKey(value) {
        if (value === null || value === undefined) {
            return undefined
        }

        if (this.getKeyType() === 'int') {
            let key = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
            return Number.isFinite(key) ? key : undefined
        }

        return value
    }

    /**
     * Returns the config value of this.count
     * @returns {Number}
     * @deprecated Use `this.count` directly instead.
     */
    getCount() {
        return this._count || 0 // skipping beforeGetCount() on purpose
    }

    /**
     * @returns {Number}
     */
    getCountMutations() {
        return this[countMutations]
    }

    /**
     * @summary Finds a contribution by property and optional collection-local role.
     * Omit ownerRole for legacy first-match lookup; null explicitly selects an unowned filter.
     * @param {String} property
     * @param {String|null} [ownerRole]
     * @returns {Neo.collection.Filter|null}
     */
    getFilter(property, ownerRole) {
        let filters = this.filters || [],
            i       = 0,
            len     = filters.length;

        for (; i < len; i++) {
            if (filters[i].property === property && (ownerRole === undefined || (filters[i].ownerRole ?? null) === ownerRole)) {
                return filters[i]
            }
        }

        return null
    }

    /**
     * @summary Evaluates the complete population without changing membership, emitting events or hydrating items.
     * Primitive callbacks see the full population; advanced callbacks see the preceding predicate's cohort.
     * Callbacks must be observational. Exclusion uses exact Filter identity, not property or role.
     * @param {Neo.collection.Filter|null} excludeFilter=null
     * @throws {Error} A non-null exclusion must belong to this collection's current filters.
     * @returns {Array}
     */
    getFilteredItems(excludeFilter=null) {
        if (excludeFilter !== null && !this.filters.includes(excludeFilter)) throw new Error('Unknown filter exclusion');
        return this.evaluateFilters(excludeFilter)
    }

    /**
     * Hook to get the internal key of an item.
     * To be overridden by subclasses (e.g. Store).
     * @param {Object} item
     * @returns {String|Number|null}
     */
    getInternalKey(item) {
        return null
    }

    /**
     * @param {Object} item
     * @returns {String|Number}
     */
    getKey(item) {
        return item[this.keyProperty]
    }

    /**
     * Returns the key for a given index
     * @param {Number} index
     * @returns {Number|String|undefined}
     */
    getKeyAt(index) {
        let item = this._items[index];
        return item && this.getKey(item)
    }

    /**
     * Tries to determine the type of the keyProperty by looking at the first item in the collection.
     * Note that this differs from `data.Store` where this info can be pulled from a `data.Model`.
     * @returns {String|null} 'int', 'string', etc.
     */
    getKeyType() {
        let me    = this,
            first = me._items[0];

        if (first) {
            let key = first[me.keyProperty];
            return typeof key === 'number' ? 'int' : typeof key
        }

        return null
    }

    /**
     * @summary Finds the next free negative key across visible, hidden and pending rows.
     * @param {Object|null} batch Pending rows or action keys. Null for an empty store creating only unkeyed records.
     * @param {Object[]} [batch.items] Incoming rows, including those with their own keys.
     * @param {Set} [batch.keys] Keys reserved by the batch or earlier action steps.
     * @param {Boolean} [batch.preview=false] Leave the counter unchanged during action validation.
     * @returns {Number|String}
     * @protected
     */
    getNextKey(batch) {
        if (!batch) return this.keyPropertyIndex--;

        let me    = this,
            index = me.keyPropertyIndex,
            key;

        if (!batch.keys && batch.items?.length > 1) {
            batch.keys = new Set(batch.items.map(item => item && me.getKey(item)))
        }

        do {
            key = me.getCanonicalKey(index) ?? index;
            index--
        } while (batch.keys?.has(key) || (me.getRow ? me.getRow(key) !== undefined : (me.allItems || me).map.has(key)));

        if (!batch.preview) me.keyPropertyIndex = index;
        return key
    }

    /**
     * Returns a shallow copy of a portion of the items array
     * @param {Number} [start] Zero-based index at which to begin extraction.
     * @param {Number} [end] Zero-based index before which to end extraction (extracts up to but not including end).
     * @returns {Array}
     * @link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/slice
     */
    getRange(start, end) {
        return this._items.slice(start, end)
    }

    /**
     * Returns the Source Collection in case the sourceCollectionId config was set
     * @returns {Neo.collection.Base|undefined}
     */
    getSource() {
        return this.sourceId && Neo.get(this.sourceId)
    }

    /**
     * Returns a boolean asserting whether a value has been associated to the key in the Collection or not
     * @param {Number|String} key
     * @returns {Boolean}
     */
    has(key) {
        return this.map.has(key)
    }

    /**
     * Returns a boolean asserting whether an item exists in the Collection or not
     * @param {Object} item
     * @returns {Boolean}
     */
    hasItem(item) {
        return this.map.has(this.getKey(item))
    }

    /**
     * Returns the index for a given key or item
     * @param {Number|String|Object} key
     * @returns {Number} index (-1 in case no match is found)
     */
    indexOf(key) {
        let me = this;
        return me.isItem(key) ? me._items.indexOf(key) : me.indexOfKey(key);
    }

    /**
     * Returns the index for a given item
     * @param {Object} item
     * @returns {Number} index (-1 in case no match is found)
     */
    indexOfItem(item) {
        return this._items.indexOf(item)
    }

    /**
     * Returns the index for a given key
     * @param {Number|String} key
     * @returns {Number} index (-1 in case no match is found)
     */
    indexOfKey(key) {
        let me   = this,
            item = me.map.get(key) ?? (me.trackInternalId ? me.internalIdMap?.get(key) : undefined);

        if (item === undefined && me.getCanonicalKey) {
            item = me.map.get(me.getCanonicalKey(key))
        }

        return item !== undefined ? me._items.indexOf(item) : -1
    }

    /**
     * Inserts an item or an array of items at the specified index
     * @param {Number} index
     * @param {Array|Object} item
     * @returns {Object[]} an array containing all added items
     */
    insert(index, item) {
        return this.splice(index, 0, item).addedItems
    }

    /**
     * @returns {Boolean} true in case the collection is filtered
     */
    isFiltered() {
        return this[isFiltered]
    }

    /**
     * @param {Object} item
     * @returns {boolean}
     * @protected
     */
    isFilteredItem(item) {
        let me         = this,
            filters    = me._filters,
            i          = 0,
            len        = filters.length,
            isFiltered = false;

        for (; i < len; i++) {
            if (filters[i].isFiltered(item)) {
                isFiltered = true;
                break
            }
        }

        return isFiltered
    }

    /**
     * Helper method to check if a given input is either object-like or a key
     * @param {*} value
     * @returns {Boolean} returns true for object-like values
     */
    isItem(value) {
        // We can not use Neo.isObject() || Neo.isRecord(), since collections can store neo instances too.
        return value !== null && typeof value === 'object'
    }

    /**
     * @returns {Boolean} true in case the collection is sorted
     */
    isSorted() {
        return this[isSorted]
    }

    /**
     * Returns the last item inside the collection
     * @returns {Object}
     */
    last() {
        return this.getAt(this.count -1)
    }

    /**
     * @summary The unfiltered projection's write: the rows its collection's `splice` just applied,
     * applied here without an event. The projection holds what the collection holds before any
     * listener runs, and fires nothing of its own — it is part of the mutation, not an observer of it.
     *
     * Removals arrive as the caller's input, keys included, because `splice` resolves keys and items alike and
     * only the input names a row the filter hid. The `mutate` payload normalises to objects for its listeners;
     * this write has none.
     * @param {Object}                      opts
     * @param {Object[]}                    [opts.addedItems]
     * @param {Array<Object|Number|String>} [opts.removedItems]
     * @protected
     */
    mirrorMutation({addedItems, removedItems}) {
        this.splice(null, removedItems, addedItems, true)
    }

    /**
     * Moves an item from fromIndex to toIndex
     * @param {Number} fromIndex
     * @param {Number} toIndex
     */
    move(fromIndex, toIndex) {
        if (fromIndex === toIndex) {
            return;
        }

        let items = this._items;

        if (fromIndex >= items.length) {
            fromIndex = items.length - 1
        }

        // The splice operations are intentionally separated.
        // Using the common one-liner `items.splice(toIndex, 0, items.splice(fromIndex, 1)[0])`
        // can lead to unpredictable side effects, as the inner splice can alter the array
        // before the outer splice's index is resolved. This two-step approach is safer.
        let item = items.splice(fromIndex, 1)[0];
        items.splice(toIndex, 0, item)
    }

    /**
     * @param {Object} opts
     * @protected
     */
    onFilterChange(opts) {
        this.filter()
    }

    /**
     * @summary Mirrors a source mutation unless this consumer retired during the same event broadcast.
     * @param {Object} opts
     * @protected
     */
    onMutate(opts) {
        let me = this;

        if (me.isDestroying || me.isDestroyed) return;

        // todo: inspect the bubbling chain
        /*if (opts.preventBubbleUp) {
            me.preventBubbleUp = true
        }*/

        me.preventBubbleUp = true;

        me.splice(null, opts.removedItems, opts.addedItems)
    }

    /**
     * @param {Object} opts
     * @protected
     */
    onSorterChange(opts) {
        this.applySorterConfigs();
        this.doSort()
    }

    /**
     * Removes the last element from the items array and returns this element.
     * @returns {Object} The removed element from the collection; undefined if the collection is empty.
     */
    pop() {
        let mutation = this.splice(this.count -1, 1);
        return mutation.removedItems[0]
    }

    /**
     * Adds one or more items to the end of the collection and returns the new items count
     * @param {Array|Object} item The item(s) to add
     * @returns {Number} the collection count
     */
    push(item) {
        return this.add(item)
    }

    /**
     * @summary Indexes a visible item by its collection key and optional internal id.
     * @param {Object} options
     * @param {Object} options.item
     * @param {Number|String} [options.key] The already resolved key.
     * @param {Map} [options.map=this.map]
     * @protected
     */
    registerItem({item, key=this.getKey(item), map}) {
        let me = this;
        (map || me.map).set(key, item);
        let internalId = me.trackInternalId && me.getInternalKey(item);
        if (internalId) me.internalIdMap.set(internalId, item)
    }

    /**
     * Removes a given key, item or Array containing keys|items
     * @param {Number|String|Object|Array} key
     * @returns {Number} the collection count
     */
    remove(key) {
        this.splice(0, Array.isArray(key) ? key : [key]);
        return this.count
    }

    /**
     * Removes the item at the given index
     * @param {Number} index
     * @returns {Number} the collection count
     */
    removeAt(index) {
        this.splice(index, 1);
        return this.count
    }

    /**
     * @summary Removes and destroys one filter, and leaves the others alone.
     * @example store.removeFilter({ownerRole: 'search', property: 'lastname'})
     * @param {Neo.collection.Filter|Object|null} filter An instance, or the `property` and `ownerRole` which identify it
     * @returns {Boolean} false when there is no such filter
     */
    removeFilter(filter) {
        if (!filter) return false;

        let me        = this,
            {filters} = me,
            match     = filter instanceof Filter ? filter : me.getFilter(filter.property, filter.ownerRole ?? null),
            found     = filters.includes(match);

        if (found) me.filters = filters.filter(item => item !== match);
        return found
    }

    /**
     * @summary Restores item arrays and lookup maps without publishing a projection event.
     * @param {Neo.collection.Base} collection The collection to restore
     * @param {Object[]} items The exact item sequence
     * @protected
     */
    restoreProjectionItems(collection, items) {
        collection._items = items;
        collection._map = new Map();
        collection._internalIdMap = collection.trackInternalId ? new Map() : null;
        collection._count = items.length;

        items.forEach(item => collection.registerItem({item}));
        collection.calcValueBands()
    }

    /**
     * @summary Restores the exact visible row order captured by {@link #captureProjectionOrder} after a replay re-derived membership.
     *
     * Rows the sequence names keep their captured relative order; rows it does not name (added after the capture)
     * keep their current relative order behind them. Membership is never changed — the replayed set owns it.
     * Fires `sort` (which a store re-fires as `load`) when the order actually moved, unless silent is true.
     * @param {Array} keys The captured key sequence
     * @param {Boolean} [silent=false] True to reorder without publishing
     * @returns {Boolean} True when the order changed
     * @protected
     */
    restoreProjectionOrder(keys, silent=false) {
        let me    = this,
            items = me._items;

        if (!Array.isArray(keys)) {
            return false
        }

        let rank = new Map(), captured = [], rest = [];

        keys.forEach((key, index) => {
            if (!rank.has(key)) {
                rank.set(key, index)
            }
        });

        for (const item of items) {
            (rank.has(me.getKey(item)) ? captured : rest).push(item)
        }

        captured.sort((a, b) => rank.get(me.getKey(a)) - rank.get(me.getKey(b)));

        let next = captured.concat(rest);

        if (next.every((item, index) => item === items[index])) {
            return false
        }

        let previousItems = items.slice();

        me._items = next;
        me.calcValueBands();

        if (!silent) {
            me.fire('sort', {items: me._items, previousItems, scope: me})
        }

        return true
    }

    /**
     * Reverses the items array in place.
     * Intended for collections without sorters.
     * @returns {Array} items
     */
    reverse() {
        return this._items.reverse()
    }

    /**
     * @summary Creates or changes the one filter which `property` and `ownerRole` identify, and leaves the others alone.
     *
     * An existing instance takes the other configs. The collection filters once, or not at all when nothing changes.
     * If a setter throws, the instance stays as it was. A new filter has to pass {@link #beforeSetFilters}.
     * `className` and `module` select the class of a new filter, and have to name a filter class in every call.
     * @example store.setFilter({operator: 'like', ownerRole: 'search', property: 'lastname', value: 'smi'})
     * @param {Object} config The configs of the filter; without a `property`, the default of its class identifies it
     * @returns {Neo.collection.Filter}
     */
    setFilter(config) {
        let me                              = this,
            {className, module, ...changes} = config,
            cls                             = module || (className ? Neo.ns(className) : Filter),
            {ownerRole=null, property=cls?.config?.property} = config,
            filter                                           = me.getFilter(property, ownerRole);

        // beforeSetFilters() creates the filter, and is also the one which refuses a wrong class
        if (!filter || cls !== Filter && !Filter.isPrototypeOf(cls)) {
            me.filters = [...me.filters, config];
            return me.getFilter(property, ownerRole)
        }

        let {isUpdating} = filter,
            entries      = Object.entries(changes).filter(([key, value]) => value !== undefined && !Neo.isEqual(value, filter[key])),
            previous     = entries.map(([key]) => [key, filter[key]]);

        filter.isUpdating = true;
        try {
            filter.set(Object.fromEntries(entries))
        } catch (error) {
            filter.set(Object.fromEntries(previous));
            throw error
        } finally {
            // The setter of the flag filters the collection, which is only needed after a change
            if (previous.some(([key, value]) => !Neo.isEqual(value, filter[key]))) {
                filter.isUpdating = isUpdating
            } else {
                filter._isUpdating = isUpdating
            }
        }

        return filter
    }

    /**
     * Removes the first element from the items array and returns this element.
     * @returns {Object} The removed element from the collection; undefined if the collection is empty.
     */
    shift() {
        let mutation = this.splice(0, 1);
        return mutation.removedItems[0]
    }

    /**
     * @param {function} callback Function to test for each item, taking three parameters:
     * @param {Object}   callback.item The current collection item being processed
     * @param {Number}  [callback.index] The index of the current item being processed
     * @param {Array}   [callback.items] The items array of the collection
     *
     * @param {Object} [scope] Value to use as "this" when executing the callback
     * @returns {boolean} true if the callback function returns a truthy value for any collection item, otherwise false
     */
    some(...args) {
        return this._items.some(...args)
    }

    /**
     * @summary Sorts an array of items or records in place using the collection's active sorters.
     *
     * Shared by {@link #doSort} (for flat collections and stores) and `Neo.data.TreeStore` (for localized
     * `#childrenMap` arrays). Both paths read {@link Neo.collection.Sorter.getValue} (so dotted property
     * paths resolve on `Record` instances and plain objects alike) and {@link Neo.collection.Sorter.compareValues}
     * (so `null` / `undefined` sink and numeric convertibility stays transitive).
     *
     * @param {Object[]} arr The array to sort in place.
     * @protected
     */
    sortArray(arr) {
        let me                                        = this,
            {sorters, sortDirections, sortProperties} = me,
            countSorters                              = sortProperties.length || 0,
            hasSortByMethod                           = false,
            hasTransformValue                         = false,
            i, mappedItems, obj, rawValue, sorted, sorter, sortProperty, sortValue, val1, val2;

        if (countSorters < 1 || arr.length < 2) {
            return
        }

        sorters.forEach(key => {
            if (key.sortBy) {
                hasSortByMethod = true
            }

            if (key.useTransformValue) {
                hasTransformValue = true
            }
        });

        if (hasSortByMethod) {
            arr.sort((a, b) => {
                for (i = 0; i < countSorters; i++) {
                    sorter    = sorters[i];
                    sortValue = sorter[sorter.sortBy ? 'sortBy' : 'defaultSortBy'](a, b);

                    if (sortValue !== 0) {
                        return sortValue
                    }
                }

                return 0
            })
        } else {
            if (hasTransformValue) {
                // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/sort#Sorting_with_map
                // The position lives under a Symbol, so a sort property of any name (e.g. `index`) cannot overwrite it
                mappedItems = arr.map((item, index) => {
                    obj = {[sortPosition]: index};

                    for (i = 0; i < countSorters; i++) {
                        sortProperty = sortProperties[i];
                        rawValue     = Sorter.getValue(item, sortProperty);

                        obj[sortProperty] = sorters[i].useTransformValue
                            ? sorters[i].transformValue(rawValue)
                            : rawValue
                    }

                    return obj
                })
            } else {
                mappedItems = arr
            }

            mappedItems.sort((a, b) => {
                for (i = 0; i < countSorters; i++) {
                    sortProperty = sortProperties[i];
                    val1         = hasTransformValue ? a[sortProperty] : Sorter.getValue(a, sortProperty);
                    val2         = hasTransformValue ? b[sortProperty] : Sorter.getValue(b, sortProperty);
                    sortValue    = Sorter.compareValues(val1, val2, sortDirections[i]);

                    if (sortValue !== 0) {
                        return sortValue
                    }
                }

                return 0
            });

            if (hasTransformValue) {
                sorted = mappedItems.map(el => arr[el[sortPosition]]);

                for (i = 0; i < arr.length; i++) {
                    arr[i] = sorted[i]
                }
            }
        }
    }

    /**
     * Removes items from and/or adds items to this collection
     * If the toRemoveArray is used, then the index is not used for removing, the entries are found by key and removed from where they are.
     * If index is not passed, toAddArray is appended to the Collection.
     * @param {Number|null} index
     * @param {Number|Object[]} [removeCountOrToRemoveArray]
     * @param {Object|Object[]} [toAddArray]
     * @param {Boolean} [silent=false] Applies the mutation without firing `mutate` — the write path of
     *     the unfiltered projection, which is part of its collection's mutation, never an observer of it
     * @returns {Object} An object containing the addedItems & removedItems arrays
     */
    splice(index, removeCountOrToRemoveArray, toAddArray, silent=false) {
        let me                 = this,
            {keyProperty, map} = me,
            source             = me.getSource(),
            addedItems         = [],
            items              = me._items,
            removedItems       = [],
            removeCountAtIndex = Neo.isNumber(removeCountOrToRemoveArray) ? removeCountOrToRemoveArray : null,
            toRemoveArray      = Array.isArray(removeCountOrToRemoveArray) ? removeCountOrToRemoveArray : null,
            batch, internalId, i, item, key, len;

        if (!Neo.isNumber(index) && removeCountAtIndex) {
            Logger.error(me.id + ': If index is not passed, removeCountAtIndex cannot be used')
        }

        toAddArray = toAddArray && !Array.isArray(toAddArray) ? [toAddArray] : toAddArray;

        if (toRemoveArray && (len = toRemoveArray.length) > 0) {
            for (i=0; i < len; i++) {
                item = toRemoveArray[i];
                key  = me.isItem(item) ? me.getKey(item) : item;

                if (map.has(key)) {
                    let itemIndex = items.indexOf(map.get(key));

                    if (itemIndex > -1) {
                        let removedItem = items.splice(itemIndex, 1)[0];
                        removedItems.push(removedItem);

                        if (me.trackInternalId && (internalId = me.getInternalKey(removedItem))) {
                            me.internalIdMap.delete(internalId)
                        }
                    }

                    map.delete(key)
                }
            }
        } else if (removeCountAtIndex && removeCountAtIndex > 0) {
            // Optimization: If this is a full clear operation, use map.clear()
            if (index === 0 && removeCountAtIndex === me.count) {
                removedItems = items;
                // The add path below reads `items`: left on the removed array, it would add there
                items = me._items = [];
                map.clear();
                me.internalIdMap?.clear()
            } else {
                removedItems = items.splice(index, removeCountAtIndex);

                // For partial removals, iterate and delete individual items from the map
                removedItems.forEach(e => {
                    map.delete(me.getKey(e));

                    if (me.trackInternalId && (internalId = me.getInternalKey(e))) {
                        me.internalIdMap.delete(internalId)
                    }
                })
            }
        }

        // Only the unfiltered population knows which removals actually happened, even inside a silent bracket.
        removedItems.length && !me.allItems && me.onItemsRemoved?.(removedItems);

        if (toAddArray && (len = toAddArray.length) > 0) {
            let hasEffectiveFilters = me._filters.some(filter => filter.effective);

            for (i=0; i < len; i++) {
                item = toAddArray[i];

                me.assignInternalId?.(item);

                key  = me.getKey(item);

                if (key == null) {
                    item[keyProperty] = key = me.getNextKey(batch ??= {items: toAddArray})
                }

                // Check if the item has the symbol defined (e.g., initialized to null via RecordFactory).
                // We only want to assign the counter to items that opt-in to this feature to support
                // restoring the original insertion order (e.g., Store.sort() with no args).
                // This prevents polluting plain objects in standard Collections.
                if (Object.hasOwn(item, initialIndexSymbol)) {
                    item[initialIndexSymbol] = me.initialIndexCounter++
                }

                if (!map.has(key) && (!hasEffectiveFilters || !me.isFilteredItem(item))) {
                    addedItems.push(item);
                    me.registerItem({item, key, map})
                }
            }

            if (addedItems.length > 0) {
                if (!items || items.length === 0) {
                    // Performance improvement for Safari, see: https://github.com/neomjs/neo/issues/6228
                    me._items = addedItems
                } else {
                    let finalIndex = Neo.isNumber(index) ? index : items.length;

                    if (addedItems.length > 5000) {
                        // Manually splice for large arrays to avoid a stack overflow
                        let beginning = items.slice(0, finalIndex);
                        let end       = items.slice(finalIndex);
                        me._items       = beginning.concat(addedItems, end);
                    } else {
                        items.splice(finalIndex, 0, ...addedItems)
                    }
                }

                if (me.autoSort && me._sorters.length > 0) {
                    me.doSort(undefined, true)
                }
            }
        }

        if (source) {
            if (!source.getSource()) {
                source.preventBubbleUp = true
            }

            if (!me.preventBubbleUp) {
                // console.log('source splice', source.id, 'added:', ...toAddArray, 'removed:', ...removedItems);
                me.startUpdate(true);
                source.splice(null, toRemoveArray || removedItems, toAddArray);
                me.endUpdate(true)
            }

            delete source.preventBubbleUp
        }

        if (addedItems.length > 0 || removedItems.length > 0) {
            me[countMutations]++
        }

        // The unfiltered projection is PART of the mutation, never a subscriber racing the other
        // subscribers for it and never an event consumer: it is written here, on every splice —
        // batched and silent ones included — before anything can observe the mutation, so a listener
        // (the store's own synchronous `load` included) sees `allItems` holding the batch, and a
        // record hydrated inside a listener lands in both collections. The payload is the input
        // rows, because the projection filters nothing itself.
        // skipAllItemsMirror: set by clear(false) so a filtered-view clear keeps allItems intact.
        !me.skipAllItemsMirror && me.allItems?.mirrorMutation({addedItems: toAddArray, removedItems: toRemoveArray || removedItems});

        if (me[updatingIndex] === 0) {
            me.count = me._items.length;

            me.calcValueBands(index || 0);

            !silent && me.fire('mutate', {
                addedItems     : toAddArray,
                preventBubbleUp: me.preventBubbleUp,
                // Always emit actual removed objects, not input keys. `removedItems` (local) is built
                // at line 1487-1488 from `items.splice(indexOfKey(key), 1)[0]` — always object-shaped.
                // The legacy `toRemoveArray || removedItems` fallback emitted the INPUT array, which
                // contained STRING IDs when remove-by-key was used. Rollback at Database.mjs:451
                // (`store.add(mutation.removedItems)`) then attempted Symbol-assignment on primitive
                // strings → TypeError (the transaction-rollback surface failure).
                //
                // Consumer-impact V-B-A 2026-05-18 (scope corrected by cross-family consumer verification, using
                // `rg -n "mutate:|on(['\"]mutate" src ai`):
                //   1. `Database.onNodesMutate` (ai/graph/Database.mjs:378) — consumes via
                //      `storage.removeNodes` → SQLite.mjs:280 `node.id` extraction. REQUIRES object.
                //   2. `Database.onEdgesMutate` (ai/graph/Database.mjs:358) — symmetric edge path.
                //      REQUIRES object.
                //   3. `Collection.Base.onMutate` (this file L1350) — source-bubble: calls
                //      `me.splice(null, opts.removedItems, opts.addedItems)`. `splice` handles BOTH
                //      shapes (L1483: `key = me.isItem(item) ? me.getKey(item) : item`). SHAPE-NEUTRAL.
                //   4. `Data.Store.onCollectionMutate` (src/data/Store.mjs:1048) — uses
                //      `opts.addedItems` only; does not touch `removedItems`. PAYLOAD-NEUTRAL.
                //   5. `Grid.Container.onColumnsMutate` (src/grid/Container.mjs:997) — uses
                //      `me._columns.items` directly; ignores mutation payload. PAYLOAD-NEUTRAL.
                //
                // Net: 2 consumers strictly require object-shape (and previously silently broke or
                // loudly broke when fed strings); 3 are payload-compatible with either shape. Fix
                // is structurally narrow-blast — no consumer breaks, 2 previously-silent bugs also
                // fixed.
                removedItems   : removedItems
            })
        } else if (!me[silentUpdateMode]) {
            me.cacheUpdate({
                addedItems,
                removedItems
            })
        }

        if (me[updatingIndex] === 0) {
            delete me.preventBubbleUp
        }

        return {addedItems, removedItems}
    }

    /**
     * @summary Starts a scoped projection write and retains the state needed to abandon it without publication.
     * Replaced Filter and Sorter instances stay alive until {@link #endProjectionTransaction} commits.
     * A Store's `currentPage` rides along (rule changes reset it silently), so a rollback restores the page too.
     * Opens a config-notification deferral window on the collection: while the projection write runs,
     * reactive readers are not notified of its speculative intermediate states. The matching
     * {@link #endProjectionTransaction} close publishes one coalesced notification per changed config on
     * commit, or discards the window silently on rollback.
     * @returns {Object} The transaction state
     * @protected
     */
    startProjectionTransaction() {
        let me    = this,
            state = {
                allItems                   : me.allItems,
                allItemsCount              : me.allItems?._count,
                allItemsInitialIndexCounter: me.allItems?.initialIndexCounter,
                allItemsItems              : me.allItems?._items.slice(),
                count                      : me._count,
                currentPage                : me.currentPage,
                filters                    : me._filters.slice(),
                initialIndexCounter        : me.initialIndexCounter,
                isFiltered                 : me[isFiltered],
                isSorted                   : me[isSorted],
                items                      : me._items.slice(),
                retiredFilters             : [],
                retiredSorters             : [],
                sorters                    : me._sorters.slice()
            };

        me[projectionTx].push(state);
        me.suspendConfigNotifications();

        return state
    }

    /**
     * @summary The open projection transaction states, oldest first.
     * Read-only: a state leaves the stack only through {@link #endProjectionTransaction}, which splices it
     * off and restores or commits the projection. The getter hands out a defensive copy, so a caller cannot
     * mutate the collection's stack (pop a scope off it, e.g.) — the returned array is a snapshot.
     * {@link Neo.ai.client.InstanceService} reads the stack to recover a scope a start hook opened before
     * throwing, so scope creation stays exception-safe end-to-end for a caller that never received the
     * handle.
     * @returns {Object[]} A defensive copy of the open states
     * @protected
     */
    get projectionTransactionStack() {
        return this[projectionTx].slice()
    }

    /**
     * Prevents the collection from firing events until endUpdate gets called.
     * If you start an update using the startSilentUpdateMode param,
     * the mutation event will not fire after using endUpdate()
     * (you must use the endSilentUpdateMode param for the endUpdate call in case you used
     * startSilentUpdateMode here)
     * @param {Boolean} [startSilentUpdateMode]
     * @see {@link Neo.collection.Base#endUpdate endUpdate}
     */
    startUpdate(startSilentUpdateMode) {
        if (startSilentUpdateMode) {
            this[silentUpdateMode] = true
        }

        this[updatingIndex]++
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            count      : me.count,
            filters    : me.filters.map(filter => filter.toJSON()),
            keyProperty: me.keyProperty,
            sorters    : me.sorters.map(sorter => sorter.toJSON()),
            sourceId   : me.sourceId
        }
    }

    /**
     * Adds one or more elements to the beginning of the collection and returns the new items count
     * @param {Array|Object} item The item(s) to add
     * @returns {Number} the collection count
     */
    unshift(item) {
        this.splice(0, 0, item);
        return this.count
    }

    /**
     * @summary Updates an item's key property and keeps lookup maps in sync without mutating the items array.
     *
     * Preserves visibility boundaries: hidden items (filtered out or collapsed in subclasses) are not
     * inserted into the visible `map`, while `allItems.map` and `valueBandsMap` migrate only when present.
     * @param {Object} item
     * @param {String|Number} newKey
     */
    updateKey(item, newKey) {
        let me     = this,
            oldKey = me.getKey(item);

        if (oldKey !== newKey) {
            let wasInMap = me.map.delete(oldKey);

            item[me.keyProperty] = newKey;
            wasInMap && me.map.set(newKey, item);
            me.allItems?.map.delete(oldKey) && me.allItems.map.set(newKey, item);

            if (me.valueBandsMap?.has(oldKey)) {
                let bands = me.valueBandsMap.get(oldKey);
                me.valueBandsMap.delete(oldKey);
                me.valueBandsMap.set(newKey, bands)
            }

            me[updatingIndex] === 0 && me.fire('updateKey', {item, newKey, oldKey, scope: me})
        }
    }
}

/**
 * The mutate event fires after every splice call (invoked by all methods which change the content of the items array).
 * @event mutate
 * @param {Object[]} addedItems
 * @param {Boolean} preventBubbleUp private
 * @param {Object[]} removedItems
 * @returns {Object}
 */

/**
 * Fires after the filters were applied, also when that hid nothing.
 * @event filter
 * @param {Object}              data
 * @param {Boolean}             data.isFiltered True while at least one filter is active
 * @param {Object[]}            data.items      The visible items
 * @param {Object[]}            data.oldItems   The items that were visible before
 * @param {Neo.collection.Base} data.scope      This collection
 */

/**
 * Fires after the items were sorted.
 * @event sort
 * @param {Object}              data
 * @param {Object[]}            data.items         The items in their new order
 * @param {Object[]}            data.previousItems The items in their old order
 * @param {Neo.collection.Base} data.scope         This collection
 */

/**
 * Fires after `updateKey()` gave an item a new key.
 * @event updateKey
 * @param {Object}              data
 * @param {Object}              data.item
 * @param {String|Number}       data.newKey
 * @param {String|Number}       data.oldKey
 * @param {Neo.collection.Base} data.scope This collection
 */

export default Neo.setupClass(Collection);
