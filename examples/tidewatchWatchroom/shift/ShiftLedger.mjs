import Base                                                                                   from '../../../src/core/Base.mjs';
import WorkStore                                                                              from './WorkStore.mjs';
import {crews, definition, fmtTime}                                                           from './Scenario.mjs';
import {applyCommand, newShift, replay, workQueue}                                            from './Shift.mjs';
import {archiveSummary, chooseExercise, nextWatch, openCasebook, readCasebook, recordJournal} from './Casebook.mjs';
import {openStorage,readStoredBook,StorageConflict,writeStoredBook}                           from './CasebookStorage.mjs';

const key = 'tidewatch.king-tide-1';

const labels = {
    unplanned: 'Needs booking',
    planned  : 'Booked',
    field    : 'In field',
    complete : 'Returned',
    carried  : 'Carried'
};

/**
 * @summary One command boundary in the App Worker. Each window observes a view of the same ledger.
 * @class Neo.examples.tidewatchWatchroom.shift.ShiftLedger
 */
class ShiftLedger extends Base {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className : 'Neo.examples.tidewatchWatchroom.shift.ShiftLedger',
        /**
         * @member {Boolean} ready Configures ready for shift ledger.
         * @reactive
         */
        ready_    : false,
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
         * @member {String} storage Configures storage for shift ledger.
         * @reactive
         */
        storage_  : 'pending'
    };

    /**
     * @summary Construct for this shift ledger.
     * @param {*} config The config used by this operation.
     */
    construct(config) {
        let me = this;

        super.construct(config);
        me.set({
            orders   : Neo.create(WorkStore),
            saveQueue: Promise.resolve(),
            book     : openCasebook(),
            stamp    : null,
            archives : [],
            snapshot : {...newShift(),watch:1}
        });
    }

    /**
     * @summary After set snapshot for this shift ledger.
     * @param {*} state The state used by this operation.
     */
    afterSetSnapshot(state) {
        let me = this;
        if (!state || !me.orders) return;
        me.orders.data = workQueue(state).map(row=>({
            id     : row.id,
            title  : row.title,
            station: row.station,
            status : row.needsReplan ? 'Replan' : labels[row.status],
            crew   : crews.find(c=>c.id===row.booking?.crew)?.name ?? '—',
            access : fmtTime(row.start)+'–'+fmtTime(row.end),
            visit  : row.booking ? fmtTime(row.booking.start)+'–'+fmtTime(row.booking.end)+(row.booking.pinned?' • pinned':'') : '—'
        }));
    }

    /**
     * @summary Archive entry for this shift ledger.
     * @param {*} number The number used by this operation.
     */
    archiveEntry(number) {
        return this.book.sealed.find(entry=>entry.number===number)??null;
    }

    /**
     * @summary Commit for this shift ledger.
     * @param {*} command The command used by this operation.
     */
    async commit(command) {
        let me = this;
        if (!me.ready) return {ok:false,detail:'Restoring the shift. Try again once the board is ready.',code:'restoring'};
        if (command.expectedWatch!==me.snapshot.watch || command.expectedScenario!==me.snapshot.scenario) {
            return {ok:false,detail:'A new watch opened. Review the current watch before trying again.',code:'stale-watch'};
        }
        let {expectedWatch,expectedScenario,...action} = command;
        let mission                                    = action.type==='sample'?definition(me.snapshot.scenario).mission.find(row=>row.id===action.id):null;
        if (mission?.instrument) {
            let crew = crews.find(person=>person.id===me.snapshot.tasks[mission.id].booking?.crew)?.name;
            if (!crew) return {ok:false,detail:'Dispatch a crew before recording instrument custody.'};
            try {
                let [{default:office},{custodyProof}] = await Promise.all([
                    import('../office/OfficeLedger.mjs'),import('../office/Office.mjs')
                ]);
                await office.restore();
                await office.saveQueue;
                if (me.snapshot.watch!==expectedWatch||me.snapshot.scenario!==expectedScenario||me.snapshot.revision!==action.expectedRevision) {
                    return {ok:false,detail:'The field visit changed. Review the current watch and try again.'};
                }
                let result = custodyProof({state: office.snapshot, id: mission.instrument, crew});
                if (!result.ok) return result;
                if(office.storage!=='local') return {ok:false,detail:'Instrument custody must be saved locally before logging the sample.'};
                action.proof=result.proof;
            } catch {
                return {ok:false,detail:'The office custody register could not be opened. No observation was added.'};
            }
        }
        let result = applyCommand(me.snapshot,action);
        if (!result.ok) return result;
        let book = recordJournal(me.book,result.state.journal);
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
     * @summary Install book for this shift ledger.
     * @param {*} book The book used by this operation.
     */
    installBook(book) {
        let me = this;

        me.set({
            book,
            archives: book.sealed.map(archiveSummary),
            snapshot: {...replay({commands: book.active.journal,limit: undefined,id: book.active.scenario}),watch:book.active.number}
        });
    }

    /**
     * @summary Persist for this shift ledger.
     * @param {*} book The book used by this operation.
     */
    async persist(book) {
        let me = this;

        let stamp = globalThis.crypto.randomUUID();
        await writeStoredBook({database: me.database,envelope: {stamp,book},priorStamp: me.stamp});
        me.stamp=stamp;
    }

    /**
     * @summary Restore for this shift ledger.
     * @param {*} windowId The window id used by this operation.
     */
    async restore(windowId) {
        let me = this;
        if (me.restoring) return me.restoring;
        me.restoring=(async()=>{
            try {
                me.database=await openStorage();
                let stored = await readStoredBook(me.database);
                if (stored) {
                    if (typeof stored.stamp!=='string') throw new Error('Unreadable casebook stamp.');
                    me.installBook(readCasebook(stored.book));
                    me.stamp=stored.stamp;
                } else {
                    let {value} = await Neo.main.addon.LocalStorage.readLocalStorageItem({key,windowId});
                    if (value) {
                        me.installBook(readCasebook(recordJournal(openCasebook(),JSON.parse(value))));
                        await me.persist(me.book);
                    }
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
     * @summary Select exercise for this shift ledger.
     * @param {*} id The id used by this operation.
     */
    async selectExercise(id) {
        let me = this;
        if (!me.ready || me.opening || me.storage==='saving') return {ok:false,detail:'Wait until the casebook is ready.'};
        if (me.snapshot.scenario===id) return {ok:true,detail:''};
        let result = chooseExercise({book: me.book,liveState: me.snapshot,id});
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
     * @summary Start next for this shift ledger.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.watch The watch used by this operation.
     * @param {*} options.revision The revision used by this operation.
     * @param {*} options.id The id used by this operation.
     * @param {*} options.expectedScenario The expected scenario used by this operation.
     */
    async startNext({watch, revision, id, expectedScenario}) {
        let me = this;
        if (me.opening || me.storage!=='local') return {ok:false,detail:'Wait until the current watch is saved locally.'};
        if (watch!==me.snapshot.watch || revision!==me.snapshot.revision || expectedScenario!==me.snapshot.scenario) {
            return {ok:false,detail:'A different watch is now live. Review it before trying again.'};
        }
        let result = nextWatch({book: me.book,liveState: me.snapshot,id});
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
