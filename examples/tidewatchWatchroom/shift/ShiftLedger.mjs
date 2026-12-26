import Base                               from '../../../src/core/Base.mjs';
import WorkStore                          from './WorkStore.mjs';
import Scenario, {crews}                  from './Scenario.mjs';
import Shift                              from './Shift.mjs';
import Casebook                           from './Casebook.mjs';
import CasebookStorage, {StorageConflict} from './CasebookStorage.mjs';

/**
 * @summary One command boundary in the App Worker. Each window observes a view of the same ledger.
 * @class Neo.examples.tidewatchWatchroom.shift.ShiftLedger
 */
class ShiftLedger extends Base {
    static config = {
        /**
         * @member {String} className
         */
        className : 'Neo.examples.tidewatchWatchroom.shift.ShiftLedger',
        /**
         * @member {Boolean} ready
         * @reactive
         */
        ready_    : false,
        /**
         * @member {String|null} recoveryNotice Notice for a stored watch that cannot be replayed.
         * @reactive
         */
        recoveryNotice_: null,
        /**
         * @member {Boolean} singleton Share this instance within its owning worker.
         */
        singleton : true,
        /**
         * @member {*} snapshot Latest committed ledger, used by subscribed views.
         * @reactive
         */
        snapshot_ : null,
        /**
         * @member {String} storage
         * @reactive
         */
        storage_  : 'pending'
    };

    /**
     * @summary Start with revision zero and one save queue for all panes.
     * @param {*} config Initial component config.
     */
    construct(config) {
        let me = this;

        super.construct(config);
        me.set({
            orders   : Neo.create(WorkStore),
            saveQueue: Promise.resolve(),
            book     : Casebook.openCasebook(),
            stamp    : null,
            snapshot : {...Shift.newShift(),watch:1}
        });
    }

    /**
     * @summary Project committed work into the store without adding a journal entry.
     * @param {*} state Current committed watch.
     */
    afterSetSnapshot(state) {
        let me = this;
        if (!state || !me.orders) return;
        me.orders.data = Shift.workQueue(state).map(row=>({
            id     : row.id,
            title  : row.title,
            station: row.station,
            status : Shift.statusLabel(row),
            crew   : crews.find(c=>c.id===row.booking?.crew)?.name ?? '—',
            access : Scenario.fmtTime(row.start)+'–'+Scenario.fmtTime(row.end),
            visit  : row.booking ? Scenario.fmtTime(row.booking.start)+'–'+Scenario.fmtTime(row.booking.end)+(row.booking.pinned?' • pinned':'') : '—'
        }));
    }

    /**
     * @summary Reject commands from another watch before advancing the journal or scheduling a save.
     * @param {Object} command Proposed ledger command.
     */
    async commit(command) {
        let me = this;
        if (!me.ready) return {ok:false,detail:'Restoring the shift. Try again once the board is ready.',code:'restoring'};
        if (command.expectedWatch!==me.snapshot.watch || command.expectedScenario!==me.snapshot.scenario) {
            return {ok:false,detail:'A new watch opened. Review the current watch before trying again.',code:'stale-watch'};
        }
        let {expectedWatch, expectedScenario, ...action} = command;
        let result                                       = Shift.applyCommand(me.snapshot,action);
        if (!result.ok) return result;
        let book = Casebook.recordJournal(me.book,result.state.journal);
        me.book=book;
        me.snapshot=result.state;
        if (me.database) {
            let ticket = (me.saveTicket??0)+1;
            me.saveTicket=ticket;
            me.storage='saving';
            me.saveQueue=me.saveQueue.then(async()=>{
                try {
                    if (!me.database) return;
                    await me.persist(book);
                    if (ticket===me.saveTicket) me.storage='local';
                } catch(error) {
                    me.database?.close();
                    me.database=null;
                    me.storage=error instanceof StorageConflict?'conflict':'session';
                }
            });
        }
        return result;
    }

    /**
     * @summary Replay the active journal before presenting its watch to the panes.
     * @param {Object} book Casebook containing the active journal and sealed watches.
     */
    installBook(book) {
        let me = this;

        me.set({
            book,
            snapshot: {...Shift.replay({commands: book.active.journal,limit: undefined,id: book.active.scenario}),watch:book.active.number}
        });
    }

    /**
     * @summary Advance the compare-and-set stamp only after IndexedDB confirms the write.
     * @param {Object} book Casebook containing the active journal and sealed watches.
     */
    async persist(book) {
        let me = this;

        let stamp = globalThis.crypto.randomUUID();
        await CasebookStorage.writeStoredBook({database: me.database,envelope: {stamp,book},priorStamp: me.stamp});
        me.stamp=stamp;
    }

    /**
     * @summary Restore the last saved watch without overwriting it during load.
     */
    async restore() {
        let me = this;
        if (me.restoring) return me.restoring;
        me.restoring=(async()=>{
            try {
                me.database=await CasebookStorage.openStorage();
                let stored = await CasebookStorage.readStoredBook(me.database);
                if (stored) {
                    if (typeof stored.stamp!=='string') throw new Error('Unreadable casebook stamp.');
                    // Keep the observed stamp even if replay fails. A later explicit save
                    // can replace this record, but never a newer write from another worker.
                    me.stamp = stored.stamp;

                    let book;

                    try {
                        book = Casebook.readCasebook(stored.book);
                    } catch {
                        book = Casebook.openCasebook();
                        me.recoveryNotice = 'The saved watch could not be replayed. A fresh watch is open. Your next save will replace the old record.';
                    }

                    me.installBook(book);
                }
                me.storage='local';
            } catch {
                me.database?.close();
                me.database=null;
                me.storage='session';
            }
            me.ready=true;
        })();
        return me.restoring;
    }

    /**
     * @summary When storage is available, publish the exercise switch only after saving it.
     * @param {String} id Stable item identifier.
     */
    async selectExercise(id) {
        let me = this;
        if (!me.ready || me.opening || me.storage==='saving') return {ok:false,detail:'Wait until the casebook is ready.'};
        if (me.snapshot.scenario===id) return {ok:true,detail:''};
        let result = Casebook.chooseExercise({book: me.book,liveState: me.snapshot,id});
        if (!result.ok) return result;
        if (!me.database) {
            me.installBook(result.book);
            return {ok:true,detail:'Exercise switched for this session only.'};
        }
        me.opening=true;
        me.storage='saving';
        try {
            await me.persist(result.book);
            me.installBook(result.book);
            me.storage='local';
            return {ok:true,detail:'Exercise ready.'};
        } catch {
            me.database?.close();
            me.database=null;
            me.storage='session';
            return {ok:false,detail:'The exercise could not be saved.'};
        } finally {me.opening=false}
    }

    /**
     * @summary Keep the sealed watch active unless the next watch saves successfully.
     * @param {Object} options Expected watch, scenario and revision, plus the next exercise identifier.
     */
    async startNext({watch, revision, id, expectedScenario}) {
        let me = this;
        if (me.opening || me.storage!=='local') return {ok:false,detail:'Wait until the current watch is saved locally.'};
        if (watch!==me.snapshot.watch || revision!==me.snapshot.revision || expectedScenario!==me.snapshot.scenario) {
            return {ok:false,detail:'A different watch is now live. Review it before trying again.'};
        }
        let result = Casebook.nextWatch({book: me.book,liveState: me.snapshot,id});
        if (!result.ok) return result;
        me.opening=true;
        me.storage='saving';
        try {
            await me.persist(result.book);
            me.installBook(result.book);
            me.storage='local';
            return {ok:true,detail:'Sealed watch '+watch+' archived. Watch '+me.snapshot.watch+' is live.'};
        } catch {
            me.database?.close();
            me.database=null;
            me.storage='session';
            return {ok:false,detail:'The new watch was not saved. The sealed watch is still active.'};
        } finally {
            me.opening=false;
        }
    }
}
export default Neo.setupClass(ShiftLedger);
