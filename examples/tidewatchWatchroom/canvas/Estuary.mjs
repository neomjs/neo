import Base from '../../../src/core/Base.mjs';

import EstuaryLogic from './EstuaryLogic.mjs';
import EstuaryLease from './EstuaryLease.mjs';

/** @summary Owns the operations for Estuary. */

const TAU    = 2*Math.PI;
const sheets = {
    shore:[
        'M0 0H270L248 22 230 37 204 45 189 63 172 64 147 89 129 97 113 128 86 137 70 127 49 150 0 161Z',
        'M600 0V99L549 112 526 99 495 113 468 107 448 86 429 92 414 77 395 85 364 67 335 70 313 38 281 24 305 0Z',
        'M0 300V215L30 199 55 203 86 183 114 196 132 173 156 185 178 168 208 186 219 199 241 204 252 225 270 226 292 259 315 264 335 300Z',
        'M600 300H396L384 280 363 263 376 249 365 233 384 215 396 191 429 183 454 160 473 178 506 178 538 164 555 146 600 156Z'
    ],
    origins:{tern:[321,118],heron:[184,125],murre:[473,121]}
};
const historicalColor = {sea:'#211e23',depth:'#3b3330',land:'#352d26',landHot:'#493d2d',edge:'#8d7457',grid:'#66534b',
    water:'#b99370',muted:'#cfb99b',ink:'#f5eede',warn:'#ffbc73',ready:'#ffd59a'};
const color = {
    dark:{sea:'#081c27',depth:'#0c3741',land:'#162925',landHot:'#263e35',edge:'#6d8d71',grid:'#2e5b61',water:'#62d5c7',muted:'#94b1a6',ink:'#d9efe0',warn:'#ffd09a',ready:'#b8ffcf'},
    light:{sea:'#cae4de',depth:'#8cc8c6',land:'#e2e8c9',landHot:'#c9d6ad',edge:'#52674b',grid:'#709795',water:'#285f69',muted:'#365e59',ink:'#133b39',warn:'#873520',ready:'#08513c'}
};

/** Let Neo's worker cleanup dispose scenes even if a popup closes without a final host RPC. */

/**
 * @summary One independently sized surface per Neo window+canvas. No App/DOM lookups in the frame loop.
 * @class Neo.examples.tidewatchWatchroom.canvas.Estuary
 */
class Estuary extends Base {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.canvas.Estuary',
        /**
         * @member {Object} remote Methods exposed to the named Neo worker.
         */
        remote:{app:['initGraph','updateSize','setTheme','setScene','setMotion','pause','resume','clearGraph','stats']},
        /**
         * @member {Boolean} singleton Share this instance within its owning worker.
         */
        singleton:true
    };
    scenes=new Map();
    /**
     * @summary Clear graph for this estuary.
     * @param {*} data The data used by this operation.
     */
    clearGraph(data){this.drop(this.key(data))}

    /**
     * @summary Drop for this estuary.
     * @param {*} key The key used by this operation.
     */
    drop(key) {
        let s = this.scenes.get(key);
        if(!s)return;
        this.scenes.delete(key);
        EstuaryLogic.stop(s);
        s.disposed=true;
        if(s.lease){s.lease.release=null;s.lease.destroy()}
    }

    /**
     * @summary Init graph for this estuary.
     * @param {*} data The data used by this operation.
     */
    initGraph(data) {
        let me = this;

        let {canvasId,windowId} = data, canvas=Neo.currentWorker.canvasWindowMap[canvasId]?.[windowId], key=me.key(data);
        if(!canvas)return;
        me.drop(key);
        let s = EstuaryLogic.sceneData(canvas,windowId);
        if(s.ctx){
            let lease = Neo.create(EstuaryLease, {canvas, canvasId, windowId, release: me.drop.bind(me, key)});
            s.lease=lease;
            me.scenes.set(key,s);
        }
    }

    /**
     * @summary Key for this estuary.
     * @param {Object} options Inputs for this operation.
     */
    key({windowId,canvasId}) {return windowId+'|'+canvasId}

    /**
     * @summary Pause for this estuary.
     * @param {*} data The data used by this operation.
     */
    pause(data){let s=this.scenes.get(this.key(data));if(s){s.paused=true;EstuaryLogic.stop(s)}}

    /**
     * @summary Resume for this estuary.
     * @param {*} data The data used by this operation.
     */
    resume(data){let s=this.scenes.get(this.key(data));if(s){s.paused=false;EstuaryLogic.draw(s)}}

    /**
     * @summary Set motion for this estuary.
     * @param {*} data The data used by this operation.
     */
    setMotion(data) {
        let s = this.scenes.get(this.key(data));if(!s||s.still===data.still)return;
        s.still=data.still;EstuaryLogic.stop(s);
        if(s.still)EstuaryLogic.render(s,performance.now());else EstuaryLogic.draw(s);
    }

    /**
     * @summary Set scene for this estuary.
     * @param {*} data The data used by this operation.
     */
    setScene(data) {
        let s   = this.scenes.get(this.key(data));if(!s)return;
        let old = s.scene;
        s.scene=data.scene;
        if(old?.historical!==s.scene.historical)EstuaryLogic.makeLayer(s);
        s.flow=s.scene.flow;
        if(old?.event!==s.scene.event){
            s.commitAt=performance.now();
            if(s.scene.eventStation&&old)s.pulse={at:s.commitAt,station:s.scene.eventStation};
        }
        if(s.scene.kind==='journal'&&!s.still&&s.id===null&&!s.paused)EstuaryLogic.draw(s);else EstuaryLogic.render(s,performance.now());
    }

    /**
     * @summary Set theme for this estuary.
     * @param {*} data The data used by this operation.
     */
    setTheme(data) {let s=this.scenes.get(this.key(data));if(!s||s.theme===data.theme)return;s.theme=data.theme;EstuaryLogic.makeLayer(s);EstuaryLogic.render(s,performance.now())}

    /**
     * @summary Stats for this estuary.
     * @param {*} data The data used by this operation.
     */
    stats(data){let s=this.scenes.get(this.key(data));return s?{width:s.width,height:s.height,frames:s.frames,revision:s.scene?.revision,
        active:s.scene?.stations?.filter(st=>st.kind==='active').length,still:s.still,paused:s.paused,thread:typeof document==='undefined'?'worker':'main'}:null}

    /**
     * @summary Resizes the canvas to the current viewport and pixel ratio.
     * @param {*} data The data used by this operation.
     */
    updateSize(data) {
        let s = this.scenes.get(this.key(data));
        if(!s||data.width<1||data.height<1)return;
        let ratio = Math.min(2,Math.max(1,data.devicePixelRatio||1));
        if(s.width===data.width&&s.height===data.height&&s.ratio===ratio)return;
        s.width=data.width;s.height=data.height;s.ratio=ratio;s.streaks=s.width<500?95:180;
        s.canvas.width=Math.round(data.width*ratio);s.canvas.height=Math.round(data.height*ratio);
        EstuaryLogic.makeLayer(s);EstuaryLogic.render(s,performance.now());
    }
}
export default Neo.setupClass(Estuary);

export {TAU, sheets, historicalColor, color};
