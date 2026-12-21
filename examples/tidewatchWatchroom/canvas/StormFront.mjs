import WatchroomBase from '../../../src/core/Base.mjs';
/** @summary Owns the operations for StormFront. */
class StormFront extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.canvas.StormFront'
    };

    /**
     * @summary wave for this Watchroom module.
     * @param {*} x The x used by this operation.
     * @param {*} y The y used by this operation.
     */
    static wave(x, y) {return (Math.sin(x*.027+y*.043)+.6*Math.cos(x*.059-y*.025))}

    /**
     * @summary noise for this Watchroom module.
     * @param {*} n The n used by this operation.
     */
    static noise(n) {let x=Math.sin((n+9)*745.31)*12338.789;return x-Math.floor(x)}

    /**
     * @summary draw Storm for this Watchroom module.
     * @param {*} s The s used by this operation.
     */
    static drawStorm(s) {
        let {ctx:g,width,height,ratio:r} = s, {paths,sites,selected,rough,lead}=s.scene, W=720,H=340;
        g.setTransform(r*width/W,0,0,r*height/H,0,0);
        g.globalAlpha=1;
        let sea = g.createLinearGradient(0,0,W,H);
        sea.addColorStop(0,'#1d3635');sea.addColorStop(.4,'#102b30');sea.addColorStop(1,'#111b27');
        g.fillStyle=sea;g.fillRect(0,0,W,H);
        g.globalAlpha=.7;
        for(let i=0;i<24;i++){
            g.beginPath();
            for(let x=0;x<=W;x+=6){
                let y = 25+i*14+18*StormFront.wave(x,i*4)+19*Math.sin(x/131+i*.13);
                if(x===0)g.moveTo(x,y);else g.lineTo(x,y);
            }
            g.strokeStyle=i%4===0?'#40615f':'#254a48';g.lineWidth=i%4===0?.85:.6;g.stroke();
        }
        g.globalAlpha=1;
        g.strokeStyle='#89bba32a';g.lineWidth=.6;
        for(let x=0;x<W;x+=40){g.beginPath();g.moveTo(x,0);g.lineTo(x,H);g.stroke()}
        for(let y=0;y<H;y+=40){g.beginPath();g.moveTo(0,y);g.lineTo(W,y);g.stroke()}
        let pathPoints = p=>({x:300+p.mark[0]*73+lead*.9,y:143+p.mark[1]*68,hue:p.id===selected?'#f7dca3':'#7bafa7'});
        let chosen     = paths.find(p=>p.id===selected);
        for(let p of paths.filter(q=>q!==chosen)){
            let {x,y,hue} = pathPoints(p);
            g.beginPath();g.moveTo(14,330);g.quadraticCurveTo(200,254,x,y);
            g.lineWidth=1.2;g.setLineDash([5,4]);g.strokeStyle=hue;g.globalAlpha=.73;g.stroke();
            g.fillStyle=hue;g.beginPath();g.arc(x,y,3,0,TAU);g.fill();
        }
        if(chosen){
            let {x,y,hue} = pathPoints(chosen), t=s.still?0:s.time;
            let fill      = g.createRadialGradient(x,y,10,x,y,145+rough*18);
            fill.addColorStop(0,'#d7e5b075');fill.addColorStop(.45,'#63b29444');fill.addColorStop(1,'#57785b00');
            g.globalAlpha=1;g.fillStyle=fill;g.fillRect(0,0,W,H);
            g.setLineDash([]);
            for(let i=0;i<8;i++){
                let radius = 30+i*(15+rough*1.6)+2*Math.sin(t*.7+i);
                g.beginPath();
                for(let j=0;j<=110;j++){
                    let a  = j/110*TAU, r=radius*(1+.12*Math.sin(a*3+i)+.09*Math.cos(a*2-t*.3));
                    let px = x+r*Math.cos(a),py=y+r*.7*Math.sin(a);
                    if(j===0)g.moveTo(px,py);else g.lineTo(px,py);
                }
                g.globalAlpha=.56-i*.052;g.strokeStyle=i<3?'#ebd1a1':'#a7cbb0';g.lineWidth=i%3===0?1.5:.85;g.stroke();
            }
            for(let i=0;i<100;i++){
                let a  = StormFront.noise(i)*TAU+t*(.07+.07*StormFront.noise(i+300)),rad=15+StormFront.noise(i+105)*150;
                let px = x+rad*Math.cos(a),py=y+.66*rad*Math.sin(a);
                g.globalAlpha=.17+.32*StormFront.noise(i+27);g.strokeStyle='#b9e8ba';g.lineWidth=.6;
                g.beginPath();g.moveTo(px,py);g.lineTo(px-4*Math.sin(a),py+2.6*Math.cos(a));g.stroke();
            }
            g.globalAlpha=1;g.strokeStyle=hue;g.lineWidth=1.8;
            g.beginPath();g.moveTo(14,330);g.quadraticCurveTo(200,254,x,y);g.stroke();
            g.beginPath();g.arc(x,y,5,0,TAU);g.stroke();
        }
        g.setLineDash([]);g.globalAlpha=1;
        for(let site of sites){
            let x = site.x*7.2,y=site.y*3.4, hue=site.risk?'#ffb986':'#92e2b9';
            g.strokeStyle=hue;g.lineWidth=1.3;g.fillStyle='#10242b';
            g.fillRect(x-9,y-9,18,18);g.strokeRect(x-9,y-9,18,18);
            if(site.risk){g.beginPath();g.moveTo(x-3,y+3);g.lineTo(x+3,y-3);g.stroke()}
            else {g.fillStyle=hue;g.beginPath();g.arc(x,y,2,0,TAU);g.fill()}
            g.fillStyle='#e7e9d8';g.font='600 13px ui-monospace, monospace';g.fillText(site.id,x+13,y+4);
        }
        g.fillStyle='#b6c8b7';g.font='12px ui-monospace, monospace';g.fillText('WREN ESTUARY / TRAINING CHART',16,22);
        g.fillText('N ↑',W-55,22);
        s.frames++;
    }
}
Neo.setupClass(StormFront);

export const {drawStorm} = StormFront;

const TAU = Math.PI*2;

/** The raster is a stylized training chart, not geographic or radar data. Paths and station dispositions are application state. */
