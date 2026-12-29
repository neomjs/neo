import Fetch          from '../../../../../src/data/connection/Fetch.mjs';
import IndexedDB      from '../../../../../src/data/connection/IndexedDB.mjs';
import Model          from '../../../../../src/data/Model.mjs';
import OfflineJournal from '../../../../../src/data/OfflineJournal.mjs';
import Outbox         from '../../../../../src/data/Outbox.mjs';
import Pipeline       from '../../../../../src/data/Pipeline.mjs';
import Store          from '../../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../../src/data/StoreHistory.mjs';

/** @summary Drives real Chromium IndexedDB and Fetch scenarios for Neo.data.Outbox in the App worker realm. */
const query    = new URL(import.meta.url).searchParams,
      action   = query.get('action'),
      baseUrl  = query.get('baseUrl'),
      baseUrlB = query.get('baseUrlB'),
      dbName   = query.get('dbName'),
      dbNameB  = query.get('dbNameB'),
      view     = Neo.getComponent('outbox-viewport');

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
} else if (action === 'ra1-two-reader-lost-reply') {
    cleanupActive();

    const createDbConn = name => Neo.create(IndexedDB, {
        dbName      : name,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });

    // Seed one pending 2-record batch (Cedar 41, North 52)
    const seedConn  = createDbConn(dbName);
    const seedStore = Neo.create(Store, {
        data: [
            {id: 'Cedar', name: 'Cedar', score: 10, status: 'open'},
            {id: 'North', name: 'North', score: 20, status: 'open'}
        ],
        history: null,
        model  : createModel()
    });
    const seedJournal = Neo.create(OfflineJournal, {connection: seedConn, history: null, store: seedStore});

    seedStore.updateRows([
        {key: 'Cedar', values: {score: 41, status: 'updated'}},
        {key: 'North', values: {score: 52, status: 'updated'}}
    ]);
    await seedJournal.flush();

    const [entry] = await seedJournal.getPendingEntries();

    seedJournal.destroy();
    seedStore.destroy();
    seedConn.destroy();

    // Open TWO separate connections, journals, pipelines, and Outboxes on the SAME DB and server
    const connA     = createDbConn(dbName);
    const connB     = createDbConn(dbName);
    const journalA  = Neo.create(OfflineJournal, {connection: connA});
    const journalB  = Neo.create(OfflineJournal, {connection: connB});
    const pipelineA = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrl}});
    const pipelineB = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrl}});
    const outboxA   = Neo.create(Outbox, {baseDelayMs: 60000, journal: journalA, leaseTimeoutMs: 15000, pipeline: pipelineA});
    const outboxB   = Neo.create(Outbox, {baseDelayMs: 60000, journal: journalB, leaseTimeoutMs: 15000, pipeline: pipelineB});

    // Prime both journals concurrently
    await Promise.all([journalA.getPendingEntries(), journalB.getPendingEntries()]);

    const [resA, resB] = await Promise.all([outboxA.flush(), outboxB.flush()]);

    outboxA.destroy();
    outboxB.destroy();
    pipelineA.destroy();
    pipelineB.destroy();
    journalA.destroy();
    journalB.destroy();
    connA.destroy();
    connB.destroy();

    // Cold reopen with fresh Outbox C
    const connC     = createDbConn(dbName);
    const journalC  = Neo.create(OfflineJournal, {connection: connC});
    const pipelineC = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrl}});
    const outboxC   = Neo.create(Outbox, {journal: journalC, pipeline: pipelineC});

    const resC         = await outboxC.flush();
    const pendingAfter = await journalC.getPendingEntries();
    const planAfter    = await outboxC.loadDispatchPlan(entry.opId);

    outboxC.destroy();
    pipelineC.destroy();
    journalC.destroy();
    connC.destroy();

    view.receipt = {
        entryOpId        : entry.opId,
        pendingAfterCount: pendingAfter.length,
        planAfter,
        resA,
        resB,
        resC
    }
} else if (action === 'ra2-swap-pipeline-in-ack') {
    cleanupActive();

    const conn  = Neo.create(IndexedDB, {dbName, objectStores: multiStoreSchema, storeName: 'records', version: 1});
    const store = Neo.create(Store, {
        data   : [{id: 'Cedar', name: 'Cedar', score: 10, status: 'open'}, {id: 'North', name: 'North', score: 20, status: 'open'}],
        history: null,
        model  : createModel()
    });
    const journal   = Neo.create(OfflineJournal, {connection: conn, history: null, store});
    const pipelineA = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrl}});
    const pipelineB = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrlB}});
    const outbox    = Neo.create(Outbox, {baseDelayMs: 60000, journal, pipeline: pipelineA});

    outbox.pause();
    store.updateRows([{key: 'Cedar', values: {score: 41}}, {key: 'North', values: {score: 52}}]);
    await journal.flush();

    let syncedCount = 0;

    outbox.on('recordAcked', ({record}) => {
        if (record.key === 'Cedar') outbox.pipeline = pipelineB
    });
    outbox.on('entrySynced', () => { syncedCount++ });

    const result       = await outbox.resume();
    const pendingAfter = await journal.getPendingEntries();

    outbox.destroy();
    pipelineA.destroy();
    pipelineB.destroy();
    journal.destroy();
    store.destroy();
    conn.destroy();

    view.receipt = {pendingAfterCount: pendingAfter.length, result, syncedCount}
} else if (action === 'ra2-swap-connection-in-ack') {
    cleanupActive();

    const runSwapConn = async (suffix, targetUrl, rows) => {
        const connA = Neo.create(IndexedDB, {dbName: `${dbName}-${suffix}-a`, objectStores: multiStoreSchema, storeName: 'records', version: 1});
        const connB = Neo.create(IndexedDB, {dbName: `${dbNameB}-${suffix}-b`, objectStores: multiStoreSchema, storeName: 'records', version: 1});
        const store = Neo.create(Store, {
            data   : [{id: 'Cedar', name: 'Cedar', score: 10, status: 'open'}, {id: 'North', name: 'North', score: 20, status: 'open'}],
            history: null,
            model  : createModel()
        });
        const journal  = Neo.create(OfflineJournal, {connection: connA, history: null, store});
        const pipeline = Neo.create(Pipeline, {connection: {module: Fetch, url: targetUrl}});
        const outbox   = Neo.create(Outbox, {baseDelayMs: 60000, journal, pipeline});

        outbox.pause();
        store.updateRows(rows);
        await journal.flush();

        let syncedCount = 0;

        outbox.on('recordAcked', ({record}) => {
            if (record.key === 'Cedar') journal.connection = connB
        });
        outbox.on('entrySynced', () => { syncedCount++ });

        const result       = await outbox.resume();
        const probeJournal = Neo.create(OfflineJournal, {connection: connA});
        const pendingInDbA = await probeJournal.getPendingEntries();

        probeJournal.destroy();
        outbox.destroy();
        pipeline.destroy();
        journal.destroy();
        store.destroy();
        connA.destroy();
        connB.destroy();

        return {pendingInDbACount: pendingInDbA.length, result, syncedCount}
    };

    const twoRecord = await runSwapConn('two', baseUrl,  [{key: 'Cedar', values: {score: 41}}, {key: 'North', values: {score: 52}}]);
    const oneRecord = await runSwapConn('one', baseUrlB, [{key: 'Cedar', values: {score: 41}}]);

    view.receipt = {oneRecord, twoRecord}
} else if (action === 'ra2-rebind-after-lease') {
    cleanupActive();

    const connA = Neo.create(IndexedDB, {dbName, objectStores: multiStoreSchema, storeName: 'records', version: 1});
    const connB = Neo.create(IndexedDB, {dbName: dbNameB, objectStores: multiStoreSchema, storeName: 'records', version: 1});
    const store = Neo.create(Store, {
        data   : [{id: 'Cedar', name: 'Cedar', score: 10, status: 'open'}, {id: 'North', name: 'North', score: 20, status: 'open'}],
        history: null,
        model  : createModel()
    });
    const journal   = Neo.create(OfflineJournal, {connection: connA, history: null, store});
    const pipelineA = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrl}});
    const pipelineB = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrlB}});

    let reboundOnce = false;

    class RebindAfterLeaseOutbox extends Outbox {
        static config = {className: `Test.Outbox.RebindAfterLease.${Date.now()}`}

        async saveDispatchPlan(plan, options) {
            let res = await super.saveDispatchPlan(plan, options);

            if (!reboundOnce && plan?.records?.[0]?.state === 'inFlight') {
                reboundOnce        = true;
                this.pipeline      = pipelineB;
                journal.connection = connB
            }

            return res
        }
    }

    Neo.setupClass(RebindAfterLeaseOutbox);

    const outbox = Neo.create(RebindAfterLeaseOutbox, {baseDelayMs: 60000, journal, pipeline: pipelineA});

    outbox.pause();
    store.updateRows([{key: 'Cedar', values: {score: 41}}, {key: 'North', values: {score: 52}}]);
    await journal.flush();

    const [entry] = await journal.getPendingEntries();

    let syncedCount = 0;

    outbox.on('entrySynced', () => { syncedCount++ });

    const result       = await outbox.resume();
    const probeJournal = Neo.create(OfflineJournal, {connection: connA});
    const probeOutbox  = Neo.create(Outbox, {journal: probeJournal});
    const planInDbA    = await probeOutbox.loadDispatchPlan(entry.opId);
    const pendingInDbA = await probeJournal.getPendingEntries();

    probeOutbox.destroy();
    probeJournal.destroy();
    outbox.destroy();
    pipelineA.destroy();
    pipelineB.destroy();
    journal.destroy();
    store.destroy();
    connA.destroy();
    connB.destroy();

    view.receipt = {
        cedarPlanState   : planInDbA?.records?.[0]?.state || null,
        pendingInDbACount: pendingInDbA.length,
        reboundOnce,
        result,
        syncedCount
    }
} else if (action === 'ra2-pause-after-lease-then-resume') {
    cleanupActive();

    const conn  = Neo.create(IndexedDB, {dbName, objectStores: multiStoreSchema, storeName: 'records', version: 1});
    const store = Neo.create(Store, {
        data   : [{id: 'Cedar', name: 'Cedar', score: 10, status: 'open'}, {id: 'North', name: 'North', score: 20, status: 'open'}],
        history: null,
        model  : createModel()
    });
    const journal  = Neo.create(OfflineJournal, {connection: conn, history: null, store});
    const pipeline = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrl}});

    let pausedOnce = false;

    class PauseAfterLeaseOutbox extends Outbox {
        static config = {className: `Test.Outbox.PauseAfterLease.${Date.now()}`}

        async saveDispatchPlan(plan, options) {
            let res = await super.saveDispatchPlan(plan, options);

            if (!pausedOnce && plan?.records?.[0]?.state === 'inFlight') {
                pausedOnce = true;
                this.pause()
            }

            return res
        }
    }

    Neo.setupClass(PauseAfterLeaseOutbox);

    const outbox = Neo.create(PauseAfterLeaseOutbox, {baseDelayMs: 60000, journal, leaseTimeoutMs: 60000, pipeline});

    outbox.pause();
    store.updateRows([{key: 'Cedar', values: {score: 41}}, {key: 'North', values: {score: 52}}]);
    await journal.flush();

    const [entry] = await journal.getPendingEntries();

    const pausedResult      = await outbox.resume();
    const planWhilePaused   = await outbox.loadDispatchPlan(entry.opId);
    const serverWhilePaused = await (await fetch(`${baseUrl}/records`)).json();

    // Now resume — must complete immediately without waiting for 60s leaseTimeoutMs!
    const resumedResult = await outbox.resume();
    const planAfter     = await outbox.loadDispatchPlan(entry.opId);
    const pendingAfter  = await journal.getPendingEntries();

    outbox.destroy();
    pipeline.destroy();
    journal.destroy();
    store.destroy();
    conn.destroy();

    view.receipt = {
        appliedWhilePaused: serverWhilePaused.appliedOpCount,
        cedarStatePaused  : planWhilePaused?.records?.[0]?.state || null,
        pausedOnce,
        pausedResult,
        pendingAfterCount : pendingAfter.length,
        planAfter,
        resumedResult
    }
} else if (action === 'ra3-listener-mutations') {
    cleanupActive();

    const runMutationCase = async (suffix, mode) => {
        const conn  = Neo.create(IndexedDB, {dbName: `${dbName}-${suffix}`, objectStores: multiStoreSchema, storeName: 'records', version: 1});
        const store = Neo.create(Store, {
            data   : [{id: 'Cedar', name: 'Cedar', score: 10, status: 'open'}, {id: 'North', name: 'North', score: 20, status: 'open'}],
            history: null,
            model  : createModel()
        });
        const journal   = Neo.create(OfflineJournal, {connection: conn, history: null, store});
        const targetUrl = mode === 'mutate' ? baseUrl : baseUrlB;
        const pipeline  = Neo.create(Pipeline, {connection: {module: Fetch, url: targetUrl}});
        const outbox    = Neo.create(Outbox, {journal, pipeline});

        outbox.pause();
        store.updateRows([{key: 'Cedar', values: {score: 41}}, {key: 'North', values: {score: 52}}]);
        await journal.flush();

        const [entry]   = await journal.getPendingEntries();
        const ackedKeys = [];

        outbox.on('recordAcked', event => {
            ackedKeys.push(event.record.key);

            if (event.record.key === 'Cedar') {
                if (mode === 'mutate') {
                    event.entry.records[1].after.score = 94
                } else {
                    event.entry.records.reverse()
                }
            }
        });

        const result = await outbox.resume();
        const {data: journalRows=[]} = await conn.read({storeName: 'journal'});
        const ackedEntry = journalRows.find(r => r.opId === entry.opId) || null;

        outbox.destroy();
        pipeline.destroy();
        journal.destroy();
        store.destroy();
        conn.destroy();

        return {
            ackedEntryNorthScore: ackedEntry?.records?.[1]?.after?.score ?? null,
            ackedEntryState     : ackedEntry?.state ?? null,
            ackedKeys,
            result
        }
    };

    const mutateCase  = await runMutationCase('mutate',  'mutate');
    const reverseCase = await runMutationCase('reverse', 'reverse');

    view.receipt = {mutateCase, reverseCase}
} else if (action === 'ra4-cleanup-failure-and-recovery') {
    cleanupActive();

    const conn1 = Neo.create(IndexedDB, {dbName, objectStores: multiStoreSchema, storeName: 'records', version: 1});
    const store = Neo.create(Store, {
        data   : [{id: 'Cedar', name: 'Cedar', score: 10, status: 'open'}, {id: 'North', name: 'North', score: 20, status: 'open'}],
        history: null,
        model  : createModel()
    });
    const journal1  = Neo.create(OfflineJournal, {connection: conn1, history: null, store});
    const pipeline1 = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrl}});
    const outbox1   = Neo.create(Outbox, {journal: journal1, pipeline: pipeline1});

    outbox1.deleteDispatchPlan = async () => {
        throw new Error('Injected cleanup delete failure')
    };

    const syncErrors  = [];
    let   syncedCount = 0;

    outbox1.on('syncError',   e => syncErrors.push({code: e.code, entryOpId: e.entry?.opId ?? null, message: e.error?.message ?? null, record: e.record, requestOpId: e.requestOpId, status: e.status}));
    outbox1.on('entrySynced', () => { syncedCount++ });

    outbox1.pause();
    store.updateRows([{key: 'Cedar', values: {score: 41}}, {key: 'North', values: {score: 52}}]);
    await journal1.flush();

    const [entry]          = await journal1.getPendingEntries();
    const failResult       = await outbox1.resume();
    const failSyncState    = outbox1.syncState;
    const planAfterFail    = await outbox1.loadDispatchPlan(entry.opId);
    const pendingAfterFail = await journal1.getPendingEntries();

    outbox1.destroy();
    pipeline1.destroy();
    journal1.destroy();
    store.destroy();
    conn1.destroy();

    const serverBeforeRecovery = await (await fetch(`${baseUrl}/records`)).json();

    // Cold reopen with fresh working Outbox and flush
    const conn2     = Neo.create(IndexedDB, {dbName, objectStores: multiStoreSchema, storeName: 'records', version: 1});
    const journal2  = Neo.create(OfflineJournal, {connection: conn2});
    const pipeline2 = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrl}});
    const outbox2   = Neo.create(Outbox, {journal: journal2, pipeline: pipeline2});

    const recoveryResult       = await outbox2.flush();
    const planAfterRecovery    = await outbox2.loadDispatchPlan(entry.opId);
    const pendingAfterRecovery = await journal2.getPendingEntries();

    outbox2.destroy();
    pipeline2.destroy();
    journal2.destroy();
    conn2.destroy();

    view.receipt = {
        appliedBeforeRecovery    : serverBeforeRecovery.appliedOpCount,
        failResult,
        failSyncState,
        pendingAfterFailCount    : pendingAfterFail.length,
        pendingAfterRecoveryCount: pendingAfterRecovery.length,
        planAfterFailStates      : planAfterFail?.records?.map(r => r.state) || [],
        planAfterRecovery,
        recoveryResult,
        syncErrors,
        syncedCount
    }
} else if (action === 'ra1-late-first-claim') {
    cleanupActive();

    const mode = query.get('mode') || 'create-only';

    const createDbConn = name => Neo.create(IndexedDB, {
        dbName      : name,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });

    // Seed Cedar 41 / North 52
    const seedConn  = createDbConn(dbName);
    const seedStore = Neo.create(Store, {
        data: [
            {id: 'Cedar', name: 'Cedar', score: 10, status: 'open'},
            {id: 'North', name: 'North', score: 20, status: 'open'}
        ],
        history: null,
        model  : createModel()
    });
    const seedJournal = Neo.create(OfflineJournal, {connection: seedConn, history: null, store: seedStore});

    seedStore.updateRows([
        {key: 'Cedar', values: {score: 41, status: 'updated'}},
        {key: 'North', values: {score: 52, status: 'updated'}}
    ]);
    await seedJournal.flush();

    const [entry] = await seedJournal.getPendingEntries();

    seedJournal.destroy();
    seedStore.destroy();
    seedConn.destroy();

    const connA     = createDbConn(dbName);
    const connB     = createDbConn(dbName);
    const journalA  = Neo.create(OfflineJournal, {connection: connA});
    const journalB  = Neo.create(OfflineJournal, {connection: connB});
    const pipelineA = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrl}});
    const pipelineB = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrl}});
    const outboxA   = Neo.create(Outbox, {baseDelayMs: 60000, journal: journalA, leaseTimeoutMs: 15000, pipeline: pipelineA});
    const outboxB   = Neo.create(Outbox, {baseDelayMs: 60000, journal: journalB, leaseTimeoutMs: 15000, pipeline: pipelineB});

    await Promise.all([journalA.getPendingEntries(), journalB.getPendingEntries()]);

    let releaseB, reachedGate;
    const gateReached = new Promise(resolve => { reachedGate = resolve });
    const gateRelease = new Promise(resolve => { releaseB    = resolve });

    if (mode === 'create-only') {
        const origSave = outboxB.saveDispatchPlan.bind(outboxB);
        let   heldOnce = false;

        outboxB.saveDispatchPlan = async (plan, options) => {
            if (!heldOnce && options?.createOnly) {
                heldOnce = true;
                reachedGate();
                await gateRelease
            }

            return origSave(plan, options)
        }
    } else if (mode === 'pending-read') {
        const origGetPending = journalB.getPendingEntries.bind(journalB);
        let   heldOnce       = false;

        journalB.getPendingEntries = async (...args) => {
            const rows = await origGetPending(...args);

            if (!heldOnce) {
                heldOnce = true;
                reachedGate();
                await gateRelease
            }

            return rows
        }
    } else if (mode === 'empty-plan') {
        const origLoad = outboxB.loadDispatchPlan.bind(outboxB);
        let   heldOnce = false;

        outboxB.loadDispatchPlan = async (...args) => {
            const loaded = await origLoad(...args);

            if (!heldOnce && !loaded) {
                heldOnce = true;
                reachedGate();
                await gateRelease
            }

            return loaded
        }
    }

    const flushBPromise = outboxB.flush();

    await gateReached;

    // A flushes twice: Cedar applies + loses ACK -> Cedar retries with original opId -> North applies -> acked & plan deleted
    const resA1 = await outboxA.flush();
    const resA2 = await outboxA.flush();

    const journalRowsAfterA = (await connA.read({storeName: 'journal'})).data;
    const planAfterA        = await outboxA.loadDispatchPlan(entry.opId);

    // Release delayed B
    releaseB();
    const resB = await flushBPromise;

    outboxA.destroy();
    outboxB.destroy();
    pipelineA.destroy();
    pipelineB.destroy();
    journalA.destroy();
    journalB.destroy();
    connA.destroy();
    connB.destroy();

    // Reopen fresh connection to verify persisted journal & meta state
    const connC     = createDbConn(dbName);
    const journalC  = Neo.create(OfflineJournal, {connection: connC});
    const pipelineC = Neo.create(Pipeline, {connection: {module: Fetch, url: baseUrl}});
    const outboxC   = Neo.create(Outbox, {journal: journalC, pipeline: pipelineC});

    const pendingOnReopen = await journalC.getPendingEntries();
    const allJournalRows  = (await connC.read({storeName: 'journal'})).data;
    const planOnReopen    = await outboxC.loadDispatchPlan(entry.opId);
    const resC            = await outboxC.flush();

    outboxC.destroy();
    pipelineC.destroy();
    journalC.destroy();
    connC.destroy();

    view.receipt = {
        entryOpId         : entry.opId,
        journalStateAfterA: journalRowsAfterA.find(row => row.opId === entry.opId)?.state ?? null,
        journalStateReopen: allJournalRows.find(row => row.opId === entry.opId)?.state ?? null,
        mode,
        pendingReopenCount: pendingOnReopen.length,
        planAfterA,
        planOnReopen,
        resA1,
        resA2,
        resB,
        resC
    }
} else if (action === 'conflicts-partial-batch-and-policies') {
    cleanupActive();

    const policy = query.get('policy') || 'reject-conflict';
    const conn   = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });

    await conn.update({
        records  : [
            {id: 'Cedar', name: 'Cedar', score: 10, status: 'open'},
            {id: 'North', name: 'North', score: 20, status: 'open'}
        ],
        storeName: 'records'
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
        connection      : conn,
        history         : null,
        recordsStoreName: 'records',
        store
    });
    const pipeline = Neo.create(Pipeline, {
        connection: {
            module: Fetch,
            url   : baseUrl
        }
    });
    const conflictPolicy = policy === 'custom-merge'
        ? async ctx => ({
            changes   : {score: ctx.localRecord.score + ctx.serverRecord.score, status: 'merged'},
            resolution: 'client-wins'
        })
        : policy;

    const outbox = Neo.create(Outbox, {
        conflictPolicy,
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

    const [entry]   = await journal.getPendingEntries();
    const conflicts = [];
    const synced    = [];

    outbox.on('conflict',    event => conflicts.push(event));
    outbox.on('entrySynced', event => synced.push(event));

    const result       = await outbox.resume();
    const plan         = await outbox.loadDispatchPlan(entry.opId);
    const pendingAfter = await journal.getPendingEntries();
    const savedNorth   = (await conn.read({key: 'North', storeName: 'records'})).data[0] || null;
    const savedCedar   = (await conn.read({key: 'Cedar', storeName: 'records'})).data[0] || null;

    const receipt = {
        conflicts         : conflicts.map(c => ({
            appliedKeys   : c.appliedKeys,
            conflictedKeys: c.conflictedKeys,
            localScore    : c.localRecord?.score,
            policy        : c.policy,
            resolution    : c.resolution,
            serverScore   : c.serverRecord?.score
        })),
        pendingAfterCount: pendingAfter.length,
        planStates       : plan?.records?.map(r => r.state) || null,
        result,
        savedCedar,
        savedNorth,
        storeCedar       : {score: store.get('Cedar').score, status: store.get('Cedar').status},
        storeNorth       : {score: store.get('North').score, status: store.get('North').status},
        syncedCount      : synced.length
    };

    cleanupActive();
    view.receipt = receipt
} else if (action === 'ack-writethrough-phase1') {
    cleanupActive();

    const conn = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });

    await conn.update({
        records  : [
            {id: 'Row1', name: 'Row 1', score: 1, status: 'open'},
            {id: 'Row2', name: 'Row 2', score: 2, status: 'open'}
        ],
        storeName: 'records'
    });

    const store = Neo.create(Store, {
        data: [
            {id: 'Row1', name: 'Row 1', score: 1, status: 'open'},
            {id: 'Row2', name: 'Row 2', score: 2, status: 'open'}
        ],
        history : null,
        model   : createModel(),
        pipeline: {connection: conn}
    });
    const journal = Neo.create(OfflineJournal, {
        connection      : conn,
        history         : null,
        recordsStoreName: 'records',
        store
    });
    const remotePipe = Neo.create(Pipeline, {
        connection: {
            module: Fetch,
            url   : baseUrl
        }
    });
    const outbox = Neo.create(Outbox, {
        journal,
        pipeline: remotePipe
    });

    view.activeConn     = conn;
    view.activeStore    = store;
    view.activeJournal  = journal;
    view.activePipeline = remotePipe;
    view.activeOutbox   = outbox;

    // 1. Both Row1 and Row2 edited and acknowledged through Outbox (atomic saved-row write-through)
    outbox.pause();
    store.updateRows([
        {key: 'Row1', values: {name: 'sent and acknowledged'}},
        {key: 'Row2', values: {name: 'sent and acknowledged'}}
    ]);
    await journal.flush();
    const syncRes = await outbox.resume();

    // 2. Row1 edited again offline (stays pending)
    outbox.pause();
    store.updateRows([{key: 'Row1', values: {name: 'typed afterwards'}}]);
    await journal.flush();

    // 3. Prove atomic rollback when target recordsStoreName does not exist: markAcked rejects and pending entry stays pending
    const [pendingEntry] = await journal.getPendingEntries();
    let   rollbackCode   = null;

    try {
        await journal.markAcked({opIds: [pendingEntry.opId], recordsStoreName: 'missing_store'})
    } catch (err) {
        rollbackCode = err?.code || null
    }

    // 4. Compact removes seq 1 (baselinePersisted === true) and preserves seq 2 (pending)
    const compactRes   = await journal.compact();
    const journalAfter = (await conn.read({storeName: 'journal'})).data;
    const savedRow1    = (await conn.read({key: 'Row1', storeName: 'records'})).data[0];
    const savedRow2    = (await conn.read({key: 'Row2', storeName: 'records'})).data[0];

    cleanupActive();

    view.receipt = {
        compactRes,
        journalStates: journalAfter.map(e => ({baselinePersisted: e.baselinePersisted ?? null, seq: e.seq, state: e.state})),
        rollbackCode,
        savedRow1,
        savedRow2,
        syncRes
    }
} else if (action === 'ack-writethrough-cold-reload') {
    cleanupActive();

    const conn = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const journal = Neo.create(OfflineJournal, {
        connection      : conn,
        history         : null,
        recordsStoreName: 'records'
    });
    const store = Neo.create(Store, {
        history       : null,
        model         : createModel(),
        offlineJournal: journal,
        pipeline      : {connection: conn}
    });

    view.activeConn    = conn;
    view.activeJournal = journal;
    view.activeStore   = store;

    let hydrateEvent = null;
    store.on('localHydrate', event => { hydrateEvent = event });

    await store.load();

    const receipt = {
        hydrateEvent,
        row1Name: store.get('Row1')?.name ?? null,
        row2Name: store.get('Row2')?.name ?? null
    };

    cleanupActive();
    view.receipt = receipt
}
