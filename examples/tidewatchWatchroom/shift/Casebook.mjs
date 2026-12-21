import WatchroomBase         from '../../../src/core/Base.mjs';
import {replay}              from './Shift.mjs';
import {definition,scenario} from './Scenario.mjs';

/** @summary Owns the operations for Casebook. */
class Casebook extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.shift.Casebook'
    };

    /**
     * @summary open Casebook for this Watchroom module.
     */
    static openCasebook() {return ({version:1,active:{number:1,journal:[]},sealed:[]})}

    /**
     * @summary read Casebook for this Watchroom module.
     * @param {*} value The value used by this operation.
     */
    static readCasebook(value) {
        if (!value || value.version!==1 || !Array.isArray(value.sealed) || value.sealed.length>maxSealedWatches) {
            throw new Error('Unrecognized Tidewatch casebook.');
        }
        let populate = (entry,number,sealed)=>{
            if (!entry || entry.number!==number || !Array.isArray(entry.journal)) throw new Error('Invalid watch sequence.');
            let id    = definition(entry.scenario).id;
            let state = replay({commands: entry.journal,limit: undefined,id});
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
     * @summary record Journal for this Watchroom module.
     * @param {*} book The book used by this operation.
     * @param {*} journal The journal used by this operation.
     */
    static recordJournal(book, journal) {
        return {...book,active:{...book.active,journal}};
    }

    /**
     * @summary next Watch for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.book The book used by this operation.
     * @param {*} options.liveState The live state used by this operation.
     * @param {*} options.id The id used by this operation.
     */
    static nextWatch({book, liveState, id=liveState.scenario}) {
        definition(id);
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
     * @summary archive Summary for this Watchroom module.
     * @param {*} entry The entry used by this operation.
     */
    static archiveSummary(entry) {
        let {revision,handoff,alert,scenario:id} = replay({commands: entry.journal,limit: undefined,id: entry.scenario});
        return {number:entry.number,revision,minute:handoff.minute,note:handoff.note,alert:alert.status,scenario:id};
    }

    /**
     * @summary choose Exercise for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.book The book used by this operation.
     * @param {*} options.liveState The live state used by this operation.
     * @param {*} options.id The id used by this operation.
     */
    static chooseExercise({book, liveState, id}) {
        definition(id);
        if (liveState.revision!==0) return {ok:false,detail:'Seal the active watch before changing exercises.'};
        let active = {number:book.active.number,journal:[],...(id===scenario?{}:{scenario:id})};
        return {ok:true,book:{...book,active}};
    }
}
Neo.setupClass(Casebook);

export const {openCasebook, readCasebook, recordJournal, nextWatch, archiveSummary, chooseExercise} = Casebook;

export const maxSealedWatches=12;

/** Decode a local casebook without replacing a working watch on malformed data. */

/**
 * Sealing and starting another watch are distinct. Never silently discard a journal.
 * @param {Object} book
 * @param {Object} liveState Already-decoded active snapshot
 */
