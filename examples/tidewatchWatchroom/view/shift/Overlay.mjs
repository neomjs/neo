import Component         from '../../../../src/component/Base.mjs';
import {fmtTime}         from '../../shift/Scenario.mjs';
import {btn, d, e}       from '../Views.mjs';
import EstuaryStageLogic from './EstuaryStageLogic.mjs';
import {statusLabel}     from './EstuaryStage.mjs';

/** @summary Overlay for the Tidewatch Watchroom. */
class Overlay extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.EstuaryOverlay',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['estuary-overlay'],
        /**
         * @member {Boolean} compact Configures compact for overlay.
         * @reactive
         */
        compact_:false,
        /**
         * @member {Array} domListeners Configures dom listeners for overlay.
         */
        domListeners:[{click:'onAction',delegate:'.tw-action'},{input:'onScrub',delegate:'.estuary-scrub'}],
        /**
         * @member {*} projection Configures projection for overlay.
         * @reactive
         */
        projection_:null,
        /**
         * @member {Boolean} stopped Configures stopped for overlay.
         * @reactive
         */
        stopped_:false
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary After set projection for this overlay.
     */
    afterSetProjection() {if(this.mounted)this.paint()}

    /**
     * @summary After set stopped for this overlay.
     */
    afterSetStopped() {if(this.mounted)this.paint()}

    /**
     * @summary On action for this overlay.
     * @param {Object} options Inputs for this operation.
     */
    onAction({target,path}) {
        let me = this;

        let action = target?.data?.action??path?.find(x=>x.data?.action)?.data?.action;
        if(!action)return;
        if(action.startsWith('station:'))me.parent.selected=action.slice(8);
        if(action==='pause-current')me.parent.stopped=!me.parent.stopped;
        if(action==='play-ledger')me.parent.togglePlayback();
        if(action==='return-live')me.parent.goLive();
        if(action==='open-chart')Neo.Main.setRoute({value:'#/chart',windowId:me.windowId});
        if(action==='pop-chart')Neo.Main.windowOpen({url:'#/chart',windowId:me.windowId,windowName:'tidewatch-channel',windowFeatures:'popup,width=1080,height=820'});
    }

    /**
     * @summary On scrub for this overlay.
     * @param {Object} options Inputs for this operation.
     */
    onScrub({value}) {
        if(this.projection?.limit>0)this.parent.seek(Number(value));
    }

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint() {
        let me = this;

        let data = me.projection;
        if(!data)return;
        let chosen = data.stations.find(item=>item.id===data.selected);
        me.vdom.cn=[
            me.compact?null:e({tag: 'h1',cls: 'estuary-live-sr',content: 'Live estuary chart'}),
            e({tag: 'img',cls: 'estuary-fallback',content: '',attrs: {src:'./resources/coast.svg',alt:''}}),
            d('estuary-tag',d('estuary-legend-title',e({tag: 'span',cls: 'eyebrow',content: 'WREN ESTUARY / DIGITAL CHART'}),e({tag: 'span',cls: 'estuary-surface',content: 'SIMULATION'})),e({tag: 'span',cls: 'estuary-clock',content: fmtTime(data.minute)+'  ·  R'+data.revision})),
            me.compact?null:me.transport(data),
            d('estuary-map-targets',...data.stations.map(s=>btn({label: s.id,action: 'station:'+s.id,cls: 'estuary-pin '+s.kind,attrs: {
                style:{left:s.x/6+'%',top:s.y/3+'%'},title:EstuaryStageLogic.stationName(s.id)+' · '+statusLabel[s.kind],
                'aria-label':EstuaryStageLogic.stationName(s.id)+' · '+statusLabel[s.kind],'aria-pressed':String(s.id===data.selected)}}))),
            d('estuary-slip',
                d('estuary-identity',e({tag: 'p',cls: 'eyebrow',content: 'STATION  '+chosen.id+' / '+statusLabel[chosen.kind]}),
                    e({tag: 'h2',cls: '',content: EstuaryStageLogic.stationName(chosen.id)}),e({tag: 'p',cls: 'estuary-note',content: chosen.visit??'No work order assigned'}),
                    !me.compact&&chosen.id==='NJ'&&data.alert==='open'&&chosen.kind!=='alert'?e({tag: 'p',cls: 'estuary-mission-alert',content: 'North Jetty alert still open'}):null,
                    ...(!me.compact?[e({tag: 'p',cls: 'estuary-note',content: chosen.access?'Access '+chosen.access+' · '+chosen.observations+' committed reading'+(chosen.observations===1?'':'s')+(chosen.oxygen===null?'':' · latest '+chosen.oxygen.toFixed(1)+' mg/L'):'No access visit scheduled.'}),
                        chosen.cutoff?e({tag: 'span',cls: 'estuary-tide-note',content: 'Filed tide cutoff '+chosen.cutoff}):null,
                        chosen.visit?e({tag: 'a',cls: 'estuary-text-link',content: 'Open work order',attrs: {href:'#/shift/'+chosen.id}}):null]:[])),
                d('estuary-buttons',btn({label: me.stopped?'Resume motion':'Pause motion',action: 'pause-current',cls: 'estuary-control',attrs: {'aria-pressed':String(me.stopped)}}),
                    me.compact?btn({label: 'Open live chart',action: 'open-chart',cls: 'estuary-control'}):
                        btn({label: 'Open chart window',action: 'pop-chart',cls: 'estuary-control'}))),
            me.compact?null:d('estuary-log-label',e({tag: 'span',cls: 'eyebrow',content: data.historical?'REPLAY / COMMITTED EVENTS':'WATCH SIGNAL / COMMITTED EVENTS'}),
                e({tag: 'strong',cls: '',content: data.latest}),e({tag: 'span',cls: 'estuary-log-state',content: 'R'+data.revision+' · '+data.journal.length+' shown'})),
            e({tag: 'p',cls: 'estuary-key',content: 'Illustrative currents · stations and visits follow the watch ledger.'}),
            e({tag: 'div',cls: 'estuary-live-sr',content: data.scenario+' watch '+data.watch+', revision '+data.revision+'. '+EstuaryStageLogic.stationName(chosen.id)+': '+statusLabel[chosen.kind]+'. '+data.latest+'.',attrs: me.compact?{}:{role:'status','aria-live':'polite'}})
        ];
        me.update();
    }

    /**
     * @summary Transport for this overlay.
     * @param {*} data The data used by this operation.
     */
    transport(data) {
        return d('estuary-transport'+(data.historical?' historical':''),
            d('estuary-tape-head',e({tag: 'span',cls: 'eyebrow',content: data.historical?'REPLAYING WATCH '+data.watch:'LIVE WATCH '+data.watch}),
                e({tag: 'strong',cls: '',content: data.historical?'R'+data.revision+' / live R'+data.limit:'R'+data.limit})),
            e({tag: 'input',cls: 'estuary-scrub',content: '',attrs: {type:'range',min:0,max:Math.max(1,data.limit),step:1,value:data.limit?(data.historical?data.revision:data.limit):0,
                disabled:!data.limit,'aria-label':'Chart journal revision','aria-valuetext':data.historical?'Historical revision '+data.revision:'Live revision '+data.limit}}),
            btn({label: data.playing?'Pause replay':'Play journal',action: 'play-ledger',cls: 'estuary-control',attrs: {disabled:!data.limit}}),
            data.historical?btn({label: 'Return to live',action: 'return-live',cls: 'estuary-control return-live'}):null);
    }
}

export default Neo.setupClass(Overlay);
