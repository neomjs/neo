import WatchroomBase        from '../../../src/core/Base.mjs';
import Shift                from './Shift.mjs';
import Scenario, {scenario} from './Scenario.mjs';

/** @summary Owns the operations for Casebook. */
class Casebook extends WatchroomBase {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.tidewatchWatchroom.shift.Casebook'
    };

    /**
     * @returns {Object} An empty active watch; no prior journal is overwritten.
     */
    static openCasebook() {return ({version:1,active:{number:1,journal:[]},sealed:[]})}

    /**
     * @summary Validates and replays saved journals before exposing them as the active watch.
     * @param {*} value
     */
    static readCasebook(value) {
        if (!value || value.version!==1 || !Array.isArray(value.sealed) || value.sealed.length>maxSealedWatches) {
            throw new Error('Unrecognized Tidewatch casebook.');
        }
        let populate = (entry,number,sealed)=>{
            if (!entry || entry.number!==number || !Array.isArray(entry.journal)) throw new Error('Invalid watch sequence.');
            let id    = Scenario.definition(entry.scenario).id;
            let state = Shift.replay({commands: entry.journal,limit: undefined,id});
            if (sealed && !state.handoff) throw new Error('An archived watch must have a sealed handoff.');
            return {number,journal:state.journal,...(id===scenario?{}:{scenario:id})};
        };
        return {
            version:1,
            active:populate(value.active,value.sealed.length+1,false),
            sealed:value.sealed.map((entry,i)=>populate(entry,i+1,true))
        };
    }

    /**
     * @param {Object} book Casebook containing the active journal and sealed watches.
     * @param {*} journal
     */
    static recordJournal(book, journal) {
        return {...book,active:{...book.active,journal}};
    }

    /**
     * @param {Object} options
     */
    static nextWatch({book, liveState, id=liveState.scenario}) {
        Scenario.definition(id);
        if (!liveState.handoff) {
            return {ok:false,detail:'Seal the active watch before opening another one.'};
        }
        if (book.sealed.length>=maxSealedWatches) {
            return {ok:false,detail:'This browser casebook is full. Start in a different browser profile to keep these watches intact.'};
        }
        let number = book.active.number;
        return {ok:true,book:{...book,active:{number:number+1,journal:[],...(id===scenario?{}:{scenario:id})},sealed:[...book.sealed,book.active]}};
    }

    /**
     * @param {Object} options
     */
    static chooseExercise({book, liveState, id}) {
        Scenario.definition(id);
        if (liveState.revision!==0) return {ok:false,detail:'Seal the active watch before changing exercises.'};
        let active = {number:book.active.number,journal:[],...(id===scenario?{}:{scenario:id})};
        return {ok:true,book:{...book,active}};
    }
}
export default Neo.setupClass(Casebook);

export const maxSealedWatches=12;
