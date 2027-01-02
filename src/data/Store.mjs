import ClassSystemUtil from '../util/ClassSystem.mjs';
import Collection      from '../collection/Base.mjs';
import EffectManager   from '../core/EffectManager.mjs';
import Filter          from '../collection/Filter.mjs';
import Model           from './Model.mjs';
import Observable      from '../core/Observable.mjs';
import Pipeline        from './Pipeline.mjs';
import RecordFactory   from './RecordFactory.mjs';
import SearchFilter    from '../collection/SearchFilter.mjs';
import StoreManager    from '../manager/Store.mjs';
import StoreOffline    from './StoreOffline.mjs';
import StoreSeal       from './StoreSeal.mjs';

const
    emptyRecord          = Object.freeze({}),
    initialIndexSymbol   = Symbol.for('initialIndex'),
    noValueSymbol        = Symbol.for('noValue'),
    ownValuesSymbol      = Symbol.for('ownValues'),
    updatingIndexSymbol  = Symbol.for('updatingIndex'),
    pushInsertStrategies = new Set(['insert', 'reload', 'reloadWhenUncertain', 'upsert']),
    // Model field types whose values a SearchFilter can match as text without a fieldText hook
    plainTextFieldTypes  = new Set(['auto', 'boolean', 'float', 'int', 'integer', 'number', 'string']);

/**
 * @summary The central data management class of the engine: loading, filtering, sorting and syncing records with a backend.
 *
 * @class Neo.data.Store
 * @extends Neo.collection.Base
 * @mixes Neo.core.Observable
 *
 * @summary A powerful, observable collection that manages a set of data records.
 *
 * Neo.data.Store is the central data management class of the Engine. It handles the lifecycle of
 * data records, including loading, filtering, sorting, and synchronization with backend APIs.
 *
 * ### Record Instantiation Strategies: Eager vs. Lazy ("Turbo Mode")
 *
 * The Store supports two distinct strategies for handling record creation, controlled by the `autoInitRecords` config
 * (which defaults to `true`) and the `init` parameter in methods like `add()` and `insert()`.
 *
 * **1. Eager Instantiation (Default: `autoInitRecords: true`)**
 *    - **Behavior**: Raw data objects are immediately converted into `Neo.data.Model` instances.
 *    - **Use Case**: Standard operations, adding single items, interactive edits.
 *    - **Pros**: Returns usable Record instances immediately. High Developer Experience (DX).
 *    - **Cons**: Can be slow for massive datasets (10k+ records).
 *
 * **2. Lazy Instantiation ("Turbo Mode")**
 *    - **Behavior**: Raw data objects are stored directly. `Neo.data.Model` instances are created
 *      "just-in-time" only when they are accessed via `get()`, `getAt()`, or iteration.
 *    - **Use Case**: Bulk loading large datasets (e.g., grids, charts with thousands of points).
 *    - **Pros**: Massive performance gains for initial data load. Enables internal "chunking" to prevent UI freezes.
 *    - **Cons**: `add()` returns a count instead of records. Records are not available until accessed.
 *    - **How to enable**:
 *      - **Global**: Set `autoInitRecords: false` on the Store config.
 *      - **Per-call**: Pass `false` as the second argument to `add()` or `insert()`.
 *      ```javascript
 *      // Global setting
 *      Neo.create(Store, {
 *          autoInitRecords: false,
 *          data: hugeArrayOfData
 *      });
 *
 *      // Per-call override
 *      store.add(hugeArrayOfData, false);
 *      ```
 *
 * ### Soft Hydration & Field Dependencies
 *
 * When operating in Turbo Mode (`autoInitRecords: false`), the Store sorts and filters using raw JSON objects.
 * If a sort or filter operation requires a calculated field that isn't present on the raw object, the Store
 * performs **Soft Hydration** via `resolveField()`. It derives the field's value the way the row's record will
 * (`Neo.data.RecordFactory#deriveRecordData()`: the record's own mapping and default pass, on a copy) and keeps
 * it on the raw object under the field's name, where sorters and filters read it. The row remembers its own value
 * under that name, and the record created from it later parses that, never the kept one: a row's record never
 * depends on what read the row before it.
 *
 * If a calculated field relies on other calculated fields, the Model definition must declare a `depends: []` array.
 * The Store uses this array to recursively resolve and cache all dependencies before executing the main calculation,
 * preventing severe performance bottlenecks (like redundant array reductions).
 *
 * ### Progressive Loading (Streaming)
 *
 * When using a `parser` (e.g., {@link Neo.data.parser.Stream}), the Store supports **Progressive Loading**.
 * Instead of waiting for the entire dataset to load, the Store updates itself incrementally as chunks of data arrive.
 *
 * - **Events:** The `load` event fires multiple times (once per chunk) with the cumulative `total`.
 * - **UI Integration:** Components like `Neo.grid.Container` listen to these events to update their scrollbars and render rows immediately.
 */
class Store extends Collection {
    /**
     * @member {Boolean} #appendNotification=false Synchronous load-commit continuation context.
     * @private
     */
    #appendNotification = false;
    /**
     * @member {Set|null} #batchRecords=null The records of the {@link #updateRows} batch that is publishing them.
     * @private
     */
    #batchRecords = null;
    /**
     * @member {Function|null} #historySeal=null The seal of the history row being replayed, until {@link #writeRows} takes it.
     * @private
     */
    #historySeal = null;
    /**
     * @member {Number} #rowBatchDepth=0 The {@link #updateRows} batches running, a nested one included.
     * @private
     */
    #rowBatchDepth = 0;
    /**
     * @member {Object|null} #rowSeal=null Pending `{consumed, depth, fn}` carrier for `updateRows(changes, {seal})`, until {@link #writeRows} takes it.
     * @private
     */
    #rowSeal = null;
    /**
     * Record notifications deferred while an opted-in key transaction commits its maps.
     * @member {Map} #keyChanges=new Map()
     * @private
     */
    #keyChanges = new Map();
    /**
     * @summary Weak row keys share one lifetime across the Store and its unfiltered mirror.
     * @member {WeakMap}
     * @private
     */
    #memberships = new WeakMap();
    /**
     * True while the current Model was created by this Store from a class or config; a passed instance stays its
     * owner's to retire.
     * @member {Boolean} #ownsModel=false
     * @private
     */
    #ownsModel = false;
    /**
     * True while the current Pipeline was created by this Store from a class, config, default, or `url`; a passed
     * instance stays its owner's to retire.
     * @member {Boolean} #ownsPipeline=false
     * @private
     */
    #ownsPipeline = false;
    /**
     * @member {Number} #pendingLoads=0 Outstanding load invocations, including transport readiness.
     * @private
     */
    #pendingLoads = 0;
    /** @member {Neo.data.Model|null} #resolvedModel=null Cached model reference avoiding reactive getter overhead on hot key paths. @private */
    #resolvedModel = null;
    /** @member {Set<Function>} #streamingReads Read handlers that have received progressive data. @private */
    #streamingReads = new Set();
    /**
     * @member {Boolean} #sortingRecordChange=false Prevents derived tree statistics from recursively sorting.
     * @private
     */
    #sortingRecordChange = false;

    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true
    /**
     * Valid write-origin values accepted by {@link #runWithWriteOrigin}.
     * @member {Set<String>} validWriteOrigins
     * @protected
     * @static
     */
    static validWriteOrigins = new Set(['local', 'history', 'hydrate', 'sync'])

    static config = {
        /**
         * @member {String} className='Neo.data.Store'
         * @protected
         */
        className: 'Neo.data.Store',
        /**
         * @member {String} ntype='store'
         * @protected
         */
        ntype: 'store',
        /**
         * Instead of setting an url, you can define the RPC BE API methods.
         * In case the 4 methods are using the same service and this service is using the CRUD based fn-names,
         * you can switch to a string based shortcut.
         * The following 2 examples are equivalent.
         * @example
         * api: {
         *    create : 'MyApp.backend.UserService.create',
         *    destroy: 'MyApp.backend.UserService.destroy',
         *    read   : 'MyApp.backend.UserService.read',
         *    update : 'MyApp.backend.UserService.update'
         * }
         * @example
         * api: 'MyApp.backend.UserService'
         * @member {Object|String|null} api_=null
         * @reactive
         */
        api_: null,
        /**
         * True to automatically create record instances when adding items.
         * Set to false to enable "Turbo Mode" (Lazy Instantiation) globally for this store.
         * @member {Boolean} autoInitRecords=true
         */
        autoInitRecords: true,
        /**
         * @member {Boolean} autoLoad=false
         */
        autoLoad: false,
        /**
         * Active 1-based page for remote-paged stores. Changing `currentPage` triggers `load()`
         * only when {@link #hasDataSource} is true; local stores without a data source retain their records.
         * @member {Number} currentPage_=1
         * @reactive
         */
        currentPage_: 1,
        /**
         * @member {Array|null} data_=null
         * @reactive
         */
        data_: null,
        /**
         * The undo and redo history of this store's field edits. An object creates the store's own
         * `Neo.data.StoreHistory` from it, and an instance becomes the store's own; `null` records nothing.
         * The app imports `src/data/StoreHistory.mjs`, or passes it as the object's `module`: the store never does.
         * @member {Object|Neo.data.StoreHistory|null} history_=null
         * @reactive
         */
        history_: null,
        /**
         * The initial chunk size for adding large datasets. Set to 0 to disable chunking.
         * @member {Number} initialChunkSize=0
         */
        initialChunkSize: 0,
        /**
         * True when this Store is the internal unfiltered projection (`allItems`) created by `createAllItems()`.
         * Suppresses transport pipeline creation and preserves the parent Store's `model.storeId`.
         * @member {Boolean} isAllItems=false
         * @protected
         */
        isAllItems: false,
        /**
         * @member {Boolean} isGrouped=false
         */
        isGrouped: false,
        /**
         * True once the store has loaded or adopted a loaded source snapshot.
         * @member {Boolean} isLoaded=false
         */
        isLoaded: false,
        /**
         * @member {Boolean} isLoading=false
         */
        isLoading: false,
        /**
         * True while any load() invocation is pending. Consumers observe this state; Store owns its writes.
         * Unlike isLoading, first progressive data does not clear it, and local data edits do not set it.
         * @member {Boolean} isLoadPending_=false
         * @readonly
         * @reactive
         */
        isLoadPending_: false,
        /**
         * True while an active Pipeline read has delivered progressive data. Store owns this state in either
         * execution realm; later chunks preserve the current view, and settlement releases only that read.
         * @member {Boolean} isStreaming=false
         * @readonly
         */
        isStreaming: false,
        /**
         * @member {Neo.core.Base[]} mixins=[StoreOffline,StoreSeal]
         */
        mixins: [StoreOffline, StoreSeal],
        /**
         * The schema of this store's records. For small, inline data a store may omit it: the fields are then
         * inferred from the keys of its rows, untyped, so values pass through as they are. Declare a model to get
         * types, dates, calculated fields and validation on top.
         * @member {Neo.data.Model} model_=null
         * @reactive
         */
        model_: null,
        /**
         * Page size sent on remote loads. Use a value of 0 to not limit the pageSize.
         * Changing `pageSize` resets `currentPage` to 1 and triggers `load()` only when {@link #hasDataSource} is true.
         * @member {Number} pageSize_=0
         * @reactive
         */
        pageSize_: 0,
        /**
         * @member {Object|Neo.data.Pipeline|null} pipeline_=null
         * @reactive
         */
        pipeline_: null,
        /**
         * Controls how unknown keyed pipeline pushes are handled.
         *
         * The default keeps the conservative existing behavior and ignores unknown ids. `insert` and
         * `upsert` add unknown records only when the Store owns its local projection. `reload` always
         * reloads for unknown ids. `reloadWhenUncertain` inserts locally, but reloads instead when
         * remote filtering, remote sorting, or pagination means the pushed record cannot prove visible
         * membership or order.
         * @member {Boolean|String} pushInsertStrategy=false
         */
        pushInsertStrategy: false,
        /**
         * True to let the backend handle the filtering.
         * Useful for buffered stores
         * @member {Boolean} remoteFilter=false
         */
        remoteFilter: false,
        /**
         * True to let the backend handle the sorting.
         * Useful for buffered stores
         * @member {Boolean} remoteSort=false
         */
        remoteSort: false,
        /**
         * Add a path to the root of your data.
         * If the responseRoot is 'data' this is optional.
         * @member {String} responseRoot='data'
         */
        responseRoot: 'data',
        /**
         * Total record count reported by the latest remote load response.
         * Local stores without a data source expose their row count via `count`.
         * @member {Number} totalCount=0
         */
        totalCount: 0,
        /**
         * True to track internalIds in a separate map for O(1) lookup
         * @member {Boolean} trackInternalId=true
         */
        trackInternalId: true,
        /**
         * Url for Ajax requests
         * @member {String|null} url=null
         */
        url: null
    }

    /**
     * Active write origin carried on `recordChange` and `rowsChange` payloads.
     * @member {String} writeOrigin='local'
     * @protected
     */
    writeOrigin = 'local'

    /**
     * @param {Object} config
     */
    construct(config) {
        let me = this;

        super.construct(config);

        me.initOfflineJournal();

        me.on({
            mutate: me.onCollectionMutate,
            sort  : me.onCollectionSort,
            scope : me
        });

        StoreManager.register(me)
    }

    /**
     * Aborts the current parser operation if the parser supports it.
     */
    abort() {
        this.pipeline?.parser?.abort?.()
    }

    /**
     * Overrides collection.Base: add() to convert items into records if needed.
     *
     * The store reports `isLoaded` before it publishes the `load` an add causes, so a listener inside that `load`
     * reads the rows as loaded. A chunked add reports it before its final `load`, once every chunk is in.
     *
     * **1. Eager Mode (`init=true` - Default):**
     * Immediately converts raw data into `Neo.data.Model` instances.
     * Returns an `Array` of the created records.
     *
     * **2. Lazy Mode (`init=false`):**
     * Adds raw data directly for maximum performance. Instantiates records only on access.
     *
     * - **Chunking Active**: If `initialChunkSize > 0` and `items.length > threshold`:
     *   Adds items in chunks to prevent blocking the App Worker (Main Actor).
     *   Returns the new collection `count` (Number).
     *
     * - **No Chunking**: If `initialChunkSize === 0` or `items.length <= threshold`:
     *   Adds raw items directly.
     *   Returns an `Array` of the added raw data objects.
     *
     * @example
     * // 1. Default: Get records immediately
     * const [newRecord] = store.add({name: 'New Item'});
     *
     * @example
     * // 2. Turbo Mode (No Chunking): Get raw objects
     * const [rawObject] = store.add({name: 'Item'}, false);
     *
     * @example
     * // 3. Turbo Mode (Chunking): Get new count
     * store.initialChunkSize = 1000;
     * const newCount = store.add(hugeDataArray, false);
     *
     * @param {Array|Object} item The item(s) to add
     * @param {Boolean} [init=this.autoInitRecords] True to return the created records, false for "Turbo Mode"
     * @returns {Number|Object[]|Neo.data.Model[]} The collection count, raw items, or created records
     */
    add(item, init=this.autoInitRecords) {
        let me        = this,
            items     = Array.isArray(item) ? item : [item],
            threshold = me.initialChunkSize;

        me.assertNotSealing();

        if (init) {
            let prepared = me.prepareAddedItems(items);

            me.isLoaded = true;
            super.add(prepared);

            // the VISIBLE instance per key: the existing record for a duplicate, null for a row an
            // active filter hides
            return prepared.map(i => me.get(me.getKey(i)))
        }

        me.inferRowFields(items);

        if (threshold > 0 && items.length > threshold) {
            let batch = {items};

            for (let row of items) {
                if (me.getKey(row) == null) row[me.keyProperty] = me.getNextKey(batch)
            }

            me.chunkingTotal = me.count + items.length;

            // 1. Add the first chunk. This fires 'mutate' -> 'load' (via onCollectionMutate)
            //    and triggers the initial grid render. The 'load' event will contain the final total count.
            super.add(items.splice(0, threshold));

            // 2. Suspend events to prevent the next 'add' from firing 'load'.
            me.suspendEvents = true;

            // 3. Add the rest of the items silently.
            super.add(items); // Pass raw items directly

            // 4. Resume events.
            me.suspendEvents = false;

            // 5. Manually fire a final 'load' event to update the grid's scrollbar and notify other listeners.
            me.isLoaded = true;
            me.fire('load', {items: me.items, postChunkLoad: true, total: me.chunkingTotal});

            delete me.chunkingTotal;

            return me.count
        }

        me.isLoaded = true;

        return super.add(items) // Pass raw item directly
    }

    /**
     * @summary Adds loaded items while marking their synchronous collection notification as a continuation.
     * @param {Array|Object} items
     * @param {Boolean} [append=false]
     * @returns {Number|Object[]|Neo.data.Model[]}
     * @private
     */
    addLoadedItems(items, append=false) {
        return this.#notifyAs(append, () => this.add(items))
    }

    /**
     * @summary Loads the requested page when the store has a configured data source.
     * Paging is remote-only; changing `currentPage` on a local store without a data source does not clear or reload it.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetCurrentPage(value, oldValue) {
        oldValue && this.hasDataSource() && this.load()
    }

    /**
     * @summary Replaces what the store holds with the assigned data, whether an assignment, `add()` or a load put it there.
     * Raises `isLoading` only inside this accepted assignment, so an equal assignment the config equality check skips
     * never starts a load, and a real outstanding load keeps its pending state. The flag keeps `clear()` from sending
     * a `load` event for the emptied store before the accepted rows are in place.
     * @param {Object[]|Neo.data.Model[]|null} value
     * @param {Object[]|Neo.data.Model[]|null} oldValue
     * @protected
     */
    afterSetData(value, oldValue) {
        let me = this;

        if (me.configsApplied) {
            if (value) {
                me.isLoading = true;

                if (oldValue || me.holdsRecords()) {
                    me.clear()
                }

                me.isLoading = false;

                me.add(value, me.autoInitRecords)
            }
        }
    }

    /**
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetFilters(value, oldValue) {
        super.afterSetFilters(value, oldValue);

        let me = this;

        me._currentPage = 1; // silent update

        oldValue && me.remoteFilter && me.load()
    }

    /**
     * @summary Retires the replaced history with its rows.
     * @param {Neo.data.StoreHistory|null} value
     * @param {Neo.data.StoreHistory|null} oldValue
     * @protected
     */
    afterSetHistory(value, oldValue) {
        oldValue?.destroy();
        this.syncOfflineJournalHistory(value, oldValue)
    }

    /**
     * @summary Caches the active Model, stamps `storeId` on owning Stores, and keeps `allItems` synchronized.
     * @param {Neo.data.Model|null} value    The new Model instance
     * @param {Neo.data.Model|null} oldValue The previous Model instance
     * @protected
     */
    afterSetModel(value, oldValue) {
        let me = this;

        me.#resolvedModel = value || null;

        if (!me.isAllItems) {
            if (value) value.storeId = me.id;
            if (me.allItems) me.allItems.model = value
        }
    }

    /**
     * @summary Resets to page 1 and reloads when the store has a configured data source.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetPageSize(value, oldValue) {
        let me = this;

        if (oldValue) {
            me._currentPage = 1; // silent update
            me.hasDataSource() && me.load()
        }
    }

    /**
     * @param {Neo.data.Pipeline|null} value    The new Pipeline instance
     * @param {Neo.data.Pipeline|null} oldValue The previous Pipeline instance
     * @protected
     */
    afterSetPipeline(value, oldValue) {
        let me = this;

        if (oldValue && !oldValue.isDestroyed) oldValue.un('push', me.onPipelinePush, me);
        value?.on('push', me.onPipelinePush, me)
    }

    /**
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetSorters(value, oldValue) {
        super.afterSetSorters(value, oldValue);

        let me = this;

        me._currentPage = 1; // silent update

        oldValue && me.remoteSort && me.load()
    }

    /**
     * @summary Mirrors readiness when this Store borrows another Store's records.
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetSourceId(value, oldValue) {
        let me = this;

        oldValue && Neo.get(oldValue)?.un('load', me.onSourceLoad, me);
        super.afterSetSourceId(value, oldValue);

        let source = me.getSource();

        if (source instanceof Store) {
            me.isLoaded = source.isLoaded;
            source.on('load', me.onSourceLoad, me, undefined, source);

            if (me.isConstructed && me.isLoaded) {
                me.fire('load', {items: me.items})
            }
        }
    }

    /**
     * @summary Runs synchronous mutations as a continuation of the current data view.
     *
     * Every `load` that `fn`'s mutations fire carries `postChunkLoad: true`, which a bound grid reads as "keep the
     * reader's scroll" (`grid.Body#onStoreLoad`), where an ordinary load resets it to the top. A producer that
     * appends to or trims the rows a reader is looking at, like a live feed's tick, declares that intent here;
     * replacing the data set stays an ordinary load. The previous context returns afterwards, also when `fn`
     * throws, so later mutations stay ordinary.
     * @param {Function} fn Runs synchronously
     * @returns {*} The return value of `fn`
     */
    asContinuation(fn) {
        return this.#notifyAs(true, fn)
    }

    /**
     * @param {Object|String|null} value
     * @param {Object|String|null} oldValue
     * @protected
     * @returns {Object|null}
     */
    beforeSetApi(value, oldValue) {
        this.assertNotSealing();

        if (Neo.typeOf(value) === 'String') {
            value = {
                create : value + '.create',
                destroy: value + '.destroy',
                read   : value + '.read',
                update : value + '.update'
            }
        }

        return value
    }

    /**
     * @summary Creates the store's own history from an object and binds it to this store.
     * The class is named, not imported: `src/manager/transaction/` stays out of every app that never records history.
     * @param {Object|Neo.data.StoreHistory|null} value
     * @param {Object|Neo.data.StoreHistory|null} oldValue
     * @protected
     * @returns {Neo.data.StoreHistory|null}
     */
    beforeSetHistory(value, oldValue) {
        this.assertNotSealing();
        value = value && ClassSystemUtil.beforeSetInstance(value, 'Neo.data.StoreHistory');

        if (value) {
            value.store = this
        }

        return value || null
    }

    /**
     * @summary Creates the Model from a class or config and borrows a passed instance; releases only a Model it created.
     * Records keep reading the Model that created them, so a replaced Model is released, never destroyed.
     * @param {Neo.data.Model|Object} value    The new Model class, config, or instance
     * @param {Neo.data.Model|Object} oldValue The previous Model instance
     * @protected
     * @returns {Neo.data.Model}
     */
    beforeSetModel(value, oldValue) {
        let me = this;

        me.assertNotSealing();

        if (value && value === oldValue) return value;

        me.#ownsModel && oldValue?.release();
        me.#ownsModel = Neo.typeOf(value) !== 'NeoInstance';

        let model = ClassSystemUtil.beforeSetInstance(value, Model);

        // a shared field-less or inferred model would collect every store's inferred fields; give this store its own
        if (model && !me.#ownsModel && !me.isAllItems && (model.fields === null || model.fieldsInferred)) {
            model         = Neo.cloneNeoInstance(model, {
                keyProperty        : model.keyProperty,
                trackModifiedFields: model.trackModifiedFields
            });
            me.#ownsModel = true
        }

        return model
    }

    /**
     * @summary Creates a Pipeline from a class, config, default, or `url`, and borrows a passed instance; destroys only
     * a Pipeline it created.
     * `api`-configured stores load via remotes-api, and `isAllItems` unfiltered projections never own transport,
     * so neither creates a default Pipeline.
     * @param {Object|Neo.data.Pipeline|null} value    The new Pipeline class, config, or instance
     * @param {Object|Neo.data.Pipeline|null} oldValue The previous Pipeline instance
     * @protected
     * @returns {Neo.data.Pipeline|null}
     */
    beforeSetPipeline(value, oldValue) {
        let me = this;

        me.assertNotSealing();

        if (value && value === oldValue) return value;

        if (oldValue && !oldValue.isDestroyed) {
            oldValue.un('push', me.onPipelinePush, me);
            me.#ownsPipeline && oldValue.destroy()
        }

        me.#ownsPipeline = false;
        delete me.urlPipelinePromise;

        // api stores load via remotes-api; allItems is an in-memory mirror and never owns transport
        if (me.api || me.isAllItems) return null;

        if (!value && me.url) {
            // Stored so load() can await readiness (e.g. when autoLoad: true fires right after construction)
            let urlPipelinePromise = import('./connection/Xhr.mjs').then(() => {
                if (me.isDestroyed || me.isDestroying || me.urlPipelinePromise !== urlPipelinePromise) return;
                delete me.urlPipelinePromise;
                me.pipeline = {connection: {ntype: 'connection-xhr', url: me.url}}
            });

            me.urlPipelinePromise = urlPipelinePromise;
            return null
        }

        let pipeline = ClassSystemUtil.beforeSetInstance(value, Pipeline, {store: me});

        me.#ownsPipeline = Boolean(pipeline) && Neo.typeOf(value) !== 'NeoInstance';
        return pipeline
    }

    /**
     * @summary Captures the current held row without hydrating it. The opaque token retains no row,
     * survives projection changes and expires on removal or Store destruction.
     * @param {Number|String} key Row key
     * @returns {Symbol|null} Local membership or null for a missing row
     */
    captureMembership(key) {
        let me   = this,
            item = me.getRow(key);

        if (!item) return null;

        if (!me.#memberships.has(item)) me.#memberships.set(item, Symbol());

        return me.#memberships.get(item)
    }

    /**
     * Overrides collection.Base:doSort() to handle "Turbo Mode" (autoInitRecords: false).
     * In this mode, items are raw objects which may lack the canonical field names used by Sorters.
     * This method "soft hydrates" the raw items by resolving and caching the sort values.
     * @param {Object[]} items
     * @param {Boolean} silent
     * @protected
     */
    doSort(items=this._items, silent=false) {
        let me = this;

        me.assertNotSealing();

        if (!me.autoInitRecords && me.model?.hasComplexFields && me.sorters.length) {
            me.resolveProjectionFields(items, me.sorters.map(sorter => sorter.property))
        }

        super.doSort(items, silent)
    }

    /**
     * @summary Detaches the owned unfiltered projection's edit forwarding, unsubscribes and disposes any store-owned
     * Pipeline, retires the Store and its history, then releases a Model it created.
     * Records can outlive the Store and still read that Model, so it is released, never destroyed; a passed Model or
     * Pipeline instance stays its owner's.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me       = this,
            model    = me.#ownsModel ? me.model : null,
            pipeline = me.pipeline;

        me.destroyOfflineJournal();
        me.history?.destroy();

        if (pipeline && !pipeline.isDestroyed) {
            pipeline.un('push', me.onPipelinePush, me);
            me.#ownsPipeline && pipeline.destroy()
        }

        me.#ownsPipeline = false;
        delete me.urlPipelinePromise;
        me.getSource()?.un('load', me.onSourceLoad, me);
        me.allItems?.un('recordChange', me.onAllItemsRecordChange, me);
        me.allItems?.un('recordBaselineChange', me.onRecordBaselineChange, me);
        me.#memberships   = new WeakMap();
        me.#resolvedModel = null;
        me.#streamingReads.clear();
        me.isStreaming = false;
        StoreManager.unregister(me);

        super.destroy(...args);
        model?.release()
    }

    /**
     * @summary Resolves the canonical key of a raw data object or `Neo.data.Record` instance.
     * This handles the edge case where `keyProperty` refers to a mapped source key (e.g. 'l')
     * which exists on the raw object but not on the Record instance (where it is mapped to e.g. 'login').
     * @param {Object|Neo.data.Record} item
     * @returns {String|Number}
     */
    getKey(item) {
        let me          = this,
            model       = me.#resolvedModel || (me.configsApplied ? null : me.model),
            keyProperty = me.keyProperty || model.keyProperty,
            field, mapping, value;

        if (RecordFactory.isRecord(item)) return item.get(keyProperty);

        value = keyProperty.includes('.') ? Neo.ns(keyProperty, false, item) : item[keyProperty];

        if (me.modelOf !== Store.prototype.modelOf) model = me.modelOf(item);

        // If direct access failed, check for mapping (Reverse Lookup)
        if (value === undefined && model) {
            mapping = model.fieldsMap.get(keyProperty)?.mapping;
            if (mapping) value = mapping.includes('.') ? Neo.ns(mapping, false, item) : item[mapping]
        }

        if (value == null) return value;

        field = model?.fieldsMap.get(keyProperty);

        return !field || RecordFactory.isCanonicalFieldValue(field, value)
            ? value : me.getCanonicalKey(value, model, keyProperty) ?? value
    }

    /**
     * @summary Creates the unfiltered projection without transport, auto-loading, or clobbering `model.storeId`, and
     * forwards its lazy record edits.
     * Overrides `collection.Base` to keep `allItems` a pure in-memory mirror sharing the parent Store's `model`.
     * @param {Object} config The cloned configuration object for the `allItems` Store
     * @returns {Neo.collection.Base}
     * @protected
     */
    createAllItems(config) {
        let me = this;

        // Keep allItems a pure in-memory mirror: no duplicate population, history, transport, or model.storeId clobber.
        Object.assign(config, {
            api                 : null,
            autoLoad            : false,
            data                : null,
            history             : null,
            isAllItems          : true,
            model               : me.model,
            offlineJournal      : null,
            offlineJournalConfig: null,
            pipeline            : null,
            url                 : null
        });

        let allItems = super.createAllItems(config);

        allItems.#memberships = me.#memberships;

        allItems.on('recordChange', me.onAllItemsRecordChange, me);
        allItems.on('recordBaselineChange', me.onRecordBaselineChange, me);

        return allItems
    }

    /**
     * @summary Converts raw data object(s) into `Neo.data.Record` instance(s) of each row's model (`modelOf()`),
     * stamping missing keys with {@link #getNextKey}.
     * @param {Object|Object[]} config
     * @returns {Neo.data.Record|Neo.data.Record[]} Array in case an array was passed
     */
    createRecord(config) {
        let isArray = true;

        if (config) {
            isArray = Array.isArray(config);
            if (!isArray) config = [config];

            let me          = this,
                keyProperty = me.getKeyProperty(),
                keyField    = me.model?.getField(keyProperty),
                hasAutoKey  = Boolean(keyField?.calculate || keyField?.defaultValue != null),
                hasMapping  = Boolean(keyField?.mapping),
                infer       = me.modelOf !== Store.prototype.modelOf || (me.model && (me.model.fields === null || me.model.fieldsInferred)),
                i           = 0,
                len         = config.length,
                simpleKey   = !hasMapping && !keyProperty.includes('.') && me.getKey === Store.prototype.getKey && me.modelOf === Store.prototype.modelOf,
                batch, item, keys;

            for (; i < len; i++) {
                item = config[i];

                if (!RecordFactory.isRecord(item)) {
                    if (item && !hasAutoKey && (keys ? keys[i] : me.getKey(item)) == null && (!hasMapping || Neo.nsWithArrays(keyField.mapping, false, item) == null)) {
                        if (!keys) {
                            keys  = config.map(row => simpleKey && row?.[keyProperty] == null && !RecordFactory.isRecord(row) ? null : me.getKey(row));
                            batch = me.map.size || me.allItems || me.holdsRecords() || keys.some(key => key != null)
                                ? {keys: new Set(keys)} : null
                        }
                        let source = item;

                        item = {...item, [keyProperty]: me.getNextKey(batch)};
                        RecordFactory.copyRawInternalId(source, item)
                    }

                    infer && me.inferFields(item);
                    config[i] = RecordFactory.createRecord(me.modelOf(item), item)
                }
            }
        }

        return isArray ? config : config[0]
    }

    /**
     * Overrides collection.Base:filter() to handle "Turbo Mode" (autoInitRecords: false).
     * In this mode, items are raw objects which may lack the canonical field names used by Filters.
     * This method "soft hydrates" the raw items by resolving and caching the filter values.
     * @param {Boolean} [silent=false]
     * @protected
     */
    filter(silent=false) {
        let me = this;

        me.assertNotSealing();

        if (!me.autoInitRecords && me.model?.hasComplexFields && me.filters.length) {
            let fields = me.filters.filter(f => f.effective).flatMap(f => f.fields || (f.property === null ? [] : [f.property]));

            fields.length && me.resolveProjectionFields((me.allItems || me)._items, fields)
        }

        super.filter(silent)
    }

    /**
     * Overrides collection.Base:find() to ensure the returned item(s) are Record instances.
     * @param {Object|String} property
     * @param {String|Number} [value] Only required in case the first param is a string
     * @param {Boolean} returnFirstMatch=false
     * @returns {Object|Object[]|null}
     */
    find(property, value, returnFirstMatch=false) {
        let me     = this,
            result = super.find(property, value, returnFirstMatch);

        if (returnFirstMatch) {
            return result ? me.get(me.getKey(result)) : null;
        } else {
            return result.map(item => me.get(me.getKey(item)));
        }
    }

    /**
     * Overrides collection.Base:findBy() to ensure the returned item(s) are Record instances.
     * @param {function} fn The function to run for each item inside the start-end range. Return true for a match.
     * @param {Object} scope=this The scope in which the passed function gets executed
     * @param {Number} start=0 The start index
     * @param {Number} end=this.count The end index (up to, last value excluded)
     * @returns {Array}
     */
    findBy(fn, scope=this, start=0, end=this.count) {
        let result = super.findBy(fn, scope, start, end);
        return result.map(item => this.get(this.getKey(item)));
    }

    /**
     * Overrides collection.Base:forEach() to ensure the iterated item is a Record instance.
     * @param {Function} fn The function to execute for each record, called as `fn(record, index, items)`. `items` is a
     * defensive copy of the store's items, shared by the calls: every entry the loop has reached is its Record, and a
     * callback that adds or removes store items gets a fresh copy from the next call on. Treat it as read-only.
     * @param {Object} [scope] Value to use as `this` when executing `fn`.
     */
    forEach(fn, scope) {
        let me    = this,
            count = me.count,
            items = me.items, // the getter copies the whole array on every read: copy per change, not per record
            i     = 0,
            record;

        for (; i < me.count; i++) {
            if (me.count !== count) {
                count = me.count;
                items = me.items
            }

            record   = me.getAt(i);
            items[i] = record; // lazy hydration swapped the raw entry for this Record

            fn.call(scope || me, record, i, items)
        }
    }

    /**
     * @summary Retrieves a hydrated record by key, falling back to {@link #getCanonicalKey} on a raw-key miss.
     * @param {Number|String} key
     * @returns {Object|null}
     */
    get(key) {
        let me   = this,
            item = super.get(key);

        if (!item) {
            let canonicalKey = me.getCanonicalKey(key);

            if (canonicalKey !== undefined && canonicalKey !== key) {
                item = super.get(canonicalKey)
            }
        }

        return me.hydrateRecord(item)
    }

    /**
     * Overrides collection.Base:getAt() to ensure the returned item is a Record instance.
     * @param {Number} index
     * @returns {Object|undefined}
     */
    getAt(index) {
        return this.hydrateRecord(super.getAt(index), index);
    }

    /**
     * @summary Returns the already-resident record at `index` without triggering remote loads or constructing placeholders.
     *
     * On a base in-memory store every record in `items` is resident, so this delegates to {@link #getAt}. Subclasses
     * backed by block-loaded or sparse remote populations override this method to return only resident records (or
     * `undefined` when unloaded) so speculative consumers such as ahead-of-viewport measurement never issue fetches.
     * @param {Number} index Zero-based record index to inspect
     * @returns {Object|undefined}
     */
    getResidentAt(index) {
        return this.getAt(index)
    }

    /**
     * @summary The row this store holds under a key, as it holds it: raw in Turbo Mode until something hydrates it,
     * which this lookup never does. A flat store answers from its unfiltered population (`allItems`), a filtered-out
     * row included; a subclass that holds rows elsewhere answers from there. A raw-key miss falls back to
     * {@link #getCanonicalKey}, as in {@link #get}.
     * @param {Number|String} key
     * @returns {Object|Neo.data.Record|undefined}
     * @protected
     */
    getRow(key) {
        let {map} = this.allItems || this;
        return map.get(map.has(key) ? key : this.getCanonicalKey(key))
    }

    /**
     * @summary Counts canonical scalar values under every predicate except one exact contribution, without source writes.
     * The complete flat local population must already expose canonical values. Raw complex fields, incomplete
     * loads, remote projections and trees are unsupported. Callbacks must be observational; this method never
     * resolves fields or hydrates records. Date values in the result are detached from the source.
     * @param {String} property
     * @param {Neo.collection.Filter|null} excludeFilter=null
     * Buckets retain first-occurrence population order. Expected refusal returns {refused: true, reason}:
     * unknown-filter, remote-projection, incomplete-population, unknown-field, raw-complex-fields,
     * noncanonical-field, unsupported-value, tree-population (TreeStore).
     * Unexpected callback failures propagate.
     * @returns {Object[]|Object}
     */
    getFilterValues(property, excludeFilter=null) {
        // A filter's read set is its declared fields, else its property; callbacks without fields read nothing checked.
        let me         = this, items = me.allItems?._items || me._items,
            properties = new Set([property, ...me.filters.filter(filter => !filter.disabled && filter !== excludeFilter)
                .flatMap(filter => filter.fields || (filter.filterBy || filter.property === null ? [] : [filter.property]))]);

        if (excludeFilter !== null && !me.filters.includes(excludeFilter)) {
            return {refused: true, reason: 'unknown-filter'}
        }
        if (me.isPipelinePushProjectionUncertain()) {
            return {refused: true, reason: 'remote-projection'}
        }
        if (me.isPopulationIncomplete()) {
            return {refused: true, reason: 'incomplete-population'}
        }
        if (!me.model?.getField(property)) return {refused: true, reason: 'unknown-field'};

        for (const item of items) {
            if (!RecordFactory.isRecord(item)) {
                if (me.model.hasComplexFields || me.model.hasNestedFields) {
                    return {refused: true, reason: 'raw-complex-fields'}
                }
                for (const name of properties) {
                    let field = me.model.getField(name), value = item[name], type = field?.type?.toLowerCase();
                    if (!field || !Object.hasOwn(item, name) || (value === undefined && Object.hasOwn(field, 'defaultValue')) ||
                        (type === 'date' && value !== null && !(value instanceof Date)) ||
                        (value && ((type === 'string' || type === 'html') && typeof value !== 'string' ||
                            (type === 'int' || type === 'integer') && !Number.isInteger(value) ||
                            type === 'float' && typeof value !== 'number')) ||
                        (type === 'string' && typeof value === 'string' && /<[^>]+>/.test(value))) {
                        return {refused: true, reason: 'noncanonical-field'}
                    }
                }
            }
            let value = item[property];
            try {
                Filter.getValueKey(value)
            } catch (error) {
                return {refused: true, reason: 'unsupported-value'}
            }
        }

        let buckets = new Map();
        for (const item of me.getFilteredItems(excludeFilter)) {
            let value = item[property], key = Filter.getValueKey(value), bucket = buckets.get(key);
            if (bucket) bucket.count++;
            else buckets.set(key, {key, value: value instanceof Date ? new Date(value) : value, count: 1})
        }
        return [...buckets.values()]
    }

    /**
     * @summary Checks before writing a SearchFilter whether this Store can search `fields`; null means it can.
     * Remote or pipeline-pushed populations are not searchable locally. A field needs a Model entry, and without
     * a `fieldText` hook it must hold plain text: Auto, Boolean, Float, Int, Integer, Number or String.
     * @param {String[]} fields
     * @param {Object|null} [fieldText=null] Per-field `(value, item) => String` hooks
     * @returns {String|null} 'remote-projection', 'unknown-field' or 'unsupported-field'
     */
    getSearchRefusal(fields, fieldText=null) {
        let me = this;

        if (me.remoteFilter || me.isPipelinePushProjectionUncertain()) {
            return 'remote-projection'
        }

        for (const name of fields) {
            let field = me.model?.getField(name);

            if (!field) {
                return 'unknown-field'
            }

            if (!SearchFilter.getHook(fieldText, name) && !plainTextFieldTypes.has(field.type?.toLowerCase() ?? 'auto')) {
                return 'unsupported-field'
            }
        }

        return null
    }

    /**
     * @summary Retrieves the stable internal ID of a record or raw row, lazily assigning and indexing it on demand.
     *
     * Raw Turbo-Mode rows incur zero ID allocation during bulk loads, filters, or sorts; IDs are minted only when
     * requested and indexed in `internalIdMap` (and `allItems.internalIdMap`) when this store owns `item`.
     * @param {Object|Neo.data.Record} item The record or raw row object
     * @returns {String|null} e.g. `'neo-record-1'`
     */
    getInternalId(item) {
        let me = this,
            id = RecordFactory.ensureInternalId(item),
            key;

        if (id) {
            key = me.getKey(item);
            me.trackInternalId && me.map.get(key) === item && me.internalIdMap?.set(id, item);
            me.allItems?.trackInternalId && me.allItems.map.get(key) === item && me.allItems.internalIdMap?.set(id, item)
        }

        return id
    }

    /**
     * @summary Non-allocating hook to read an item's existing internal key (`null` until assigned on demand).
     * @param {Object} item The record or raw row object
     * @returns {String|Number|null}
     */
    getInternalKey(item) {
        return RecordFactory.getInternalId(item)
    }

    /**
     * @returns {String}
     */
    getKeyProperty() {
        return this.keyProperty || this.model.keyProperty
    }

    /**
     * Convenience shortcut to check for int based keyProperties
     * @returns {String|null} lowercase value of the model field type
     */
    getKeyType() {
        let me       = this,
            {model}  = me,
            keyField = model?.getField(me.getKeyProperty());

        return keyField?.type?.toLowerCase() || null
    }

    /**
     * @summary Returns true while a history replay seal is armed on this store.
     * @returns {Boolean}
     * @protected
     */
    hasActiveHistorySeal() {
        return Boolean(this.#historySeal)
    }

    /**
     * @summary Returns true when the store has a configured load source (`api`, `url`, or a readable `pipeline`).
     * Intentionally ignores `Pipeline.globalInterceptorChain` and transform-only `pipeline.normalizer` configs:
     * neither supplies upstream records on its own, so counting them would clear local records on `load()` or page changes.
     * @param {Object} [opts={}]
     * @returns {Boolean}
     * @protected
     */
    hasDataSource(opts={}) {
        let me         = this,
            {pipeline} = me;

        return Boolean(
            me.api || me.url || opts.url || me.urlPipelinePromise ||
            pipeline && (
                pipeline.connection || pipeline.parser ||
                pipeline.workerExecution === 'data' || pipeline.read !== Pipeline.prototype.read
            )
        )
    }

    /**
     * @summary Checks uninterrupted membership without minting proof for a replacement.
     * @param {Number|String} key   Row key
     * @param {Symbol|null}   token Result of captureMembership()
     * @returns {Boolean}
     */
    hasMembership(key, token) {
        return Boolean(token && this.#memberships.get(this.getRow(key)) === token)
    }

    /**
     * @summary Returns true while a caller `updateRows({seal})` callback is armed and waiting for {@link #writeRows}.
     * @returns {Boolean}
     * @protected
     */
    hasPendingRowSeal() {
        return Boolean(this.#rowSeal)
    }

    /**
     * @summary What an eager-mode `add` / `insert` hands to the splice: records, created BEFORE the
     * mutation runs.
     *
     * The mutation — and the unfiltered projection (`allItems`) mirrored inside it — then carries
     * the record instances every listener will see, so no listener can observe a raw/record split:
     * a filter on a calculated field evaluates records, and a mounted list that renders inside the
     * store's own `load` holds the same instances the projection does. The caller's array stays
     * raw (a copy is converted).
     *
     * Overridable: a store whose structural layer annotates raw rows before records exist (see
     * {@link Neo.data.TreeStore#prepareAddedItems}) hands the rows through and hydrates lazily.
     * @param {Object[]} items The raw rows (or records) passed to `add` / `insert`
     * @returns {Object[]} The items to splice
     * @protected
     */
    prepareAddedItems(items) {
        return this.createRecord([...items])
    }

    /**
     * @summary Whether the store holds a record, one a filter hides included.
     * Overridable: {@link Neo.data.TreeStore#holdsRecords} reads its structural layer.
     * @returns {Boolean}
     * @protected
     */
    holdsRecords() {
        return this.count > 0 || this.allItems?.count > 0
    }

    /**
     * @summary Lazily instantiates a raw data object into a `Neo.data.Record` instance of its model (`modelOf()`)
     * and heals internal maps. A row `allItems` hydrated first keeps that record instead of gaining a second one; its
     * edits reach this store through {@link #onAllItemsRecordChange}.
     * @param {Object} item The raw data object or Record
     * @param {Number} [index] Optional index in the items array (for performance)
     * @returns {Neo.data.Record|Object|null} The hydrated Record (or original item if already a record or null)
     * @protected
     */
    hydrateRecord(item, index) {
        let me = this;

        if (item && !RecordFactory.isRecord(item)) {
            me.inferFields(item);

            let rawKey         = me.getKey(item),
                rawPropertyKey = item[me.getKeyProperty()],
                projected      = me.allItems && me.getRow(rawKey),
                model          = me.modelOf(item),
                record         = RecordFactory.isRecord(projected)
                    ? projected
                    : RecordFactory.createRecord(model, me.prepareSealRecordConfig(item, model));

            me.transferMembership(item, record);
            me.healHydratedCollections({index, item, rawKey, rawPropertyKey, record});

            return record
        }

        return item // Already a record or null/undefined
    }

    /**
     * @summary Adds the keys of a raw row as untyped fields when the row's model has no declared fields.
     * A declared model is left unchanged; a model whose fields were inferred keeps accepting keys of later rows.
     * @param {Object|null} item A raw row
     * @protected
     */
    inferFields(item) {
        let me = this;

        if (!item || RecordFactory.isRecord(item) || !Neo.isObject(item)) return;

        let model = me.modelOf(item);

        if (model && (model.fields === null || model.fieldsInferred)) {
            model.addFields(Object.keys(item))
        }
    }

    /**
     * @summary Infers fields for each raw row of a batch, skipping the pass when the store's own model declares fields.
     * @param {Object[]} items Raw rows
     * @protected
     */
    inferRowFields(items) {
        let me    = this,
            infer = me.modelOf !== Store.prototype.modelOf || (me.model && (me.model.fields === null || me.model.fieldsInferred)),
            i     = 0,
            len   = items.length;

        if (infer) {
            for (; i < len; i++) {
                me.inferFields(items[i])
            }
        }
    }

    /**
     * Converts a data object into a Record instance or returns it if it is already one.
     * This method is called by add() and insert() when init=true (default).
     * @param {Object} data The data object or Record instance
     * @returns {Object} The Record instance
     */
    initRecord(data) {
        if (RecordFactory.isRecord(data)) {
            return data
        }

        return this.get(this.getKey(data))
    }

    /**
     * Overrides collection.Base: insert() to convert items into records if needed.
     *
     * **Eager Mode (`init=true` - Default):**
     * Immediately converts raw data into `Neo.data.Model` instances.
     * Returns an `Array` of the created records.
     *
     * **Lazy Mode (`init=false`):**
     * Inserts raw data directly. Instantiates records only on access.
     * Returns an `Array` of the inserted raw data objects.
     *
     * @param {Number} index The index to insert at
     * @param {Array|Object} item The item(s) to add
     * @param {Boolean} [init=this.autoInitRecords] True to return the created records
     * @returns {Object[]|Neo.data.Model[]} The inserted raw items or created records
     */
    insert(index, item, init=this.autoInitRecords) {
        let me   = this,
            list = Array.isArray(item) ? item : [item];

        me.assertNotSealing();
        init || me.inferRowFields(list);

        let items = super.insert(index, init ? me.prepareAddedItems(list) : item);

        return init ? items.map(i => me.get(me.getKey(i))) : items
    }

    /**
     * @summary Overrides collection.Base:isFilteredItem() to soft-hydrate raw items before evaluating filters.
     * In Turbo Mode (or in TreeStore before post-splice record hydration), items are raw objects which may lack
     * the canonical field names or default values used by Filters.
     * @param {Object} item
     * @returns {boolean}
     * @protected
     */
    isFilteredItem(item) {
        let me = this;

        if (!RecordFactory.isRecord(item) && me.filters.length > 0) {
            me.filters.forEach(filter => {
                if (filter.effective) {
                    for (const property of filter.fields || (filter.property === null ? [] : [filter.property])) {
                        if (!Object.hasOwn(item, property)) {
                            me.resolveField(item, property)
                        }
                    }
                }
            })
        }

        return super.isFilteredItem(item)
    }

    /**
     * @summary Loads records through the configured Pipeline, API, or URL and optionally appends the result.
     * @param {Object} opts={}
     * @param {Boolean} [opts.append=false] Append loaded items and preserve continuation position.
     * @param {Object} opts.data
     * @param {Object} opts.headers
     * @param {String} opts.method DELETE, GET, POST, PUT
     * @param {Object} opts.params
     * @param {Number} [opts.params.page] Page to request; the caller owns page selection and Store does not advance it.
     * @param {String} opts.responseType
     * @param {Object} opts.scope
     * @param {String} opts.url
     * @returns {Promise<Object|Object[]>}
     * @protected
     */
    async load(opts={}) {
        let me = this;

        me.assertNotSealing();
        ++me.#pendingLoads;
        me.isLoadPending = true;

        try {
            return await me.#loadRecords(opts)
        } finally {
            --me.#pendingLoads;
            if (!me.isDestroyed) {
                me.isLoadPending = me.#pendingLoads > 0
            }
        }
    }

    /**
     * @summary Executes one transport load and owns its progressive lifetime through settlement.
     * Pipeline data events use the same receiving-Store state whether parsing runs locally or in the Data Worker.
     * @param {Object} opts Load options documented by load().
     * @returns {Promise<Object|Object[]>}
     * @private
     */
    async #loadRecords(opts) {
        let me     = this,
            append = !!opts.append,
            params = {page: me.currentPage, pageSize: me.pageSize, ...opts.params};

        // Ensure the dummy pipeline is fully constructed before proceeding
        if (me.urlPipelinePromise) await me.trap(me.urlPipelinePromise);
        if (me.isDestroyed) throw Neo.isDestroyed;

        if (!me.hasDataSource(opts)) return null;

        if (me.remoteFilter) {
            params.filters = me.exportFilters()
        }

        if (me.remoteSort) {
            params.sorters = me.exportSorters()
        }

        let pipeline = me.pipeline;

        if (pipeline) {
            if (me.items.length > 0 && !append) {
                me.clear();
            }

            if (me.isDestroyed) throw Neo.isDestroyed;

            let wasLoaded = me.isLoaded;

            me.isLoading = true;

            let receivedData = false;

            let onData = (data) => {
                if (me.isDestroyed) return;

                if (data != null && (!Array.isArray(data) || data.length > 0)) {
                    receivedData = true;
                    me.#streamingReads.add(onData);
                    me.isStreaming = true
                }

                me.addLoadedItems(data, append);

                // Progressive Rendering:
                // As soon as we have data, we want the grid to render.
                if (me.isLoading) {
                    me.isLoading = false;
                }
            };

            let onProgress = (data) => {
                if (!me.isDestroyed) me.fire('progress', data);
            };

            // Subscription ids keep removal local to this read even when concurrent handlers share names.
            let releaseId     = Symbol(),
                subscriptions = [
                    ['data', pipeline.on('data', onData)],
                    ['progress', pipeline.on('progress', onProgress)]
                ],
                release       = () => {
                    me.unregisterAsync(releaseId);
                    for (const [event, id] of subscriptions.splice(0)) {
                        if (!pipeline.isDestroyed) pipeline.un(event, id)
                    }
                    me.#streamingReads.delete(onData);
                    if (!me.isDestroyed && !me.isDestroying) me.isStreaming = me.#streamingReads.size > 0
                };

            me.registerAsync(releaseId, release);

            try {
                // params.url can override pipeline/connection url
                if (opts.url) {
                    params.url = opts.url;

                    if (!pipeline.connection) {
                        let ConnectionXhr = (await me.trap(import('./connection/Xhr.mjs'))).default;
                        pipeline.connection = {
                            module: ConnectionXhr,
                            url   : opts.url
                        };
                    }
                }

                let readPromise = pipeline.read(params);

                if (me.isDestroyed) {
                    readPromise?.then?.(null, () => {});
                    throw Neo.isDestroyed
                }

                let response = await me.trap(readPromise);
                release();
                if (me.isDestroyed) throw Neo.isDestroyed;

                if (response != null) {
                    let {items, totalCount} = me.readResponse(response),
                        // Parser data events have already committed progressive rows. Empty data events do not
                        // suppress the final bulk response, which can still carry the fetched rows.
                        commitRows          = () => Array.isArray(items) && items.length > 0 && !receivedData && me.addLoadedItems(items, append),
                        localHydrate        = me.offlineJournal
                            ? await me.trap(me.hydrateFromOfflineJournal({append, commitRows, receivedData, response, totalCount, wasLoaded}))
                            : null;

                    if (me.isDestroyed) throw Neo.isDestroyed;
                    !localHydrate && commitRows();

                    me.set({
                        isLoaded  : true,
                        isLoading : false, // Ensure it's false at the end
                        totalCount: totalCount || (localHydrate ? (me.allItems || me).count : me.count)
                    });
                    me.fire('load', {
                        isLoading    : false,
                        items        : me.items,
                        postChunkLoad: append || receivedData,
                        total        : me.totalCount,
                        ...(localHydrate ? {localHydrate} : {})
                    });
                    return me.items;
                } else if (me.offlineJournal) {
                    return await me.trap(me.finalizeFailedOfflineLoad({
                        append, loadError: new Error(`${me.className}: pipeline read returned null`), receivedData, wasLoaded
                    }))
                } else {
                    me.isLoading = false;
                    return null;
                }
            } catch (e) {
                if (me.isDestroyed || e === Neo.isDestroyed) throw Neo.isDestroyed;
                if (me.offlineJournal) {
                    release();
                    return await me.trap(me.finalizeFailedOfflineLoad({append, loadError: e, receivedData, wasLoaded}))
                }
                me.isLoading = false;
                throw e
            } finally {
                release();
            }
        } else if (me.api) {
            let apiArray = me.api.read.split('.'),
                fn       = apiArray.pop(),
                service  = Neo.ns(apiArray.join('.'));

            // The remotes-api registers asynchronously (Neo.remotes.Api.initAsync()); if the stub
            // is not registered yet, wait for it to finish initializing before giving up.
            if (!service && Neo.config.remotesApiUrl) {
                await (await import('../remotes/Api.mjs')).default.ready();
                service = Neo.ns(apiArray.join('.'))
            }

            if (!service) {
                console.error('Api is not defined', this)
            } else {
                let response = await me.trap(service[fn](params));

                if (response.success) {
                    me.totalCount = response.totalCount;
                    let items = Neo.ns(me.responseRoot, false, response);

                    if (append) {
                        items && me.addLoadedItems(items, true);
                    } else {
                        me.data = items; // fires the load event
                    }

                    me.isLoaded   = true;

                    return append ? me.items : me.data
                }

                return null
            }
        } else {
            opts.url ??= me.url;

            try {
                // Fallback for non-browser based envs like nodejs
                if (globalThis.process?.release) {
                    let { readFile } = await import(/* webpackIgnore: true */ 'fs/promises');
                    let content      = await me.trap(readFile(opts.url, 'utf-8'));
                    let data         = {json: JSON.parse(content)};

                    if (data) {
                        me.data = Neo.ns(me.responseRoot, false, data.json) || data.json // fires the load event
                    }

                    me.isLoaded   = true;

                    return data.json || null
                } else {
                    console.warn('Store.load(): No pipeline, api, or url configured.', me.id);
                    return null
                }
            } catch(err) {
                if (err === Neo.isDestroyed) {
                    throw err
                }

                console.error('Error in Store.load() fallback', {id: me.id, error: err, url: opts.url});
                return null
            }
        }
    }

    /**
     * @summary The model a raw row derives its fields from and becomes a record of: `this.model`, unless a subclass
     * holds rows of another shape. A store that projects rows of its own, such as a group whose fields hold
     * aggregates, answers those with their own model, so the leaf fields' `calculate`, `convert`, `mapping` and
     * `type` never parse them. `createRecord()`, `hydrateRecord()`, `resolveField()` and `resolveRow()` ask it, for
     * a raw row only: a record owns its fields, so an override may tell its rows apart by raw data alone. A model
     * an override answers names this store (`storeId`), as `this.model` does: a record's change reaches the store
     * its model names, and no other.
     * @param {Object|null} item A raw row
     * @returns {Neo.data.Model}
     * @protected
     */
    modelOf(item) {
        return this.model
    }

    /**
     * @summary Runs `fn` with its synchronous `load` notifications marked as continuation or as ordinary.
     * The previous context returns afterwards, also when `fn` throws.
     * @param {Boolean} continuation
     * @param {Function} fn
     * @returns {*} The return value of `fn`
     * @private
     */
    #notifyAs(continuation, fn) {
        let me = this, previous = me.#appendNotification;

        me.#appendNotification = continuation;

        try {
            return fn()
        } finally {
            me.#appendNotification = previous
        }
    }

    /**
     * @summary Re-fires membership changes as synchronous coarse loads, identified for presentation consumers.
     * The additive origin flag lets a consumer recognize a no-op mutation without suppressing
     * ordinary load notifications which can request a repaint of the same records.
     * @param {Object} opts
     */
    onCollectionMutate(opts) {
        let me = this;

        if (me.isConstructed && !me.isLoading) {
            let isFirstChunk = opts.addedItems && me.count === opts.addedItems.length;

            me.fire('load', {
                isLoading    : !!me.isStreaming,
                isMutation   : true,
                items        : me.items,
                postChunkLoad: me.#appendNotification || (!!me.isStreaming && !isFirstChunk),
                total        : me.chunkingTotal
            });
        }
    }

    /**
     * @summary Re-fires a sort as a `load`. This is deliberate — do NOT suppress it.
     *
     * `load` is the store's **coarse** change-notification and `sort` the **fine-grained** one, so a consumer
     * binds whichever granularity it needs. Several bind `load` alone and react to a sort *only* because of
     * this method:
     *
     * - `form.field.ComboBox`
     * - `toolbar.Paging`
     * - `table.Container` — note its `sort` listener is on a *column*, not on the store
     * - `table.Body` and `grid.Body` — the row-rendering surfaces of both data grids
     *
     * Reading this as a conflation and suppressing the fire stops all five updating on a sort, with no error
     * and no failing test. The corresponding consumer-side hazard is the mirror image: a component binding
     * both events runs its `sort` handler *after* the `load` handler has already rebuilt the view, because
     * this store registers its own collection listener in `construct()` — before any component can bind. That
     * second handler is therefore looking at already-corrected state.
     *
     * The coarse payload carries `isSort: true`, so a consumer of both granularities can leave
     * presentation to its fine sort handler without delaying ordinary membership loads.
     */
    onCollectionSort() {
        let me = this;

        if (me.isConstructed) {
            me.fire('load', {items: me.items, isSort: true})
        }
    }

    /**
     * @summary Publishes the first ready snapshot after its source's rows and load state settle.
     * @param {...*} args The load event arguments, followed by the Store supplied at registration.
     * @protected
     */
    onSourceLoad(...args) {
        let   me     = this,
              source = args.at(-1);

        if (me.isLoaded || source !== me.getSource()) return;

        // The view mirrors a source's rows after the source's own load listeners run, and a streamed chunk loads
        // before its source is loaded.
        queueMicrotask(() => {
            if (!me.isDestroying && !me.isDestroyed && source === me.getSource() && source.isLoaded && !me.isLoaded) {
                me.isLoaded = true;
                me.fire('load', {items: me.items})
            }
        })
    }

    /**
     * @summary Establishes the unfiltered population before initial data can be restricted by declared filters.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        if (!me.allItems && !me.hasNtype('tree-store') && me.filters.some(filter => filter.effective)) me.filter(true);

        if (me.data) {
            me.afterSetData(me.data)
        }

        // Being constructed does not mean that related afterSetStore() methods got executed
        // => break the sync flow to ensure potential listeners got applied
        me.trap(Promise.resolve()).then(() => {
            if (me.isLoaded) {
                me.fire('load', {items: me.items})
            } else if (me.autoLoad) {
                me.load()
            }
        })
    }

    /**
     * @param {Object} opts
     * @protected
     */
    onFilterChange(opts) {
        let me = this;

        me.assertNotSealing();

        if (me.remoteFilter) {
            me._currentPage = 1; // silent update
            me.load()
        } else {
            super.onFilterChange(opts)
        }
    }

    /**
     * @summary Expires actual removals before reinsertion, even during silent updates.
     * @param {Iterable} items Removed rows
     * @protected
     */
    onItemsRemoved(items) {
        for (const item of items) {
            this.#memberships.delete(item)
        }
    }

    /**
     * @summary Returns true when the current visible projection is server-owned or page-bounded.
     * Unknown pushed records cannot safely prove membership or order in these modes.
     * @returns {Boolean}
     * @protected
     */
    isPipelinePushProjectionUncertain() {
        let me = this;

        return me.remoteFilter || me.remoteSort || me.pageSize > 0
    }

    /**
     * @summary Returns true when the current projection is still loading or has rows outside `items`.
     * A loaded remote page can be complete even when the remote `totalCount` is larger.
     * @returns {Boolean}
     * @protected
     */
    isPopulationIncomplete() {
        let me = this;

        return me.isLoading || me.isStreaming || !!(me.pipeline && !me.isLoaded) || me.count > (me._items?.length ?? 0)
    }

    /**
     * @summary Handles an unknown keyed pipeline push according to the configured insertion strategy.
     * Local projections can accept inserted records through the normal Store.add() path, which keeps
     * existing filter and sorter semantics. Server-owned or page-bounded projections reload instead.
     * @param {Object} data
     * @protected
     */
    onUnknownPipelinePush(data) {
        let me       = this,
            strategy = me.pushInsertStrategy;

        if (!strategy) {
            return
        }

        if (!pushInsertStrategies.has(strategy)) {
            return
        }

        if (strategy === 'reload') {
            me.load();
            return
        }

        if (me.isPipelinePushProjectionUncertain()) {
            if (strategy === 'reloadWhenUncertain') {
                me.load()
            }
            return
        }

        if (strategy === 'insert' || strategy === 'upsert' || strategy === 'reloadWhenUncertain') {
            me.add(data)
        }
    }

    /**
     * Resolves the canonical key a record insertion would store for a given value, or refuses.
     *
     * @summary Puts a key lookup and a key insertion on one Map identity, so neither can hold a
     * different record under the same key.
     *
     * `Collection.get()` is a strict `Map` lookup, while `add()` routes each field through
     * `RecordFactory.parseRecordValue()` and converts it to its declared type. A value whose type
     * differs from the stored one is therefore not a near-miss but a miss, and callers which answer
     * a miss by inserting will append a second record under the same identity.
     *
     * ## Supported domain
     *
     * A key whose field declares no `convert` and no `calculate`, and which converts to a primitive.
     * Within it, the conversion is delegated to the parser insertion uses, so the declared-type rules
     * stay owned by `RecordFactory` rather than being restated here.
     *
     * Everything else is **refused** with `undefined`, because a wrong key is worse than no key —
     * it inserts a second row under an identity that already exists:
     *
     * - `calculate` derives the stored key from a record that does not exist at lookup time;
     * - `convert` receives the Record at insertion, while a lookup can only offer the raw value, so
     *   a converter which reads the record produces a different key on each path;
     * - an object result — a `Date` key being the realistic case — is equal-but-distinct on every
     *   call, and a `Map` compares keys by identity, so it could never match what was stored;
     * - a value that converts to `NaN`, or which the field's length/nullable rules reject, has no
     *   addressable identity at all.
     *
     * Refusal is not silent at the call site: `onPipelinePush()` drops the push rather than
     * synthesizing a row for a record the payload never successfully named.
     *
     * @param {*} value The key as it was received, e.g. from a server push or a DOM id.
     * @param {Neo.data.Model|null} [model=this.model] Optional row model (`modelOf()`).
     * @param {String} [keyProperty=this.getKeyProperty()] Resolved key field name.
     * @returns {*|undefined} The canonical key, or `undefined` when the value falls outside the
     * supported domain above.
     */
    getCanonicalKey(value, model=this.#resolvedModel || (this.configsApplied ? null : this.model), keyProperty=this.keyProperty || model?.keyProperty) {
        // An absent value is not an identity, whatever the Model says. This is checked before the
        // no-field case on purpose: a Store without a declared key field would otherwise pass null
        // straight through, and a caller which inserts on a miss then adds a row nothing can address.
        if (value === null || value === undefined) {
            return undefined
        }

        let field = model?.fieldsMap.get(keyProperty);

        // With no declared key field there is nothing to canonicalize against, so a present value
        // stands as its own identity.
        if (!field) {
            return value
        }

        // Context-dependent keys cannot be resolved from a value alone — see Supported domain.
        if (field.calculate || field.convert) {
            return undefined
        }

        if (RecordFactory.isCanonicalFieldValue(field, value)) {
            return value
        }

        let canonical = RecordFactory.parseRecordValue({record: emptyRecord, field, value});

        // `typeof null` is 'object'; a null here means the field's own rules rejected the value.
        if (canonical === null || canonical === undefined || Number.isNaN(canonical)) {
            return undefined
        }

        return typeof canonical === 'object' ? undefined : canonical
    }

    /**
     * @param {Object} data
     * @protected
     */
    onPipelinePush(data) {
        let me = this;

        me.assertNotSealing();

        let keyProperty = me.getKeyProperty(),
            id          = me.getCanonicalKey(me.getKey(data)),
            record;

        if (id !== undefined) {
            record = me.get(id);

            // The Collection keys itself by the value it is handed, so a received key would be
            // stored verbatim and then miss every later canonical lookup — the same identity split,
            // one insert further along. Only a key the payload carries directly is rewritten; a
            // mapped one stays the Model's to resolve.
            if (Object.hasOwn(data, keyProperty) && data[keyProperty] !== id) {
                data = {...data, [keyProperty]: id}
            }

            if (record) {
                me.inferFields(data);
                record.set(data)
            } else {
                me.onUnknownPipelinePush(data)
            }
        }
    }

    /**
     * @summary Reapplies opted-in local filters and sorters before publishing the record's settled index.
     * Gets triggered after changing the value of a record field.
     * E.g. myRecord.foo = 'bar';
     * The published `index` is an enumerable getter: listeners that never read it pay no scan, and
     * one that reads after an earlier listener re-sorted the store gets the record's current position.
     * The prepared change of an {@link #updateRows} batch record publishes with `isBatch: true` and reapplies
     * nothing: the batch reapplies once, after its records published. An edit a listener makes meanwhile, also to
     * a batch record, is an ordinary change.
     * @param {Object} data
     * @param {Object[]} data.fields Each field object contains the keys: name, oldValue, value
     * @param {Neo.data.Model} data.model The model instance of the changed record
     * @param {Boolean} [data.prepared] True for a change `RecordFactory#applyPreparedFields` publishes
     * @param {Object} data.record
     */
    onRecordChange(data) {
        let me = this;

        if (me.isRetiredSealRecord(data.record)) return;

        if (me.#keyChanges.has(data.record)) {
            me.#keyChanges.set(data.record, data);
            return
        }
        let isBatch  = data.prepared === true && !!me.#batchRecords?.has(data.record),
            origin   = me.writeOrigin,
            refilter = !isBatch && !me.#sortingRecordChange && me.shouldReapplyFilters(data.record),
            resort   = !isBatch && me.shouldReapplySorters(data),
            history  = data.prepared === true || !me.shouldRecordHistory(origin) ? null : me.history,
            opens    = history && !history.admitting;

        // An ordinary write records its row before any observer, the filter and sort pass below included, and the
        // history's observers hear of it once this publication is over. A prepared change belongs to the owner that
        // adopted it: this store's batch records in writeRows(), any other in its own seal.
        opens && history.admit();

        try {
            history?.recordEdits([{changes: data.fields, key: me.getKey(data.record)}])
        } catch (error) {
            // the write stands and still publishes; only its undo step is lost
            opens && history.revert();
            Neo.logError(error)
        }

        !isBatch && data.prepared !== true && me.notifyRecordDelta({defer: true, fields: data.fields, origin, record: data.record});

        try {
            me.#reapply(refilter, resort);
            let event = Object.defineProperty(isBatch ? {...data, isBatch, origin} : {...data, origin}, 'index', {enumerable: true, get: () => me.indexOf(data.record)});
            me.fire('recordChange', event)
        } finally {
            opens && history.deliver();
            !isBatch && data.prepared !== true && me.flushPendingDeltas(true)
        }
    }

    /**
     * @summary Publishes a reset of a current record's tracking baseline without sorting, filtering, or emitting a
     * `recordChange`. A lazily hydrated record can publish through the unfiltered Store that owns it.
     * @param {Object} data
     * @param {Neo.data.Record} data.record
     * @param {Boolean} data.valueChanged Whether the reset also published an ordinary value change.
     * @protected
     */
    onRecordBaselineChange(data) {
        if (!this.isDestroyed && this.getRow(this.getKey(data.record)) === data.record) {
            this.fire('recordBaselineChange', data)
        }
    }

    /**
     * @summary Forwards current projection-owned edits; notification lifetime is independent of filter reapplication.
     * @param {Object} data
     * @protected
     */
    onAllItemsRecordChange(data) {
        if (!this.isDestroyed && (this.#keyChanges.has(data.record) ||
            this.allItems?.map.get(this.getKey(data.record)) === data.record)) {
            this.onRecordChange(data)
        }
    }

    /**
     * @summary Publishes settled subclass-derived record field changes as `isBatch: true` batch notifications so store
     * listeners and `RecordFactory.observeRecord()` subscribers (such as {@link Neo.state.Provider}) stay synchronized
     * before reactive effects flush and `rowsChange` fires.
     * @param {Array<{fields: Object[], record: Object}>} changes Settled `{fields, record}` entries to publish
     * @param {Error[]}                                   [errors] Collects subscriber errors for the enclosing batch
     * @protected
     */
    publishBatchRecords(changes, errors) {
        let me = this, previous = me.#batchRecords;
        me.#batchRecords = new Set(changes.map(({record}) => record));
        try { changes.forEach(({fields, record}) => RecordFactory.onRecordChange({fields, model: me.model, prepared: true, record}, errors)) }
        finally { me.#batchRecords = previous }
    }

    /**
     * @summary Reads one field of a held row by key and subscribes the active `Neo.core.Effect` when tracking.
     *
     * Resolves the current held row via {@link #getRow} on every call so filtering and lazy hydration preserve
     * held-membership identity while row replacement under the same key binds to the new instance instead of a
     * retired record. Internal Store lookups run with dependency tracking paused so only the fine-grained
     * `(recordInstance, fieldName)` point registers. Inside a tracking Effect, a raw Turbo Mode row hydrates via
     * {@link #hydrateRecord} (preserving its membership token); outside an Effect or while tracking is paused,
     * raw rows remain unhydrated and resolve through {@link #resolveRow}. Returns `undefined` when the key is not
     * held by this store or the store is destroyed.
     * @param {Number|String} key       Canonical or raw row key resolved through {@link #getRow}
     * @param {String}        fieldName Declared or dotted field name to read
     * @returns {*} Current field value, or `undefined` when absent
     */
    readField(key, fieldName) {
        let me = this;

        if (me.isDestroyed || typeof fieldName !== 'string' || !fieldName) return undefined;

        let tracking = !EffectManager.isTrackingPaused && Boolean(EffectManager.getActiveEffect()),
            item;

        EffectManager.pauseTracking();
        try {
            item = me.getRow(key);
            if (item === undefined) return undefined;

            if (!RecordFactory.isRecord(item)) {
                if (!tracking) return RecordFactory.readRowField(me.resolveRow(item, [fieldName]), fieldName);
                item = me.hydrateRecord(item)
            }
        } finally { EffectManager.resumeTracking() }

        return RecordFactory.readField(item, fieldName)
    }

    /**
     * @summary Reads selected fields of a held row by key into a fresh detached plain object without hydrating raw rows.
     *
     * Resolves the current held row via {@link #getRow} (covering filtered-out rows and canonical keys under held
     * membership) with dependency tracking paused, evaluates requested model fields via {@link #resolveRow}, and
     * clones each selected value so mutating the returned object never mutates the Store row or live `Record`.
     * Immediately observes `setSilent()` writes while leaving raw Turbo Mode rows unhydrated and untouched.
     * Returns `null` when the key is not held by this store or the store is destroyed.
     * @param {Number|String}   key        Canonical or raw row key resolved through {@link #getRow}
     * @param {String|String[]} fieldNames Field names (or dotted nested paths) to snapshot
     * @returns {Object|null} Detached plain object of selected fields, or `null` when the key is not held
     */
    readFields(key, fieldNames) {
        let me = this;

        if (me.isDestroyed) return null;

        EffectManager.pauseTracking();
        try {
            let item = me.getRow(key);

            if (item === undefined) return null;

            let names = typeof fieldNames === 'string' ? [fieldNames] : (fieldNames ? [...fieldNames] : []);

            return RecordFactory.copyRowFields(names.length ? me.resolveRow(item, names) : item, names)
        } finally { EffectManager.resumeTracking() }
    }

    /**
     * @summary Checks current opt-in and exact population identity, excluding stale retained records.
     * Given the changed fields, only a filter that reads one reapplies: its `fields`, else its `property`, while a
     * `filterBy` without `fields` may read any. A batch passes no record: its rows are ones the store holds.
     * @param {Object|null} record The changed record, or null for an {@link #updateRows} batch
     * @param {Object[]} [fields] The changed fields, `{name}` each; omitted, any field may have changed
     * @returns {Boolean}
     * @protected
     */
    shouldReapplyFilters(record, fields) {
        return !this.isDestroyed && !this.isPipelinePushProjectionUncertain() && !this.isLoading && !this.isStreaming &&
            (!record || (this.allItems || this).map.get(this.getKey(record)) === record) &&
            this.filters.some(filter => filter.reapplyOnRecordChange && (!fields || this.#reads(filter, fields)) &&
                filter.effective)
    }

    /**
     * @summary Checks whether an opted-in sorter reads a changed field on a current local record.
     * Callback and virtual-field dependencies are opaque, so any edit can affect their order.
     * An omitted fields list checks eligibility before a key transaction knows its calculated changes.
     * @param {Object} data
     * @returns {Boolean}
     * @protected
     */
    shouldReapplySorters({fields, model=this.model, record}) {
        let me = this;
        if (me.isDestroyed || me.#sortingRecordChange || !me.autoSort || me.isLoading || me.isStreaming ||
            me.isPipelinePushProjectionUncertain()) return false;

        if (!me.sorters.some(sorter => sorter.reapplyOnRecordChange && (!fields || me.#reads(sorter, fields, model)))) return false;

        // a filtered flat store sorts only the rows its filters keep; any other store every row it holds
        let key = me.getKey(record);
        return (me.allItems ? me.map.get(key) : me.getRow(key)) === record
    }

    /**
     * @summary Checks whether a filter or sorter reads one of the changed fields: its `fields`, else its `property`. A
     * read meets a change on the same path or on a path below the other, either way round: a read of `profile` sees a
     * change of `profile.name`, and a read of `profile.name` a change of `profile`. A virtual field derives from any, so
     * it reads every change. A `filterBy` or `sortBy` callback without `fields` may read any field.
     * @param {Neo.collection.Filter|Neo.collection.Sorter} rule
     * @param {Object[]} fields The changed fields, `{name}` each
     * @param {Neo.data.Model} [model=this.model]
     * @returns {Boolean}
     * @private
     */
    #reads(rule, fields, model=this.model) {
        let read = rule.fields || (rule.filterBy || rule.sortBy ? null : [rule.property]);
        return !read || read.some(name => !!model.getField(name)?.virtual || typeof name === 'string' &&
            fields.some(({name: changed}) => changed === name || name.startsWith(changed + '.') || changed.startsWith(name + '.')))
    }

    /**
     * @summary Reapplies the filters or sorters a change opted into; `filter()` also applies active sorters.
     * @param {Boolean} refilter
     * @param {Boolean} resort
     */
    #reapply(refilter, resort) {
        if (refilter) this.filter();
        else if (resort) {
            this.#sortingRecordChange = true;
            try { this.doSort() } finally { this.#sortingRecordChange = false }
        }
    }

    /**
     * @summary Commits flat and subclass key maps before publishing record or key notifications.
     *
     * Wraps {@link #updateKeyMaps} in a key transaction so base Collection maps and subclass structural/filter maps
     * settle before `recordChange`, opted-in filter/sort reapplication, and `updateKey` publish.
     * @param {Object} item
     * @param {String|Number} newKey
     */
    updateKey(item, newKey) {
        this.assertNotSealing();

        let oldKey = this.getKey(item);
        if (oldKey === newKey) return this.updateKeyMaps(item, newKey);

        let reapplyFilters = !this.hasNtype('tree-store') && this.shouldReapplyFilters(item),
            reapplySorters = this.shouldReapplySorters({record: item}),
            change, result;
        this.#keyChanges.set(item, null);
        this[updatingIndexSymbol]++;
        try {
            result = this.updateKeyMaps(item, newKey);
            change = this.#keyChanges.get(item)
        } finally {
            this[updatingIndexSymbol]--;
            this.#keyChanges.delete(item)
        }

        if (change) this.onRecordChange(change);
        else if (reapplyFilters && this.shouldReapplyFilters(item)) this.filter();
        else if (reapplySorters && this.shouldReapplySorters({record: item})) this.doSort();
        if (!this.isDestroyed && this[updatingIndexSymbol] === 0) this.fire('updateKey', {item, newKey, oldKey, scope: this});
        return result
    }

    /**
     * @summary Applies a key change inside Store's notification transaction; subclasses extend their own maps here.
     * @param {Object} item
     * @param {String|Number} newKey
     * @protected
     */
    updateKeyMaps(item, newKey) {
        this.assertNotSealing();
        return super.updateKey(item, newKey)
    }

    /**
     * @summary Applies whole-record updates to existing rows as one batch.
     *
     * The key locates the row. Only declared writable fields are copied, including leaves of nested input
     * objects. The caller's objects stay untouched. Field eligibility is shared with {@link #updateRows}.
     * @param {Object[]} records Whole-record input containing the store's key field.
     * @returns {{errors: Error[], missing: Array}} The result of {@link #updateRows}.
     */
    updateRecords(records) {
        return this.updateRows(this.extractRecordRowUpdates(records))
    }

    /**
     * @summary True while a non-empty {@link #updateRows} batch writes its rows and reapplies the filters and sorters
     * it opted into, until it fires `rowsChange`.
     *
     * A `recordChange`, `filter`, `sort` or `mutate` listener that redraws once per change can leave a batch's events
     * to that single `rowsChange`. A batch a listener starts inside another one ends while this stays true: only the
     * outermost batch's `rowsChange` fires with it false. An empty sealed batch (`updateRows([], {seal})`) writes no
     * rows and leaves this false.
     * @member {Boolean} isUpdatingRows
     */
    get isUpdatingRows() {
        return this.#rowBatchDepth > 0
    }

    /**
     * @summary Shared batch routine for {@link #updateRows}, {@link #updateRowsSealed}, and
     * {@link Neo.data.StoreOffline#updateRowsReviewed}.
     *
     * Wraps row adoption and filter/sorter reapplication in an {@link Neo.core.EffectManager} pause so queued
     * reactive effects flush once with `isUpdatingRows === false` and settled visible projection strictly before
     * `rowsChange` fires, collecting any thrown effect errors into `errors`. Any enclosing `EffectManager.pause()`
     * (such as `Neo.batch()`, an outer `set()`, or an `afterSet…()` hook) defers flushing until the outermost
     * pause ends.
     * @param {Object[]}    changes        `[{key, values}]` row edits to apply
     * @param {Object|null} [options=null] Optional `{seal}` or internal `{reviewed}` batch options
     * @returns {{errors: Error[], missing: Array}}
     * @protected
     */
    updateRowBatch(changes, options=null) {
        let me       = this,
            reviewed = options?.admission ? options : options?.reviewed ?? null,
            seal     = me.resolveRowBatchSeal(options);

        me.assertNotSealing();

        if (seal) {
            let empty = me.prepareRowBatchSeal({changes, hasHistorySeal: Boolean(me.#historySeal), hasPendingSeal: Boolean(me.#rowSeal), reviewed, seal});

            if (empty) return empty
        }

        let {missing, rows} = me.collectRowBatchChanges(changes),
            errors          = [];

        if (rows.size) {
            // a recorded batch reaches the history's observers after its whole publication, rowsChange included
            let {model}      = me,
                origin       = me.writeOrigin,
                history      = me.shouldRecordHistory(origin) ? me.history : null,
                historyScope = null,
                paused       = false,
                written      = false,
                carrier      = null,
                fields;

            rows = [...rows.values()];
            me.beginDeltaScope(reviewed, missing);

            try {
                historyScope = me.openRowBatchHistory(history, Boolean(me.#historySeal));
                EffectManager.pause();
                paused = true;
                me.#rowBatchDepth++;
                if (seal) me.#rowSeal = carrier = {consumed: false, depth: me.#rowBatchDepth, fn: seal};

                try {
                    errors = me.writeRows(rows);
                    me.assertRowSealConsumed(carrier);
                    written = true;

                    // every field written, also to the rows writeRows() added, and the calculated ones, which may read them
                    fields = [...new Set([...rows.flatMap(({values}) => Object.keys(values)), ...model.calculatedFieldsMap.keys()])];

                    let changed = fields.map(name => ({name}));

                    me.#reapply(me.shouldReapplyFilters(null, changed), rows.some(({item}) => me.shouldReapplySorters({fields: changed, model, record: item})))
                } finally {
                    if (carrier && me.#rowSeal === carrier) me.#rowSeal = null;
                    written && me.flushBatchRecords?.(errors);
                    me.#rowBatchDepth--
                }

                paused = false;
                EffectManager.resume(errors);
                me.fire('rowsChange', {fields, keys: rows.map(row => row.key), origin})
            } finally {
                if (paused) {
                    let abortedEffectErrors = [];

                    EffectManager.resume(abortedEffectErrors);
                    abortedEffectErrors.forEach(error => Neo.logError(error))
                }

                me.closeRowBatchHistory(historyScope, written);
                me.flushPendingDeltas(true, reviewed)
            }
        }

        return {errors, missing}
    }

    /**
     * @summary Writes a batch of row edits as one change: Turbo Mode rows stay raw, and the batch publishes once.
     *
     * A raw row is written in place, as its own data for those fields: nothing is hydrated, and the values Soft
     * Hydration kept on it derive again from the new data. Rows that already are records adopt their values together
     * ({@link Neo.data.RecordFactory#applyPreparedFields}) and publish `recordChange` with `isBatch: true`. An opted-in
     * filter or sorter (`reapplyOnRecordChange`) that reads a field the batch wrote then reapplies once, and
     * `rowsChange` fires once.
     *
     * Keys go through {@link #getCanonicalKey}, and {@link #getRow} finds the rows: a filtered-out row is held, and so
     * is a `Neo.data.TreeStore` row under a collapsed parent. Changes to one row merge, the later value winning. The
     * key field, a calculated or an undeclared field, or a row of another model ({@link #modelOf}) throws before any
     * row is written. Without `{seal}`, keys the store does not hold are skipped and returned in `missing`.
     *
     * ### Atomic `{seal}` and Sealed Writers
     *
     * Passing `{seal}` makes the batch atomic across sibling work:
     * - **All keys required**: any missing key throws synchronously before any write or `seal` call.
     * - **Admission-before-seal**: local raw/hydrated writes and local `History` admission complete first; if local
     *   admission throws, `seal` never runs.
     * - **Read/write boundary inside `seal(rows)`**: `seal` runs synchronously (Promises/thenables throw `TypeError`),
     *   observes the written warm and raw rows on this store (never a subclass's post-`super.writeRows()` derived
     *   state such as group aggregates), may validate or commit sibling stores, and refuses any re-entrant write back
     *   into this store (warm records, collection/projection mutators, or reactive and non-reactive store configs).
     *   Throwing rolls back warm/raw rows (restoring any touched raw row hydrated via `get()`, `getAt()`, or `allItems`
     *   during `seal` back to its raw object and membership while retiring the displaced record), staged deltas, and
     *   local/nested shared-`History` state with zero notifications. On commit, records hydrated during `seal` stay live
     *   while untouched cold rows remain raw.
     * - **Empty sealed batch**: `updateRows([], {seal})` still enforces mutual exclusion, opens or nested-checkpoints
     *   shared `History`, runs synchronous `seal([])` under the re-entry guard, and reverts on throw.
     *
     * The store exposes three mutually exclusive sealed writers:
     * - **`updateRows(changes, {seal})`**: public multi-store atomic commit seam with synchronous caller validation/sibling
     *   writes and full local/nested-history rollback.
     * - **`updateRowsSealed(changes, seal)`**: protected history replay path under `writeOrigin = 'history'`, moving
     *   the `StoreHistory` cursor inside its seal.
     * - **`updateRowsReviewed(changes, admission)`**: protected proposal/offline admission path verifying exact adopted
     *   scalar values and exact recorded `StoreHistory` steps.
     * @param {Object[]}      changes         Row edits to apply in batch order
     * @param {Number|String} changes[].key   Canonical or raw row key resolved through {@link #getRow}
     * @param {Object}        changes[].values Model field names (dotted for nested fields) and their values
     * @param {Object}        [options]       Optional batch controls
     * @param {Function}      [options.seal]  Synchronous callback invoked with admitted `rows` after local admission and before publication
     * @returns {{errors: Error[], missing: Array}} The errors subscribers and flushed reactive effects threw while
     * the batch published, and the keys the store does not hold
     * @fires rowsChange
     */
    updateRows(changes, options) {
        return this.updateRowBatch(changes, options)
    }

    /**
     * @summary Replays a history step through {@link #updateRows} under write origin `'history'`. The cursor moves
     * after all writes succeed and before any record or batch listener runs. Mutually exclusive with
     * `updateRows(changes, {seal})` and `updateRowsReviewed`.
     * @param {Object[]} changes As {@link #updateRows} takes them
     * @param {Function} seal    The history's seal
     * @returns {{errors: Error[], missing: Array}}
     * @protected
     */
    updateRowsSealed(changes, seal) {
        let me = this;

        me.assertCanEnterHistorySeal(Boolean(me.#rowSeal));
        me.#historySeal = seal;

        try {
            return me.runWithWriteOrigin('history', () => me.updateRows(changes))
        } finally {
            me.#historySeal = null
        }
    }

    /**
     * @summary Writes the rows of an {@link #updateRows} batch. The records adopt their values through one
     * {@link Neo.data.RecordFactory#applyPreparedFields} call. Its seal restores raw rows and staged deltas if a write,
     * history admission, or caller `{seal}` fails. Once admission and any `{seal}` commit, listener errors leave the
     * batch in place.
     *
     * A subclass keeps its derived state in step by reading each row before `super.writeRows()` and after it. A row it
     * rewrites besides them, such as a group that sums them, it appends to `rows` as `{item, key, values}` once
     * `super.writeRows()` returned: the batch's `rowsChange` then reports it after them, and the batch's filters and
     * sorters check its fields too. Because a caller `{seal}` runs inside `super.writeRows()`, it observes written warm
     * and raw rows on this store and never a subclass's post-`super.writeRows()` derived state.
     *
     * After raw adoption, history records the rows `super.writeRows()` gets as one step or seals
     * the replayed row: a row appended afterwards is derived again by a replay. Subclass overrides keep this
     * single-argument signature and must invoke `super.writeRows(rows)` for non-empty sealed calls.
     * @param {Object[]} rows One per row: `{item, key, values}`, the item being the raw row or the record
     * @returns {Error[]} The errors subscribers threw while the records published
     * @protected
     */
    writeRows(rows) {
        let me       = this,
            {model}  = me,
            history  = me.shouldRecordHistory() ? me.history : null,
            owner    = me.#historySeal,
            carrier  = me.#rowSeal?.depth === me.#rowBatchDepth && !me.#rowSeal.consumed ? me.#rowSeal : null,
            rowSeal  = carrier?.fn || null,
            previous = me.#batchRecords,
            records  = [],
            raw      = [],
            before;

        me.assertNotSealing();
        me.#historySeal = null;

        if (carrier) {
            carrier.consumed = true;
            me.#rowSeal      = null
        }

        rows.forEach(row => (RecordFactory.isRecord(row.item) ? records : raw).push(row));
        before           = me.captureRowBefore({history, owner, rows});
        me.#batchRecords = new Set(records.map(({item}) => item));

        try {
            return me.finishReviewedWrite(RecordFactory.applyPreparedFields(model, records.map(({item, values}) => ({fields: values, record: item})), () => me.commitRowBatchSeal({before, history, owner, raw, rows, rowSeal})))
        } finally {
            me.#batchRecords = previous
        }
    }

    /**
     * @summary Reads a load response the way `load()` does: its rows, and the total the server sent beside them.
     *
     * The rows are the response's `data` (the Fetch body, or a normalizer's rows), its `json` (the Xhr body) or the
     * response itself, at `responseRoot` inside an object. The total is the one the object holding the rows names,
     * else the response's own `totalCount`, which an envelope keeps beside a body. A store that loads its own way
     * reads its responses here.
     * @param {Object|Object[]} response A connection's response, or the pipeline's normalized result
     * @returns {{items: Object[]|Object, totalCount: Number|null}} The rows, or the body when no array sits at
     * `responseRoot`, and the total, `null` when the response names none
     * @protected
     */
    readResponse(response) {
        let body  = response.data || response.json || response,
            items = Array.isArray(body) ? body : Neo.ns(this.responseRoot, false, body) || body;

        return {items, totalCount: body.totalCount ?? response.totalCount ?? null}
    }

    /**
     * @summary Resolves a field of a raw Turbo Mode row, by the row's model (`modelOf()`), to the value the row's
     * record will hold, and keeps it on the row under the field's name, where sorters and filters read it (Soft
     * Hydration).
     *
     * The value is the field's `calculate`, or its datum in `Neo.data.RecordFactory#deriveRecordData()` passed
     * through `parseRecordValue()` (convert, type). A field kept on the row answers the kept value, so a second call
     * answers what the first did. The row remembers its own value under each kept name (`Symbol.for('ownValues')`),
     * and the record created from the row parses that instead. A record passed in answers its own value.
     *
     * **Limitations & "Turbo-Safe" Requirement:**
     * This method resolves a *single* field. Of the fields it reads, only those named in the field's `depends` are
     * resolved first.
     *
     * If Field A relies on Field B (e.g., via `calculate` or `convert`), and Field B is also a mapped/calculated field:
     * - **On a Record:** Field B is accessible via its getter.
     * - **On a Raw Object:** Field B is `undefined`.
     *
     * Therefore, Model logic (calculate/convert functions) MUST be written to be "Turbo-Safe" / "Polymorphic".
     * They must check for both the canonical field name (for Records) AND the raw data key (for Turbo Mode).
     *
     * @example
     * calculate: data => (data.mappedName || data.rawKey) + 1
     *
     * @param {Neo.data.Record|Object} item The raw data object, or a record
     * @param {String} fieldName The canonical field name
     * @returns {*} The resolved value
     * @protected
     */
    resolveField(item, fieldName) {
        // a record owns its fields: a name it holds answers itself, any other reads as a path through it
        if (RecordFactory.isRecord(item)) {
            return typeof fieldName === 'string' && !(fieldName in item) ? Neo.ns(fieldName, false, item) : item[fieldName]
        }

        let me    = this,
            model = me.modelOf(item),
            field = model.getField(fieldName),
            entry, map, value;

        if (!field) {
            if (typeof fieldName === 'string' && fieldName.includes('.')) {
                let rootField = fieldName.split('.')[0],
                    root      = model.getField(rootField);

                // a path reads through its root's value, also when the row holds a converted or calculated root
                if (root && (!Object.hasOwn(item, rootField) || root.convert || root.calculate)) {
                    me.resolveField(item, rootField)
                }

                return Neo.ns(fieldName, false, item)
            }

            return undefined
        }

        map   = item[ownValuesSymbol];
        entry = map && Object.hasOwn(map, fieldName) ? map[fieldName] : null;

        // a kept value the caller has replaced since is the row's data again
        if (entry && Object.is(item[fieldName], entry[1])) {
            return entry[1]
        }

        for (const dep of field.depends || []) {
            if (item[dep] === undefined) {
                item[dep] = me.resolveField(item, dep)
            }
        }

        map = item[ownValuesSymbol]; // `depends` may have written one

        value = field.calculate ? field.calculate(item) :
            RecordFactory.deriveFieldValue(RecordFactory.deriveRecordData(item, model), field, fieldName);

        if (!fieldName.includes('.') || field.calculate || field.convert || field.mapping || Object.hasOwn(field, 'defaultValue')) {
            entry = [Object.hasOwn(item, fieldName) ? item[fieldName] : noValueSymbol, value];

            // a new map, never a write into one that a spread copy of the row may share
            item[ownValuesSymbol] = map ? {...map, [fieldName]: entry} : {[fieldName]: entry};
            item[fieldName]       = value
        }

        return value
    }

    /**
     * @summary Resolves missing filter or sort fields without converting raw rows to Records.
     * @param {Object[]} items  Rows to project
     * @param {String[]} fields Filter or sort fields
     * @protected
     */
    resolveProjectionFields(items, fields) {
        for (const item of items) {
            if (!RecordFactory.isRecord(item)) {
                for (const field of fields) {
                    if (!Object.hasOwn(item, field)) this.resolveField(item, field)
                }
            }
        }
    }

    /**
     * @summary Resolves model fields for a raw row on a copy, by the row's model (`modelOf()`), leaving the store's
     * row unchanged.
     * Each name that is a model field, or a dotted path below one (resolved through its root field), gets the value
     * the row's record holds. Every value derives from the row's own data, so the order of the names never matters.
     * Nested objects on a written path are copied. A record, a missing row and a row asked for no model field are
     * returned as they are.
     * @param {Neo.data.Record|Object|null} item The raw row or Record
     * @param {String[]} fieldNames The model fields, or dotted paths below them, to resolve
     * @returns {Neo.data.Record|Object|null} The resolved copy, or the original item when no resolution is needed
     */
    resolveRow(item, fieldNames) {
        let me    = this,
            model = item && !RecordFactory.isRecord(item) && me.modelOf(item),
            own, recordData, resolvedItem;

        if (!model) {
            return item
        }

        for (let name of new Set(fieldNames)) {
            let field = typeof name === 'string' && (model.getField(name) || model.getField(name = name.split('.')[0]));

            if (field) {
                own          ??= RecordFactory.restoreOwnValues({...item});
                resolvedItem ??= {...own};

                let path   = name.split('.'),
                    leaf   = path.pop(),
                    target = resolvedItem;

                path.forEach(key => target = target[key] = {...target[key]});

                if (field.calculate) {
                    target[leaf] = me.resolveField({...own}, name)
                } else {
                    recordData ??= RecordFactory.deriveRecordData(item, model);
                    target[leaf]   = RecordFactory.deriveFieldValue(recordData, field, name)
                }
            }
        }

        return resolvedItem || item
    }

    /**
     * Backend-first create over the remotes-api.
     *
     * If `api.create` is configured, the record is persisted to the backend **first** and only inserted
     * into the store on success — using the server-authoritative response, so backend-assigned fields
     * (e.g. an `id`) are reflected. `add()` re-sorts when a sorter is present, so position is correct.
     * Without an `api.create`, falls back to a local {@link #add}.
     *
     * Rejects and fires the `mutationFailed` event on a backend error, leaving the store unchanged.
     * @param {Object} data The new record's field values
     * @returns {Promise<Neo.data.Record[]>} The added record(s)
     */
    async remoteCreate(data) {
        let me = this;

        me.assertNotSealing();

        if (!Neo.isObject(me.api) || !me.api.create) {
            return me.add(data)
        }

        let response = await me.remoteRpc('create', data);

        if (response?.success) {
            return me.add(Neo.ns(me.responseRoot, false, response) ?? data)
        }

        me.fire('mutationFailed', {action: 'create', data, response});
        throw new Error(response?.message || 'Neo.data.Store: remoteCreate() failed')
    }

    /**
     * Backend-first destroy over the remotes-api.
     *
     * If `api.destroy` is configured, the record is deleted on the backend **first** and only removed
     * from the store on success. Without an `api.destroy`, falls back to a local remove.
     *
     * Rejects and fires the `mutationFailed` event on a backend error, leaving the store unchanged.
     * @param {Neo.data.Record} record
     * @returns {Promise<void>}
     */
    async remoteDestroy(record) {
        let me = this;

        me.assertNotSealing();

        let key = me.getKey(record);

        if (!Neo.isObject(me.api) || !me.api.destroy) {
            me.remove(key);
            return
        }

        let response = await me.remoteRpc('destroy', {[me.getKeyProperty()]: key});

        if (response?.success) {
            me.remove(key);
            return
        }

        me.fire('mutationFailed', {action: 'destroy', record, response});
        throw new Error(response?.message || 'Neo.data.Store: remoteDestroy() failed')
    }

    /**
     * Resolves the `api[verb]` remote stub — awaiting the remotes-api registration if it is still racing
     * the call, mirroring {@link #load} — and invokes it with the given payload.
     * @param {String} verb One of 'create', 'update' or 'destroy'
     * @param {Object} payload
     * @returns {Promise<Object>} The raw backend response (expected shape: `{success, data}`)
     * @protected
     */
    async remoteRpc(verb, payload) {
        let me       = this,
            apiArray = me.api[verb].split('.'),
            fn       = apiArray.pop(),
            service  = Neo.ns(apiArray.join('.'));

        if (!service && Neo.config.remotesApiUrl) {
            await (await import('../remotes/Api.mjs')).default.ready();
            service = Neo.ns(apiArray.join('.'))
        }

        if (!service?.[fn]) {
            throw new Error(`Neo.data.Store: api.${verb} is not defined (${me.api[verb]})`)
        }

        return me.trap(service[fn](payload))
    }

    /**
     * Backend-first update over the remotes-api.
     *
     * If `api.update` is configured, the changed `data` (keyed by the record's `keyProperty`) is persisted
     * to the backend **first** and the server-authoritative result is applied to the record only on success.
     * Without an `api.update`, falls back to a local `record.set(data)`.
     *
     * Rejects and fires the `mutationFailed` event on a backend error, leaving the record unchanged.
     * @param {Neo.data.Record} record
     * @param {Object} data The changed field values to persist
     * @returns {Promise<Neo.data.Record>} The updated record
     */
    async remoteUpdate(record, data) {
        let me = this;

        me.assertNotSealing();

        if (!Neo.isObject(me.api) || !me.api.update) {
            record.set(data);
            return record
        }

        let payload  = {...data, [me.getKeyProperty()]: me.getKey(record)},
            response = await me.remoteRpc('update', payload);

        if (response?.success) {
            record.set(Neo.ns(me.responseRoot, false, response) ?? data);
            return record
        }

        me.fire('mutationFailed', {action: 'update', record, data, response});
        throw new Error(response?.message || 'Neo.data.Store: remoteUpdate() failed')
    }

    /**
     * @summary Assigns the data config while optionally marking its load notifications as continuation.
     * Data hooks, records, filtering and sorting retain their normal behavior; this does not append rows.
     * The notification context is restored after nested calls or errors, so later mutations stay ordinary.
     * @param {Object[]|Neo.data.Model[]} data The data config's next value.
     * @param {Object} [options={}]
     * @param {Boolean} [options.continuation=false] Whether this assignment continues the current data view.
     * @returns {void}
     */
    setData(data, {continuation=false}={}) {
        let me = this;

        me.assertNotSealing();
        me.#notifyAs(continuation === true, () => {me.data = data})
    }

    /**
     * @param {Object} opts={}
     * @param {String} opts.direction
     * @param {String} opts.property
     */
    sort(opts={}) {
        let me = this;

        me.assertNotSealing();
        me._currentPage = 1; // silent update

        if (me.configsApplied) {
            if (opts.direction) {
                me.sorters = [{
                    direction: opts.direction,
                    property : opts.property
                }]
            } else {
                if (!me.remoteSort) {
                    me.sorters = [{
                        direction: 'ASC',
                        property : initialIndexSymbol
                    }]
                }
            }
        }
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            autoInitRecords : me.autoInitRecords,
            autoLoad        : me.autoLoad,
            currentPage     : me.currentPage,
            initialChunkSize: me.initialChunkSize,
            isGrouped       : me.isGrouped,
            isLoaded        : me.isLoaded,
            isLoading       : me.isLoading,
            model           : me.model?.toJSON(),
            pageSize        : me.pageSize,
            pipeline        : me.pipeline?.toJSON(),
            remoteFilter    : me.remoteFilter,
            remoteSort      : me.remoteSort,
            totalCount      : me.totalCount,
            url             : me.url
        }
    }

    /**
     * @summary Transfers a row's local membership token from one instance to another during lazy hydration or rollback.
     * @param {Object} from Row or record currently holding the membership token
     * @param {Object} to   Replacement record or restored raw row receiving the token
     * @protected
     */
    transferMembership(from, to) {
        let me    = this,
            token = me.#memberships.get(from);

        if (token) {
            me.#memberships.delete(from);
            me.#memberships.set(to, token)
        }
    }
}

/**
 * The rowsChange event fires once per non-empty {@link Neo.data.Store#updateRows} batch, after its rows hold their
 * new values, any caller `{seal}` callback returned cleanly, opted-in filters and sorters reapplied, and queued
 * reactive effects flushed (unless deferred by an enclosing `EffectManager.pause()`, such as `Neo.batch()`, an outer
 * `set()`, or an `afterSet…()` hook). A raw row publishes nothing else; each hydrated record of the batch published
 * `recordChange` with `isBatch: true` before it. Never fires on rollback or for an empty sealed batch
 * (`updateRows([], {seal})`).
 * @event rowsChange
 * @param {String[]} fields The fields the batch wrote, also to the rows a subclass added
 * ({@link Neo.data.Store#writeRows}), and the model's calculated fields, which may read them
 * @param {Array}    keys   The changed rows' keys, in batch order, then those of the rows a subclass added
 * @param {String}   origin Write origin (`'local'`, `'history'`, `'hydrate'`, or `'sync'`)
 */

/**
 * Fires when a tracked record accepts a new editing baseline.
 * @event recordBaselineChange
 * @param {Neo.data.Record} record The current record.
 * @param {Boolean} valueChanged Whether the reset also published ordinary value changes.
 */

/**
 * Fires when the items are ready to use: after a load, new `data`, each chunk of a stream, an added or removed item and
 * a sort. A filter fires `filter` instead.
 * @event load
 * @param {Object}      data
 * @param {Object[]}    data.items           The visible items: records, or raw rows while `autoInitRecords` is false
 * @param {Boolean}     [data.isLoading]     True while more chunks of a stream follow
 * @param {Boolean}     [data.isMutation]    True when `data`, `add()`, `insert()` or `remove()` changed the items
 * @param {Boolean}     [data.isSort]        True when only the order changed
 * @param {Object}      [data.localHydrate]  Offline journal hydration summary when `offlineJournal` is configured
 * @param {Boolean}     [data.postChunkLoad] True when this continues an earlier `load`; a grid keeps its scroll place
 * @param {Number|null} [data.total]         All items to expect, when known
 */

/**
 * Fires when the backend refused `remoteCreate()`, `remoteDestroy()` or `remoteUpdate()`. The store stays as it was,
 * and the promise of the method rejects as well.
 * @event mutationFailed
 * @param {Object}                      data
 * @param {'create'|'destroy'|'update'} data.action
 * @param {Object}                      [data.data]   The values of a create or an update
 * @param {Neo.data.Record}             [data.record] The record of a destroy or an update
 * @param {Object}                      data.response The answer of the backend
 */

/**
 * Fires for each piece of a streamed response.
 * @event progress
 * @param {Object} data
 * @param {Number} data.loaded The bytes received so far
 * @param {Number} data.total  The bytes to expect, 0 when the server does not say
 */

/**
 * Fires after one or more fields of a record changed. Changes of one `record.set()` arrive together.
 * Hydrated records participating in an {@link Neo.data.Store#updateRows} batch publish with `isBatch: true` only
 * after local admission and any `{seal}` callback succeed.
 * @event recordChange
 * @param {Object}          data
 * @param {Object[]}        data.fields    One `{name, oldValue, value}` for each changed field
 * @param {Number}          data.index     The index of the record, -1 when a filter hides it
 * @param {Boolean}         [data.isBatch] True for a record inside an `updateRows()` batch
 * @param {Neo.data.Model}  data.model
 * @param {String}          data.origin    Write origin (`'local'`, `'history'`, `'hydrate'`, or `'sync'`)
 * @param {Neo.data.Record} data.record
 */

/**
 * Fires after `updateKey()` gave a record a new key.
 * @event updateKey
 * @param {Object}          data
 * @param {Neo.data.Record} data.item
 * @param {String|Number}   data.newKey
 * @param {String|Number}   data.oldKey
 * @param {Neo.data.Store}  data.scope This store
 */

export default Neo.setupClass(Store);
