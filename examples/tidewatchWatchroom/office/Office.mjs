import WatchroomBase       from '../../../src/core/Base.mjs';
import {item, parts, site} from './Directory.mjs';

/** @summary Owns the operations for Office. */
class Office extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.office.Office'
    };

    /**
     * @summary is Actor for this Watchroom module.
     * @param {*} value The value used by this operation.
     */
    static isActor(value) {return (actors.includes(value))}

    /**
     * @summary clean for this Watchroom module.
     * @param {*} value The value used by this operation.
     * @param {*} max The max used by this operation.
     */
    static clean(value, max=240) {return (typeof value==='string'?value.trim().slice(0,max):'')}

    /**
     * @summary stop for this Watchroom module.
     * @param {*} state The state used by this operation.
     * @param {*} detail The detail used by this operation.
     */
    static stop(state, detail) {return ({ok:false,state,detail})}

    /**
     * @summary subject for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.state The state used by this operation.
     * @param {*} options.key The key used by this operation.
     * @param {*} options.id The id used by this operation.
     */
    static subject({state, key, id}) {return (state[key].find(row=>row.id===id))}

    /**
     * @summary present for this Watchroom module.
     * @param {*} value The value used by this operation.
     * @param {*} min The min used by this operation.
     */
    static present(value, min=4) {return (Office.clean(value).length>=min)}

    /**
     * @summary terminal for this Watchroom module.
     * @param {*} row The row used by this operation.
     */
    static terminal(row) {return (row.status==='Closed')}

    /**
     * @summary new Office for this Watchroom module.
     */
    static newOffice() {
        return {
            version:1,revision:0,warehouse:Object.fromEntries(parts.map(part=>[part.id,part.qty])),
            maintenance:[
                {id:'M-001',asset:'GB-02',title:'Replace buoy access seal',priority:'Routine',owner:'Tern',status:'Open',openedAt:0},
                {id:'M-002',asset:'LL-08',title:'Intermittent marker light',priority:'Urgent',owner:'Heron',status:'Open',openedAt:0}
            ],
            loans:[],calibrations:[],inspections:[],clearances:{},checkins:[],review:[],debriefs:[],audit:[],
            acknowledged:[],packets:{},journal:[]
        };
    }

    /**
     * @summary asset State for this Watchroom module.
     * @param {*} state The state used by this operation.
     * @param {*} id The id used by this operation.
     */
    static assetState(state, id) {
        let asset = item(id);
        if (!asset) return null;
        let service     = state.maintenance.filter(row=>row.asset===id&&!Office.terminal(row));
        let loan        = state.loans.findLast(row=>row.asset===id&&row.status==='Out');
        let calibration = state.calibrations.findLast(row=>row.asset===id);
        let inspection  = state.inspections.findLast(row=>row.asset===id);
        let why         = service.some(row=>row.priority==='Urgent')?'Urgent service':inspection?.result==='Fail'?'Inspection failed':
            asset.needsCalibration&&calibration?.result!=='Pass'?'Calibration required':null;
        return {asset,service,loan,calibration,inspection,why,status:why?'Held':loan?'Checked out':'Ready'};
    }

    /**
     * @summary custody Proof for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.state The state used by this operation.
     * @param {*} options.id The id used by this operation.
     * @param {*} options.crew The crew used by this operation.
     */
    static custodyProof({state, id, crew}) {
        let current = Office.assetState(state,id);
        if(!current) return {ok:false,detail:'The designated instrument cannot be found.'};
        if(current.why) return {ok:false,detail:id+' is held: '+current.why+'.'};
        if(!current.loan||current.loan.crew!==crew) return {ok:false,detail:'Check out '+id+' to '+crew+' before logging this sample.'};
        if(current.calibration?.result!=='Pass') return {ok:false,detail:id+' needs a passing calibration first.'};
        return {ok:true,proof:{asset:id,crew,loan:current.loan.id,calibration:current.calibration.id,officeRevision:state.revision}};
    }

    /**
     * @summary apply Office for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.state The state used by this operation.
     * @param {*} options.command The command used by this operation.
     * @param {*} options.scope The scope used by this operation.
     */
    static applyOffice({state, command, scope={}}) {
        if (!command || typeof command.type!=='string') return Office.stop(state,'Unknown office action.');
        if (command.expectedRevision!==undefined&&command.expectedRevision!==state.revision) {
            return Office.stop(state,'The office register changed. Review it before retrying.');
        }
        let {type,id,value,detail,actor='Control'}=command;
        let cleanDetail = Office.clean(detail), number=typeof value==='string'&&value.trim()!==''?Number(value):value;
        let {watch=1,minute=455,exercise='king-tide-1'}=scope;
        if (state.revision>=2000) return Office.stop(state,'This local training register is full. Existing entries are preserved.');
        let next    = structuredClone(state), nextId=state.revision+1;
        let fail    = text=>Office.stop(state,text);
        let asset   = item(id);
        let summary = '';
        switch(type) {
            case 'acknowledge': {
                if (!/^[-A-Za-z0-9:.]{1,60}$/.test(id??'')||!Office.present(detail)) return fail('Give the exception a short acknowledgement note.');
                if (next.acknowledged.some(row=>row.id===id&&row.watch===watch)) return fail('Already acknowledged in this watch.');
                next.acknowledged.push({id,watch,note:cleanDetail});
                summary='Exception acknowledged: '+id;
                break;
            }
            case 'clearance': {
                if (!site(id)||!['Open','Hold'].includes(value)||!Office.present(detail)) return fail('Choose a station, decision and reason.');
                next.clearances[id]={status:value,note:cleanDetail,watch,minute};
                summary=site(id).name+' access note: '+value;
                break;
            }
            case 'packet': {
                if (!/^[-\w]{1,30}$/.test(id??'')||!['Kit checked','Route confirmed','Brief accepted'].includes(value)) return fail('Pick an available checklist item.');
                let key = watch+':'+exercise+':'+id, prior=next.packets[key]??[];
                next.packets[key]=prior.includes(value)?prior.filter(item=>item!==value):[...prior,value];
                summary=value+(prior.includes(value)?' unchecked':' recorded')+' for '+id;
                break;
            }
            case 'check-in': {
                if (!Office.isActor(actor)||!['Arrived','Delayed','Leaving'].includes(value)||!Office.present(detail)) return fail('Check in with a crew, state and note.');
                if (!scope.activeAssignments||scope.activeAssignments[id]!==actor) return fail('Check-ins attach to an active field visit and its assigned crew only.');
                next.checkins.push({id:'F-'+nextId,task:id,crew:actor,status:value,note:cleanDetail,watch,minute,exercise});
                summary=actor+' check-in: '+value;
                break;
            }
            case 'debrief': {
                if (!Office.present(detail,12)) return fail('Describe the follow-up in at least 12 characters.');
                next.debriefs.push({id:'D-'+nextId,watch,minute,task:id,note:cleanDetail,status:'Open'});
                summary='Corrective action recorded';
                break;
            }
            case 'debrief-close': {
                let row = Office.subject({state: next,key: 'debriefs',id});
                if (!row||Office.terminal(row)||!Office.present(detail,12)) return fail('Choose an open action and explain the closure.');
                row.status='Closed';row.resolution=cleanDetail;
                summary=id+' corrective action closed';
                break;
            }
            case 'calibrate': {
                if (!asset?.needsCalibration||!Number.isFinite(number)||Math.abs(number)>5||!Office.present(detail)) return fail('Select an instrument, enter offset −5 to +5, and record the control reference.');
                let result = Math.abs(number)<=0.25?'Pass':'Fail';
                next.calibrations.push({id:'C-'+nextId,asset:id,offset:number,result,note:cleanDetail,watch,minute});
                summary=id+' calibration: '+result;
                break;
            }
            case 'inspect': {
                if (!asset||!['Pass','Fail'].includes(value)||!Office.present(detail)) return fail('Pick an asset and record the inspection result and finding.');
                next.inspections.push({id:'I-'+nextId,asset:id,result:value,note:cleanDetail,watch,minute,revision:nextId});
                summary=id+' inspection: '+value;
                break;
            }
            case 'maintenance-open':
                if (!asset||!['Urgent','Routine'].includes(value)||!Office.isActor(actor)||!Office.present(detail,8)) return fail('Specify an asset, owner, priority and defect.');
                next.maintenance.push({id:'M-'+(1000+nextId),asset:id,title:cleanDetail,priority:value,owner:actor,status:'Open',openedAt:nextId});
                summary='Service opened for '+id;
                break;
            case 'maintenance-close': {
                let row = Office.subject({state: next,key: 'maintenance',id});
                if (!row||Office.terminal(row)||!Office.present(detail,12)) return fail('Choose an open ticket and write a closure note.');
                let inspection = Office.assetState(state,row.asset).inspection;
                if (row.priority==='Urgent'&&(inspection?.result!=='Pass'||inspection.revision<=row.openedAt)) {
                    return fail('Sign off a passing inspection before closing urgent service.');
                }
                row.status='Closed';row.resolution=cleanDetail;
                summary=id+' service closed';
                break;
            }
            case 'stock-receive':
            case 'stock-issue': {
                if (!Object.hasOwn(next.warehouse,id)||!Number.isInteger(number)||number<1||number>999||!Office.present(detail)) return fail('Choose a part, whole quantity and reference.');
                let change = type==='stock-issue'?-number:number;
                if (next.warehouse[id]+change<0) return fail('There is not enough stock to issue that quantity.');
                next.warehouse[id]+=change;
                summary=id+(change<0?' issue: ':' receipt: ')+number;
                break;
            }
            case 'loan-out': {
                let availability = Office.assetState(state,id);
                if (!availability||!Office.isActor(actor)||!Office.present(detail)) return fail('Pick an asset, crew and checkout purpose.');
                if (availability.status!=='Ready') return fail('Cannot check out '+id+': '+(availability.why??'already checked out')+'.');
                next.loans.push({id:'L-'+nextId,asset:id,crew:actor,status:'Out',note:cleanDetail,watch,minute});
                summary=id+' checked out to '+actor;
                break;
            }
            case 'loan-in': {
                let record = Office.subject({state: next,key: 'loans',id});
                if (!record||record.status!=='Out'||!Office.present(detail)) return fail('Pick an open loan and record its return condition.');
                record.status='Returned';record.returnNote=cleanDetail;
                summary=record.asset+' returned to custody';
                break;
            }
            case 'review': {
                if (!['Accept','Escalate'].includes(value)||!Office.present(detail,12)) return fail('Choose a disposition and explain it.');
                if (value==='Accept'&&!scope.sealed) return fail('Only a sealed watch saved locally can be accepted by the office.');
                let prior = next.review.findLast(row=>row.watch===watch);
                if (prior?.decision==='Accept') return fail('This sealed watch was already accepted.');
                next.review.push({id:'Q-'+nextId,watch,decision:value,note:cleanDetail,minute});
                summary='Watch '+watch+' review: '+value;
                break;
            }
            default: return fail('Unknown office action.');
        }
        next.revision=nextId;
        next.audit.push({id:'A-'+nextId,watch,minute,exercise,type,idRef:id??null,actor,summary,note:cleanDetail});
        next.journal.push({action:{type,id,value,detail:cleanDetail,actor},context:{watch,minute,exercise,sealed:scope.sealed??false,activeAssignments:scope.activeAssignments??{}}});
        return {ok:true,state:next,detail:summary};
    }

    /**
     * @summary replay Office for this Watchroom module.
     * @param {*} journal The journal used by this operation.
     */
    static replayOffice(journal) {
        if (!Array.isArray(journal)||journal.length>2000) throw new RangeError('Invalid office journal.');
        return journal.reduce((state,entry,i)=>{
            let result = Office.applyOffice({state,command: entry.action,scope: entry.context});
            if (!result.ok) throw new Error('Invalid office decision '+(i+1)+': '+result.detail);
            return result.state;
        },Office.newOffice());
    }
}
Neo.setupClass(Office);

export const {newOffice, assetState, custodyProof, applyOffice, replayOffice} = Office;

const actors = ['Tern','Heron','Murre','Control'];
