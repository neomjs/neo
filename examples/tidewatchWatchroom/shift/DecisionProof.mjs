import WatchroomBase       from '../../../src/core/Base.mjs';
import {breakwater}        from './Scenario.mjs';
import {maxJournal,replay} from './Shift.mjs';
import {tidePlans}         from './TideModel.mjs';

/** @summary Owns the operations for DecisionProof. */
class DecisionProof extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.shift.DecisionProof'
    };

    /**
     * @summary stable for this Watchroom module.
     * @param {*} value The value used by this operation.
     */
    static stable(value) {return (value!==null&&typeof value==='object'
    ?Array.isArray(value)?'['+value.map(DecisionProof.stable).join(',')+']':'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+DecisionProof.stable(value[k])).join(',')+'}'
    :JSON.stringify(value))}

    /**
     * @summary hex for this Watchroom module.
     * @param {*} bytes The bytes used by this operation.
     */
    static hex(bytes) {return (Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join(''))}

    /**
     * @summary check Command for this Watchroom module.
     * @param {*} command The command used by this operation.
     */
    static checkCommand(command) {
        let type = command?.type, keys=Object.hasOwn(fields,type)?fields[type]:null;
        if(!keys||Array.isArray(command)||Object.keys(command).length!==keys.length+1)throw new Error('Unsupported or malformed decision command.');
        for(let key of keys){
            let value = command[key];
            if(!Object.hasOwn(command,key)||typeof value!==types[key]||typeof value==='number'&&!Number.isFinite(value)||
                typeof value==='string'&&value.length>(key==='reason'?600:40))throw new Error('A decision field is malformed.');
        }
    }

    /**
     * @summary make Proof for this Watchroom module.
     * @param {*} snapshot The snapshot used by this operation.
     */
    static async makeProof(snapshot) {
        if(snapshot.scenario!==breakwater)throw new Error('Only Breakwater decisions can be exported here.');
        let revision = snapshot.journal.findLastIndex(command=>command.type==='adopt-tide-plan')+1;
        if(!revision)throw new Error('Release a tide plan before exporting proof.');
        // Earlier events are needed to reconstruct the precise baseline; later work is deliberately excluded.
        let commands = snapshot.journal.slice(0,revision).map(action=>Object.fromEntries([
            ['type',action.type],...fields[action.type].map(key=>[key,key==='carryAlert'?Boolean(action[key]):action[key]])
        ]));
        let payload = {schema,simulation:true,watch:snapshot.watch,revision,commands};
        let sha256  = await DecisionProof.checksum(payload);
        return JSON.stringify({...payload,sha256},null,2);
    }

    /**
     * @summary checksum for this Watchroom module.
     * @param {*} payload The payload used by this operation.
     */
    static checksum(payload) {
        return crypto.subtle.digest('SHA-256',new TextEncoder().encode(DecisionProof.stable(payload))).then(DecisionProof.hex);
    }

    /**
     * @summary read Proof for this Watchroom module.
     * @param {*} content The content used by this operation.
     */
    static async readProof(content) {
        if(typeof content!=='string'||new TextEncoder().encode(content).length>proofLimit)
            throw new Error('The review file exceeds 200 KB.');
        let parsed;
        try{parsed=JSON.parse(content)}catch{throw new Error('This is not a JSON decision packet.')}
        if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).length!==6)
            throw new Error('This is not a supported Breakwater decision packet.');
        let {schema:format,simulation,watch,revision,commands,sha256} = parsed;
        if(format!==schema||simulation!==true||!Number.isInteger(watch)||watch<1||watch>13||
            !Number.isInteger(revision)||revision<1||revision>maxJournal||!Array.isArray(commands)||commands.length!==revision||
            !/^[a-f0-9]{64}$/.test(sha256)||commands.at(-1)?.type!=='adopt-tide-plan')
            throw new Error('This packet has an unsupported version or invalid watch metadata.');
        commands.forEach(DecisionProof.checkCommand);
        if(await DecisionProof.checksum({schema:format,simulation,watch,revision,commands})!==sha256)
            throw new Error('Checksum mismatch. Request a fresh export from the dispatcher.');
        let before, after;
        try{
            before=replay({commands,limit: revision-1,id: breakwater});
            after=replay({commands,limit: revision,id: breakwater});
        }catch{throw new Error('The recorded decisions could not replay under this version of the model.')}
        let decision = commands.at(-1), comparison=tidePlans(before,decision.crest);
        return {watch,revision,sha256,decision,comparison,before,after,proofEvents:after.events.slice(before.events.length)};
    }
}
Neo.setupClass(DecisionProof);

export const {makeProof, readProof} = DecisionProof;

export const proofLimit=200_000;
const schema = 'tidewatch.breakwater-decision/1';
const fields = {
    advance:['to'],book:['id','crew','start'],pin:['id'],unpin:['id'],dispatch:['id'],sample:['id','value'],
    return:['id'],'return-without-sample':['id','reason'],'clear-alert':[],'carry-task':['id','reason'],
    seal:['reason','carryAlert'],'adopt-tide-plan':['baseRevision','crest','priority','reason']
};
const types = {to:'number',id:'string',crew:'string',start:'number',value:'number',reason:'string',carryAlert:'boolean',
    baseRevision:'number',crest:'number',priority:'string'};

/** Seal a local reproduction bundle. This is a digest for consistency, not a signature or evidence of authorship. */
