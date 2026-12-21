import Component                        from '../../../../src/component/Base.mjs';
import {fmtTime}                        from '../../shift/Scenario.mjs';
import {proofLimit,readProof}           from '../../shift/DecisionProof.mjs';
import {receiptSchema,readStormReceipt} from '../../shift/StormReceipt.mjs';
import {stormPaths}                     from '../../shift/StormModel.mjs';
import {site}                           from '../../office/Directory.mjs';
import {btn,d,e}                        from '../Views.mjs';
import DecisionProofLogic               from './DecisionProofLogic.mjs';

/** @summary Owns the operations for DecisionProof. */

const names = {'s-dup':'Sedge sample','w-ins':'Weir inspection'};

/**
 * @summary Owns decision proof in the Tidewatch Watchroom.
 * @class Neo.examples.tidewatchWatchroom.view.shift.DecisionProof
 */
class DecisionProof extends Component{
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.DecisionProof',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['decision-proof'],
        /**
         * @member {Array} domListeners Configures dom listeners for decision proof.
         */
        domListeners:[{change:'onFile',delegate:'.decision-proof-file'},{click:'onAction',delegate:'.tw-action'}]
    };
    proof=null;
    receipt=null;
    fileName='';
    report='';
    generation=0;
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary Decision card for this decision proof.
     * @param {*} plan The plan used by this operation.
     * @param {*} adopted The adopted used by this operation.
     */
    decisionCard(plan,adopted){
        return e({tag: 'article',cls: 'decision-card '+(adopted?'adopted':''),content: [
            e({tag: 'span',cls: 'breakwater-kicker',content: adopted?'ADOPTED':'NOT ADOPTED'}),
            e({tag: 'h3',cls: '',content: plan.priority==='marsh'?'Protect the sample':'Keep the inspection'}),
            ...plan.ops.map(op=>d('decision-change',
                e({tag: 'strong',cls: '',content: names[op.id]}),e({tag: 's',cls: '',content: op.kind!=='keep'?DecisionProofLogic.time(op.before):''}),e({tag: 'span',cls: '',content: DecisionProofLogic.time(op.after)})))
        ]});
    }

    /**
     * @summary On action for this decision proof.
     * @param {Object} options Inputs for this operation.
     */
    onAction({target}) {
        let me = this;

        if(target?.data?.action==='clear'){
            me.set({
                proof   : null,
                receipt : null,
                fileName: '',
                report  : 'Review copy closed.'
            });me.generation++;me.paint();
        }
    }

    /**
     * @summary On file for this decision proof.
     * @param {Object} options Inputs for this operation.
     */
    async onFile({files}) {
        let me = this;

        let file = files?.[0], generation=++me.generation;
        me.set({
            proof   : null,
            receipt : null,
            fileName: ''
        });
        if(!file){me.report='No review file was selected.';me.paint();return}
        try{
            if(file.size>proofLimit)throw new Error('The review file exceeds 200 KB.');
            let content = await file.text();
            let receipt = false;
            try{receipt=JSON.parse(content)?.schema===receiptSchema}catch{}
            let review = receipt?await readStormReceipt(content):await readProof(content);
            if(me.isDestroyed||me.generation!==generation)return;
            if(receipt)me.receipt=review;else me.proof=review;
            me.fileName=file.name;
            me.report='';
        }catch(error){
            if(me.isDestroyed||me.generation!==generation)return;
            me.report=error.message;
        }
        me.paint();
    }

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint(){
        let me = this;

        let labelId = me.id+'-proof-file-'+me.generation;
        me.vdom.cn=[
            e({tag: 'header',cls: 'decision-header',content: [
                d('tw-review-navigation',e({tag: 'a',cls: 'breakwater-link',content: 'Return to Breakwater',attrs: {href:'#/breakwater'}}),
                    e({tag: 'a',cls: 'breakwater-link',content: 'Return to Stormglass',attrs: {href:'#/stormglass'}})),
                e({tag: 'span',cls: 'breakwater-kicker',content: 'WREN ESTUARY / READ-ONLY REVIEW'}),
                e({tag: 'h1',cls: '',content: 'Decision proof'}),
                e({tag: 'p',cls: '',content: 'Replay a Breakwater decision or Stormglass watch from a local file. This review does not change your live watch.'})
            ]}),
            e({tag: 'section',cls: 'decision-import',content: [
                e({tag: 'label',cls: '',content: 'Open review JSON',attrs: {for:labelId}}),
                e({tag: 'input',cls: 'decision-proof-file',content: '',attrs: {id:labelId,type:'file',accept:'.json,application/json'}}),
                me.fileName?e({tag: 'p',cls: 'tw-review-filename',content: 'Loaded '+me.fileName}):null,
                me.proof||me.receipt?btn({label: 'Close review copy',action: 'clear',cls: 'breakwater-minor'}):null,
                e({tag: 'p',cls: '',content: 'The file stays in this browser. You can open a review copy in a completely fresh profile.'})
            ]}),
            me.report?e({tag: 'p',cls: 'breakwater-warn',content: me.report,attrs: {role:'status'}}):null,
            ...(me.proof?me.result(me.proof):me.receipt?me.stormResult(me.receipt):[])
        ];
        me.update();
    }

    /**
     * @summary Result for this decision proof.
     * @param {*} p The p used by this operation.
     */
    result(p){
        let {watch,revision,decision,comparison,proofEvents} = p, cutoff=comparison.access[0];
        return [
            d('decision-mark',e({tag: 'span',cls: 'breakwater-kicker',content: 'INDEPENDENT REPLAY'}),
                e({tag: 'strong',cls: '',content: 'Checksum matched · watch '+watch+' / R'+revision}),e({tag: 'p',cls: '',content: 'Played the recorded inputs through this version of the model. The checksum detects changes in transit; it does not identify who wrote the packet.'})),
            d('decision-cause',...[
                ['01 / FORECAST','Crest '+fmtTime(comparison.oldCrest)+' → '+fmtTime(decision.crest)],
                ['02 / ACCESS','Sedge '+fmtTime(cutoff.before)+' → '+fmtTime(cutoff.after)],
                ['03 / AUTHORIZATION','Recorded as one watch revision']
            ].map(([label,copy])=>d('decision-cause-node',e({tag: 'span',cls: 'breakwater-kicker',content: label}),e({tag: 'strong',cls: '',content: copy})))),
            e({tag: 'section',cls: 'decision-branches',content: comparison.plans.map(plan=>this.decisionCard(plan,plan.priority===decision.priority))}),
            e({tag: 'section',cls: 'decision-audit',content: [
                e({tag: 'h2',cls: '',content: 'Reason and consequences'}),e({tag: 'blockquote',cls: '',content: decision.reason}),
                ...proofEvents.map(event=>d('decision-change',e({tag: 'strong',cls: '',content: event.title}),e({tag: 'span',cls: '',content: event.detail}))),
                e({tag: 'details',cls: '',content: [e({tag: 'summary',cls: '',content: 'View SHA-256 digest'}),e({tag: 'code',cls: '',content: p.sha256})]})
            ]})
        ];
    }

    /**
     * @summary Storm result for this decision proof.
     * @param {*} r The r used by this operation.
     */
    stormResult(r){
        let {observation,repair,final} = r, {before,after}=observation;
        let show                       = b=>b?fmtTime(b.start)+'–'+fmtTime(b.end)+' · '+b.crew:'Not booked';
        let cols                       = ['Visit','Before observation','After observation','First repair','End of receipt'];
        let rowMap                     = new Map(final.map(row=>[row.id,row]));
        let risk                       = after.filter(row=>row.needsReplan).length;
        return [
            d('decision-mark',e({tag: 'span',cls: 'breakwater-kicker',content: 'INDEPENDENT REPLAY'}),
                e({tag: 'h2',cls: '',content: 'Stormglass watch receipt'}),e({tag: 'strong',cls: '',content: 'Checksum matched · watch '+r.watch+' / R'+r.revision}),
                e({tag: 'p',cls: '',content: 'This checksum detects accidental edits, not who wrote the file. No commands were applied to your live watch.'})),
            d('decision-cause',...[
                ['01 / OBSERVED','R'+observation.revision+' · '+stormPaths.find(path=>path.id===observation.path).label],
                ['02 / FLAGGED',risk+' bookings need attention · times stay filed'],
                ['03 / REPAIR',repair?'R'+repair.revision+' · '+repair.goal:'No repair filed in this receipt']
            ].map(([label,copy])=>d('decision-cause-node',e({tag: 'span',cls: 'breakwater-kicker',content: label}),e({tag: 'strong',cls: '',content: copy})))),
            e({tag: 'div',cls: 'tw-receipt-table-wrap',content: [e({tag: 'table',cls: 'tw-receipt-table',content: [
                e({tag: 'caption',cls: '',content: 'Committed bookings and their consequences'}),
                e({tag: 'thead',cls: '',content: [e({tag: 'tr',cls: '',content: cols.map(label=>e({tag: 'th',cls: '',content: label,attrs: {scope:'col'}}))})]}),
                e({tag: 'tbody',cls: '',content: before.map((row,i)=>e({tag: 'tr',cls: '',content: [
                    e({tag: 'th',cls: '',content: site(row.station).name,attrs: {scope:'row'}}),
                    e({tag: 'td',cls: '',content: show(row.booking)}),
                    e({tag: 'td',cls: after[i].needsReplan?'tw-receipt-flag':'',content: [e({tag: 'span',cls: '',content: show(after[i].booking)}),
                        after[i].problem?e({tag: 'small',cls: '',content: after[i].problem}):null]}),
                    e({tag: 'td',cls: '',content: repair?show(repair.rows[i].booking):'Not filed'}),
                    e({tag: 'td',cls: '',content: rowMap.get(row.id).status==='complete'?'Crew returned':rowMap.get(row.id).status})
                ]}))})
            ]})],attrs: {role:'region','aria-label':'Scrollable visit comparison',tabIndex:0}}),
            e({tag: 'section',cls: 'decision-audit',content: [
                e({tag: 'h2',cls: '',content: 'Reasons recorded by Dispatch'}),
                repair?e({tag: 'blockquote',cls: '',content: repair.reason}):null,
                ...r.movements.map(change=>d('decision-change',e({tag: 'strong',cls: '',content: 'R'+change.revision+' · '+fmtTime(change.start)+' · '+change.crew}),e({tag: 'span',cls: '',content: change.reason}))),
                e({tag: 'details',cls: '',content: [e({tag: 'summary',cls: '',content: 'View replayed journal'}),e({tag: 'ol',cls: '',content: r.events.map(row=>e({tag: 'li',cls: '',content: row.title+' · '+row.detail}))})]}),
                e({tag: 'details',cls: '',content: [e({tag: 'summary',cls: '',content: 'View SHA-256 digest'}),e({tag: 'code',cls: '',content: r.sha256})]})
            ]})
        ];
    }
}
export default Neo.setupClass(DecisionProof);
