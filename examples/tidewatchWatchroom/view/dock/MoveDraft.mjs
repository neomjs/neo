import Component           from '../../../../src/component/Base.mjs';
import {crews, fmtTime}    from '../../shift/Scenario.mjs';
import {workQueue}         from '../../shift/Shift.mjs';
import ShiftLedger         from '../../shift/ShiftLedger.mjs';
import {btn, d, e}         from '../Views.mjs';
import RelaySchedulerLogic from './RelaySchedulerLogic.mjs';

/** @summary Move Draft for the Tidewatch Watchroom. */
class MoveDraft extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.MoveDraft',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-move-draft'],
        /**
         * @member {Array} domListeners Configures dom listeners for move draft.
         */
        domListeners:[{delegate:'.tw-action',click:'handleAction'},{delegate:'.tw-move-field',change:'handleField',input:'handleInput'}]
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary Handle action for this move draft.
     * @param {Object} options Inputs for this operation.
     */
    handleAction({target,path}) {
        let action = target?.data?.action??path?.find(row=>row.data?.action)?.data?.action;
        if(action)this.parent.act(action)
    }

    /**
     * @summary Handle field for this move draft.
     * @param {Object} options Inputs for this operation.
     */
    handleField({target,value}){this.parent.edit(target?.data?.field,value)}

    /**
     * @summary Handle input for this move draft.
     * @param {Object} options Inputs for this operation.
     */
    handleInput({target,value}){this.parent.edit(target?.data?.field,value)}

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint(){
        let me = this;

        let r        = me.parent,s=ShiftLedger.snapshot,p=r.draft, name=p?.title;
        let selected = workQueue(s).find(row=>row.id===r.visitId);
        let guard    = p?r.validate(p):null;
        let ready    = guard?.ok&&r.reason.trim().length>=12&&ShiftLedger.storage==='local'&&!r.busy;
        me.vdom.cn=[
            d('tw-move-mast',d('',
                e({tag: 'strong',cls: '',content: p?'Proposed booking':'Crew schedule'}),
                e({tag: 'span',cls: 'tw-move-caption',content: p?' · based on R'+p.revision+' · not filed':' · Drag a booking to propose a move.'})),
                !p?btn({label: 'Propose move for selected visit',action: 'open',cls: 'tw-move-secondary',attrs: {disabled:!selected?.booking||selected.status!=='planned'||selected.booking?.pinned||Boolean(s.handoff)}}):
                    btn({label: 'Discard draft',action: 'discard',cls: 'tw-move-secondary'})),
            p?d('tw-move-form',d('tw-move-summary',e({tag: 'strong',cls: '',content: name}),e({tag: 'span',cls: '',content: p.before+'  →  '+RelaySchedulerLogic.crewName(p.crew)+' · '+fmtTime(p.start)})),
                e({tag: 'label',cls: '',content: [e({tag: 'span',cls: '',content: 'Crew'}),e({tag: 'select',cls: 'tw-move-field',content: crews.map(c=>e({tag: 'option',cls: '',content: c.name,attrs: {value:c.id,selected:c.id===p.crew}})),attrs: {data:{field:'crew'},'aria-label':'Proposed crew'}})]}),
                e({tag: 'label',cls: '',content: [e({tag: 'span',cls: '',content: 'Start UTC'}),e({tag: 'input',cls: 'tw-move-field',content: '',attrs: {type:'time',value:fmtTime(p.start),data:{field:'start'},'aria-label':'Proposed start UTC'}})]}),
                e({tag: 'label',cls: 'tw-move-reason',content: [e({tag: 'span',cls: '',content: 'Decision reason'}),e({tag: 'input',cls: 'tw-move-field',content: '',attrs: {value:r.reason,maxLength:200,data:{field:'reason'},'aria-label':'Manual move reason'}})]}),
                btn({label: 'File this move',action: 'file',cls: 'tw-move-primary',attrs: {disabled:!ready}})):null,
            p&&!guard?.ok?e({tag: 'p',cls: 'tw-move-error',content: guard?.detail,attrs: {role:'status'}}):null,
            p&&guard?.ok?e({tag: 'p',cls: 'tw-move-hint',content: 'Fits the live operating limits. The route and board update only on filing.'}) :null,
            r.notice?e({tag: 'p',cls: 'tw-move-notice',content: r.notice,attrs: {role:'status'}}):null
        ];
        me.update();
    }
}

export default Neo.setupClass(MoveDraft);
