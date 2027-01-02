/**
 * A singleton manager to track the currently running effect and control global effect execution.
 * It provides a centralized mechanism for pausing, resuming, and batching effect runs.
 * @class Neo.core.EffectManager
 * @singleton
 */
const EffectManager = {
    /**
     * Callbacks invoked once an outermost pause/flush cycle settles (`pauseCounter === 0` and
     * `pendingFlushes.length === 0`), even when no effects were queued while paused.
     * @member {Set<Function>} afterFlushHooks=new Set()
     * @protected
     */
    afterFlushHooks: new Set(),
    /**
     * A stack to keep track of the currently active effect and its predecessors.
     * @member {Neo.core.Effect[]} effectStack=[]
     * @protected
     */
    effectStack: [],
    /**
     * A counter to manage nested calls to pauseTracking() and resumeTracking(). The active effect collects no
     * dependencies while it is greater than 0. Each effect has its own: push() starts it at 0, pop() restores the
     * outer effect's.
     * @member {Number} trackingPauseCounter=0
     * @protected
     */
    trackingPauseCounter: 0,
    /**
     * The trackingPauseCounter of each effect below the active one, restored by pop().
     * @member {Number[]} trackingPauseStack=[]
     * @protected
     */
    trackingPauseStack: [],

    /**
     * True while dependency tracking is paused for the active effect.
     * @member {Boolean} isTrackingPaused
     * @protected
     */
    get isTrackingPaused() {
        return this.trackingPauseCounter > 0
    },
    /**
     * A counter to manage nested calls to pause() and resume(). Effect execution is
     * paused or batched while this counter is greater than 0.
     * @member {Number} pauseCounter=0
     * @protected
     */
    pauseCounter: 0,
    /**
     * Pending effect sets belonging to outer resume() calls currently executing on the stack.
     * Deleting an effect in dequeue() removes it from both queuedEffects and any outer pending set
     * so an effect already run by an inner flush never replays when control returns to the outer flush.
     * @member {Set<Neo.core.Effect>[]} pendingFlushes=[]
     * @protected
     */
    pendingFlushes: [],
    /**
     * A Set to store unique effects that are triggered while the manager is paused.
     * These effects will be run when resume() is called and the pauseCounter returns to 0.
     * @member {Set<Neo.core.Effect>} queuedEffects=new Set()
     * @protected
     */
    queuedEffects: new Set(),

    /**
     * Registers a cleanup hook invoked once an outermost pause/flush cycle settles (`pauseCounter === 0`
     * and `pendingFlushes.length === 0`), even when no effects were queued during the paused region.
     * @param {Function} fn Callback to invoke after an outermost resume flush completes.
     * @returns {Function} Unregisters this hook.
     */
    addAfterFlushHook(fn) {
        if (typeof fn !== 'function') {
            throw new TypeError('EffectManager.addAfterFlushHook: expected a function')
        }

        let me = this;

        me.afterFlushHooks.add(fn);

        return () => {
            me.afterFlushHooks.delete(fn)
        }
    },

    /**
     * Adds a reactive dependency (`Neo.core.Config` or `{get, isEqual, subscribe}` point) for the active effect,
     * unless dependency tracking is explicitly paused.
     * @param {Neo.core.Config|Object} config The reactive dependency to add.
     */
    addDependency(config) {
        if (!this.isTrackingPaused) {
            this.getActiveEffect()?.addDependency(config)
        }
    },

    /**
     * Removes an effect from the pending flush queue and any active outer flush frames.
     * @param {Neo.core.Effect} effect The effect to dequeue.
     * @protected
     */
    dequeue(effect) {
        let me = this;

        me.queuedEffects.delete(effect);

        for (let i = 0, len = me.pendingFlushes.length; i < len; i++) {
            me.pendingFlushes[i].delete(effect)
        }
    },

    /**
     * Flushes queued effects and runs after-flush hooks once an outermost `resume()` drops `pauseCounter` to zero.
     * @param {Error[]|null} [errors=null] Optional collector array for errors thrown while flushing effects.
     * @protected
     */
    flush(errors=null) {
        let me            = this,
            collectErrors = Array.isArray(errors);

        if (me.queuedEffects.size > 0) {
            let flushThrew = false,
                pending    = me.queuedEffects;

            me.queuedEffects = new Set();
            me.pendingFlushes.push(pending);

            try {
                while (me.pauseCounter === 0 && pending.size > 0) {
                    let effect = pending.values().next().value;

                    pending.delete(effect);

                    if (collectErrors) {
                        try {
                            effect.run()
                        } catch (error) {
                            errors.push(error)
                        }
                    } else {
                        effect.run()
                    }
                }
            } catch (error) {
                flushThrew = true;
                throw error
            } finally {
                me.pendingFlushes.pop();

                if (me.pauseCounter > 0 && pending.size > 0) {
                    let queued = me.queuedEffects;

                    me.queuedEffects = pending;
                    queued.forEach(effect => pending.add(effect))
                }

                if (flushThrew && me.afterFlushHooks.size > 0 && me.pauseCounter === 0 && me.pendingFlushes.length === 0) {
                    me.runAfterFlushHooks(null, true)
                }
            }
        }

        if (me.afterFlushHooks.size > 0 && me.pauseCounter === 0 && me.pendingFlushes.length === 0) {
            me.runAfterFlushHooks(collectErrors ? errors : null, false)
        }
    },

    /**
     * Returns the effect currently at the top of the stack (i.e., the one currently running).
     * @returns {Neo.core.Effect|null}
     */
    getActiveEffect() {
        return this.effectStack[this.effectStack.length - 1]
    },

    /**
     * Checks if the manager is currently flushing queued effects inside `resume()`.
     * @returns {Boolean} True while one or more flush frames are active on `pendingFlushes`.
     */
    isFlushing() {
        return this.pendingFlushes.length > 0
    },

    /**
     * Checks if effect execution is currently paused or batched.
     * @returns {Boolean} True if the pauseCounter is greater than 0.
     */
    isPaused() {
        return this.pauseCounter > 0
    },

    /**
     * Pauses effect execution and begins batching.
     * Each call to pause() increments a counter, allowing for nested control.
     */
    pause() {
        this.pauseCounter++
    },

    /**
     * Disables dependency tracking for the currently active effect until the matching resumeTracking().
     * Each call increments a counter, allowing for nested control.
     * @protected
     */
    pauseTracking() {
        this.trackingPauseCounter++
    },

    /**
     * Pops the current effect from the stack and restores the tracking pause of the effect below it.
     * @returns {Neo.core.Effect|null}
     */
    pop() {
        this.trackingPauseCounter = this.trackingPauseStack.pop() ?? 0;
        return this.effectStack.pop()
    },

    /**
     * Pushes an effect onto the stack. It starts with tracking enabled, whatever the outer effect paused.
     * @param {Neo.core.Effect} effect The effect to push.
     */
    push(effect) {
        this.effectStack.push(effect);
        this.trackingPauseStack.push(this.trackingPauseCounter);
        this.trackingPauseCounter = 0
    },

    /**
     * Queues a unique effect to be run later.
     * @param {Neo.core.Effect} effect The effect to queue.
     * @protected
     */
    queue(effect) {
        this.queuedEffects.add(effect)
    },

    /**
     * @summary Resumes effect execution and flushes queued effects once the pause counter returns to zero.
     *
     * When `errors` is an Array, each throwing effect's error and any after-flush hook error is collected into
     * `errors` instead of aborting so remaining queued sibling effects and cleanup hooks still run. When `errors`
     * is omitted or not an Array, the first thrown error propagates immediately while registered after-flush hooks
     * still run once the outermost flush frame settles.
     * @param {Error[]|null} [errors=null] Optional collector array for errors thrown while flushing effects.
     */
    resume(errors=null) {
        let me = this;

        if (me.pauseCounter > 0 && --me.pauseCounter === 0) {
            if (me.queuedEffects.size > 0 || me.afterFlushHooks.size > 0) {
                me.flush(errors)
            }
        }
    },

    /**
     * Ends the innermost pauseTracking(). Tracking resumes once the outermost pair ends; a call without a matching
     * pause does nothing.
     * @protected
     */
    resumeTracking() {
        if (this.trackingPauseCounter > 0) {
            this.trackingPauseCounter--
        }
    },

    /**
     * Invokes registered after-flush hooks once an outermost pause/flush cycle settles.
     * @param {Error[]|null} [errors=null]     Optional collector array for hook errors during `resume(errors)`.
     * @param {Boolean}      [logErrors=false] True while unwinding from an effect error so hook errors do not mask it.
     * @protected
     */
    runAfterFlushHooks(errors=null, logErrors=false) {
        let me = this;

        if (me.afterFlushHooks.size === 0) {
            return
        }

        let collectErrors = Array.isArray(errors),
            firstError    = null,
            hasFirstError = false;

        for (const hook of [...me.afterFlushHooks]) {
            if (me.afterFlushHooks.has(hook)) {
                try {
                    hook()
                } catch (error) {
                    if (collectErrors) {
                        errors.push(error)
                    } else if (logErrors) {
                        Neo.logError(error)
                    } else if (!hasFirstError) {
                        firstError    = error;
                        hasFirstError = true
                    } else {
                        Neo.logError(error)
                    }
                }
            }
        }

        if (hasFirstError) {
            throw firstError
        }
    }
};

export default Neo.gatekeep(EffectManager, 'Neo.core.EffectManager', () => {
    /**
     * Wraps a function in a batch operation, ensuring that all effects triggered
     * within it are run only once after the function completes.
     * @function Neo.batch
     * @param {Function} fn The function to execute.
     */
    Neo.batch = function(fn) {
        EffectManager.pause();
        try {
            fn()
        } finally {
            // The public resume() method handles running queued effects.
            EffectManager.resume()
        }
    }
});
