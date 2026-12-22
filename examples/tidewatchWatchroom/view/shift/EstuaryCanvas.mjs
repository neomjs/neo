import MotionCanvas from '../../../../src/app/MotionCanvas.mjs';

/**
 * @summary Hosts the OffscreenCanvas worker view and its still fallback.
 * @class Neo.examples.tidewatchWatchroom.view.shift.EstuaryCanvas
 */
class EstuaryCanvas extends MotionCanvas {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.EstuaryCanvas',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['estuary-canvas'],
        /**
         * @member {String} rendererClassName
         */
        rendererClassName:'Neo.examples.tidewatchWatchroom.canvas.Estuary',
        /**
         * @member {String} rendererImportPath Module loaded by the Canvas Worker.
         */
        rendererImportPath:'examples/tidewatchWatchroom/canvas/Estuary.mjs',
        /**
         * @member {*} scene
         * @reactive
         */
        scene_:null,
        /**
         * @member {Boolean} suspended
         * @reactive
         */
        suspended_:false,
        /**
         * @member {Object} _vdom
         */
        _vdom:{tag:'canvas','aria-hidden':'true','data-motion':'still'}
    };

    /**
     * @summary Send the latest scene and motion preferences once the worker surface is ready.
     * @param {*} value    Whether the worker surface is ready.
     * @param {*} oldValue Previous readiness state.
     */
    afterSetIsCanvasReady(value,oldValue) {
        let me = this;

        super.afterSetIsCanvasReady(value,oldValue);
        if(value){me.pushScene();me.pushMotion();me.setVisualStatus('worker')}
    }

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value
     * @param {*} oldValue Previous config value.
     */
    afterSetMounted(value,oldValue) {
        if(value&&this.suspended)this.pause();
        return super.afterSetMounted(value,oldValue);
    }

    /**
     * @summary Forward the scene through the readiness guard.
     */
    afterSetScene() {this.pushScene()}

    /**
     * @summary Keep the worker animation and the DOM motion marker in agreement.
     */
    afterSetStill() {
        let me = this;

        me.pushMotion();
        if(me.vdom){
            me.vdom['data-motion']=me.still?'still':'animated';
            if(me.mounted)me.update();
        }
    }

    /**
     * @summary Pause the worker while this surface is suspended.
     * @param {*} value Whether to suspend the worker surface.
     */
    afterSetSuspended(value) {value?this.pause():this.resume()}

    /**
     * @summary Leave the still fallback visible when canvas setup fails.
     */
    onCanvasLoadFailed() {this.setVisualStatus('fallback')}

    /**
     * @summary Send motion to the canvas owned by this window, not to other Watchroom surfaces.
     */
    pushMotion() {
        let me = this;

        if(me.isCanvasReady)
            me.renderer.setMotion({canvasId:me.getCanvasId(),windowId:me.windowId,still:me.still});
    }

    /**
     * @summary Do not send an empty scene or write to a canvas that is not ready.
     */
    pushScene() {
        let me = this;

        if(me.isCanvasReady&&me.scene)
            me.renderer.setScene({canvasId:me.getCanvasId(),windowId:me.windowId,scene:me.scene});
    }

    /**
     * @summary Mark the visible worker or fallback state on the host.
     * @param {*} status Worker or still-fallback status.
     */
    setVisualStatus(status) {
        let me = this;

        if(me.vdom){me.vdom['data-visual']=status;if(me.mounted)me.update()}
    }
}
export default Neo.setupClass(EstuaryCanvas);
