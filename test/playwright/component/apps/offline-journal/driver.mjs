import IndexedDB      from '../../../../../src/data/connection/IndexedDB.mjs';
import Model          from '../../../../../src/data/Model.mjs';
import OfflineJournal from '../../../../../src/data/OfflineJournal.mjs';
import RecordFactory  from '../../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../../src/data/StoreHistory.mjs';

/** @summary Drives real Chromium IndexedDB scenarios for Neo.data.OfflineJournal in the App worker realm. */
const query  = new URL(import.meta.url).searchParams,
      action = query.get('action'),
      dbName = query.get('dbName'),
      view   = Neo.getComponent('offline-journal-viewport');

const multiStoreSchema = [
    {keyPath: 'id',  name: 'records'},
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
        {name: 'id',    type: 'Integer'},
        {name: 'name',  type: 'String'},
        {name: 'score', type: 'Integer'}
    ]
});

if (action === 'destroy') {
    view.activeJournal?.destroy();
    view.activeStore?.destroy();
    view.activeConn?.destroy();
    view.activeJournal = null;
    view.activeStore   = null;
    view.activeConn    = null
} else if (action === 'history-roundtrip') {
    const conn = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const store = Neo.create(Store, {
        data: [
            {id: 1, name: 'Alpha', score: 10},
            {id: 2, name: 'Beta',  score: 20}
        ],
        history: {module: StoreHistory},
        model  : createModel()
    });
    const journal = Neo.create(OfflineJournal, {
        connection: conn,
        history   : store.history,
        recoveryId: 'browser-recovery-1',
        store
    });

    view.activeConn    = conn;
    view.activeStore   = store;
    view.activeJournal = journal;

    // 1. Single edit
    store.get(1).name = 'Alpha-1';

    // 2. Multi-row batch edit
    store.updateRows([
        {key: 1, values: {score: 15}},
        {key: 2, values: {name: 'Beta-1', score: 25}}
    ]);

    // 3. Undo batch -> mid-stack cursor === 0, MUST persist inverted before/after!
    store.history.undo();

    // Non-local writes must NOT add entries
    store.runWithWriteOrigin('hydrate', () => {
        store.get(2).score = 20
    });
    store.runWithWriteOrigin('sync', () => {
        store.updateRows([{key: 1, values: {name: 'Alpha-1'}}])
    });

    await journal.flush();
    const initialPendingCount = journal.pendingCount;

    // Tear down all instances to prove true IndexedDB persistence across cold restart
    journal.destroy();
    store.destroy();
    conn.destroy();
    view.activeJournal = null;
    view.activeStore   = null;
    view.activeConn    = null;

    // Reopen fresh connection & fresh journal against the exact same IndexedDB database
    const conn2 = Neo.create(IndexedDB, {
        dbName,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const store2 = Neo.create(Store, {
        data: [
            {id: 1, name: 'Alpha-1', score: 10},
            {id: 2, name: 'Beta',    score: 20}
        ],
        history: {module: StoreHistory},
        model  : createModel()
    });
    const journal2 = Neo.create(OfflineJournal, {
        connection: conn2,
        history   : store2.history,
        store     : store2
    });

    view.activeConn    = conn2;
    view.activeStore   = store2;
    view.activeJournal = journal2;

    const reopenedEntries = await journal2.getPendingEntries();
    const reopenedCount   = journal2.pendingCount;
    const loadedSnapshot  = await journal2.loadHistorySnapshot();
    const loadedMeta      = await journal2.loadRecoveryMeta();

    // Hydrate fresh StoreHistory (must NOT create a journal entry)
    store2.history.hydrateState(loadedSnapshot);
    const hydratedState = {
        canRedo : store2.history.canRedo,
        canUndo : store2.history.canUndo,
        cursor  : store2.history.cursor,
        sequence: store2.history.sequence
    };

    // Perform one more redo on reopened history -> must continue at seq: 4 and preserve recoveryId lineage
    store2.history.redo();
    await journal2.flush();
    const afterRedoEntries = await journal2.getPendingEntries();
    const afterRedoMeta    = await journal2.loadRecoveryMeta();

    // Ack first two entries and compact upToSeq: 2
    const ackResult     = await journal2.markAcked({opIds: [reopenedEntries[0].opId, reopenedEntries[1].opId]});
    const compactResult = await journal2.compact({upToSeq: 2});
    const remainingRaw  = await conn2.read({storeName: 'journal'});

    journal2.destroy();
    store2.destroy();
    conn2.destroy();
    view.activeJournal = null;
    view.activeStore   = null;
    view.activeConn    = null;

    view.receipt = {
        ackResult,
        afterRedoMeta,
        afterRedoSeqs: afterRedoEntries.map(e => e.seq),
        compactResult,
        hydratedState,
        initialPendingCount,
        loadedMeta,
        remainingSeqs: remainingRaw.data.map(e => e.seq).sort((a, b) => a - b),
        reopenedCount,
        reopenedEntries
    }
} else if (action === 'no-history-turbo') {
    const store = Neo.create(Store, {
        autoInitRecords: false,
        data           : [
            {id: 1, name: 'Blake', score: 10},
            {id: 2, name: 'Devon', score: 20}
        ],
        history: null,
        model  : createModel()
    });
    // Owned connection constructed via config object (auto-creates journal & meta stores)
    const journal = Neo.create(OfflineJournal, {
        connection: {dbName},
        history   : null,
        store
    });

    view.activeStore   = store;
    view.activeJournal = journal;

    store.updateRows([{key: 1, values: {name: 'Morgan'}}]);
    store.updateRows([
        {key: 1, values: {score: 15}},
        {key: 2, values: {name: 'Morgan', score: 25}}
    ]);

    // Non-local writes produce 0 entries
    store.runWithWriteOrigin('hydrate', () => store.updateRows([{key: 1, values: {score: 15}}]));
    store.runWithWriteOrigin('sync',    () => store.updateRows([{key: 2, values: {score: 25}}]));

    // Rolled-back batch produces 0 entries
    let threwOnInvalid = false;

    try {
        store.updateRows([
            {key: 1, values: {score: 999}},
            {key: 2, values: {nonExistent: 1}}
        ])
    } catch {
        threwOnInvalid = true
    }

    const row1StillRaw = !RecordFactory.isRecord(store.getRow(1));
    const row2StillRaw = !RecordFactory.isRecord(store.getRow(2));

    await journal.flush();
    journal.destroy();
    store.destroy();
    view.activeJournal = null;
    view.activeStore   = null;

    // Reopen fresh journal with config object on same dbName
    const journal2 = Neo.create(OfflineJournal, {
        connection: {dbName}
    });
    view.activeJournal = journal2;

    const entries = await journal2.getPendingEntries();
    journal2.destroy();
    view.activeJournal = null;

    view.receipt = {
        entries,
        row1StillRaw,
        row2StillRaw,
        threwOnInvalid
    }
} else if (action === 'rebind-isolation') {
    const dbNameB  = query.get('dbNameB');
    const makeConn = name => Neo.create(IndexedDB, {
        dbName      : name,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const makeStore = (withHistory) => Neo.create(Store, {
        data: [
            {id: 1, name: 'Blake', score: 10},
            {id: 2, name: 'Devon', score: 20}
        ],
        history: withHistory ? {module: StoreHistory} : null,
        model  : createModel()
    });

    // 1. Same-task switch with write pending in History mode + both config orders + detachment
    const connA  = makeConn(dbName);
    const connB  = makeConn(dbNameB);
    const storeA = makeStore(true);
    const storeB = makeStore(true);
    const j      = Neo.create(OfflineJournal, {
        connection: connA,
        history   : storeA.history,
        store     : storeA
    });

    storeA.get(1).name = 'A-Pending';
    // Store-first config order while A's write is still pending
    j.set({connection: connB, store: storeB, history: storeB.history});
    storeB.get(1).name = 'B-Single';
    await j.flush();

    const pendingAfterSwitch = j.pendingCount;

    // Detach B -> further edits produce 0 entries
    j.set({history: null, store: null});
    storeB.get(1).name = 'B-After-Detach';
    await j.flush();

    const rowsA = (await connA.read({storeName: 'journal'})).data;
    const rowsB = (await connB.read({storeName: 'journal'})).data;
    const snapA = (await connA.read({key: 'historySnapshot', storeName: 'meta'})).data[0];
    const snapB = (await connB.read({key: 'historySnapshot', storeName: 'meta'})).data[0];

    // 2. Rebind inside entryPersisted listener keeps A's row and snapshot in A
    const dbNameC = `${dbName}-cb-a`;
    const dbNameD = `${dbName}-cb-b`;
    const connC   = makeConn(dbNameC);
    const connD   = makeConn(dbNameD);
    const storeC  = makeStore(true);
    const storeD  = makeStore(true);
    const j2      = Neo.create(OfflineJournal, {
        connection: connC,
        history   : storeC.history,
        store     : storeC
    });

    let switched = false;
    j2.on('entryPersisted', () => {
        if (!switched) {
            switched = true;
            j2.set({connection: connD, history: storeD.history, store: storeD});
            storeD.get(1).name = 'D-From-Callback'
        }
    });

    storeC.get(1).name = 'C-Before-Switch';
    await j2.flush();

    const rowsC = (await connC.read({storeName: 'journal'})).data;
    const rowsD = (await connD.read({storeName: 'journal'})).data;
    const snapC = (await connC.read({key: 'historySnapshot', storeName: 'meta'})).data[0];
    const snapD = (await connD.read({key: 'historySnapshot', storeName: 'meta'})).data[0];

    // 3. Same-task switch with write pending in no-History mode
    const dbNameRawA = `${dbName}-raw-a`;
    const dbNameRawB = `${dbName}-raw-b`;
    const connRawA   = makeConn(dbNameRawA);
    const connRawB   = makeConn(dbNameRawB);
    const storeRawA  = makeStore(false);
    const storeRawB  = makeStore(false);
    const j3         = Neo.create(OfflineJournal, {
        connection: connRawA,
        history   : null,
        store     : storeRawA
    });

    storeRawA.get(1).name = 'Raw-A-Pending';
    j3.set({connection: connRawB, store: storeRawB});
    storeRawB.get(1).name = 'Raw-B-Pending';
    await j3.flush();

    const rowsRawA = (await connRawA.read({storeName: 'journal'})).data;
    const rowsRawB = (await connRawB.read({storeName: 'journal'})).data;

    [j, j2, j3, storeA, storeB, storeC, storeD, storeRawA, storeRawB, connA, connB, connC, connD, connRawA, connRawB].forEach(i => !i.isDestroyed && i.destroy());

    view.receipt = {
        extraDbs : [dbNameC, dbNameD, dbNameRawA, dbNameRawB],
        pendingAfterSwitch,
        rowsA    : rowsA.map(e => e.records[0].after.name),
        rowsB    : rowsB.map(e => e.records[0].after.name),
        rowsC    : rowsC.map(e => e.records[0].after.name),
        rowsD    : rowsD.map(e => e.records[0].after.name),
        rowsRawA : rowsRawA.map(e => e.records[0].after.name),
        rowsRawB : rowsRawB.map(e => e.records[0].after.name),
        snapAName: snapA?.snapshot?.rows?.[0]?.records?.[0]?.after?.name ?? null,
        snapBName: snapB?.snapshot?.rows?.[0]?.records?.[0]?.after?.name ?? null,
        snapCName: snapC?.snapshot?.rows?.[0]?.records?.[0]?.after?.name ?? null,
        snapDName: snapD?.snapshot?.rows?.[0]?.records?.[0]?.after?.name ?? null
    }
} else if (action === 'commit-order-and-failures') {
    const combos = [
        {inner: 'direct', outer: 'direct'},
        {inner: 'batch',  outer: 'direct'},
        {inner: 'direct', outer: 'batch'},
        {inner: 'batch',  outer: 'batch'}
    ];
    const orderResults = {};
    const extraDbs     = [];

    for (const {inner, outer} of combos) {
        const subDb = `${dbName}-${outer}-${inner}`;
        extraDbs.push(subDb);

        const store = Neo.create(Store, {
            autoInitRecords: true,
            data           : [{id: 1, name: 'Blake', score: 10}],
            history        : null,
            model          : createModel()
        });
        const journal = Neo.create(OfflineJournal, {
            connection: {dbName: subDb},
            history   : null,
            store
        });

        let fired = false;
        store.on('recordChange', () => {
            if (fired) return;
            fired = true;
            if (inner === 'direct') {
                store.get(1).set({name: 'second'})
            } else {
                store.updateRows([{key: 1, values: {name: 'second'}}])
            }
        });

        if (outer === 'direct') {
            store.get(1).set({name: 'first'})
        } else {
            store.updateRows([{key: 1, values: {name: 'first'}}])
        }

        await journal.flush();
        const entries = await journal.getPendingEntries();
        orderResults[`${outer}->${inner}`] = entries.map(e => ({
            after : e.records[0].after.name,
            before: e.records[0].before.name,
            seq   : e.seq
        }));

        journal.destroy();
        store.destroy()
    }

    // Real IndexedDB failure probes:
    // A) Failing journalHead write during compact preserves floor across reopen
    class FailingMetaIndexedDB extends IndexedDB {
        static config = {
            className: 'Test.OfflineJournal.FailingMetaIndexedDB'
        }

        failJournalHead    = false
        failSnapshotOnCall = 0
        failJournalOnCall  = 0
        journalCalls       = 0
        snapshotCalls      = 0

        async update(params) {
            const list = Array.isArray(params?.records) ? params.records : params?.record ? [params.record] : [];

            if (this.failJournalHead && params?.storeName === 'meta' && list.some(r => r.id === 'journalHead')) {
                throw new Error('forced journalHead failure')
            }

            if (this.failSnapshotOnCall > 0 && params?.storeName === 'meta' && list.some(r => r.id === 'historySnapshot')) {
                if (++this.snapshotCalls === this.failSnapshotOnCall) {
                    throw new Error('forced historySnapshot failure')
                }
            }

            if (this.failJournalOnCall > 0 && params?.storeName === 'journal') {
                if (++this.journalCalls === this.failJournalOnCall) {
                    throw new Error('forced journal write failure')
                }
            }

            return super.update(params)
        }
    }

    Neo.setupClass(FailingMetaIndexedDB);

    const floorDb = `${dbName}-floor`;
    extraDbs.push(floorDb);
    const floorConn = Neo.create(FailingMetaIndexedDB, {
        dbName      : floorDb,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const floorStore = Neo.create(Store, {
        data   : [{id: 1, name: 'Blake', score: 10}],
        history: null,
        model  : createModel()
    });
    const floorJ = Neo.create(OfflineJournal, {connection: floorConn, history: null, store: floorStore});

    floorStore.get(1).name = 'S1';
    floorStore.get(1).name = 'S2';
    await floorJ.flush();
    const floorEntries = await floorJ.getPendingEntries();
    await floorJ.markAcked({opIds: floorEntries.map(e => e.opId)});

    floorConn.failJournalHead = true;
    let compactFailed = false;
    try {
        await floorJ.compact()
    } catch {
        compactFailed = true
    }
    floorJ.destroy();
    floorStore.destroy();
    floorConn.destroy();

    const floorConn2 = Neo.create(IndexedDB, {
        dbName      : floorDb,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const floorStore2 = Neo.create(Store, {
        data   : [{id: 1, name: 'S2', score: 10}],
        history: null,
        model  : createModel()
    });
    const floorJ2 = Neo.create(OfflineJournal, {connection: floorConn2, history: null, store: floorStore2});
    floorStore2.get(1).name = 'S3';
    await floorJ2.flush();
    const nextFloorSeq = (await floorJ2.getPendingEntries()).map(e => e.seq);
    floorJ2.destroy();
    floorStore2.destroy();
    floorConn2.destroy();

    // B) Failing Undo snapshot write -> ack + compact + reopen reports stale snapshot truthfully
    const staleDb = `${dbName}-stale`;
    extraDbs.push(staleDb);
    const staleConn = Neo.create(FailingMetaIndexedDB, {
        dbName      : staleDb,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    staleConn.failSnapshotOnCall = 2;

    const staleStore = Neo.create(Store, {
        data   : [{id: 1, name: 'Blake', score: 10}],
        history: {module: StoreHistory},
        model  : createModel()
    });
    const staleJ = Neo.create(OfflineJournal, {
        connection: staleConn,
        history   : staleStore.history,
        recoveryId: 'browser-stale-lineage',
        store     : staleStore
    });

    staleStore.get(1).name = 'One';
    staleStore.history.undo();

    let staleFlushCode = null;
    try {
        await staleJ.flush()
    } catch (err) {
        staleFlushCode = err.code || err.message
    }

    const staleEntries = await staleJ.getPendingEntries();
    await staleJ.markAcked({opIds: staleEntries.map(e => e.opId)});
    await staleJ.compact();
    staleJ.destroy();
    staleStore.destroy();
    staleConn.destroy();

    const staleConn2 = Neo.create(IndexedDB, {
        dbName      : staleDb,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const staleJ2   = Neo.create(OfflineJournal, {connection: staleConn2});
    const staleSnap = await staleJ2.loadHistorySnapshot();
    const staleMeta = await staleJ2.loadRecoveryMeta();
    staleJ2.destroy();
    staleConn2.destroy();

    // C) Throwing entryPersisted listener + failed middle journal write
    const errDb = `${dbName}-errors`;
    extraDbs.push(errDb);
    const errConn = Neo.create(FailingMetaIndexedDB, {
        dbName      : errDb,
        objectStores: multiStoreSchema,
        storeName   : 'records',
        version     : 1
    });
    const errStore = Neo.create(Store, {
        data   : [{id: 1, name: 'Blake', score: 10}],
        history: {module: StoreHistory},
        model  : createModel()
    });
    const errJ          = Neo.create(OfflineJournal, {connection: errConn, history: errStore.history, store: errStore});
    const journalErrs   = [];
    let   throwListener = true;

    errJ.on('journalError', e => journalErrs.push(e.operation));
    errJ.on('entryPersisted', () => {
        if (throwListener) {
            throwListener = false;
            throw new Error('listener boom')
        }
    });

    errStore.get(1).name = 'After-Throwing-Listener';
    await errJ.flush();

    const listenerSnap          = await errJ.loadHistorySnapshot();
    const listenerJournalErrors = [...journalErrs];

    // Fail the second write after enabling failJournalOnCall (101 ok, 102 fails, 103 ok)
    errConn.failJournalOnCall = 2;
    errStore.get(1).score = 101;
    errStore.get(1).score = 102;
    errStore.get(1).score = 103;

    let middleFlushCode = null;
    try {
        await errJ.flush()
    } catch (err) {
        middleFlushCode = err.code || err.message
    }

    const scoresAfterFail = (await errJ.getPendingEntries()).slice(1).map(e => e.records[0].after.score);

    errStore.get(1).score = 104;
    await errJ.flush();
    const scoresAfterRecovery = (await errJ.getPendingEntries()).slice(1).map(e => e.records[0].after.score);

    errJ.destroy();
    errStore.destroy();
    errConn.destroy();

    view.receipt = {
        compactFailed,
        extraDbs,
        listenerJournalErrors,
        listenerSnapCursor: listenerSnap?.cursor ?? null,
        middleFlushCode,
        nextFloorSeq,
        orderResults,
        scoresAfterFail,
        scoresAfterRecovery,
        staleFlushCode,
        staleMeta,
        staleSnap
    }
}
