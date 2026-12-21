import {fmtTime}                                                                             from '../../shift/Scenario.mjs';
import {assets,item,parts,site}                                                              from '../../office/Directory.mjs';
import {assetState}                                                                          from '../../office/Office.mjs';
import {badge,card,columns,empty,field,link,metric,options,row,select,stat,table,text,tiles} from './Ui.mjs';

const assetOptions  = assets.map(asset=>[asset.id,asset.id+' · '+asset.name]);
const partOptions   = parts.map(part=>[part.id,part.name]);
const actors        = options(['Control','Tern','Heron','Murre']);
const storageStates = ['All','Ready','Held','Checked out'];

export const views={
    inventory(c) {
        const current = c.query??'All', records=assets.map(asset=>assetState(c.office,asset.id)),
            picked    = item(c.picked)??assets[0], availability=assetState(c.office,picked.id);
        return [
            tiles(...storageStates.slice(1).map(stage=>metric({label: stage,value: records.filter(row=>row.status===stage).length,detail: 'Across '+assets.length+' registered assets'}))),
            columns(
                card('Inventory register',c.filter(options(storageStates),current),
                    table({caption: 'Registered assets',headers: ['Asset','Type','Station','Custody state'],rows: records.filter(row=>current==='All'||row.status===current).map(({asset,status})=>[
                        asset.id+' · '+asset.name,asset.type,site(asset.station)?.name,stat(status)
                    ])})),
                card('Asset dossier',c.pick(assets.map(asset=>[asset.id,asset.id]),picked.id),
                    row({title: picked.name,copy: picked.type+' · '+picked.owner,tail: stat(availability.status)}),
                    row({title: 'Condition',copy: availability.inspection?.note??'No inspection recorded.',tail: stat(availability.inspection?.result??'Not reviewed')}),
                    row({title: 'Availability',copy: availability.why??(availability.loan?'Held by '+availability.loan.crew:'No active hold.'),tail: badge(availability.service.length+' service items')}),
                    link({route: 'office/custody',label: 'Open equipment custody'}),link({route: 'office/maintenance',label: 'Open maintenance'}))
            )
        ];
    },
    maintenance(c) {
        const {office} = c, records=office.maintenance, open=records.filter(row=>row.status==='Open'), selection=c.query??'Open';
        return [
            columns(
                card('New service ticket',c.form({key: 'new-service',command: 'maintenance-open',label: 'Open service ticket',fields: [
                    select({key: 'id',label: 'Affected asset',options: assetOptions}),select({key: 'value',label: 'Priority',options: options(['Routine','Urgent'])}),
                    select({key: 'actor',label: 'Assigned crew',options: actors}),field({key: 'detail',label: 'Defect or work description',type: 'textarea'})
                ]})),
                card('Close service ticket',text('Urgent service cannot be closed until a passing inspection exists.'),
                    open.length?c.form({key: 'close-service',command: 'maintenance-close',label: 'Close service ticket',fields: [
                        select({key: 'id',label: 'Open ticket',options: open.map(row=>[row.id,row.id+' · '+row.title])}),field({key: 'detail',label: 'Repair and verification note',type: 'textarea'})
                    ]}):empty('No open service tickets.'),link({route: 'office/inspections',label: 'Record an inspection'}))),
            card('Maintenance register',c.filter(options(['Open','Closed','All']),selection),
                table({caption: 'Service tickets',headers: ['Ticket','Asset','Priority','Owner','Work','Status'],rows: records.filter(row=>selection==='All'||row.status===selection)
                    .slice().reverse().map(row=>[row.id,row.asset,stat(row.priority),row.owner,row.title,stat(row.status)])}))
        ];
    },
    parts(c) {
        const last   = c.office.audit.filter(row=>row.type.startsWith('stock-')).slice(-10).reverse();
        const fields = [select({key: 'id',label: 'Part',options: partOptions}),field({key: 'value',label: 'Whole quantity',type: 'number',options: null,attrs: {min:1,max:999,step:1}}),field({key: 'detail',label: 'Work order or delivery reference'})];
        return [
            card('On-hand inventory',table({caption: 'Counted spares',headers: ['Part','Description','On hand','Reorder at','Status'],rows: parts.map(part=>{
                const count = c.office.warehouse[part.id];
                return [part.id,part.name,count,part.reorder,stat(count<=part.reorder?'Low stock':'Ready')];
            })})),
            columns(card('Receive parts',c.form({key: 'receive',command: 'stock-receive',label: 'Receive stock',fields})),
                card('Issue parts',c.form({key: 'issue',command: 'stock-issue',label: 'Issue stock',fields}))),
            card('Recent inventory movements',...last.map(entry=>row({title: entry.summary,copy: entry.note,tail: badge(fmtTime(entry.minute))})),
                !last.length?empty('No spare-stock movement recorded.'):null)
        ];
    },
    custody(c) {
        const {office} = c, active=office.loans.filter(row=>row.status==='Out'), target=item(c.picked);
        return [
            columns(
                card('Checkout',text('Availability is checked when the command commits: loans, urgent service, calibration and inspection holds all count.'),
                    c.form({key: 'checkout',command: 'loan-out',label: 'Check out equipment',fields: [
                        select({key: 'id',label: 'Equipment',options: assetOptions}),select({key: 'actor',label: 'Crew taking custody',options: actors}),field({key: 'detail',label: 'Purpose or work packet'})
                    ],defaults: target?{id:target.id}:{}}),
                    target?link({route: 'office/calibration/'+target.id,label: 'Calibrate '+target.id}):null,link({route: 'field',label: 'Return to handset'})),
                card('Return',active.length?c.form({key: 'return',command: 'loan-in',label: 'Return equipment',fields: [
                    select({key: 'id',label: 'Active loan',options: active.map(row=>[row.id,row.asset+' · '+row.crew])}),field({key: 'detail',label: 'Return condition',type: 'textarea'})
                ]}):empty('Nothing is checked out.'),link({route: 'office/inventory',label: 'Review equipment status'}))),
            card('Custody history',table({caption: 'Equipment custody',headers: ['Loan','Asset','Crew','Watch','State','Checkout reason / return note'],
                rows: office.loans.slice().reverse().map(row=>[row.id,row.asset,row.crew,row.watch,stat(row.status),row.note+(row.returnNote?' / '+row.returnNote:'')])}))
        ];
    },
    inspections(c) {
        const office = c.office, selected=c.query??'All', rows=office.inspections.slice().reverse().filter(row=>selected==='All'||row.result===selected);
        return [
            columns(
                card('New condition report',c.form({key: 'inspection',command: 'inspect',label: 'Record inspection',fields: [
                    select({key: 'id',label: 'Asset',options: assetOptions}),select({key: 'value',label: 'Condition result',options: options(['Pass','Fail'])}),
                    field({key: 'detail',label: 'Finding or verification',type: 'textarea'})
                ]})),
                card('Condition policy',row({title: 'A failed inspection holds the asset',copy: 'Custody rejects it until a new inspection passes.',tail: stat('Hold')}),
                    row({title: 'Urgent service',copy: 'Record a passing inspection before closing the related service ticket.',tail: badge('Verification required')}),
                    link({route: 'office/maintenance',label: 'Open service queue'}))),
            card('Condition report history',c.filter(options(['All','Pass','Fail']),selected),
                table({caption: 'Inspections',headers: ['Report','Asset','Watch','Result','Finding'],rows: rows.map(row=>[row.id,row.asset,row.watch,stat(row.result),row.note])}))
        ];
    }
};
