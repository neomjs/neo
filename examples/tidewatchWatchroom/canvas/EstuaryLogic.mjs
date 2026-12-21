import WatchroomBase     from '../../../src/core/Base.mjs';
import {drawWaterline}   from './Waterline.mjs';
import {drawStorm}       from './StormFront.mjs';
import {TAU}             from './Estuary.mjs';
import {sheets}          from './Estuary.mjs';
import {historicalColor} from './Estuary.mjs';
import {color}           from './Estuary.mjs';

/** @summary Estuary Logic for the Tidewatch Watchroom. */
class EstuaryLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.canvas.EstuaryLogic'
    };

    /**
     * @summary seed for this Watchroom module.
     * @param {*} i The i used by this operation.
     */
    static seed(i) {let f=Math.sin(i*129.41+73.2)*43831.147; return f-Math.floor(f)}

    /**
     * @summary frame for this Watchroom module.
     * @param {*} cb The cb used by this operation.
     */
    static frame(cb) {return (typeof requestAnimationFrame==='function'?requestAnimationFrame(cb):setTimeout(()=>cb(performance.now()),33))}

    /**
     * @summary cancel for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static cancel(id) {return (typeof cancelAnimationFrame==='function'?cancelAnimationFrame(id):clearTimeout(id))}

    /**
     * @summary theme Of for this Watchroom module.
     * @param {*} s The s used by this operation.
     */
    static themeOf(s) {return (s.scene?.historical?historicalColor:color[s.theme]??color.dark)}

    /**
     * @summary river for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.x The x used by this operation.
     * @param {*} options.i The i used by this operation.
     * @param {*} options.t The t used by this operation.
     */
    static river({x, i, t}) {
        return 156+40*Math.sin(x/95+0.28)+i*4.5+3.1*Math.sin(x/27+t*0.65+i*.32);
    }

    /**
     * @summary trace for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.ctx The ctx used by this operation.
     * @param {*} options.x The x used by this operation.
     * @param {*} options.y The y used by this operation.
     * @param {*} options.r The r used by this operation.
     */
    static trace({ctx, x, y, r}) {
        ctx.beginPath();
        ctx.arc(x,y,r,0,TAU);
    }

    /**
     * @summary route for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.ctx The ctx used by this operation.
     * @param {*} options.ox The ox used by this operation.
     * @param {*} options.oy The oy used by this operation.
     * @param {*} options.x The x used by this operation.
     * @param {*} options.y The y used by this operation.
     * @param {*} options.selected The selected used by this operation.
     */
    static route({ctx, ox, oy, x, y, selected}) {
        ctx.beginPath();
        ctx.moveTo(ox,oy);
        ctx.quadraticCurveTo((ox+x)/2,(oy+y)/2+(selected?18:12),x,y);
    }

    /**
     * @summary make Layer for this Watchroom module.
     * @param {*} s The s used by this operation.
     */
    static makeLayer(s) {
        if(!s.width||!s.height) return;
        let c     = EstuaryLogic.themeOf(s), ratio=s.ratio;
        let layer = new OffscreenCanvas(s.canvas.width,s.canvas.height), g=layer.getContext('2d');
        if (!g) return;
        s.layer=layer;
        g.setTransform(ratio*s.width/600,0,0,ratio*s.height/300,0,0);
        let water = g.createLinearGradient(0,0,600,300);
        water.addColorStop(0,c.sea); water.addColorStop(.57,c.depth); water.addColorStop(1,c.sea);
        g.fillStyle=water; g.fillRect(0,0,600,300);
        let shore = g.createLinearGradient(0,0,470,380);
        shore.addColorStop(0,c.landHot);shore.addColorStop(1,c.land);
        for(let shape of s.shore){
            g.save();
            g.clip(shape);
            g.fillStyle=shore;g.fillRect(0,0,600,300);
            g.globalAlpha=.28;g.strokeStyle=c.edge;g.lineWidth=.25;g.beginPath();
            for(let l=-270;l<630;l+=4.5){g.moveTo(l,310);g.lineTo(l+300,0)}
            g.stroke();g.restore();
            g.strokeStyle=c.edge;g.lineWidth=.65;g.stroke(shape);
        }
        g.globalAlpha=.35;
        g.strokeStyle=c.grid;g.lineWidth=.4;g.beginPath();
        for(let i=0;i<600;i+=30){g.moveTo(i,0);g.lineTo(i,300)}
        for(let i=0;i<300;i+=30){g.moveTo(0,i);g.lineTo(600,i)}
        g.stroke();g.globalAlpha=1;
        g.font='7px monospace';g.fillStyle=c.muted;g.globalAlpha=.8;
        for(let i=0;i<6;i++)g.fillText('W-'+(31+i),13+i*108,290);
        g.fillText('N',574,18);
        g.beginPath();g.moveTo(576,22);g.lineTo(576,38);g.moveTo(573,27);g.lineTo(576,22);g.lineTo(579,27);g.strokeStyle=c.muted;g.stroke();
        g.setLineDash([2,4]);g.strokeStyle=c.grid;g.lineWidth=.68;g.beginPath();g.moveTo(22,137);g.bezierCurveTo(161,187,344,71,576,153);g.stroke();
    }

    /**
     * @summary draw Journal for this Watchroom module.
     * @param {*} s The s used by this operation.
     * @param {*} now The now used by this operation.
     */
    static drawJournal(s, now) {
        let {ctx:g,width:w,height:h,ratio} = s,c=EstuaryLogic.themeOf(s), journal=s.scene?.journal??[];
        g.setTransform(ratio,0,0,ratio,0,0);
        g.fillStyle=c.sea;
        g.fillRect(0,0,w,h);
        g.strokeStyle=c.grid;g.globalAlpha=.9;g.lineWidth=1;
        g.beginPath();
        for(let i=0;i<w;i+=22){g.moveTo(i,0);g.lineTo(i,h)}
        g.moveTo(0,h/2);g.lineTo(w,h/2);g.stroke();
        if(journal.length){
            let count = journal.length;
            let x     = i=>36+(w-72)*(i+1)/(count+1);
            for(let i=0;i<count;i++){
                let item = journal[i], key=item.key, isLast=i===count-1, col=key==='sample'||key==='clear'?c.ready:key==='clock'?c.muted:c.water;
                let px   = x(i), hi=Math.min(h*.28,key==='sample'?26:key==='clock'?9:18);
                g.fillStyle=col;g.globalAlpha=isLast?1:.75;
                g.fillRect(px-1.5,h/2-hi,3,hi*2);
                if(isLast&&!s.still){
                    let phase = (now-s.commitAt)/1300;
                    if(phase<1&&phase>=0){g.strokeStyle=col;g.globalAlpha=1-phase;EstuaryLogic.trace({ctx: g,x: px,y: h/2,r: 5+18*phase});g.stroke()}
                }
            }
        }
        g.globalAlpha=1;
        s.frames++;
    }

    /**
     * @summary render for this Watchroom module.
     * @param {*} s The s used by this operation.
     * @param {*} now The now used by this operation.
     */
    static render(s, now) {
        if(!s.ctx||!s.width||!s.height)return;
        if(s.scene?.kind==='storm'){drawStorm(s);return}
        if(s.scene?.kind==='tide'){drawWaterline(s);return}
        if(s.scene?.kind==='journal'){EstuaryLogic.drawJournal(s,now);return}
        if(!s.layer)return;
        let {ctx:g,ratio,canvas} = s,c=EstuaryLogic.themeOf(s), time=s.still?0:s.time;
        g.setTransform(1,0,0,1,0,0);g.globalAlpha=1;g.drawImage(s.layer,0,0);
        g.setTransform(ratio*s.width/600,0,0,ratio*s.height/300,0,0);
        g.save();g.clip(s.water,'evenodd');
        let flow = s.flow;
        g.lineWidth=.46;g.strokeStyle=c.water;
        for(let n=-13;n<=13;n++){
            g.globalAlpha=n%4===0?.37:.18;
            g.beginPath();
            for(let x=0;x<=600;x+=6){let y=EstuaryLogic.river({x,i: n,t: time})+(flow<0?-2:2);if(x===0)g.moveTo(x,y);else g.lineTo(x,y)}
            g.stroke();
        }
        g.lineCap='round';g.lineWidth=.9;
        for(let i=0;i<s.streaks;i++){
            let d = s.debris[i*4], row=s.debris[i*4+1], speed=s.debris[i*4+2], trail=s.debris[i*4+3];
            let x = ((d+time*speed*flow)%620+620)%620-10,xPrev=x-trail*flow;
            g.strokeStyle=i%13===0?c.ready:c.water;g.globalAlpha=.18+(i%11)*.057;
            g.beginPath();g.moveTo(xPrev,EstuaryLogic.river({x: xPrev,i: row,t: time}));g.lineTo(x,EstuaryLogic.river({x,i: row,t: time}));g.stroke();
        }
        g.restore();
        for(let station of s.scene?.stations??[]){
            let {id,x,y,kind,crew} = station, hue=kind==='alert'||kind==='replan'||kind==='tide-closed'?c.warn:kind==='active'||kind==='returned'?c.ready:c.ink, selected=id===s.scene.selected;
            let origin             = sheets.origins[crew];
            if(origin&&(kind==='active'||kind==='returned'||kind==='planned')){
                let [ox,oy] = origin;
                g.strokeStyle=c.ready;g.lineWidth=selected?1.4:.75;g.globalAlpha=kind==='planned'?.42:.74;
                g.setLineDash(kind==='active'?[6,6]:kind==='returned'?[]:[2,4]);
                g.lineDashOffset=kind==='active'?-time*18:0;
                EstuaryLogic.route({ctx: g,ox,oy,x,y,selected});g.stroke();g.setLineDash([]);
            }
            g.fillStyle=hue;g.strokeStyle=hue;g.lineWidth=.9;g.globalAlpha=1;
            if(kind==='alert'||kind==='replan'||kind==='tide-closed'){
                g.beginPath();g.moveTo(x,y-5);g.lineTo(x+5,y);g.lineTo(x,y+5);g.lineTo(x-5,y);g.closePath();g.stroke();
                if(kind==='tide-closed'){g.beginPath();g.moveTo(x-3,y+3);g.lineTo(x+3,y-3);g.stroke()}
            }else {EstuaryLogic.trace({ctx: g,x,y,r: kind==='active'||selected?3.5:2.1});g.fill()}
            if(kind==='active'||selected){
                g.globalAlpha=.48;EstuaryLogic.trace({ctx: g,x,y,r: 7});g.stroke();
            }
            if(!s.still&&s.pulse?.station===id){
                let age = (now-s.pulse.at)/1700;
                if(age>=0&&age<1){
                    g.globalAlpha=.85*(1-age);g.lineWidth=1.1;EstuaryLogic.trace({ctx: g,x,y,r: 7+age*38});g.stroke();
                    if(s.scene.eventKind==='sample'){
                        let q = 1-Math.pow(1-age,2), px=x+(321-x)*q,py=y+(118-y)*q;
                        g.strokeStyle=c.ready;g.globalAlpha=.68*(1-age);
                        g.beginPath();g.moveTo(x,y);g.lineTo(px,py);g.stroke();
                        g.globalAlpha=1-age*.74;g.fillStyle=c.ready;
                        EstuaryLogic.trace({ctx: g,x: px,y: py,r: 4.2});g.fill();
                    }
                }
            }
        }
        g.globalAlpha=1;
        s.frames++;
    }

    /**
     * @summary draw for this Watchroom module.
     * @param {*} s The s used by this operation.
     * @param {*} now The now used by this operation.
     */
    static draw(s, now=performance.now()) {
        if(s.disposed||s.paused)return;
        if(s.last) s.time+=Math.min(.05,Math.max(0,(now-s.last)/1000));
        s.last=now;
        EstuaryLogic.render(s,now);
        if(!s.still&&s.id===null&&(s.scene?.kind!=='journal'||now-s.commitAt<1400)) s.id=EstuaryLogic.frame(t=>{s.id=null;EstuaryLogic.draw(s,t)});
    }

    /**
     * @summary stop for this Watchroom module.
     * @param {*} s The s used by this operation.
     */
    static stop(s) {if(s.id!==null)EstuaryLogic.cancel(s.id);s.id=null;s.last=0}

    /**
     * @summary scene Data for this Watchroom module.
     * @param {*} canvas The canvas used by this operation.
     * @param {*} windowId The window id used by this operation.
     */
    static sceneData(canvas, windowId) {
        let shore = sheets.shore.map(d=>new Path2D(d)), water=new Path2D('M0 0H600V300H0Z'), debris=new Float32Array(180*4);
        for(let path of shore)water.addPath(path);
        for(let i=0;i<180;i++){let j=i*4;debris[j]=EstuaryLogic.seed(i)*620;debris[j+1]=EstuaryLogic.seed(i+1009)*28-14;debris[j+2]=13+EstuaryLogic.seed(i+3015)*21;debris[j+3]=1.5+EstuaryLogic.seed(i+2031)*5}
        return {canvas,windowId,shore,water,debris,id:null,ctx:canvas.getContext('2d',{alpha:false}),width:0,height:0,ratio:1,theme:'dark',still:true,
            last:0,time:0,frames:0,commitAt:0,paused:false,disposed:false,flow:1,streaks:180};
    }
}
Neo.setupClass(EstuaryLogic);

export default EstuaryLogic;
