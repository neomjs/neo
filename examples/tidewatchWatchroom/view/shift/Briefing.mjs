import Component                        from '../../../../src/component/Base.mjs';
import ShiftLedger                      from '../../shift/ShiftLedger.mjs';
import {definition,fmtTime,scenarioIds} from '../../shift/Scenario.mjs';
import {btn,d,e}                        from '../Views.mjs';

/**
 * @summary Introduces the synthetic watch and its available exercises.
 * @class Neo.examples.tidewatchWatchroom.view.shift.Briefing
 */
class Briefing extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.Briefing',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['shift-briefing'],
        /**
         * @member {Array} domListeners Configures dom listeners for briefing.
         */
        domListeners:[{click:'onAction',delegate:'.tw-action'}],
        /**
         * @member {*} snapshot Latest committed ledger, used by subscribed views.
         * @reactive
         */
        snapshot_:null
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        if (value) this.renderBriefing();
    }

    /**
     * @summary After set snapshot for this briefing.
     */
    afterSetSnapshot() {if (this.mounted) this.renderBriefing()}

    /**
     * @summary On action for this briefing.
     * @param {Object} options Inputs for this operation.
     */
    async onAction({target}) {
        let me = this;

        let route = target?.data?.action;
        if (route?.startsWith('exercise:')) {
            let id = route.slice('exercise:'.length);
            if (!scenarioIds.includes(id)) return;
            let result = await ShiftLedger.selectExercise(id);
            if (me.isDestroyed) return;
            me.notice=result.detail;
            me.renderBriefing();
            return;
        }
        if (['stormglass','breakwater','shift','field','signals','replay','overview','workspace'].includes(route)) Neo.Main.setRoute({value:'#/'+route,windowId:me.windowId});
    }

    /**
     * @summary Render briefing for this briefing.
     */
    renderBriefing() {
        let me = this;
        let s  = me.snapshot, spec=definition(s?.scenario);
        me.vdom.cn=[
            e({tag: 'section',cls: 'brief-hero',content: [
                d('brief-story',
                    e({tag: 'p',cls: 'eyebrow',content: 'WREN ESTUARY FIELD OPERATIONS / SIMULATION '+spec.number}),
                    e({tag: 'h1',cls: '',content: spec.title}),
                    e({tag: 'p',cls: 'brief-lede',content: spec.intro}),
                    d('shift-row',btn({label: s?.handoff?'Review the sealed watch':s?.revision?'Return to dispatch':'Take the desk',action: s?.handoff?'replay':'shift',cls: 'primary'}),btn({label: 'Enter Stormglass',action: 'stormglass'}),btn({label: 'Enter Breakwater',action: 'breakwater'}),btn({label: 'Join as field crew',action: 'field'}),btn({label: 'Operations workspace',action: 'workspace'})),
                    d('brief-state',e({tag: 'span',cls: 'eyebrow',content: 'SIMULATED TIME'}),e({tag: 'strong',cls: '',content: fmtTime(s?.minute??455)}),e({tag: 'span',cls: 'eyebrow',content: 'REVISION'}),e({tag: 'strong',cls: '',content: s?.revision??0})),
                    !s?.revision?d('brief-exercises',e({tag: 'span',cls: 'eyebrow',content: 'CHOOSE EXERCISE'}),
                        d('shift-row',...scenarioIds.map(id=>btn({label: definition(id).title+' exercise',action: 'exercise:'+id,cls: id===spec.id?'selected':'quiet',
                            attrs: {'aria-pressed':String(id===spec.id)}})))):null,
                    me.notice?e({tag: 'p',cls: 'shift-muted',content: me.notice,attrs: {role:'status'}}):null),
                null
            ]}),
            e({tag: 'section',cls: 'brief-journey',content: [
                e({tag: 'h2',cls: '',content: 'Your watch'}),
                d('brief-stages',...spec.stages.map(([title,copy],i)=>d('brief-stage',e({tag: 'span',cls: 'eyebrow',content: '0'+(i+1)}),e({tag: 'h3',cls: '',content: title}),e({tag: 'p',cls: 'shift-muted',content: copy}))))
            ]}),
            d('brief-links',btn({label: 'Open signals lab',action: 'signals'}),btn({label: 'View decision replay',action: 'replay'}),btn({label: 'Station reference',action: 'overview'}),
                e({tag: 'p',cls: 'shift-muted',content: 'Training data only. This browser owns the exercise. The field popup shares the dispatcher’s live shift on this device.'}))
        ];
        me.update();
    }
}
export default Neo.setupClass(Briefing);
