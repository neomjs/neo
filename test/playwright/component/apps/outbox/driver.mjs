import Fetch          from '../../../../../src/data/connection/Fetch.mjs';
import IndexedDB      from '../../../../../src/data/connection/IndexedDB.mjs';
import Model          from '../../../../../src/data/Model.mjs';
import OfflineJournal from '../../../../../src/data/OfflineJournal.mjs';
import Outbox         from '../../../../../src/data/Outbox.mjs';
import Pipeline       from '../../../../../src/data/Pipeline.mjs';
import Store          from '../../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../../src/data/StoreHistory.mjs';

/** @summary Drives real Chromium IndexedDB and Fetch scenarios for Neo.data.Outbox in the App worker realm. */
const query   = new URL(import.meta.url).searchParams,
      action  = query.get('action'),
      baseUrl = query.get('baseUrl'),
      dbName  = query.get('dbName'),
      view    = Neo.getComponent('outbox-viewport');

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
    keyProperty: 'id',
    module     : Model,
    fields     : [
        {name: 'id',     type: 'String'},
        {name: 'name',   type: 'String'},
        {name: 'score',  type: 'Integer'},
        {name: 'status', type: 'String'}
    ]
});

const cleanupActive = () => {
    view.activeOutbox?.destroy();
    view.activePipeline?.destroy();
    view.activeJournal?.destroy();
    view.activeStore?.destroy();
    view.activeConn?.destroy();
    view.activeOutbox   = null;
    view.activePipeline = null;
    view.activeJournal  = null;
    view.activeStore    = null;
    view.activeConn     = null
};

if (action === 'destroy') {
    cleanupActive()
} else if (action === 'batch-drop-phase1') {
    cleanupActive();

    const conn = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const store = Neo.create(Store, {
        data: [
            {id: 'Cedar', name: 'Cedar', score: 10, status: 'open'},
            {id: 'North', name: 'North', score: 20, status: 'open'}
        ],
        history: null,
        model  : createModel()
    });
    const journal = Neo.create(OfflineJournal, {
        connection: conn,
        history   : null,
        store
    });
    const pipeline = Neo.create(Pipeline, {
        connection: {
            module: Fetch,
            url   : baseUrl
        }
    });
    const outbox = Neo.create(Outbox, {
        baseDelayMs: 60000,
        journal,
        pipeline
    });

    view.activeConn     = conn;
    view.activeStore    = store;
    view.activeJournal  = journal;
    view.activePipeline = pipeline;
    view.activeOutbox   = outbox;

    outbox.pause();

    store.updateRows([
        {key: 'Cedar', values: {score: 41, status: 'updated'}},
        {key: 'North', values: {score: 52, status: 'updated'}}
    ]);
    await journal.flush();

    const [entry] = await journal.getPendingEntries();
    const result  = await outbox.resume();
    const plan    = await outbox.loadDispatchPlan(entry.opId);

    cleanupActive();

    view.receipt = {
        entryOpId : entry.opId,
        northOpId : plan?.records?.[1]?.requestOpId || null,
        planStates: plan?.records?.map(r => r.state) || [],
        result
    }
} else if (action === 'cold-restart-flush') {
    cleanupActive();

    const conn = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const journal = Neo.create(OfflineJournal, {
        connection: conn
    });
    const pipeline = Neo.create(Pipeline, {
        connection: {
            module: Fetch,
            url   : baseUrl
        }
    });
    const outbox = Neo.create(Outbox, {
        journal,
        pipeline
    });

    view.activeConn     = conn;
    view.activeJournal  = journal;
    view.activePipeline = pipeline;
    view.activeOutbox   = outbox;

    const recordAckedKeys  = [];
    const recordAckedOpIds = [];

    outbox.on('recordAcked', ({record, requestOpId}) => {
        recordAckedKeys.push(record.key);
        recordAckedOpIds.push(requestOpId)
    });

    const pendingBefore = await journal.getPendingEntries();
    const result        = await outbox.flush();
    const pendingAfter  = await journal.getPendingEntries();
    const planAfter     = pendingBefore[0] ? await outbox.loadDispatchPlan(pendingBefore[0].opId) : null;

    cleanupActive();

    view.receipt = {
        pendingAfterCount : pendingAfter.length,
        pendingBeforeCount: pendingBefore.length,
        planAfter,
        recordAckedKeys,
        recordAckedOpIds,
        result
    }
} else if (action === 'edit-undo-redo') {
    cleanupActive();

    const conn = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const store = Neo.create(Store, {
        data: [
            {id: 'Cedar', name: 'Cedar', score: 10, status: 'open'},
            {id: 'North', name: 'North', score: 20, status: 'open'}
        ],
        history: {module: StoreHistory},
        model  : createModel()
    });
    const journal = Neo.create(OfflineJournal, {
        connection: conn,
        history   : store.history,
        store
    });
    const pipeline = Neo.create(Pipeline, {
        connection: {
            module: Fetch,
            url   : baseUrl
        }
    });
    const outbox = Neo.create(Outbox, {
        baseDelayMs: 60000,
        journal,
        pipeline
    });

    view.activeConn     = conn;
    view.activeStore    = store;
    view.activeJournal  = journal;
    view.activePipeline = pipeline;
    view.activeOutbox   = outbox;

    const fetchServer = async () => {
        const res = await fetch(`${baseUrl}/records`);
        return res.json()
    };

    const snapshotStore = () => ({
        Cedar: {
            id    : store.get('Cedar').id,
            name  : store.get('Cedar').name,
            score : store.get('Cedar').score,
            status: store.get('Cedar').status
        },
        North: {
            id    : store.get('North').id,
            name  : store.get('North').name,
            score : store.get('North').score,
            status: store.get('North').status
        }
    });

    const transitions = [];

    // 1. Edit
    outbox.pause();
    store.updateRows([
        {key: 'Cedar', values: {score: 11, status: 'edited'}},
        {key: 'North', values: {score: 21, status: 'edited'}}
    ]);
    await journal.flush();
    const editFirst  = await outbox.resume();
    const editRetry  = await outbox.flush();
    const editServer = await fetchServer();
    transitions.push({first: editFirst, name: 'edit', retry: editRetry, server: editServer, store: snapshotStore()});

    // 2. Undo
    outbox.pause();
    store.history.undo();
    await journal.flush();
    const undoFirst  = await outbox.resume();
    const undoRetry  = await outbox.flush();
    const undoServer = await fetchServer();
    transitions.push({first: undoFirst, name: 'undo', retry: undoRetry, server: undoServer, store: snapshotStore()});

    // 3. Redo
    outbox.pause();
    store.history.redo();
    await journal.flush();
    const redoFirst  = await outbox.resume();
    const redoRetry  = await outbox.flush();
    const redoServer = await fetchServer();
    transitions.push({first: redoFirst, name: 'redo', retry: redoRetry, server: redoServer, store: snapshotStore()});

    cleanupActive();

    view.receipt = {transitions}
}
