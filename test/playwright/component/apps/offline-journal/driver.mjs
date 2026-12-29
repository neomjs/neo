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

    // Perform one more redo on reopened history -> must continue at seq: 4
    store2.history.redo();
    await journal2.flush();
    const afterRedoEntries = await journal2.getPendingEntries();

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
}
