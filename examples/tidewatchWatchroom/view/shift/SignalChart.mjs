import Component        from '../../../../src/component/Base.mjs';
import {fmtTime}        from '../../shift/Scenario.mjs';
import {readingSummary} from '../../shift/SignalSeries.mjs';
import {btn,d,e}        from '../Views.mjs';

const series    = new Set(['oxygen','salinity','temperature']);
const byUnit    = {oxygen:'mg/L',salinity:'PSU',temperature:'°C'};
const stations  = ['All','NJ','SB','OE','MC','SW','LG'];
const qualities = ['All','Usable','Withheld','Calibration','Review'];

/**
 * @summary Plots a station’s signal series on a canvas.
 * @class Neo.examples.tidewatchWatchroom.view.shift.SignalChart
 */
class SignalChart extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.SignalChart',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['signal-chart'],
        /**
         * @member {Array} domListeners Configures dom listeners for signal chart.
         */
        domListeners:[{click:'onAction',delegate:'.tw-action'}],
        /**
         * @member {*} focus Configures focus for signal chart.
         * @reactive
         */
        focus_:null,
        /**
         * @member {*} frame Configures frame for signal chart.
         * @reactive
         */
        frame_:null
    };

    /**
     * @summary After set focus for this signal chart.
     */
    afterSetFocus() {if (this.mounted) this.renderFrame()}

    /**
     * @summary After set frame for this signal chart.
     */
    afterSetFrame() {if (this.mounted) this.renderFrame()}

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        if (value) this.renderFrame();
    }

    /**
     * @summary Get graphic for this signal chart.
     * @param {*} f The f used by this operation.
     */
    getGraphic(f) {
        let me = this;

        let yMax  = Math.max(f.metric==='oxygen'?6:0,...f.rows.flatMap(r=>Number.isFinite(r.value)?[r.value]:[]));
        let yMin  = Math.min(f.metric==='oxygen'?4:999,...f.rows.flatMap(r=>Number.isFinite(r.value)?[r.value]:[]));
        let width = 800,height=165;
        let xy    = (r)=>(10+(r.minute-f.from)/Math.max(1,f.to-f.from)*(width-20)).toFixed(2)+','+
            (10+(yMax-r.value)/Math.max(.5,yMax-yMin)*(height-20)).toFixed(2);
        let segments = [[]], circles=[], prev=null;
        for(let row of f.rows) {
            if(row.source==='Field'&&Number.isFinite(row.value)){
                let [cx,cy] = xy(row).split(',');
                circles.push('<circle cx="'+cx+'" cy="'+cy+'" r="4.5" fill="#f3bf70" stroke="#0c171c" stroke-width="1"/>');
            }else if(row.quality==='Usable'&&Number.isFinite(row.value)){
                if (prev!==null&&row.minute-prev>.51) segments.push([]);
                segments.at(-1).push(xy(row));
                prev=row.minute;
            }else if(segments.at(-1).length){
                segments.push([]);
                prev=null;
            }
        }
        let curve    = segments.filter(points=>points.length).map(points=>'<polyline points="'+points.join(' ')+'" fill="none" stroke="#8de0c1" stroke-width="2.5"/>').join('');
        let withheld = f.rows.filter(row=>row.quality==='Withheld');
        let masks    = withheld.map(row=>'<rect x="'+(10+(row.minute-f.from)/Math.max(1,f.to-f.from)*(width-20)).toFixed(2)+'" y="0" width="'+(0.5/Math.max(1,f.to-f.from)*(width-20)).toFixed(2)+'" height="165" fill="#c78f4c" fill-opacity=".29"/>').join('');
        let cursor   = me.focus?.station===f.station?
            '<line x1="'+(10+(me.focus.minute-f.from)/Math.max(1,f.to-f.from)*(width-20)).toFixed(2)+'" y1="0" x2="'+
            (10+(me.focus.minute-f.from)/Math.max(1,f.to-f.from)*(width-20)).toFixed(2)+'" y2="165" stroke="#edf2e8" stroke-dasharray="4 4"/>':'';
        let svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+width+' '+height+'" preserveAspectRatio="none">'+
            '<rect width="800" height="165" fill="#142b34"/><path d="M0 40H800M0 80H800M0 120H800" stroke="#35515a" stroke-dasharray="3 5"/>'+masks+curve+circles.join('')+cursor+'</svg>';
        let image = e({tag: 'img',cls: 'signal-plot',content: '',attrs: {src:'data:image/svg+xml,'+encodeURIComponent(svg),
            alt:'Trend for '+f.station+' '+f.metric+' from '+fmtTime(f.from)+' to '+fmtTime(f.to)+'. '+withheld.length+' withheld readings. Raw values in the table.'}});
        return d('signal-graphic',image, !curve&&!circles.length?e({tag: 'p',cls: 'signal-plot-note',content: 'No usable readings for this trace and filter.'}):null);
    }

    /**
     * @summary On action for this signal chart.
     * @param {Object} options Inputs for this operation.
     */
    onAction({target,path}) {
        let me = this;

        let action = target?.data?.action??path?.find(row=>row.data?.action)?.data.action;
        if(!action) return;
        let [type,value] = action.split(':');
        if (type==='detail') {
            Neo.Main.setRoute({value:'#/shift/'+(me.focus?.station??(me.frame.station==='All'?'NJ':me.frame.station)),windowId:me.windowId});
        } else {
            me.fire('changeQuery',{type,value});
        }
    }

    /**
     * @summary Render frame for this signal chart.
     */
    renderFrame() {
        let me = this;

        let f = me.frame;
        if(!f) return;
        let stats      = readingSummary(f.rows), focus=me.focus,
              trace    = focus?.station??(f.station==='All'?'NJ':f.station),
              plotRows = trace===(f.station==='All'?'NJ':f.station)?f.plotRows:f.rows.filter(row=>row.station===trace);
        let choice = (value,kind,live)=>btn({label: value,action: kind+':'+value,cls: live?'selected':'quiet',attrs: {'aria-pressed':String(live)}});
        me.vdom.cn=[
            d('signal-heading',d('',e({tag: 'span',cls: 'eyebrow',content: 'EVIDENCE / SYNTHETIC TELEMETRY'}),e({tag: 'h1',cls: '',content: 'Signals lab'})),d('shift-row',e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'Open paged records',attrs: {href:'#/office/signal-records'}}),btn({label: 'Open station on desk',action: 'detail'}))),
            d('signal-summaries',d('',e({tag: 'span',cls: 'eyebrow',content: 'ROWS IN FILTER'}),e({tag: 'strong',cls: '',content: f.rows.length})),
                d('',e({tag: 'span',cls: 'eyebrow',content: 'USABLE'}),e({tag: 'strong',cls: '',content: stats.usable})),
                d('',e({tag: 'span',cls: 'eyebrow',content: 'WITHHELD'}),e({tag: 'strong',cls: '',content: stats.withheld})),
                d('',e({tag: 'span',cls: 'eyebrow',content: 'LATEST USABLE'}),e({tag: 'strong',cls: '',content: stats.last===null?'—':stats.last+' '+byUnit[f.metric]}))),
            d('shift-row',...stations.map(id=>choice(id,'station',f.station===id)),...Array.from(series).map(metric=>choice(metric,'metric',f.metric===metric))),
            d('shift-row',...qualities.map(q=>choice(q,'quality',f.quality===q)),...['All shift','Last 30m','Last 60m'].map(r=>choice(r,'range',f.range===r))),
            e({tag: 'h2',cls: 'signal-trace-label',content: (trace==='NJ'?'North Jetty':trace)+' trace · '+f.metric+' ('+byUnit[f.metric]+')'}),
            me.getGraphic({...f,station:trace,rows:plotRows}),
            focus?d('signal-inspection',e({tag: 'strong',cls: '',content: focus.station+' · '+fmtTime(Math.floor(focus.minute))+(Number.isInteger(focus.minute)?'':':30')}),
                e({tag: 'span',cls: '',content: focus.value===null?'Withheld: no usable number.':focus.value.toFixed(2)+' '+byUnit[focus.metric]+' · '+focus.quality}),
                focus.proof?e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'Trace '+focus.proof.asset,attrs: {href:'#/office/audit-log/'+focus.proof.asset}}):null):
                e({tag: 'p',cls: 'shift-muted',content: 'Select a row in the grid to inspect its exact tick and source.'}),
            d('signal-foot',e({tag: 'time',cls: '',content: fmtTime(f.from)}),e({tag: 'span',cls: '',content: 'Mint line: usable telemetry · amber dot: field sample · amber band: withheld signal'}),e({tag: 'time',cls: '',content: fmtTime(f.to)}))
        ];
        me.update();
    }
}
export default Neo.setupClass(SignalChart);
