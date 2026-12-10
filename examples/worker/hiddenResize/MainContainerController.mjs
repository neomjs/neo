import Controller from '../../../src/controller/Component.mjs';

const alternateSize = {height: 180, width: 380},
      armDelayMs    = 3000,
      initialSize   = {height: 120, width: 240};

/**
 * @summary Coordinates the armed hidden-tab resize, visible control, and window-scoped visibility tracking.
 *
 * Records ResizeObserver receipts with their apply-time and delivery-time visibility states.
 *
 * @class Neo.examples.worker.hiddenResize.MainContainerController
 * @extends Neo.controller.Component
 */
class MainContainerController extends Controller {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.hiddenResize.MainContainerController'
         * @protected
         */
        className: 'Neo.examples.worker.hiddenResize.MainContainerController'
    }

    /**
     * @member {Object|null} appliedRun=null
     * @protected
     */
    appliedRun = null
    /**
     * @member {Number|null} armTimer=null
     * @protected
     */
    armTimer = null
    /**
     * @member {Object} currentSize
     * @protected
     */
    currentSize = {...initialSize}
    /**
     * @member {Object[]} history=[]
     * @protected
     */
    history = []
    /**
     * @member {Object|null} ignoringResetSize=null
     * @protected
     */
    ignoringResetSize = null
    /**
     * @member {Boolean} isHidden=false
     * @protected
     */
    isHidden = false

    /**
     * @summary Applies the next target size from the App Worker and records the visibility state at mutation time.
     * @param {'armed'|'visible'} mode
     * @protected
     */
    applyNextSize(mode) {
        let me = this,
            appliedWhileHidden, armButton, next, status, target;

        if (me.isDestroyed) {
            return
        }

        next               = me.currentSize.width === initialSize.width ? alternateSize : initialSize;
        appliedWhileHidden = me.isHidden;
        target             = me.getReference('resize-target');
        status             = me.getReference('status');
        armButton          = me.getReference('arm-resize');

        // A reset may have been coalesced without a callback. This request now owns the next matching size.
        me.set({
            appliedRun: {
                appliedWhileHidden,
                mode,
                targetHeight: next.height,
                targetWidth : next.width
            },
            currentSize      : {...next},
            ignoringResetSize: null
        });

        target?.set({
            style: {height: `${next.height}px`, width: `${next.width}px`},
            text : `${next.width} × ${next.height} px`
        });

        if (status) {
            if (mode === 'armed' && appliedWhileHidden) {
                status.text = `App Worker resized target to ${next.width} × ${next.height} px while tab was hidden. Waiting for ResizeObserver delivery…`
            } else if (mode === 'armed') {
                status.text = `App Worker resized target to ${next.width} × ${next.height} px while tab was still visible.`
            } else {
                status.text = `Visible control: resized target to ${next.width} × ${next.height} px.`
            }
        }

        if (armButton) {
            armButton.disabled = false
        }
    }

    /**
     * @summary Cleans up pending timers and window-scoped visibility listeners.
     */
    destroy() {
        let me = this;

        clearTimeout(me.armTimer);
        me.armTimer = null;

        Neo.apps[me.windowId]?.un('visibilitychange', me.onWindowVisibilityChange, me);
        super.destroy()
    }

    /**
     * @summary Arms a single resize to run in the App Worker after 3 seconds.
     */
    onArmResizeClick() {
        let me        = this,
            armButton = me.getReference('arm-resize'),
            status    = me.getReference('status');

        clearTimeout(me.armTimer);

        if (armButton) {
            armButton.disabled = true
        }

        if (status) {
            status.text = 'Armed: switch to another tab now. The App Worker will resize the target in 3 seconds.'
        }

        me.armTimer = setTimeout(() => {
            me.armTimer = null;
            me.applyNextSize('armed')
        }, armDelayMs)
    }

    /**
     * @summary Subscribes to this window's own visibility events once mounted.
     */
    onMounted() {
        let me  = this,
            app = Neo.apps[me.windowId];

        app?.on('visibilitychange', me.onWindowVisibilityChange, me);
        me.isHidden = Boolean(Neo.worker.App?.hiddenTick?.isHidden(me.windowId));
        me.updateVisibilityReadout()
    }

    /**
     * @summary Cancels pending armed work and clears the recorded history.
     */
    onResetClick() {
        let me           = this,
            armButton    = me.getReference('arm-resize'),
            target       = me.getReference('resize-target'),
            status       = me.getReference('status'),
            summary      = me.getReference('delivery-summary'),
            historyEmpty = me.getReference('history-empty'),
            historyList  = me.getReference('history-list');

        clearTimeout(me.armTimer);
        me.set({
            appliedRun: null,
            armTimer  : null,
            history   : []
        });

        if (armButton) {
            armButton.disabled = false
        }

        if (me.currentSize.width !== initialSize.width || me.currentSize.height !== initialSize.height) {
            me.set({
                currentSize      : {...initialSize},
                ignoringResetSize: {...initialSize}
            });

            target?.set({
                style: {height: `${initialSize.height}px`, width: `${initialSize.width}px`},
                text : `${initialSize.width} × ${initialSize.height} px`
            })
        } else {
            me.ignoringResetSize = null
        }

        if (status) {
            status.text = 'Ready. Arm a resize and switch tabs, or run a visible resize control.'
        }

        if (summary) {
            summary.text = 'Last delivery: none yet'
        }

        if (historyEmpty) {
            historyEmpty.hidden = false
        }

        if (historyList) {
            historyList.vdom.cn = [];
            historyList.update()
        }
    }

    /**
     * @summary Records real ResizeObserver callbacks and classifies delivery visibility.
     * @param {Object} data
     */
    onTargetResize(data) {
        let me           = this,
            width        = Math.round(data?.borderBoxSize?.inlineSize ?? data?.rect?.width  ?? 0),
            height       = Math.round(data?.borderBoxSize?.blockSize  ?? data?.rect?.height ?? 0),
            observedSize = me.getReference('observed-size'),
            summary      = me.getReference('delivery-summary'),
            status       = me.getReference('status'),
            historyEmpty = me.getReference('history-empty'),
            historyList  = me.getReference('history-list');

        if (observedSize) {
            observedSize.text = `Observed size: ${width} × ${height} px`
        }

        if (me.ignoringResetSize && width === me.ignoringResetSize.width && height === me.ignoringResetSize.height) {
            me.ignoringResetSize = null;
            return
        }

        let run = me.appliedRun,
            observedWhileHidden, outcome;

        if (!run) {
            if (summary && me.history.length === 0) {
                summary.text = 'Initial mount observation recorded (trigger a resize to test delivery).'
            }
            return
        }

        if (width !== run.targetWidth || height !== run.targetHeight) {
            return
        }

        me.appliedRun       = null;
        observedWhileHidden = me.isHidden;

        if (run.appliedWhileHidden && observedWhileHidden) {
            outcome = 'Delivered while hidden'
        } else if (run.appliedWhileHidden && !observedWhileHidden) {
            outcome = 'Delivered after return (not during hidden interval)'
        } else {
            outcome = 'Delivered while visible'
        }

        me.history.push({
            appliedWhileHidden: run.appliedWhileHidden,
            height,
            observedWhileHidden,
            outcome,
            seq               : me.history.length + 1,
            width
        });

        if (summary) {
            summary.text = `Last delivery: ${outcome} (${width} × ${height} px)`
        }

        if (status && run.appliedWhileHidden) {
            status.text = observedWhileHidden
                ? 'Observed resize delivered while the tab was hidden.'
                : 'Browser did not deliver the observation during the hidden interval; delivered after return.'
        }

        if (historyEmpty) {
            historyEmpty.hidden = true
        }

        if (historyList) {
            historyList.vdom.cn = me.history.map(entry => ({
                tag : 'li',
                text: `#${entry.seq} · ${entry.width} × ${entry.height} px · ${entry.outcome} (visibility at callback: ${entry.observedWhileHidden ? 'hidden' : 'visible'})`
            }));
            historyList.update()
        }
    }

    /**
     * @summary Runs an immediate visible resize control on the same target.
     */
    onVisibleResizeClick() {
        let me = this;

        clearTimeout(me.armTimer);
        me.armTimer = null;
        me.applyNextSize('visible')
    }

    /**
     * @summary Updates cached visibility state for this window.
     * @param {Object} data
     */
    onWindowVisibilityChange(data) {
        this.isHidden = Boolean(data?.hidden);
        this.updateVisibilityReadout()
    }

    /**
     * @summary Updates the window visibility readout label.
     * @protected
     */
    updateVisibilityReadout() {
        let readout = this.getReference('visibility-readout');

        if (readout) {
            readout.text = `Window visibility: ${this.isHidden ? 'hidden' : 'visible'}`
        }
    }
}

export default Neo.setupClass(MainContainerController);
