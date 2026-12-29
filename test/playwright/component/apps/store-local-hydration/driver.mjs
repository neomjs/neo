import IndexedDB      from '../../../../../src/data/connection/IndexedDB.mjs';
import Model          from '../../../../../src/data/Model.mjs';
import OfflineJournal from '../../../../../src/data/OfflineJournal.mjs';
import Pipeline       from '../../../../../src/data/Pipeline.mjs';
import RecordFactory  from '../../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../../src/data/StoreHistory.mjs';

/** @summary Drives real Chromium IndexedDB cold-restart hydration scenarios in the App & Data workers. */
const query  = new URL(import.meta.url).searchParams,
      action = query.get('action'),
      dbName = query.get('dbName'),
      view   = Neo.getComponent('store-local-hydration-viewport');

const multiStoreSchema = [
    {keyPath: 'id', name: 'records'},
    {
        indexes: [
            {keyPath: 'opId',  name: 'opId',  unique: true},
            {keyPath: 'state', name: 'state', unique: false}
        ],
        keyPath: 'seq',
        name   : 'journal'
    },
    {keyPath: 'id', name: 'meta'}
];

const createModel = () => ({
    module: Model,
    fields: [
        {name: 'id',        type: 'Integer'},
        {name: 'name',      type: 'String'},
        {name: 'score',     type: 'Integer'},
        {name: 'updatedAt', type: 'Date'}
    ]
});

const seedRows = () => [
    {id: 1, name: 'Alpha', score: 10, updatedAt: '2026-01-01T00:00:00.000Z'},
    {id: 2, name: 'Beta',  score: 20, updatedAt: '2026-01-02T00:00:00.000Z'},
    {id: 3, name: 'Gamma', score: 30, updatedAt: '2026-01-03T00:00:00.000Z'}
];

if (action === 'destroy') {
    view.activeStore?.destroy();
    view.activeJournal?.destroy();
    view.activePipeline?.destroy();
    view.activeConn?.destroy();
    view.activeStore    = null;
    view.activeJournal  = null;
    view.activePipeline = null;
    view.activeConn     = null
} else if (action === 'cold-restart-data-worker') {
    // Session 1: seed IndexedDB records + record local edits, batch, and inverted undo via OfflineJournal
    const seedConn = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    await seedConn.create({records: seedRows(), storeName: 'records'});

    const store1 = Neo.create(Store, {
        data          : seedRows(),
        history       : {module: StoreHistory},
        model         : createModel(),
        offlineJournal: {
            connection: seedConn,
            recoveryId: 'browser-lineage-1'
        }
    });

    // Step 1: edit row 1 score 10 -> 45 so it crosses the >= 20 filter threshold and rises to top when sorted DESC
    store1.updateRows([{
        key   : 1,
        values: {name: 'Alpha-1', score: 45, updatedAt: new Date('2026-06-15T12:00:00.000Z')}
    }]);

    // Step 2: multi-row batch changing row 1 score -> 50 and row 2 score -> 5
    store1.updateRows([
        {key: 1, values: {score: 50}},
        {key: 2, values: {name: 'Beta-1', score: 5}}
    ]);

    // Step 3: undo batch -> mid-stack cursor === 0, persists inverted undo delta at seq 3
    store1.history.undo();

    await store1.offlineJournal.flush();
    store1.destroy();
    seedConn.destroy();

    // Session 2 (cold restart): Data-worker Pipeline reads IndexedDB + Store#load() replays journal & attaches history
    const pipeline = Neo.create(Pipeline, {
        connection: {
            className   : 'Neo.data.connection.IndexedDB',
            dbName,
            objectStores: multiStoreSchema,
            storeName   : 'records',
            version     : 1
        },
        workerExecution: 'data'
    });
    const journalConn = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'journal',
        version     : 1
    });
    const store2 = Neo.create(Store, {
        filters       : [{operator: '>=', property: 'score', value: 20}],
        history       : {module: StoreHistory},
        model         : createModel(),
        offlineJournal: {connection: journalConn},
        pipeline,
        sorters       : [{direction: 'DESC', property: 'score'}]
    });

    view.activeStore    = store2;
    view.activePipeline = pipeline;
    view.activeConn     = journalConn;

    const events       = [];
    let   hydrateEvent = null;
    let   loadIds      = null;
    let   loadSummary  = null;

    store2.on('filter', () => events.push('filter'));
    store2.on('sort',   () => events.push('sort'));
    store2.on('localHydrate', e => {
        events.push('localHydrate');
        hydrateEvent = e
    });
    store2.on('load', e => {
        events.push('load');
        loadIds     = e.items.map(r => r.id);
        loadSummary = e.localHydrate
    });

    await store2.load();

    const remoteId        = pipeline.remoteId;
    const afterLoadSeqs   = (await store2.offlineJournal.getPendingEntries()).map(e => e.seq);
    const hydratedHistory = {
        canRedo : store2.history.canRedo,
        canUndo : store2.history.canUndo,
        cursor  : store2.history.cursor,
        sequence: store2.history.sequence
    };
    const afterLoadRows = store2.items.map(r => ({id: r.id, name: r.name, score: r.score}));

    // Post-recovery Redo -> re-applies batch (row 1 score 50, row 2 score 5 -> row 2 filtered out on next filter)
    const redoResult         = store2.history.redo();
    const afterRedoRow1Score = store2.getRow(1).score;
    const afterRedoRow2Name  = store2.getRow(2).name;

    // Post-recovery Undo -> back to cursor 0, then Undo again -> back to cursor -1 (base Alpha score 10)
    const undo1Result         = store2.history.undo();
    const undo2Result         = store2.history.undo();
    const afterUndo2Row1Name  = store2.getRow(1).name;
    const afterUndo2Row1Score = store2.getRow(1).score;

    await store2.offlineJournal.flush();
    const finalSeqs = (await store2.offlineJournal.getPendingEntries()).map(e => e.seq);
    const finalMeta = await store2.offlineJournal.loadRecoveryMeta();

    store2.destroy();
    pipeline.destroy();
    journalConn.destroy();
    view.activeStore    = null;
    view.activePipeline = null;
    view.activeConn     = null;

    view.receipt = {
        afterLoadRows,
        afterLoadSeqs,
        afterRedoRow1Score,
        afterRedoRow2Name,
        afterUndo2Row1Name,
        afterUndo2Row1Score,
        events,
        finalMeta,
        finalSeqs,
        hydrateEvent,
        hydratedHistory,
        loadIds,
        loadSummary,
        redoResult,
        remoteId,
        undo1Result,
        undo2Result
    }
} else if (action === 'turbo-no-history-cold-restart') {
    const conn1 = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    await conn1.create({records: seedRows(), storeName: 'records'});

    const store1 = Neo.create(Store, {
        autoInitRecords: false,
        data           : seedRows(),
        history        : null,
        model          : createModel(),
        offlineJournal : {connection: conn1, history: null}
    });

    store1.updateRows([{
        key   : 1,
        values: {name: 'Alpha-Turbo', score: 90, updatedAt: new Date('2026-08-20T09:30:00.000Z')}
    }]);

    await store1.offlineJournal.flush();
    store1.destroy();
    conn1.destroy();

    const conn2 = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const pipeline = Neo.create(Pipeline, {
        connection     : conn2,
        workerExecution: 'app'
    });
    const store2 = Neo.create(Store, {
        autoInitRecords: false,
        history        : null,
        model          : createModel(),
        offlineJournal : {connection: conn2, history: null},
        pipeline,
        sorters        : [{direction: 'DESC', property: 'score'}]
    });

    let loadIds = null;
    store2.on('load', e => {loadIds = e.items.map(r => r.id)});

    await store2.load();

    const row1       = store2.getRow(1);
    const row1IsRaw  = !RecordFactory.isRecord(row1);
    const row1DateOk = row1.updatedAt instanceof Date && row1.updatedAt.toISOString() === '2026-08-20T09:30:00.000Z';
    const row1Name   = row1.name;
    const seqs       = (await store2.offlineJournal.getPendingEntries()).map(e => e.seq);

    store2.destroy();
    pipeline.destroy();
    conn2.destroy();

    view.receipt = {loadIds, row1DateOk, row1IsRaw, row1Name, seqs}
} else if (action === 'cross-db-refusal') {
    const dbNameB = query.get('dbNameB');

    // Populate TWO separate IndexedDB databases with identical base rows
    const connA = Neo.create(IndexedDB, {dbName,          objectStores: multiStoreSchema, storeName: 'records', version: 1});
    const connB = Neo.create(IndexedDB, {dbName: dbNameB, objectStores: multiStoreSchema, storeName: 'records', version: 1});

    await connA.create({records: seedRows(), storeName: 'records'});
    await connB.create({records: seedRows(), storeName: 'records'});

    // Record history + journal in dbNameB
    const storeB = Neo.create(Store, {
        data          : seedRows(),
        history       : {module: StoreHistory},
        model         : createModel(),
        offlineJournal: {connection: connB, recoveryId: 'lineage-db-b'}
    });
    storeB.get(1).name = 'Alpha-1';
    await storeB.offlineJournal.flush();
    storeB.destroy();

    // Cold-restart store reads snapshot from dbName (A) via Data-worker Pipeline, but points offlineJournal at dbNameB!
    const pipeline = Neo.create(Pipeline, {
        connection: {
            className   : 'Neo.data.connection.IndexedDB',
            dbName,
            objectStores: multiStoreSchema,
            storeName   : 'records',
            version     : 1
        },
        workerExecution: 'data'
    });
    const store = Neo.create(Store, {
        history       : {module: StoreHistory},
        model         : createModel(),
        offlineJournal: {connection: connB},
        pipeline
    });

    let hydrateEvent = null;
    store.on('localHydrate', e => {hydrateEvent = e});

    await store.load();

    const historyState = {
        canRedo: store.history.canRedo,
        canUndo: store.history.canUndo,
        cursor : store.history.cursor
    };

    store.destroy();
    pipeline.destroy();
    connA.destroy();
    connB.destroy();

    view.receipt = {historyState, hydrateEvent}
} else if (action === 'missing-store-degradation') {
    // Create DB with only 'journal' and 'meta' stores — 'records' is missing so pipeline read fails cleanly!
    const conn = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema.slice(1),
        storeName   : 'records',
        version     : 1
    });
    const pipeline = Neo.create(Pipeline, {
        connection     : conn,
        workerExecution: 'app'
    });
    const store = Neo.create(Store, {
        history       : {module: StoreHistory},
        model         : createModel(),
        offlineJournal: {connection: conn},
        pipeline
    });

    const errors       = [];
    let   hydrateEvent = null;
    let   loadEvent    = null;

    store.on('localHydrateError', e => errors.push({code: e.error?.code ?? null, operation: e.operation}));
    store.on('localHydrate',      e => {hydrateEvent = e});
    store.on('load',              e => {loadEvent = e});

    const items = await store.load();

    const state = {
        isLoaded     : store.isLoaded,
        isLoading    : store.isLoading,
        isLoadPending: store.isLoadPending,
        itemCount    : items.length
    };

    store.destroy();
    pipeline.destroy();
    conn.destroy();

    view.receipt = {errors, hydrateEvent, loadEventHasHydrate: Boolean(loadEvent?.localHydrate), state}
} else if (action === 'paged-cold-restart') {
    const tenRows = Array.from({length: 10}, (_, index) => ({
        id       : index + 1,
        meta     : {tag: `t${index + 1}`},
        name     : `Row ${index + 1}`,
        score    : (index + 1) * 10,
        updatedAt: '2026-01-01T00:00:00.000Z'
    }));

    const conn1 = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    await conn1.create({records: tenRows, storeName: 'records'});

    const store1 = Neo.create(Store, {
        data          : tenRows,
        history       : {module: StoreHistory},
        model         : createModel(),
        offlineJournal: {connection: conn1, recoveryId: 'browser-paged-lineage'}
    });
    store1.get(1).name = 'Row 1 Edited';
    store1.get(5).name = 'Row 5 Edited';
    await store1.offlineJournal.flush();

    store1.destroy();
    conn1.destroy();

    const conn2 = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const pipeline = Neo.create(Pipeline, {
        connection: {
            className   : 'Neo.data.connection.IndexedDB',
            dbName,
            objectStores: multiStoreSchema,
            storeName   : 'records',
            version     : 1
        },
        workerExecution: 'data'
    });
    const store2 = Neo.create(Store, {
        history       : {module: StoreHistory},
        model         : createModel(),
        offlineJournal: {connection: conn2},
        pageSize      : 3,
        pipeline
    });

    const hydrates = [];
    const loads    = [];
    store2.on('localHydrate', e => hydrates.push(e));
    store2.on('load',         e => loads.push({count: e.items.length, total: e.total}));

    await store2.load();
    const afterPage1 = {
        count     : store2.count,
        hydrate   : hydrates[0],
        load      : loads[0],
        row1Name  : store2.get(1)?.name ?? null,
        totalCount: store2.totalCount
    };

    await store2.load({append: true, params: {page: 2, pageSize: 3}});
    const afterPage2 = {
        count     : store2.count,
        hydrate   : hydrates[1],
        load      : loads[1],
        row1Name  : store2.get(1)?.name ?? null,
        row5Name  : store2.get(5)?.name ?? null,
        totalCount: store2.totalCount
    };

    const undo1          = store2.history.undo();
    const afterUndo1Row5 = store2.get(5)?.name ?? null;
    const undo2          = store2.history.undo();
    const afterUndo2Row1 = store2.get(1)?.name ?? null;

    store2.destroy();
    pipeline.destroy();
    conn2.destroy();

    view.receipt = {afterPage1, afterPage2, afterUndo1Row5, afterUndo2Row1, undo1, undo2}
}
