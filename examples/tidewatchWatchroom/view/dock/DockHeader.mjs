import Component             from '../../../../src/component/Base.mjs';
import {fmtTime, stormglass} from '../../shift/Scenario.mjs';
import ShiftLedger           from '../../shift/ShiftLedger.mjs';
import {btn, d, e}           from '../Views.mjs';

/** @summary Dock Header for the Tidewatch Watchroom. */
class DockHeader extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.DockHeader',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-dock-header'],
        /**
         * @member {Array} domListeners Configures dom listeners for dock header.
         */
        domListeners:[{click:'onAction',delegate:'.tw-action'}]
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary On action for this dock header.
     * @param {Object} options Inputs for this operation.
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
        super.onAfterConstructed();me.observeConfig(ShiftLedger,'snapshot',()=>me.paint());me.observeConfig(ShiftLedger,'ready',()=>me.paint())}

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint(){
        let me = this;

        let s = ShiftLedger.snapshot;
        me.vdom.cn=[
            d('tw-dock-top',e({tag: 'a',cls: '',content: 'Back to Stormglass',attrs: {href:'#/stormglass'}}),e({tag: 'a',cls: '',content: 'Field handset',attrs: {href:'#/field'}}),e({tag: 'span',cls: 'tw-dock-kicker',content: 'WREN ESTUARY / DISPATCH BRIDGE'})),
            d('tw-dock-mast',e({tag: 'h1',cls: '',content: 'Dispatch bridge'}),
                d('tw-dock-badge',e({tag: 'span',cls: '',content: 'WATCH '+s.watch+' / R'+s.revision}),e({tag: 'strong',cls: '',content: fmtTime(s.minute)+' UTC'}))),
            e({tag: 'p',cls: '',content: 'One committed watch, three native views. Select a visit anywhere. Drag its timeline out to keep the access cutoff beside Stormglass.'}),
            s.scenario!==stormglass?btn({label: 'Start Stormglass exercise',action: 'storm',cls: '',attrs: {disabled:!ShiftLedger.ready||s.revision>0}}):null,
            me.notice?e({tag: 'p',cls: '',content: me.notice,attrs: {role:'status'}}):null
        ];
        me.update();
    }
}

export default Neo.setupClass(DockHeader);
