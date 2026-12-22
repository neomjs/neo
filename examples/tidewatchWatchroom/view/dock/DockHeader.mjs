import Component              from '../../../../src/component/Base.mjs';
import Scenario, {stormglass} from '../../shift/Scenario.mjs';
import ShiftLedger            from '../../shift/ShiftLedger.mjs';
import Views                  from '../Views.mjs';

/** @summary Dock Header for the Tidewatch Watchroom. */
class DockHeader extends Component {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.DockHeader',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-dock-header'],
        /**
         * @member {Array} domListeners
         */
        domListeners:[{click:'onAction',delegate:'.tw-action'}]
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v
     * @param {*} o Previous mounted value.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary Keep the exercise switch on the shared ledger even from a detached header.
     * @param {Object} options Delegated header action carrying a target.
     */
    async onAction({target}) {
        let me = this;

        if(target?.data?.action!=='storm')return;
        let r = await ShiftLedger.selectExercise(stormglass);
        if(me.isDestroyed)return;
        me.notice=r.ok?'':r.detail;me.paint()
    }

    /**
     * @summary Attaches the listeners needed by this view.
     */
    onAfterConstructed(){
        let me = this;
        super.onAfterConstructed();
        for (const property of ['snapshot', 'ready', 'recoveryNotice']) {
            me.observeConfig(ShiftLedger, property, () => me.paint());
        }
    }

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint(){
        let me = this;

        let s = ShiftLedger.snapshot;
        me.vdom.cn=[
            Views.d('tw-dock-top',Views.e({tag: 'a',cls: '',content: 'Back to Stormglass',attrs: {href:'#/stormglass'}}),Views.e({tag: 'a',cls: '',content: 'Field handset',attrs: {href:'#/field'}}),Views.e({tag: 'span',cls: 'tw-dock-kicker',content: 'WREN ESTUARY / DISPATCH BRIDGE'})),
            Views.d('tw-dock-mast',Views.e({tag: 'h1',cls: '',content: 'Dispatch bridge'}),
                Views.d('tw-dock-badge',Views.e({tag: 'span',cls: '',content: 'WATCH '+s.watch+' / R'+s.revision}),Views.e({tag: 'strong',cls: '',content: Scenario.fmtTime(s.minute)+' UTC'}))),
            Views.e({tag: 'p',cls: '',content: 'One committed watch, three native views. Select a visit anywhere. Drag its timeline out to keep the access cutoff beside Stormglass.'}),
            s.scenario!==stormglass?Views.btn({label: 'Start Stormglass exercise',action: 'storm',cls: '',attrs: {disabled:!ShiftLedger.ready||s.revision>0}}):null,
            ShiftLedger.recoveryNotice ? Views.e({tag: 'p', cls: '', content: ShiftLedger.recoveryNotice, attrs: {role: 'status'}}) : null,
            me.notice?Views.e({tag: 'p',cls: '',content: me.notice,attrs: {role:'status'}}):null
        ];
        me.update();
    }
}

export default Neo.setupClass(DockHeader);
