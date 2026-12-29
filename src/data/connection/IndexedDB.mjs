import Base from './Base.mjs';

/**
 * @summary A data connection that persists keyed records in browser IndexedDB object stores.
 *
 * Supports App-worker and Data-worker (`workerExecution: 'data'`) {@link Neo.data.Pipeline} execution
 * with one lazily opened `IDBDatabase` handle per lifecycle, idempotent single- or multi-store
 * schema upgrades, `versionchange` handle release, and O(changed rows) incremental writes.
 *
 * @class Neo.data.connection.IndexedDB
 * @extends Neo.data.connection.Base
 */
class IndexedDB extends Base {
    /**
     * Fires when another window or connection opens a higher schema version and this connection closes its stale handle.
     * @event versionChange
     * @param {Object}      data
     * @param {String}      data.dbName
     * @param {Number|null} data.newVersion
     * @param {Number|null} data.oldVersion
     * @param {String}      data.source
     */
    static config = {
        /**
         * @member {String} className='Neo.data.connection.IndexedDB'
         * @protected
         */
        className: 'Neo.data.connection.IndexedDB',
        /**
         * @member {String} ntype='connection-indexeddb'
         * @protected
         */
        ntype: 'connection-indexeddb',
        /**
         * @member {Boolean} autoIncrement_=false
         * @reactive
         */
        autoIncrement_: false,
        /**
         * @member {String|null} dbName_=null
         * @reactive
         */
        dbName_: null,
        /**
         * Index descriptors created on the default {@link #storeName} during schema upgrade.
         * Each entry supports `{name: String, keyPath: String|String[]=name, multiEntry: Boolean=false, unique: Boolean=false, options?: Object}`.
         * @member {Object[]} indexes_=[]
         * @reactive
         */
        indexes_: [],
        /**
         * @member {String|String[]|null} keyPath_='id'
         * @reactive
         */
        keyPath_: 'id',
        /**
         * Multi-store schema descriptors created during {@link #upgradeDatabase}.
         * Each entry supports `{name: String, keyPath: String|String[]|null=this.keyPath, autoIncrement: Boolean=false, indexes: Object[]=[]}`
         * where each index entry follows the {@link #indexes} descriptor shape (`{name, keyPath, multiEntry=false, unique=false, options?}`).
         * @member {Object[]|null} objectStores_=null
         * @reactive
         */
        objectStores_: null,
        /**
         * @member {String} storeName_='records'
         * @reactive
         */
        storeName_: 'records',
        /**
         * @member {Number} version_=1
         * @reactive
         */
        version_: 1
    }

    /**
     * @member {IDBDatabase|null} #db=null
     * @private
     */
    #db = null
    /**
     * @member {Promise<IDBDatabase>|null} #openPromise=null
     * @private
     */
    #openPromise = null

    /**
     * @summary Resets the cached database handle when `dbName` changes.
     * @param {String|null} value    New database name
     * @param {String|null} oldValue Previous database name
     * @protected
     */
    afterSetDbName(value, oldValue) {
        oldValue !== undefined && this.closeDatabase()
    }

    /**
     * @summary Resets the cached database handle when `version` changes.
     * @param {Number} value    New schema version
     * @param {Number} oldValue Previous schema version
     * @protected
     */
    afterSetVersion(value, oldValue) {
        oldValue !== undefined && this.closeDatabase()
    }

    /**
     * @summary Clears all records from the target object store on direct connection calls.
     * @param {Object} [params={}] Clear options (`{storeName, signal}`)
     * @returns {Promise<{cleared: Boolean}>}
     */
    async clear(params={}) {
        let me = this;

        await me.runTransaction({
            mode     : 'readwrite',
            operation: store => me.promisifyRequest(store.clear()),
            signal   : params.signal,
            storeName: params.storeName
        });

        return {cleared: true}
    }

    /**
     * @summary Closes the cached `IDBDatabase` handle and clears pending open state.
     * @protected
     */
    closeDatabase() {
        let me = this,
            db = me.#db;

        me.#db          = null;
        me.#openPromise = null;
        db?.close?.()
    }

    /**
     * @summary Writes one or more records incrementally inside one `readwrite` transaction.
     * @param {Object} [params={}] Write options (`{storeName, record, records, signal}`)
     * @returns {Promise<{count: Number, data: Object[], keys: Array}>}
     */
    async create(params={}) {
        return this.writeRecords(params)
    }

    /**
     * @summary Deletes one key, a batch of keys, or all records (`all: true`) from the target object store.
     * @param {Object} [params={}] Delete options (`{storeName, key, keys, all, signal}`)
     * @returns {Promise<Object>}
     */
    async delete(params={}) {
        let me = this;

        if (params.all === true) {
            return me.clear({signal: params.signal, storeName: params.storeName})
        }

        let keys = Array.isArray(params.keys) ? params.keys : params.key !== undefined ? [params.key] : [];

        await me.runTransaction({
            mode     : 'readwrite',
            operation: store => me.runRequests(keys, key => store.delete(key)),
            signal   : params.signal,
            storeName: params.storeName
        });

        return {count: keys.length, keys}
    }

    /**
     * @summary Closes the active IndexedDB handle and destroys this connection instance.
     * @param {Boolean} [silent=false] True to suppress destroy events
     */
    destroy(silent=false) {
        this.closeDatabase();
        super.destroy(silent)
    }

    /**
     * @summary Returns the host environment's `IDBFactory` implementation.
     * @returns {IDBFactory|null}
     * @protected
     */
    getIndexedDB() {
        return globalThis.indexedDB || null
    }

    /**
     * @summary Converts a native `IDBKeyRange`, raw key, or worker-serializable range descriptor into an IndexedDB query.
     *
     * Supported descriptor shapes (all boolean bounds default to `false`):
     * - `{only: *}` → `IDBKeyRange.only(only)`
     * - `{lower: *, upper: *, lowerOpen?: Boolean=false, upperOpen?: Boolean=false}` → `IDBKeyRange.bound(...)`
     * - `{lower: *, lowerOpen?: Boolean=false}` → `IDBKeyRange.lowerBound(...)`
     * - `{upper: *, upperOpen?: Boolean=false}` → `IDBKeyRange.upperBound(...)`
     *
     * @param {IDBKeyRange|Object|*|null} [range] Key, native `IDBKeyRange`, or serializable range descriptor
     * @returns {IDBKeyRange|*|undefined}
     * @protected
     */
    getKeyRange(range) {
        if (range == null) return undefined;

        let KeyRange = globalThis.IDBKeyRange;

        if (!KeyRange || range instanceof KeyRange || !Neo.isObject(range)) {
            return range
        }

        if (Object.hasOwn(range, 'only')) {
            return KeyRange.only(range.only)
        }

        let hasLower = Object.hasOwn(range, 'lower'),
            hasUpper = Object.hasOwn(range, 'upper');

        if (hasLower && hasUpper) {
            return KeyRange.bound(range.lower, range.upper, Boolean(range.lowerOpen), Boolean(range.upperOpen))
        }

        if (hasLower) {
            return KeyRange.lowerBound(range.lower, Boolean(range.lowerOpen))
        }

        if (hasUpper) {
            return KeyRange.upperBound(range.upper, Boolean(range.upperOpen))
        }

        return range
    }

    /**
     * @summary Normalizes object store descriptors from `objectStores` or single-store defaults.
     * @returns {Object[]}
     * @protected
     */
    getObjectStoreDefinitions() {
        let me     = this,
            stores = Array.isArray(me.objectStores) && me.objectStores.length > 0
                ? me.objectStores
                : [{autoIncrement: me.autoIncrement, indexes: me.indexes, keyPath: me.keyPath, name: me.storeName}];

        return stores.map(spec => ({
            autoIncrement: Boolean(spec.autoIncrement),
            indexes      : Array.isArray(spec.indexes) ? spec.indexes : [],
            keyPath      : spec.keyPath === undefined ? me.keyPath : spec.keyPath,
            name         : spec.name
        }))
    }

    /**
     * @summary Maps raw IndexedDB DOMExceptions or error descriptors into typed `NEO_INDEXEDDB_*` errors.
     * @param {*}      error                                Caught error, DOMException, or `{code, message, cause}`
     * @param {String} [fallbackCode='NEO_INDEXEDDB_ERROR'] Fallback error code when unrecognized
     * @returns {Error}
     * @protected
     */
    normalizeError(error, fallbackCode='NEO_INDEXEDDB_ERROR') {
        if (error instanceof Error && String(error.code || '').startsWith('NEO_INDEXEDDB_')) {
            return error
        }

        let map = {
                AbortError        : 'NEO_INDEXEDDB_ABORTED',
                NotFoundError     : 'NEO_INDEXEDDB_STORE_NOT_FOUND',
                QuotaExceededError: 'NEO_INDEXEDDB_QUOTA_EXCEEDED'
            },
            code  = error?.code === 22
                ? 'NEO_INDEXEDDB_QUOTA_EXCEEDED'
                : String(error?.code || '').startsWith('NEO_INDEXEDDB_')
                    ? error.code
                    : map[error?.name] || fallbackCode,
            cause = error instanceof Error ? error : error?.cause,
            err   = new Error(error?.message || String(error || code), cause ? {cause} : undefined);

        err.code = code;
        return err
    }

    /**
     * @summary Normalizes read pagination parameters, treating `pageSize: 0` or omitted `limit` as unbounded.
     * @param {Object} [params={}] Read parameters (`{limit, offset, page, pageSize}`)
     * @returns {{limit: Number|null, offset: Number}}
     * @protected
     */
    normalizeReadWindow(params={}) {
        let rawLimit = params.limit !== undefined ? params.limit : params.pageSize,
            limit    = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : null,
            offset   = Number.isFinite(params.offset) && params.offset >= 0
                ? Math.floor(params.offset)
                : limit !== null && Number.isFinite(params.page) && params.page > 1
                    ? (Math.floor(params.page) - 1) * limit
                    : 0;

        return {limit, offset}
    }

    /**
     * @summary Opens and caches the configured `IDBDatabase`, applying schema upgrades and `versionchange` cleanup.
     * @returns {Promise<IDBDatabase>}
     * @protected
     */
    openDatabase() {
        let me = this;

        if (me.isDestroyed)  return Promise.reject(me.normalizeError({code: 'NEO_INDEXEDDB_DESTROYED',        message: 'IndexedDB connection has been destroyed'}));
        if (me.#db)          return Promise.resolve(me.#db);
        if (me.#openPromise) return me.#openPromise;
        if (!me.dbName)      return Promise.reject(me.normalizeError({code: 'NEO_INDEXEDDB_DB_NAME_REQUIRED', message: 'IndexedDB connection requires a non-empty dbName'}));

        let idb = me.getIndexedDB();

        if (!idb || typeof idb.open !== 'function') {
            return Promise.reject(me.normalizeError({code: 'NEO_INDEXEDDB_UNAVAILABLE', message: 'IndexedDB API is unavailable'}))
        }

        let openPromise = new Promise((resolve, reject) => {
            let request;

            try {
                request = idb.open(me.dbName, me.version)
            } catch (error) {
                reject(me.normalizeError(error, 'NEO_INDEXEDDB_OPEN_FAILED'));
                return
            }

            request.onerror = () => reject(me.normalizeError(request.error, 'NEO_INDEXEDDB_OPEN_FAILED'));

            request.onupgradeneeded = event => {
                try {
                    me.upgradeDatabase({
                        db         : request.result,
                        newVersion : event?.newVersion ?? me.version,
                        oldVersion : event?.oldVersion ?? 0,
                        transaction: request.transaction
                    })
                } catch (error) {
                    try {
                        request.transaction?.abort?.()
                    } catch {}

                    reject(me.normalizeError(error, 'NEO_INDEXEDDB_UPGRADE_FAILED'))
                }
            };

            request.onsuccess = () => {
                let db = request.result;

                if (me.isDestroyed || me.#openPromise !== openPromise) {
                    db?.close?.();
                    reject(me.normalizeError({code: 'NEO_INDEXEDDB_ABORTED', message: 'IndexedDB open cancelled'}));
                    return
                }

                db.onversionchange = event => {
                    me.#db === db ? me.closeDatabase() : db?.close?.();
                    !me.isDestroyed && me.fire('versionChange', {
                        dbName    : me.dbName,
                        newVersion: event?.newVersion ?? null,
                        oldVersion: event?.oldVersion ?? null
                    })
                };

                db.onclose = () => {
                    if (me.#db === db) {
                        me.#db          = null;
                        me.#openPromise = null
                    }
                };

                me.#db = db;
                resolve(db)
            }
        });

        me.#openPromise = openPromise;
        openPromise.catch(() => {
            if (me.#openPromise === openPromise) {
                me.#openPromise = null
            }
        });

        return openPromise
    }

    /**
     * @summary Wraps a single `IDBRequest` in a Promise with normalized error mapping.
     * @param {IDBRequest} request Native IndexedDB request
     * @returns {Promise<*>}
     * @protected
     */
    promisifyRequest(request) {
        let me = this;

        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror   = () => reject(me.normalizeError(request.error, 'NEO_INDEXEDDB_REQUEST_FAILED'))
        })
    }

    /**
     * @summary Reads records by key, key list, index/range, or paginated/unbounded store scan.
     * @param {Object}                     [params={}]             Read options
     * @param {String}                     [params.index]          Optional index name to query instead of primary keys
     * @param {*}                          [params.key]            Single primary or index key to look up
     * @param {Array}                      [params.keys]           Batch of primary or index keys to look up
     * @param {Number}                     [params.limit]          Maximum number of records to return (omitted or `<= 0` is unbounded)
     * @param {Number}                     [params.offset]         Number of matching records to skip before collecting results
     * @param {Number}                     [params.page]           1-based page number used with `pageSize` when `offset` is omitted
     * @param {Number}                     [params.pageSize]       Page size (`0` or omitted is treated as unbounded)
     * @param {IDBKeyRange|Object|*}       [params.range]          Native `IDBKeyRange`, key, or descriptor `{only}` / `{lower, upper, lowerOpen=false, upperOpen=false}`
     * @param {AbortSignal}                [params.signal]         Optional abort signal cancelling the transaction
     * @param {String}                     [params.storeName]      Target object store name (defaults to {@link #storeName})
     * @returns {Promise<{data: Object[], totalCount: Number}>}
     */
    async read(params={}) {
        let me              = this,
            {limit, offset} = me.normalizeReadWindow(params),
            query           = me.getKeyRange(params.range),
            slice           = rows => limit !== null ? rows.slice(offset, offset + limit) : offset > 0 ? rows.slice(offset) : rows;

        return me.runTransaction({
            mode     : 'readonly',
            signal   : params.signal,
            storeName: params.storeName,
            operation: async store => {
                let source = params.index ? store.index(params.index) : store;

                if (params.key !== undefined) {
                    if (params.index) {
                        let matches = await me.promisifyRequest(source.getAll(params.key));
                        return {data: slice(matches), totalCount: matches.length}
                    }

                    let rec  = await me.promisifyRequest(source.get(params.key)),
                        rows = rec !== undefined ? [rec] : [];

                    return {data: rows, totalCount: rows.length}
                }

                if (Array.isArray(params.keys)) {
                    let present = params.index
                        ? (await me.runRequests(params.keys, key => source.getAll(key))).flat()
                        : (await me.runRequests(params.keys, key => source.get(key))).filter(item => item !== undefined);

                    return {data: slice(present), totalCount: present.length}
                }

                if (offset === 0 && limit === null) {
                    let rows = await me.promisifyRequest(query !== undefined ? source.getAll(query) : source.getAll());
                    return {data: rows, totalCount: rows.length}
                }

                let countRequest = query !== undefined ? source.count(query) : source.count(),
                    rowsRequest  = offset === 0
                        ? source.getAll(query, limit)
                        : (query !== undefined ? source.openCursor(query) : source.openCursor()),
                    countReq     = me.promisifyRequest(countRequest),
                    rowsReq      = offset === 0
                        ? me.promisifyRequest(rowsRequest)
                        : new Promise((resolve, reject) => {
                            let advanced = false,
                                rows     = [];

                            rowsRequest.onerror   = () => reject(me.normalizeError(rowsRequest.error, 'NEO_INDEXEDDB_REQUEST_FAILED'));
                            rowsRequest.onsuccess = () => {
                                let cursor = rowsRequest.result;

                                if (!cursor) {
                                    resolve(rows);
                                    return
                                }

                                if (!advanced) {
                                    advanced = true;
                                    cursor.advance(offset);
                                    return
                                }

                                rows.push(cursor.value);

                                if (limit !== null && rows.length >= limit) {
                                    resolve(rows);
                                    return
                                }

                                cursor.continue()
                            }
                        }),
                    [data, totalCount] = await Promise.all([rowsReq, countReq]);

                return {data, totalCount}
            }
        })
    }

    /**
     * @summary Issues every request in a batch before wrapping them in Promises so a synchronous throw on a
     * later item never leaves earlier `IDBRequest` Promises unhandled when the transaction aborts.
     * @param {Array}    items         Ordered batch arguments
     * @param {Function} createRequest Callback receiving each item and returning an `IDBRequest`
     * @returns {Promise<Array>}
     * @protected
     */
    runRequests(items, createRequest) {
        let me       = this,
            requests = items.map(createRequest);

        return Promise.all(requests.map(request => me.promisifyRequest(request)))
    }

    /**
     * @summary Executes an operation inside a validated single- or multi-store IndexedDB transaction with quota and abort handling.
     *
     * When `storeNames` is supplied, opens one `IDBTransaction` spanning every requested store and passes a
     * `{[name]: IDBObjectStore}` map as the first argument to `operation(stores, transaction)`. When omitted,
     * preserves the single-store signature `operation(objectStore, transaction)`.
     * @param {Object}      [data={}]          Transaction options
     * @param {String}      [data.mode='readonly'] IndexedDB transaction mode (`'readonly'` or `'readwrite'`)
     * @param {Function}    data.operation     Callback receiving `(objectStoreOrStoresMap, transaction)`
     * @param {AbortSignal} [data.signal]      Optional abort signal cancelling the transaction
     * @param {String}      [data.storeName]   Target object store name for single-store transactions
     * @param {String[]}    [data.storeNames]  Ordered list of object store names for an atomic multi-store transaction
     * @returns {Promise<*>}
     * @protected
     */
    async runTransaction({mode='readonly', operation, signal, storeName, storeNames}={}) {
        let me = this;

        if (signal?.aborted) {
            throw me.normalizeError({cause: signal.reason, code: 'NEO_INDEXEDDB_ABORTED', message: 'IndexedDB operation aborted'})
        }

        let db = await me.openDatabase();

        if (signal?.aborted) {
            throw me.normalizeError({cause: signal.reason, code: 'NEO_INDEXEDDB_ABORTED', message: 'IndexedDB operation aborted'})
        }

        let hasMulti = Array.isArray(storeNames),
            targetArg, transaction;

        if (hasMulti) {
            let names = [...new Set(storeNames.filter(name => typeof name === 'string' && name.length > 0))];

            if (names.length === 0) {
                throw me.normalizeError({
                    code   : 'NEO_INDEXEDDB_STORE_NOT_FOUND',
                    message: `IndexedDB transaction requires at least one object store in "${me.dbName}"`
                })
            }

            for (let name of names) {
                if (!db.objectStoreNames.contains(name)) {
                    throw me.normalizeError({
                        code   : 'NEO_INDEXEDDB_STORE_NOT_FOUND',
                        message: `IndexedDB object store "${name}" not found in "${me.dbName}"`
                    })
                }
            }

            try {
                transaction = db.transaction(names, mode);
                targetArg   = {};

                for (let name of names) {
                    targetArg[name] = transaction.objectStore(name)
                }
            } catch (err) {
                throw me.normalizeError(err, 'NEO_INDEXEDDB_TRANSACTION_FAILED')
            }
        } else {
            let targetStore = storeName || me.storeName;

            if (!targetStore || !db.objectStoreNames.contains(targetStore)) {
                throw me.normalizeError({
                    code   : 'NEO_INDEXEDDB_STORE_NOT_FOUND',
                    message: `IndexedDB object store "${targetStore}" not found in "${me.dbName}"`
                })
            }

            try {
                transaction = db.transaction(targetStore, mode);
                targetArg   = transaction.objectStore(targetStore)
            } catch (err) {
                throw me.normalizeError(err, 'NEO_INDEXEDDB_TRANSACTION_FAILED')
            }
        }

        return new Promise((resolve, reject) => {
            let completed = false,
                hasResult = false,
                settled   = false,
                result,
                cleanup   = () => signal?.removeEventListener?.('abort', onAbort),
                fail      = err => {
                    if (!settled) {
                        settled = true;
                        cleanup();
                        reject(me.normalizeError(err, 'NEO_INDEXEDDB_TRANSACTION_FAILED'))
                    }
                },
                done      = () => {
                    if (!settled && completed && hasResult) {
                        settled = true;
                        cleanup();
                        resolve(result)
                    }
                },
                onAbort   = () => {
                    try {
                        transaction.abort()
                    } catch {}

                    fail({cause: signal.reason, code: 'NEO_INDEXEDDB_ABORTED', message: 'IndexedDB operation aborted'})
                };

            signal?.addEventListener?.('abort', onAbort, {once: true});
            transaction.oncomplete = () => {
                completed = true;
                done()
            };
            transaction.onabort = () => fail(transaction.error || {code: 'NEO_INDEXEDDB_ABORTED', message: 'IndexedDB transaction aborted'});
            transaction.onerror = () => fail(transaction.error);

            try {
                Promise.resolve(operation(targetArg, transaction)).then(
                    value => {
                        result    = value;
                        hasResult = true;
                        done()
                    },
                    err => {
                        try {
                            transaction.abort()
                        } catch {}

                        fail(err)
                    }
                )
            } catch (err) {
                try {
                    transaction.abort()
                } catch {}

                fail(err)
            }
        })
    }

    /**
     * @summary Updates one or more records incrementally inside one `readwrite` transaction.
     * @param {Object} [params={}] Write options (`{storeName, record, records, signal}`)
     * @returns {Promise<{count: Number, data: Object[], keys: Array}>}
     */
    async update(params={}) {
        return this.writeRecords(params)
    }

    /**
     * @summary Applies declarative store and index creation inside an IndexedDB `upgradeneeded` transaction.
     * Subclasses can override this hook to migrate existing records, backfill indexes, or delete obsolete stores.
     * @param {Object}         data
     * @param {IDBDatabase}    data.db          Database handle being upgraded
     * @param {Number|null}    data.newVersion  Target schema version
     * @param {Number}         data.oldVersion  Prior schema version (`0` on initial creation)
     * @param {IDBTransaction} data.transaction Active `versionchange` upgrade transaction
     * @protected
     */
    upgradeDatabase({db, transaction}) {
        let me = this;

        for (let spec of me.getObjectStoreDefinitions()) {
            if (!spec?.name) {
                throw me.normalizeError({code: 'NEO_INDEXEDDB_STORE_NOT_FOUND', message: 'Object store name is required'})
            }

            let opts  = {autoIncrement: Boolean(spec.autoIncrement)},
                store = db.objectStoreNames.contains(spec.name)
                    ? transaction.objectStore(spec.name)
                    : (spec.keyPath != null && (opts.keyPath = spec.keyPath), db.createObjectStore(spec.name, opts));

            for (let idx of spec.indexes) {
                if (idx?.name && !store.indexNames.contains(idx.name)) {
                    store.createIndex(
                        idx.name,
                        idx.keyPath ?? idx.name,
                        idx.options ?? {multiEntry: Boolean(idx.multiEntry), unique: Boolean(idx.unique)}
                    )
                }
            }
        }
    }

    /**
     * @summary Performs an incremental single or batch `put` inside one `readwrite` transaction.
     * @param {Object} [params={}] Write options (`{storeName, record, records, data, signal}`)
     * @returns {Promise<{count: Number, data: Object[], keys: Array}>}
     * @protected
     */
    async writeRecords(params={}) {
        let me      = this,
            records = Array.isArray(params.records)
                ? params.records
                : params.record !== undefined
                    ? [params.record]
                    : Array.isArray(params.data)
                        ? params.data
                        : params.data !== undefined
                            ? [params.data]
                            : [],
            keys    = await me.runTransaction({
                mode     : 'readwrite',
                operation: store => me.runRequests(records, record => store.put(record)),
                signal   : params.signal,
                storeName: params.storeName
            });

        return {count: records.length, data: records, keys}
    }
}

export default Neo.setupClass(IndexedDB);
