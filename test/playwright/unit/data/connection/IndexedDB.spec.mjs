import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'ConnectionIndexedDBTest'}});

import {test, expect}        from '@playwright/test';
import Neo                   from '../../../../../src/Neo.mjs';
import * as core             from '../../../../../src/core/_export.mjs';
import * as connectionExport from '../../../../../src/data/connection/_export.mjs';
import Base                  from '../../../../../src/data/connection/Base.mjs';
import IndexedDB             from '../../../../../src/data/connection/IndexedDB.mjs';

/**
 * @summary Creates an in-memory mock IDBFactory supporting transactions, cursors, indexes, errors, and versionchange.
 * @param {Object} [options={}]
 * @returns {Object}
 */
function createMockIndexedDB(options={}) {
    const databases = new Map();
    const stats     = {
        closedCount     : 0,
        openCalls       : [],
        putCalls        : [],
        deleteCalls     : [],
        clearCalls      : [],
        transactionCalls: []
    };

    const makeRequest = executor => {
        const req = {error: null, onerror: null, onsuccess: null, result: undefined};
        queueMicrotask(() => {
            try {
                req.result = executor();
                req.onsuccess?.({target: req})
            } catch (error) {
                req.error = error;
                req.onerror?.({target: req})
            }
        });
        return req
    };

    const createStoreHandle = (storeData, tx) => {
        const matchesRange = (value, range) => {
            if (range === undefined) return true;
            if (range && typeof range === 'object' && ('lower' in range || 'upper' in range || 'only' in range)) {
                if ('only' in range) return value === range.only;
                if ('lower' in range && (range.lowerOpen ? value <= range.lower : value < range.lower)) return false;
                if ('upper' in range && (range.upperOpen ? value >= range.upper : value > range.upper)) return false;
                return true
            }
            return value === range
        };

        const sortedEntries = (keyFn, range) => [...storeData.rows.values()]
            .filter(row => matchesRange(keyFn(row), range))
            .sort((a, b) => {
                const ka = keyFn(a), kb = keyFn(b);
                return ka < kb ? -1 : ka > kb ? 1 : 0
            });

        const makeCursor = (rows, req) => {
            let   index = 0;
            const emit  = () => {
                queueMicrotask(() => {
                    if (index >= rows.length) {
                        req.result = null;
                        req.onsuccess?.({target: req});
                        return
                    }
                    req.result = {
                        advance(count) { index += count; emit() },
                        continue() { index += 1; emit() },
                        value: rows[index]
                    };
                    req.onsuccess?.({target: req})
                })
            };
            emit();
            return req
        };

        const makeIndexHandle = indexSpec => {
            const keyFn = row => row[indexSpec.keyPath];
            return {
                count(range) { return makeRequest(() => sortedEntries(keyFn, range).length) },
                get(key) { return makeRequest(() => sortedEntries(keyFn, key)[0]) },
                getAll(range, count) {
                    return makeRequest(() => {
                        const rows = sortedEntries(keyFn, range);
                        return count !== undefined ? rows.slice(0, count) : rows
                    })
                },
                openCursor(range) {
                    const req = {error: null, onerror: null, onsuccess: null, result: null};
                    return makeCursor(sortedEntries(keyFn, range), req)
                }
            }
        };

        const keyFn = row => row[storeData.keyPath];

        return {
            clear() {
                stats.clearCalls.push({storeName: storeData.name, txId: tx.id});
                return makeRequest(() => {
                    storeData.rows.clear();
                    return undefined
                })
            },
            count(range) { return makeRequest(() => sortedEntries(keyFn, range).length) },
            createIndex(name, keyPath, indexOptions={}) {
                storeData.indexes.set(name, {keyPath, name, options: indexOptions});
                return makeIndexHandle(storeData.indexes.get(name))
            },
            delete(key) {
                stats.deleteCalls.push({key, storeName: storeData.name, txId: tx.id});
                return makeRequest(() => {
                    storeData.rows.delete(key);
                    return undefined
                })
            },
            get(key) { return makeRequest(() => storeData.rows.get(key)) },
            getAll(range, count) {
                return makeRequest(() => {
                    const rows = sortedEntries(keyFn, range);
                    return count !== undefined ? rows.slice(0, count) : rows
                })
            },
            index(name) {
                const spec = storeData.indexes.get(name);
                if (!spec) {
                    const err = new Error(`Index "${name}" not found`);
                    err.name = 'NotFoundError';
                    throw err
                }
                return makeIndexHandle(spec)
            },
            indexNames: {contains: name => storeData.indexes.has(name)},
            openCursor(range) {
                const req = {error: null, onerror: null, onsuccess: null, result: null};
                return makeCursor(sortedEntries(keyFn, range), req)
            },
            put(record) {
                stats.putCalls.push({record: structuredClone(record), storeName: storeData.name, txId: tx.id});
                if (options.failPutError) {
                    const err = options.failPutError();
                    if (err) return makeRequest(() => { throw err })
                }
                return makeRequest(() => {
                    let key = storeData.keyPath ? record[storeData.keyPath] : undefined;
                    if (key === undefined && storeData.autoIncrement) {
                        key = ++storeData.seq;
                        if (storeData.keyPath) record = {...record, [storeData.keyPath]: key}
                    }
                    storeData.rows.set(key, structuredClone(record));
                    return key
                })
            }
        }
    };

    let txSeq = 0;

    const factory = {
        open(dbName, version=1) {
            stats.openCalls.push({dbName, version});
            const req = {error: null, onblocked: null, onerror: null, onsuccess: null, onupgradeneeded: null, result: null, transaction: null};

            queueMicrotask(() => {
                if (options.failOpenError) {
                    const err = options.failOpenError(stats.openCalls.length);
                    if (err) {
                        req.error = err;
                        req.onerror?.({target: req});
                        return
                    }
                }

                let   state        = databases.get(dbName);
                const needsUpgrade = !state || version > state.version;

                if (!state) {
                    state = {handles: new Set(), stores: new Map(), version: 0};
                    databases.set(dbName, state)
                }

                if (needsUpgrade && state.handles.size > 0) {
                    for (const existing of [...state.handles]) {
                        existing.onversionchange?.({newVersion: version, oldVersion: state.version})
                    }
                }

                const dbHandle = {
                    close() {
                        if (!this._closed) {
                            this._closed = true;
                            stats.closedCount += 1;
                            state.handles.delete(this);
                            this.onclose?.()
                        }
                    },
                    createObjectStore(name, storeOptions={}) {
                        const storeData = {
                            autoIncrement: Boolean(storeOptions.autoIncrement),
                            indexes      : new Map(),
                            keyPath      : storeOptions.keyPath ?? null,
                            name,
                            rows         : new Map(),
                            seq          : 0
                        };
                        state.stores.set(name, storeData);
                        return createStoreHandle(storeData, {id: 0})
                    },
                    name            : dbName,
                    objectStoreNames: {contains: name => state.stores.has(name)},
                    onclose         : null,
                    onversionchange : null,
                    transaction(storeName, mode='readonly') {
                        const txId = ++txSeq;
                        stats.transactionCalls.push({mode, storeName, txId});
                        const tx = {
                            aborted   : false,
                            error     : null,
                            id        : txId,
                            mode,
                            onabort   : null,
                            oncomplete: null,
                            onerror   : null,
                            abort() {
                                if (!this.aborted) {
                                    this.aborted = true;
                                    queueMicrotask(() => this.onabort?.({target: this}))
                                }
                            },
                            objectStore(name) {
                                const storeData = state.stores.get(name);
                                if (!storeData) {
                                    const err = new Error(`Store "${name}" not found`);
                                    err.name = 'NotFoundError';
                                    throw err
                                }
                                return createStoreHandle(storeData, tx)
                            }
                        };

                        if (options.failTransactionCommit) {
                            const err = options.failTransactionCommit(tx);
                            if (err) {
                                queueMicrotask(() => {
                                    if (!tx.aborted) {
                                        tx.aborted = true;
                                        tx.error   = err;
                                        tx.onabort?.({target: tx})
                                    }
                                });
                                return tx
                            }
                        }

                        if (!options.holdTransaction) {
                            setTimeout(() => {
                                if (!tx.aborted) tx.oncomplete?.({target: tx})
                            }, options.commitDelayMs ?? 0)
                        } else {
                            options.holdTransaction(tx)
                        }
                        return tx
                    },
                    version
                };

                req.result = dbHandle;

                if (needsUpgrade) {
                    const upgradeTx = {
                        aborted: false,
                        abort() { this.aborted = true },
                        objectStore: name => createStoreHandle(state.stores.get(name), {id: 0})
                    };
                    req.transaction = upgradeTx;
                    state.version   = version;
                    req.onupgradeneeded?.({newVersion: version, oldVersion: 0, target: req});
                    if (upgradeTx.aborted) return
                }

                state.handles.add(dbHandle);
                req.onsuccess?.({target: req})
            });

            return req
        }
    };

    return {databases, factory, stats}
}

/**
 * @summary Unit tests for Neo.data.connection.IndexedDB covering class shape, schema normalization,
 * unbounded reads (`pageSize: 0`), `@protected` seams, O(changed rows) writes, error taxonomy, and teardown.
 */
test.describe('Neo.data.connection.IndexedDB', () => {
    let connections;

    test.beforeEach(() => {
        connections = []
    });

    test.afterEach(() => {
        connections.forEach(conn => !conn.isDestroyed && conn.destroy())
    });

    const createConnection = (config={}) => {
        const conn = Neo.create(IndexedDB, config);
        connections.push(conn);
        return conn
    };

    test('exports IndexedDB alphabetically via _export.mjs and extends connection.Base', () => {
        expect(connectionExport.IndexedDB).toBe(IndexedDB);
        expect(Object.keys(connectionExport)).toEqual([...Object.keys(connectionExport)].sort());

        const conn = createConnection({dbName: 'shape-db'});
        expect(conn instanceof Base).toBe(true);
        expect(conn.className).toBe('Neo.data.connection.IndexedDB');
        expect(conn.ntype).toBe('connection-indexeddb');
        expect(conn.storeName).toBe('records');
        expect(conn.keyPath).toBe('id');
        expect(conn.version).toBe(1);
        expect(conn.autoIncrement).toBe(false);
        expect(conn.url).toBeNull()
    });

    test('getObjectStoreDefinitions() normalizes single-store defaults and multi-store descriptors', () => {
        const single = createConnection({
            autoIncrement: true,
            dbName       : 'single-db',
            indexes      : [{keyPath: 'ts', name: 'byTs'}],
            keyPath      : 'seq',
            storeName    : 'events'
        });

        expect(single.getObjectStoreDefinitions()).toEqual([{
            autoIncrement: true,
            indexes      : [{keyPath: 'ts', name: 'byTs'}],
            keyPath      : 'seq',
            name         : 'events'
        }]);

        const multi = createConnection({
            dbName      : 'multi-db',
            objectStores: [
                {indexes: [{keyPath: 'category', name: 'byCategory'}], keyPath: 'id', name: 'records'},
                {autoIncrement: true, keyPath: 'seq', name: 'journal'},
                {keyPath: null, name: 'meta'}
            ]
        });

        expect(multi.getObjectStoreDefinitions()).toEqual([
            {autoIncrement: false, indexes: [{keyPath: 'category', name: 'byCategory'}], keyPath: 'id', name: 'records'},
            {autoIncrement: true,  indexes: [],                                          keyPath: 'seq', name: 'journal'},
            {autoIncrement: false, indexes: [],                                          keyPath: null, name: 'meta'}
        ])
    });

    test('normalizeReadWindow() treats pageSize: 0 and omitted limit as unbounded while supporting pagination', () => {
        const conn = createConnection({dbName: 'window-db'});

        expect(conn.normalizeReadWindow()).toEqual({limit: null, offset: 0});
        expect(conn.normalizeReadWindow({page: 1, pageSize: 0})).toEqual({limit: null, offset: 0});
        expect(conn.normalizeReadWindow({page: 3, pageSize: 0})).toEqual({limit: null, offset: 0});
        expect(conn.normalizeReadWindow({page: 1, pageSize: 25})).toEqual({limit: 25, offset: 0});
        expect(conn.normalizeReadWindow({page: 3, pageSize: 25})).toEqual({limit: 25, offset: 50});
        expect(conn.normalizeReadWindow({limit: 10, offset: 15})).toEqual({limit: 10, offset: 15});
        expect(conn.normalizeReadWindow({offset: 5})).toEqual({limit: null, offset: 5})
    });

    test('read({page: 1, pageSize: 0}) returns ALL rows and never 0 rows', async () => {
        const mock = createMockIndexedDB();
        const conn = createConnection({dbName: 'unbounded-db'});
        conn.getIndexedDB = () => mock.factory;

        await conn.create({records: [{id: 1, name: 'A'}, {id: 2, name: 'B'}, {id: 3, name: 'C'}]});

        const unbounded = await conn.read({page: 1, pageSize: 0});
        expect(unbounded).toEqual({
            data      : [{id: 1, name: 'A'}, {id: 2, name: 'B'}, {id: 3, name: 'C'}],
            totalCount: 3
        });

        const page2 = await conn.read({page: 2, pageSize: 2});
        expect(page2).toEqual({
            data      : [{id: 3, name: 'C'}],
            totalCount: 3
        })
    });

    test('read({index, keys}) returns all matching rows across every requested index key', async () => {
        const mock = createMockIndexedDB();
        const conn = createConnection({
            dbName : 'index-keys-db',
            indexes: [{keyPath: 'category', name: 'byCategory'}]
        });
        conn.getIndexedDB = () => mock.factory;

        await conn.create({
            records: [
                {category: 'alpha', id: 'r1'},
                {category: 'alpha', id: 'r2'},
                {category: 'beta',  id: 'r3'},
                {category: 'gamma', id: 'r4'}
            ]
        });

        const res = await conn.read({index: 'byCategory', keys: ['alpha', 'beta']});
        expect(res.totalCount).toBe(3);
        expect(res.data.map(row => row.id)).toEqual(['r1', 'r2', 'r3'])
    });

    test('create() and update() write O(changed rows) in one readwrite transaction without rewriting untouched rows', async () => {
        const mock = createMockIndexedDB();
        const conn = createConnection({dbName: 'incremental-db'});
        conn.getIndexedDB = () => mock.factory;

        const created = await conn.create({
            records: [{id: 'r1', v: 1}, {id: 'r2', v: 2}, {id: 'r3', v: 3}]
        });

        expect(created.count).toBe(3);
        expect(mock.stats.transactionCalls).toHaveLength(1);
        expect(mock.stats.putCalls).toHaveLength(3);

        const updated = await conn.update({record: {id: 'r2', v: 20}});
        expect(updated.count).toBe(1);
        expect(mock.stats.transactionCalls).toHaveLength(2);
        expect(mock.stats.putCalls).toHaveLength(4);
        expect(mock.stats.putCalls.at(-1).record).toEqual({id: 'r2', v: 20});

        const all = await conn.read();
        expect(all.data).toEqual([{id: 'r1', v: 1}, {id: 'r2', v: 20}, {id: 'r3', v: 3}]);

        await conn.delete({keys: ['r1', 'r3']});
        expect(mock.stats.deleteCalls).toHaveLength(2);
        expect((await conn.read()).data).toEqual([{id: 'r2', v: 20}]);

        await conn.clear();
        expect((await conn.read()).data).toEqual([])
    });

    test('supports @protected seam overrides for getIndexedDB, openDatabase, and runTransaction', async () => {
        const calls = [];
        const conn  = createConnection({dbName: 'seam-db'});

        conn.runTransaction = async ({mode, storeName}) => {
            calls.push({mode, storeName});
            return {data: [{id: 'custom'}], totalCount: 1}
        };

        const res = await conn.read({storeName: 'journal'});
        expect(res).toEqual({data: [{id: 'custom'}], totalCount: 1});
        expect(calls).toEqual([{mode: 'readonly', storeName: 'journal'}])
    });

    test('rejects with structured error codes for missing dbName, unavailable IDB, missing store, quota exceeded, and abort without poisoning retries', async () => {
        const noName = createConnection();
        await expect(noName.openDatabase()).rejects.toMatchObject({code: 'NEO_INDEXEDDB_DB_NAME_REQUIRED'});

        const unavailable = createConnection({dbName: 'no-idb'});
        unavailable.getIndexedDB = () => null;
        await expect(unavailable.openDatabase()).rejects.toMatchObject({code: 'NEO_INDEXEDDB_UNAVAILABLE'});

        // Transient open failure must NOT poison subsequent openDatabase() retry
        let   attempts  = 0;
        const retryMock = createMockIndexedDB({
            failOpenError: () => (++attempts === 1 ? new Error('transient open error') : null)
        });
        const retryConn = createConnection({dbName: 'retry-db'});
        retryConn.getIndexedDB = () => retryMock.factory;

        await expect(retryConn.openDatabase()).rejects.toMatchObject({code: 'NEO_INDEXEDDB_OPEN_FAILED'});
        const db = await retryConn.openDatabase();
        expect(db.name).toBe('retry-db');
        expect(retryMock.stats.openCalls).toHaveLength(2);

        // Missing object store
        await expect(retryConn.read({storeName: 'nonexistent'})).rejects.toMatchObject({code: 'NEO_INDEXEDDB_STORE_NOT_FOUND'});

        // Pre-aborted signal
        const preAbort = new AbortController();
        preAbort.abort('cancelled-before-open');
        await expect(retryConn.read({signal: preAbort.signal})).rejects.toMatchObject({code: 'NEO_INDEXEDDB_ABORTED'});

        // Mid-transaction abort
        let heldTx;
        const abortMock = createMockIndexedDB({holdTransaction: tx => { heldTx = tx }});
        const abortConn = createConnection({dbName: 'abort-db'});
        abortConn.getIndexedDB = () => abortMock.factory;
        const midAbort = new AbortController();
        const pending  = abortConn.read({signal: midAbort.signal});
        await new Promise(resolve => setTimeout(resolve, 10));
        midAbort.abort('user-abort');
        await expect(pending).rejects.toMatchObject({code: 'NEO_INDEXEDDB_ABORTED'});
        expect(heldTx.aborted).toBe(true);

        // QuotaExceededError on transaction commit
        const quotaMock = createMockIndexedDB({
            failTransactionCommit: tx => {
                if (tx.mode !== 'readwrite') return null;
                const err = new Error('Storage quota full');
                err.name = 'QuotaExceededError';
                return err
            }
        });
        const quotaConn = createConnection({dbName: 'quota-db'});
        quotaConn.getIndexedDB = () => quotaMock.factory;
        await expect(quotaConn.create({record: {id: 1}})).rejects.toMatchObject({code: 'NEO_INDEXEDDB_QUOTA_EXCEEDED'})
    });

    test('reactive dbName/version changes, onversionchange, and destroy() close cached DB handles cleanly', async () => {
        const mock  = createMockIndexedDB();
        const conn1 = createConnection({dbName: 'lifecycle-db', version: 1});
        conn1.getIndexedDB = () => mock.factory;

        const versionEvents = [];
        conn1.on('versionChange', data => versionEvents.push(data));

        await conn1.openDatabase();
        expect(mock.stats.openCalls).toHaveLength(1);
        await conn1.openDatabase();
        expect(mock.stats.openCalls).toHaveLength(1); // reused cached handle

        // Second connection opening version 2 triggers versionchange and closes conn1 handle
        const conn2 = createConnection({dbName: 'lifecycle-db', version: 2});
        conn2.getIndexedDB = () => mock.factory;
        await conn2.openDatabase();

        expect(versionEvents).toEqual([{dbName: 'lifecycle-db', newVersion: 2, oldVersion: 1, source: conn1.id}]);
        expect(mock.stats.closedCount).toBe(1);

        // Changing version on conn2 closes its cached handle
        conn2.version = 3;
        expect(mock.stats.closedCount).toBe(2);

        // Changing dbName closes cached handle
        await conn2.openDatabase();
        conn2.dbName = 'lifecycle-db-b';
        expect(mock.stats.closedCount).toBe(3);

        // destroy() closes active handle and blocks further opens
        await conn2.openDatabase();
        conn2.destroy();
        expect(mock.stats.closedCount).toBe(4);
        await expect(conn2.openDatabase()).rejects.toMatchObject({code: 'NEO_INDEXEDDB_DESTROYED'})
    })
});
