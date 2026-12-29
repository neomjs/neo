import IndexedDB from '../../../../../src/data/connection/IndexedDB.mjs';
import Pipeline  from '../../../../../src/data/Pipeline.mjs';
import Store     from '../../../../../src/data/Store.mjs';

/** @summary Drives real browser IndexedDB scenarios in App and Data worker realms. */
const query  = new URL(import.meta.url).searchParams,
      action = query.get('action'),
      dbName = query.get('dbName'),
      view   = Neo.getComponent('connection-indexeddb-viewport');

const schema = [
    {indexes: [{keyPath: 'category', name: 'byCategory'}, {keyPath: 'score', name: 'byScore'}], keyPath: 'id', name: 'records'},
    {autoIncrement: true, keyPath: 'seq', name: 'journal'},
    {keyPath: 'key', name: 'meta'}
];

if (action === 'destroy') {
    view.activeStore?.destroy();
    view.activePipeline?.destroy();
    view.activeConn?.destroy();
    view.activeStore    = null;
    view.activePipeline = null;
    view.activeConn     = null
} else if (action === 'crud') {
    const conn = Neo.create(IndexedDB, {dbName, objectStores: schema, storeName: 'records', version: 1});
    view.activeConn = conn;

    await conn.create({
        records: [
            {category: 'alpha', id: 'r1', label: 'One',   score: 10},
            {category: 'beta',  id: 'r2', label: 'Two',   score: 20},
            {category: 'alpha', id: 'r3', label: 'Three', score: 30},
            {category: 'beta',  id: 'r4', label: 'Four',  score: 40}
        ]
    });
    await conn.create({record: {op: 'seed'}, storeName: 'journal'});
    await conn.create({record: {key: 'schemaVersion', value: 1}, storeName: 'meta'});

    const unbounded  = await conn.read({page: 1, pageSize: 0}),
          paginated  = await conn.read({page: 2, pageSize: 2}),
          byOffset   = await conn.read({limit: 2, offset: 1}),
          byKey      = await conn.read({key: 'r2'}),
          byKeys     = await conn.read({keys: ['r4', 'r1', 'missing']}),
          byIndex    = await conn.read({index: 'byCategory', key: 'alpha'}),
          byRange    = await conn.read({index: 'byScore', range: {lower: 15, upper: 35}}),
          journalAll = await conn.read({storeName: 'journal'}),
          metaAll    = await conn.read({storeName: 'meta'});

    await conn.update({record: {category: 'beta', id: 'r2', label: 'Two-Updated', score: 25}});
    const afterUpdate = await conn.read();

    await conn.delete({key: 'r1'});
    await conn.delete({keys: ['r3']});
    const afterDelete = await conn.read();

    await conn.delete({all: true, storeName: 'journal'});
    const journalCleared = await conn.read({storeName: 'journal'});

    await conn.clear({storeName: 'meta'});
    const metaCleared = await conn.read({storeName: 'meta'});

    conn.destroy();
    view.activeConn = null;

    // Reopen fresh connection to prove real persistence across lifecycle teardown
    const reopened = Neo.create(IndexedDB, {dbName, objectStores: schema, storeName: 'records', version: 1});
    view.activeConn = reopened;
    const persisted = await reopened.read();
    reopened.destroy();
    view.activeConn = null;

    view.receipt = {
        afterDelete, afterUpdate, byIndex, byKey, byKeys, byOffset, byRange,
        journalAll, journalCleared, metaAll, metaCleared, paginated, persisted, unbounded
    }
} else if (action === 'open-v1') {
    const conn = Neo.create(IndexedDB, {dbName, objectStores: schema, storeName: 'records', version: 1});
    view.activeConn = conn;
    view.versionChanges = [];
    conn.on('versionChange', data => view.versionChanges.push(data));
    await conn.create({record: {category: 'v1', id: 'seed', label: 'Initial', score: 1}});
    view.receipt = {opened: true, versionChanges: view.versionChanges}
} else if (action === 'upgrade-v2') {
    const conn2 = Neo.create(IndexedDB, {
        dbName,
        objectStores: [...schema, {keyPath: 'id', name: 'snapshots'}],
        storeName   : 'snapshots',
        version     : 2
    });
    await conn2.create({record: {id: 'snap-1', ok: true}});
    const snaps   = await conn2.read(),
          records = await conn2.read({storeName: 'records'});
    conn2.destroy();
    view.receipt = {records, snaps, versionChanges: view.versionChanges ?? []}
} else if (action === 'data-worker-store') {
    const pipeline = Neo.create(Pipeline, {
        connection: {
            className   : 'Neo.data.connection.IndexedDB',
            dbName,
            objectStores: schema,
            storeName   : 'records',
            version     : 1
        },
        workerExecution: 'data'
    });
    view.activePipeline = pipeline;

    await pipeline.create({
        records: [
            {category: 'ops', id: 'w1', label: 'Worker One', score: 100},
            {category: 'ops', id: 'w2', label: 'Worker Two', score: 200},
            {category: 'dev', id: 'w3', label: 'Worker Three', score: 300}
        ]
    });
    await pipeline.update({record: {category: 'ops', id: 'w2', label: 'Worker Two Edited', score: 250}});

    const store = Neo.create(Store, {
        keyProperty: 'id',
        pipeline
    });
    view.activeStore = store;

    await store.load();
    const loadedItems = store.items.map(r => ({category: r.category, id: r.id, label: r.label, score: r.score})),
          totalCount  = store.totalCount,
          remoteId    = pipeline.remoteId;

    await pipeline.delete({key: 'w1'});
    await store.load();
    const afterDeleteItems = store.items.map(r => r.id);

    await pipeline.delete({all: true});
    await store.load();
    const afterDeleteAll = store.items.length;

    store.destroy();
    pipeline.destroy();
    view.activeStore    = null;
    view.activePipeline = null;

    view.receipt = {afterDeleteAll, afterDeleteItems, loadedItems, remoteId, totalCount}
} else if (action === 'error-handling') {
    const pipeline = Neo.create(Pipeline, {
        connection: {
            className   : 'Neo.data.connection.IndexedDB',
            dbName,
            objectStores: schema,
            storeName   : 'records',
            version     : 1
        },
        workerExecution: 'data'
    });
    view.activePipeline = pipeline;

    const captureCode = async fn => {
        try {
            await fn();
            return null
        } catch (err) {
            return {code: err?.code ?? null, isError: err instanceof Error, message: err?.message ?? String(err)}
        }
    };

    const workerCreateMissing = await captureCode(() => pipeline.create({record: {id: 'x1'}, storeName: 'no-such-store'})),
          workerUpdateMissing = await captureCode(() => pipeline.update({record: {id: 'x1'}, storeName: 'no-such-store'})),
          workerDeleteMissing = await captureCode(() => pipeline.delete({key: 'x1', storeName: 'no-such-store'}));

    pipeline.destroy();
    view.activePipeline = null;

    // App-worker batch with a bad last row (missing keyPath `id`) must produce zero unhandledrejection events
    const unhandled = [],
          onReject  = event => {
              event.preventDefault();
              unhandled.push(event.reason?.message || String(event.reason))
          };

    self.addEventListener('unhandledrejection', onReject);

    const conn = Neo.create(IndexedDB, {dbName, objectStores: schema, storeName: 'records', version: 1});
    view.activeConn = conn;

    let batchError, raceError;

    try {
        batchError = await captureCode(() => conn.create({
            records: [
                {category: 'a', id: 'b1', label: 'One',   score: 1},
                {category: 'a', id: 'b2', label: 'Two',   score: 2},
                {category: 'a', id: 'b3', label: 'Three', score: 3},
                {category: 'a', label: 'Missing Key', score: 4}
            ]
        }));

        await new Promise(resolve => setTimeout(resolve, 30));

        // Same-tick create() + dbName change closes the open handle; must normalize (never raw DOMException code 11)
        await conn.openDatabase();
        const racePromise = captureCode(() => conn.create({record: {category: 'a', id: 'r-race', label: 'Race', score: 5}}));
        conn.dbName = `${dbName}-switched`;
        raceError = await racePromise
    } finally {
        self.removeEventListener('unhandledrejection', onReject);
        conn.destroy();
        view.activeConn = null
    }

    view.receipt = {
        batchError,
        raceError,
        unhandledCount: unhandled.length,
        workerCreateMissing,
        workerDeleteMissing,
        workerUpdateMissing
    }
}
