import WatchroomBase                     from '../../../src/core/Base.mjs';
import {stormglass}                      from './Scenario.mjs';
import {applyCommand,newShift,workQueue} from './Shift.mjs';

/** @summary Owns the operations for StormReceipt. */
class StormReceipt extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.shift.StormReceipt'
    };

    /**
     * @summary keys Of for this Watchroom module.
     * @param {*} obj The obj used by this operation.
     */
    static keysOf(obj) {return (obj&&typeof obj==='object'&&!Array.isArray(obj)?Object.keys(obj).sort():[])}

    /**
     * @summary exactly for this Watchroom module.
     * @param {*} obj The obj used by this operation.
     * @param {*} keys The keys used by this operation.
     */
    static exactly(obj, keys) {return (JSON.stringify(StormReceipt.keysOf(obj))===JSON.stringify([...keys].sort()))}

    /**
     * @summary finite for this Watchroom module.
     * @param {*} value The value used by this operation.
     */
    static finite(value) {return (typeof value==='number'&&Number.isFinite(value))}

    /**
     * @summary bounded for this Watchroom module.
     * @param {*} value The value used by this operation.
     * @param {*} length The length used by this operation.
     */
    static bounded(value, length=48) {return (typeof value==='string'&&value.length<=length)}

    /**
     * @summary canonical for this Watchroom module.
     * @param {*} command The command used by this operation.
     */
    static canonical(command) {
        let type = command?.type, keys=Object.hasOwn(fields,type)?fields[type]:null;
        if(!keys)throw new Error('Unsupported Stormglass command.');
        let expected = keys.filter(key=>!['edit','carryAlert'].includes(key)||Object.hasOwn(command,key));
        if(!StormReceipt.exactly(command,['type',...expected]))throw new Error('Unexpected field in a Stormglass command.');
        let checked = {type};
        for(let key of expected){
            let value = command[key];
            if(['to','start','value','baseRevision'].includes(key)){
                if(!StormReceipt.finite(value))throw new Error('Invalid numeric command data.');
            }else if(key==='carryAlert'){
                if(typeof value!=='boolean')throw new Error('Invalid seal data.');
            }else if(key==='weather'){
                if(!StormReceipt.exactly(value,['lead','rough','path'])||!StormReceipt.finite(value.lead)||!StormReceipt.finite(value.rough)||!StormReceipt.bounded(value.path))
                    throw new Error('Invalid weather data.');
                checked[key]={lead:value.lead,rough:value.rough,path:value.path};continue;
            }else if(key==='edit'){
                if(!StormReceipt.exactly(value,['id','start'])||!StormReceipt.bounded(value.id)||!StormReceipt.finite(value.start))throw new Error('Invalid slot edit.');
                checked[key]={id:value.id,start:value.start};continue;
            }else if(!StormReceipt.bounded(value,key==='reason'?600:48)){
                throw new Error('Invalid text command data.');
            }
            checked[key]=value;
        }
        return checked;
    }

    /**
     * @summary digest for this Watchroom module.
     * @param {*} payload The payload used by this operation.
     */
    static async digest(payload) {
        let bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)));
        return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
    }

    /**
     * @summary rows for this Watchroom module.
     * @param {*} state The state used by this operation.
     */
    static rows(state) {
        return workQueue(state).map(({id,station,booking,status,problem,needsReplan})=>({id,station,booking,status,problem,needsReplan}));
    }

    /**
     * @summary make Storm Receipt for this Watchroom module.
     * @param {*} snapshot The snapshot used by this operation.
     */
    static async makeStormReceipt(snapshot) {
        if(snapshot.scenario!==stormglass||!snapshot.journal.some(c=>c.type==='observe-storm'))
            throw new Error('Record a Stormglass observation first.');
        let commands = snapshot.journal.map(command=>{
            let type = command?.type, keys=Object.hasOwn(fields,type)?fields[type]:null;
            if(!keys)throw new Error('Unsupported Stormglass command.');
            return StormReceipt.canonical({type,...Object.fromEntries(keys.filter(key=>Object.hasOwn(command,key)).map(key=>[key,command[key]]))});
        });
        if(commands.length>maxCommands)throw new Error('This review format supports up to 72 watch commands.');
        let payload = {schema:receiptSchema,simulation:true,watch:snapshot.watch,commands};
        return JSON.stringify({...payload,sha256:await StormReceipt.digest(payload)},null,2);
    }

    /**
     * @summary read Storm Receipt for this Watchroom module.
     * @param {*} content The content used by this operation.
     */
    static async readStormReceipt(content) {
        if(typeof content!=='string'||new TextEncoder().encode(content).length>receiptLimit)
            throw new Error('The review file exceeds 80 KB.');
        let parsed;
        try{parsed=JSON.parse(content)}catch{throw new Error('This is not a JSON watch receipt.')}
        if(!StormReceipt.exactly(parsed,['schema','simulation','watch','commands','sha256'])||parsed.schema!==receiptSchema||parsed.simulation!==true||
            !Number.isInteger(parsed.watch)||parsed.watch<1||parsed.watch>13||!Array.isArray(parsed.commands)||
            !parsed.commands.length||parsed.commands.length>maxCommands||!/^[a-f0-9]{64}$/.test(parsed.sha256))
            throw new Error('Unsupported watch receipt or metadata.');
        let commands = parsed.commands.map(StormReceipt.canonical);
        let payload  = {schema:receiptSchema,simulation:true,watch:parsed.watch,commands};
        if(await StormReceipt.digest(payload)!==parsed.sha256)throw new Error('Checksum mismatch. Request a fresh review receipt.');
        let state = newShift(stormglass), observation=null, repair=null, movements=[];
        for(let command of commands){
            let result = applyCommand(state,command);
            if(!result.ok)throw new Error('Recorded decision '+(state.revision+1)+' did not replay.');
            let next = result.state;
            if(command.type==='observe-storm'){
                observation={revision:next.revision,path:command.path,before:StormReceipt.rows(state),after:StormReceipt.rows(next)};
                repair=null;
            }else if(observation&&!repair&&command.type==='publish-storm'){
                repair={revision:next.revision,goal:command.goal,reason:command.reason,rows:StormReceipt.rows(next)};
            }
            if(command.type==='rebook-manual')movements.push({revision:next.revision,id:command.id,start:command.start,crew:command.crew,reason:command.reason});
            state=next;
        }
        if(!observation)throw new Error('No recorded observation exists in this receipt.');
        return {watch:parsed.watch,sha256:parsed.sha256,revision:state.revision,observation,repair,movements,
            final:StormReceipt.rows(state),events:state.events};
    }
}
Neo.setupClass(StormReceipt);

export const {makeStormReceipt, readStormReceipt} = StormReceipt;

export const receiptSchema='tidewatch.stormglass-watch/1';
export const receiptLimit=80_000;
const maxCommands = 72;
const fields      = {
    advance:['to'],book:['id','crew','start'],'rebook-manual':['id','crew','start','reason'],pin:['id'],unpin:['id'],
    dispatch:['id'],sample:['id','value'],return:['id'],'return-without-sample':['id','reason'],
    'clear-alert':[],'carry-task':['id','reason'],seal:['reason','carryAlert'],
    'publish-storm':['baseRevision','goal','weather','reason','edit'],
    'observe-storm':['baseRevision','path']
};
