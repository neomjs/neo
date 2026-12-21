import WatchroomBase             from '../../../src/core/Base.mjs';
import {forecastSpan,tideHeight} from '../shift/TideModel.mjs';

/** @summary Owns the operations for Waterline. */
class Waterline extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.canvas.Waterline'
    };

    /**
     * @summary draw Waterline for this Watchroom module.
     * @param {*} s The s used by this operation.
     */
    static drawWaterline(s) {
        let {ctx:g,width:w,height:h,ratio:r} = s, {crest,baseline,closure,baselineClosure,minute}=s.scene;
        let compact                          = w<495;
        g.setTransform(r,0,0,r,0,0);
        g.globalAlpha=1;
        let gradient = g.createLinearGradient(0,0,w,h);
        gradient.addColorStop(0,'#071d28'); gradient.addColorStop(.52,'#0e2931'); gradient.addColorStop(1,'#0c1824');
        g.fillStyle=gradient;g.fillRect(0,0,w,h);
        let x   = t=>plot.left+(w-plot.left-plot.right)*(t-forecastSpan.start)/(forecastSpan.end-forecastSpan.start),
              y = v=>h-plot.bottom-(h-plot.top-plot.bottom)*v/2.5;
        let start = x(forecastSpan.start), end=x(forecastSpan.end), bottom=y(0), rim=y(1.75);
        for(let n of [.5,1,1.5,2,2.5]){
            g.beginPath();g.moveTo(start,y(n));g.lineTo(end,y(n));g.strokeStyle='#284953';g.lineWidth=.65;g.stroke();
            if(n===.5||n===2.5){g.font='10px ui-monospace,monospace';g.fillStyle=quiet;g.fillText(n.toFixed(1),5,y(n)+4)}
        }
        let sample = (crest,offset=0)=>{
            for(let t=forecastSpan.start;t<=forecastSpan.end;t++){
                let px = x(t), py=y(tideHeight(t,crest))+offset;
                if(t===forecastSpan.start)g.moveTo(px,py);else g.lineTo(px,py);
            }
        };
        if(closure<baselineClosure){
            g.fillStyle='#ffae6527';
            g.fillRect(x(closure),plot.top,x(baselineClosure)-x(closure),bottom-plot.top);
            g.fillStyle='#ffb270';
            g.fillRect(x(closure),plot.top,1,bottom-plot.top);
        }
        g.beginPath();sample(crest);g.lineTo(end,bottom);g.lineTo(start,bottom);g.closePath();
        let water = g.createLinearGradient(0,plot.top,0,bottom);
        water.addColorStop(0,'#4de2c477');water.addColorStop(1,'#136c7a19');
        g.fillStyle=water;g.fill();
        g.save();g.clip();g.lineWidth=1;
        for(let n=0;n<10;n++){
            let off = (n*12+(s.still?0:s.time*7))%120;
            g.beginPath();sample(crest,5+off);
            g.strokeStyle=n%3===0?'#64eee028':'#64eee010';g.stroke();
        }
        g.restore();
        g.beginPath();g.moveTo(start,rim);g.lineTo(end,rim);g.setLineDash([3,5]);g.strokeStyle=red;g.lineWidth=1;g.stroke();
        g.beginPath();sample(baseline);g.strokeStyle='#aec3cb';g.lineWidth=1.5;g.stroke();g.setLineDash([]);
        g.beginPath();sample(crest);g.strokeStyle=cyan;g.lineWidth=2;g.stroke();
        if(closure!==baselineClosure){
            g.beginPath();g.arc(x(closure),rim,3.8,0,Math.PI*2);g.fillStyle=red;g.fill();
            g.beginPath();g.arc(x(baselineClosure),rim,2.6,0,Math.PI*2);g.fillStyle='#c2d5da';g.fill();
        }
        if(minute>=forecastSpan.start&&minute<=forecastSpan.end){
            g.beginPath();g.moveTo(x(minute),plot.top);g.lineTo(x(minute),bottom);g.strokeStyle='#f0f9f384';g.lineWidth=1;g.stroke();
            g.beginPath();g.arc(x(minute),y(tideHeight(minute,crest)),3.6,0,Math.PI*2);g.fillStyle='#f7ffec';g.fill();
        }
        g.font='11px ui-monospace,monospace';g.fillStyle=quiet;g.textAlign='center';
        for(let t of compact?[480,525,570,615]:[480,510,540,570,600])g.fillText(
            String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0'),x(t),h-10);
        g.textAlign='start';g.fillStyle=red;g.font='10px ui-monospace,monospace';g.fillText('1.75 m',start+5,rim-7);
        s.frames++;
    }
}
Neo.setupClass(Waterline);

export const {drawWaterline} = Waterline;

const cyan = '#68eed3', red='#ffb270', quiet='#8dadb6';
const plot = {left:32,right:15,top:15,bottom:29};

/** A single worker owns interpolation; the underlying displayed values always come from TideModel. */
