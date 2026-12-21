import MotionCanvas from '../../../../src/app/MotionCanvas.mjs';

/**
 * @summary Owns estuary canvas in the Tidewatch Watchroom.
 * @class Neo.examples.tidewatchWatchroom.view.shift.EstuaryCanvas
 */
class EstuaryCanvas extends MotionCanvas {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.EstuaryCanvas',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['estuary-canvas'],
        /**
         * @member {String} rendererClassName Configures renderer class name for estuary canvas.
         */
        rendererClassName:'Neo.examples.tidewatchWatchroom.canvas.Estuary',
        /**
         * @member {*} rendererImportPath Configures renderer import path for estuary canvas.
         */
        rendererImportPath:(Neo.config.environment==='development'?'../../':'')+'apps/tidewatch/canvas/Estuary.mjs',
        /**
         * @member {*} scene Configures scene for estuary canvas.
         * @reactive
         */
        scene_:null,
        /**
         * @member {Boolean} suspended Configures suspended for estuary canvas.
         * @reactive
         */
        suspended_:false,
        /**
         * @member {Object} _vdom Configures _vdom for estuary canvas.
         */
        _vdom:{tag:'canvas','aria-hidden':'true','data-motion':'still'}
    };

    /**
     * @summary After set is canvas ready for this estuary canvas.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetIsCanvasReady(value,oldValue) {
        let me = this;

        super.afterSetIsCanvasReady(value,oldValue);
        if(value){me.pushScene();me.pushMotion();me.setVisualStatus('worker')}
    }

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetMounted(value,oldValue) {
        if(value&&this.suspended)this.pause();
        return super.afterSetMounted(value,oldValue);
    }

    /**
     * @summary After set scene for this estuary canvas.
     */
    afterSetScene() {this.pushScene()}

    /**
     * @summary After set still for this estuary canvas.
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
     * @summary After set suspended for this estuary canvas.
     * @param {*} value The value used by this operation.
     */
    afterSetSuspended(value) {value?this.pause():this.resume()}

    /**
     * @summary On canvas load failed for this estuary canvas.
     */
    onCanvasLoadFailed() {this.setVisualStatus('fallback')}

    /**
     * @summary Push motion for this estuary canvas.
     */
    pushMotion() {
        let me = this;

        if(me.isCanvasReady)
            me.renderer.setMotion({canvasId:me.getCanvasId(),windowId:me.windowId,still:me.still});
    }

    /**
     * @summary Push scene for this estuary canvas.
     */
    pushScene() {
        let me = this;

        if(me.isCanvasReady&&me.scene)
            me.renderer.setScene({canvasId:me.getCanvasId(),windowId:me.windowId,scene:me.scene});
    }

    /**
     * @summary Set visual status for this estuary canvas.
     * @param {*} status The status used by this operation.
     */
    setVisualStatus(status) {
        let me = this;

        if(me.vdom){me.vdom['data-visual']=status;if(me.mounted)me.update()}
    }
}
export default Neo.setupClass(EstuaryCanvas);
