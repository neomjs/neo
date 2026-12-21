import Base                                                         from '../../../src/core/Base.mjs';
import {crews}                                                      from '../shift/Scenario.mjs';
import ShiftLedger                                                  from '../shift/ShiftLedger.mjs';
import {openStorage,readStoredBook,StorageConflict,writeStoredBook} from '../shift/CasebookStorage.mjs';
import {applyOffice,newOffice,replayOffice}                         from './Office.mjs';

const key = 'office-v1';

/**
 * @summary Applies explicit office decisions to the shared watch ledger.
 * @class Neo.examples.tidewatchWatchroom.office.OfficeLedger
 */
class OfficeLedger extends Base {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.office.OfficeLedger',
        /**
         * @member {Boolean} singleton Share this instance within its owning worker.
         */
        singleton:true,
        /**
         * @member {*} snapshot Latest committed ledger, used by subscribed views.
         * @reactive
         */
        snapshot_:null,
        /**
         * @member {String} storage Configures storage for office ledger.
         * @reactive
         */
        storage_:'pending'
    };

    /**
     * @summary Construct for this office ledger.
     * @param {*} config The config used by this operation.
     */
    construct(config) {
        let me = this;

        super.construct(config);
        me.set({
            snapshot : newOffice(),
            saveQueue: Promise.resolve(),
            stamp    : null
        });
    }

    /**
     * @summary Commit for this office ledger.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.command The command used by this operation.
     * @param {*} options.watch The watch used by this operation.
     * @param {*} options.shiftRevision The shift revision used by this operation.
     * @param {*} options.exercise The exercise used by this operation.
     */
    commit({command, watch, shiftRevision, exercise}) {
        let me = this;

        let shift = ShiftLedger.snapshot;
        if(!ShiftLedger.ready||me.storage==='pending') return {ok:false,detail:'Preparing the shared office ledger.'};
        if(shift.watch!==watch||shift.revision!==shiftRevision||shift.scenario!==exercise) return {ok:false,detail:'The live watch changed. Check its current decisions before retrying.'};
        let activeAssignments = Object.fromEntries(Object.values(shift.tasks).filter(row=>row.status==='field').map(row=>
            [row.id,crews.find(crew=>crew.id===row.booking.crew)?.name]));
        let result = applyOffice({state: me.snapshot,command,scope: {watch,minute:shift.minute,sealed:Boolean(shift.handoff&&ShiftLedger.storage==='local'),exercise,activeAssignments}});
        if (!result.ok) return result;
        me.snapshot=result.state;
        if (me.database) {
            let ticket = (me.ticket??0)+1;
            me.ticket=ticket;
            me.storage='saving';
            me.saveQueue=me.saveQueue.then(async()=>{
                try {
                    if(!me.database) return;
                    let stamp = globalThis.crypto.randomUUID();
                    await writeStoredBook({database: me.database,envelope: {stamp,book:result.state.journal},priorStamp: me.stamp,storageKey: key});
                    me.stamp=stamp;
                    if(ticket===me.ticket) me.storage='local';
                } catch(error) {
                    me.storageIssue=error?.message??String(error);
                    me.database?.close();
                    me.database=null;
                    me.storage=error instanceof StorageConflict?'conflict':'session';
                }
            });
        }
        return result;
    }

    /**
     * @summary Restore for this office ledger.
     */
    async restore() {
        let me = this;

        if(me.restoring) return me.restoring;
        me.restoring=(async()=>{
            try {
                me.database=await openStorage();
                let saved = await readStoredBook(me.database,key);
                if (saved) {
                    if (typeof saved.stamp!=='string') throw new Error('Invalid office stamp.');
                    me.snapshot=replayOffice(saved.book);
                    me.stamp=saved.stamp;
                }
                me.storage='local';
            } catch(error) {
                me.storageIssue=error?.message??String(error);
                me.database?.close();
                me.database=null;
                me.storage='session';
            }
        })();
        return me.restoring;
    }
}
export default Neo.setupClass(OfficeLedger);
