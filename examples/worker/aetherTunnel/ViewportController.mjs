import Component from '../../../src/controller/Component.mjs';

/**
 * @summary Controller for Aether Tunnel's 3-second main-thread freeze survival proof and 10 Hz clock cadence.
 *
 * Keeps the main-thread clock readout and `Neo.main.addon.MainThreadBlocker` freeze proof coordinated
 * with `TunnelViewport`'s Play/Pause and Across-the-Desk states without bloating `Viewport.mjs`.
 *
 * @class Neo.examples.worker.aetherTunnel.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.ViewportController'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.ViewportController'
    }

    /**
     * @member {Number} blockDuration=3000
     * @protected
     */
    blockDuration = 3000
    /**
     * @member {Number|null} clockTimer=null
     * @protected
     */
    clockTimer = null
    /**
     * @member {Boolean} isFreezing=false
     * @protected
     */
    isFreezing = false

    /**
     * @summary Stops the 10 Hz page clock timer before destroying the controller.
     * @param {...*} args
     */
    destroy(...args) {
        this.stopPageClock();
        super.destroy(...args)
    }

    /**
     * @summary Returns a shared-epoch high-resolution timestamp in ms aligned across App and Canvas workers.
     * @returns {Number}
     * @protected
     */
    nowEpoch() {
        return (performance.timeOrigin || 0) + performance.now()
    }

    /**
     * @summary Starts the 10 Hz page clock on primary bench boots and aligns the Freeze button with Play/Pause.
     * @protected
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me   = this,
            view = me.component;

        if (!view || view.isPopupDesk || view.deskMode) {
            return
        }

        me.syncFreezeButton();
        me.startPageClock()
    }

    /**
     * @summary Blocks only the page main thread for 3 seconds while `Neo.worker.Canvas` keeps solving Navier-Stokes steps and painting live frames.
     *
     * Declines cleanly while the tunnel is paused so Freeze never overrides the user's Pause state.
     * Bounds counted worker frames, solver steps, and clock arrivals strictly to the mathematically guaranteed
     * inside-stall intersection `[tResolve - blocked, tDispatch + blocked]`.
     *
     * @param {Object} [data={}]
     * @returns {Promise<void>}
     */
    async onFreezeClick({component}={}) {
        let me        = this,
            view      = me.component,
            canvas    = me.getReference('tunnel'),
            hint      = me.getReference('hint'),
            badge     = me.getReference('worker-badge'),
            windowId  = view?.windowId,
            duration  = me.blockDuration,
            updates   = Neo.manager.VDomUpdate,
            threshold = updates?.watchdogThreshold ?? 5000;

        if (me.isFreezing || !canvas || !windowId || view?.deskMode) {
            return
        }

        if (!view.settings.playing) {
            if (hint && !hint.isDestroyed) {
                hint.text = 'Simulation is paused — press Play before running the 3 s main-thread freeze proof.'
            }
            me.syncFreezeButton();
            return
        }

        me.isFreezing = true;
        me.syncFreezeButton();

        if (updates) {
            updates.watchdogThreshold = Math.max(threshold, duration * 2)
        }

        let armed    = false,
            finished = false;

        try {
            if (component && !component.isDestroyed) {
                component.disabled = true
            }

            if (hint && !hint.isDestroyed) {
                hint.text = `Freezing main thread for ${(duration / 1000).toFixed(1)} s — watch the WebGL2 Navier-Stokes tunnel keep flowing while the main-thread clock stalls…`
            }

            await me.timeout(80);
            await canvas.announceBlock();
            armed = true;

            let tDispatch           = me.nowEpoch(),
                {duration: blocked} = await Neo.main.addon.MainThreadBlocker.block({duration, windowId}),
                tResolve            = me.nowEpoch(),
                stats               = await canvas.finishBlock({end: tDispatch + blocked, start: tResolve - blocked});

            finished = true;

            if (!stats || view.isDestroyed) {
                return
            }

            if (hint && !hint.isDestroyed) {
                hint.vdom['data-freeze-result'] = JSON.stringify({
                    blockedMs  : Math.round(blocked),
                    blockFrames: stats.blockFrames,
                    blockSteps : stats.blockSteps,
                    clockGap   : stats.clockGap,
                    clockWrites: stats.clockWrites,
                    fps        : stats.fps,
                    overlapMs  : stats.overlapMs,
                    stepCount  : stats.stepCount
                });
                hint.text = stats.overlapMs > 0
                    ? `Main thread frozen for ${(blocked / 1000).toFixed(1)} s (${(stats.overlapMs / 1000).toFixed(2)} s verified overlap) — Canvas Worker painted ${stats.blockFrames} frames & ${stats.blockSteps} solver steps (${stats.fps} fps, clock max gap ${stats.clockGap} ms).`
                    : `Main thread blocked for ${(blocked / 1000).toFixed(1)} s, but delivery delay left 0 ms proven overlap with the worker recording window.`
            }

            if (badge && !badge.isDestroyed) {
                badge.text = `Canvas Worker · ${stats.fps} fps · ${stats.steps} steps · ${stats.fallback ? 'CPU' : 'WebGL2'}`
            }
        } finally {
            if (armed && !finished && !canvas.isDestroyed) {
                canvas.finishBlock({end: 0, start: 0}).catch(() => {})
            }

            me.isFreezing = false;

            if (updates) {
                updates.watchdogThreshold = threshold
            }

            if (component && !component.isDestroyed) {
                component.disabled = !view?.settings?.playing
            }

            me.syncFreezeButton()
        }
    }

    /**
     * @summary Starts the 10 Hz main-thread clock readout and worker-channel ping cadence for the freeze proof.
     * @protected
     */
    startPageClock() {
        let me = this;

        if (me.clockTimer !== null) {
            return
        }

        me.tickPageClock();
        me.clockTimer = setInterval(() => {
            me.tickPageClock()
        }, 100)
    }

    /**
     * @summary Stops the 10 Hz main-thread clock timer cleanly when entering Desk mode or destroying.
     * @protected
     */
    stopPageClock() {
        let me = this;

        if (me.clockTimer !== null) {
            clearInterval(me.clockTimer);
            me.clockTimer = null
        }
    }

    /**
     * @summary Keeps the Freeze button disabled whenever the tunnel is paused or a freeze proof is active.
     * @protected
     */
    syncFreezeButton() {
        let me   = this,
            view = me.component,
            btn  = me.getReference('freeze-btn');

        if (btn && !btn.isDestroyed) {
            btn.disabled = Boolean(me.isFreezing || !view?.settings?.playing)
        }
    }

    /**
     * @summary Emits one 10 Hz DOM clock update and forwards the timestamp to `TunnelCanvas` to measure worker-channel continuity.
     * @protected
     */
    tickPageClock() {
        let me    = this,
            clock = me.getReference('page-clock'),
            now   = new Date(),
            time  = `${now.toTimeString().slice(0, 8)}.${Math.floor(now.getMilliseconds() / 100)}`;

        if (clock && !clock.isDestroyed) {
            clock.text = `Main Thread ${time}`
        }

        me.getReference('tunnel')?.setClock?.(time)
    }
}

export default Neo.setupClass(ViewportController);
