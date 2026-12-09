import Base from '../core/Base.mjs';

const motionAttr  = 'data-neo-fullscreen-motion',
      stateSymbol = Symbol('viewportFullscreenState'),
      styleKeys   = ['height', 'left', 'overflow', 'position', 'top', 'width', 'zIndex'];

/**
 * @summary Animates a component smoothly between its inline DOM rectangle and a fixed full-viewport overlay.
 *
 * Captures the host's live bounding box before entering fixed positioning, waits one painted frame via
 * `promiseUpdate()` and `Neo.Main.nextAnimationFrame()`, then transitions geometry over CSS before restoring
 * or clearing inline styles on settle. Respects `Neo.config.prefersReducedMotion` and cancels safely across
 * rapid mid-flight reversals, unmounts, and destruction.
 *
 * @class Neo.mixin.ViewportFullscreen
 * @extends Neo.core.Base
 */
class ViewportFullscreen extends Base {
    static config = {
        /**
         * @member {String} className='Neo.mixin.ViewportFullscreen'
         * @protected
         */
        className: 'Neo.mixin.ViewportFullscreen'
    }

    /**
     * @summary Writes the given inline style map onto the component's VDOM root and backing style configs without
     * dropping unrelated keys, so layout or theme `updateStyle()` passes cannot resurrect superseded keys mid-fullscreen.
     * @param {Object} styles
     * @protected
     */
    applyViewportFullscreenStyle(styles) {
        let me   = this,
            root = me.getVdomRoot();

        root.style = root.style || {};
        Object.assign(root.style, styles);

        if (me._style) {
            Object.assign(me._style, styles)
        }

        if (me._wrapperStyle && root === me.vdom) {
            Object.assign(me._wrapperStyle, styles)
        }
    }

    /**
     * @summary Cancels any in-flight fullscreen geometry transition and restores prior inline style keys.
     * @protected
     */
    clearViewportFullscreenTransition() {
        let me    = this,
            state = me[stateSymbol];

        if (!state) return;

        state.transitionId++;

        if (state.active) {
            me.restoreViewportFullscreenStyle(state.savedStyle)
        }

        me.getVdomRoot()[motionAttr] = null;
        state.active     = false;
        state.rect       = null;
        state.savedStyle = null
    }

    /**
     * @summary Returns or initializes per-instance fullscreen transition state on a private symbol slot.
     * @returns {Object}
     * @protected
     */
    getViewportFullscreenState() {
        let me = this;

        return me[stateSymbol] || (me[stateSymbol] = {
            active      : false,
            rect        : null,
            savedStyle  : null,
            transitionId: 0
        })
    }

    /**
     * @summary Reports whether the component is currently held in an active or collapsing fullscreen overlay.
     * @returns {Boolean}
     */
    isViewportFullscreenActive() {
        return Boolean(this[stateSymbol]?.active)
    }

    /**
     * @summary Restores each transition-managed inline style key to its pre-fullscreen value or `null`.
     * @param {Object|null} savedStyle
     * @protected
     */
    restoreViewportFullscreenStyle(savedStyle) {
        let restored = {};

        for (let key of styleKeys) {
            restored[key] = savedStyle?.[key] ?? null
        }

        this.applyViewportFullscreenStyle(restored)
    }

    /**
     * @summary Snapshots pre-fullscreen values of transition-managed inline style keys from the VDOM root.
     * @returns {Object}
     * @protected
     */
    snapshotViewportFullscreenStyle() {
        let me       = this,
            root     = me.getVdomRoot(),
            style    = root.style || {},
            snapshot = {};

        for (let key of styleKeys) {
            let value = style[key];

            if (value == null && (key === 'height' || key === 'width')) {
                let configured = key === 'height' ? me.configuredHeight : me.configuredWidth;
                value = configured ?? (typeof root[key] === 'number' ? root[key] + 'px' : root[key] ?? null)
            }

            snapshot[key] = value ?? null
        }

        return snapshot
    }

    /**
     * @summary Expands or collapses the component between its inline rect and the viewport.
     * @param {Object}   data
     * @param {Number}   [data.duration=300]  Transition duration in milliseconds matching the component CSS.
     * @param {Boolean}  data.fullscreen      Target fullscreen state (`true` expands, `false` collapses).
     * @param {Boolean}  [data.keepFixed=false] Retain fixed viewport inline styles after expand settles.
     * @param {Function} [data.onApplyState]  Called synchronously to project component VDOM state into the frame.
     * @param {Function} [data.onEnterStart]  Called immediately after the pinned enter frame paints.
     * @param {Function} [data.onSettled]     Called once the target state settles (or immediately when un-animated).
     * @param {Number}   [data.zIndex=103]    Fixed overlay `z-index` applied during transition (and when `keepFixed`).
     * @returns {Promise<void>}
     * @protected
     */
    async transitionViewportFullscreen({
        duration = 300,
        fullscreen,
        keepFixed = false,
        onApplyState,
        onEnterStart,
        onSettled,
        zIndex = 103
    }) {
        let me         = this,
            state      = me.getViewportFullscreenState(),
            root       = me.getVdomRoot(),
            {windowId} = me,
            token      = ++state.transitionId,
            active     = () => me.mounted && !me.isDestroyed && me.windowId === windowId && state.transitionId === token;

        let applyInstant = () => {
            root[motionAttr] = null;

            if (fullscreen) {
                if (!state.active) {
                    state.savedStyle = me.snapshotViewportFullscreenStyle();
                    state.active     = true
                }

                if (keepFixed) {
                    me.applyViewportFullscreenStyle({
                        height  : '100dvh',
                        left    : '0px',
                        overflow: state.savedStyle?.overflow ?? null,
                        position: 'fixed',
                        top     : '0px',
                        width   : '100%',
                        zIndex
                    })
                } else {
                    me.restoreViewportFullscreenStyle(null)
                }
            } else {
                if (state.active) {
                    me.restoreViewportFullscreenStyle(state.savedStyle)
                }

                state.active     = false;
                state.rect       = null;
                state.savedStyle = null
            }

            onApplyState?.();
            if (me.mounted) me.update();
            onSettled?.()
        };

        if (!me.mounted || Neo.config.prefersReducedMotion || (!fullscreen && !state.rect)) {
            applyInstant();
            return
        }

        try {
            let rect = await me.getDomRect();

            if (!active()) return;

            if (!rect || rect.width <= 0 || rect.height <= 0) {
                applyInstant();
                return
            }

            if (fullscreen) {
                if (!state.active) {
                    state.savedStyle = me.snapshotViewportFullscreenStyle();
                    state.rect       = rect;
                    state.active     = true
                }

                root[motionAttr] = null;
                me.applyViewportFullscreenStyle({
                    height  : rect.height + 'px',
                    left    : rect.x + 'px',
                    overflow: 'hidden',
                    position: 'fixed',
                    top     : rect.y + 'px',
                    width   : rect.width + 'px',
                    zIndex
                });
                onApplyState?.();
                await me.promiseUpdate();
                if (!active()) return;

                onEnterStart?.();
                await Neo.Main.nextAnimationFrame({windowId});
                if (!active()) return;

                root[motionAttr] = 'true';
                me.applyViewportFullscreenStyle({
                    height  : '100dvh',
                    left    : '0px',
                    overflow: 'hidden',
                    position: 'fixed',
                    top     : '0px',
                    width   : '100%',
                    zIndex
                });
                await me.promiseUpdate();
                if (!active()) return;

                await me.timeout(duration);
                if (!active()) return;

                root[motionAttr] = null;

                if (keepFixed) {
                    me.applyViewportFullscreenStyle({overflow: state.savedStyle?.overflow ?? null})
                } else {
                    me.restoreViewportFullscreenStyle(null)
                }

                await me.promiseUpdate();
                if (!active()) return;

                if (!onEnterStart) onSettled?.()
            } else {
                let targetRect = state.rect;

                root[motionAttr] = null;
                me.applyViewportFullscreenStyle({
                    height  : rect.height + 'px',
                    left    : rect.x + 'px',
                    overflow: 'hidden',
                    position: 'fixed',
                    top     : rect.y + 'px',
                    width   : rect.width + 'px',
                    zIndex
                });
                await me.promiseUpdate();
                if (!active()) return;

                await Neo.Main.nextAnimationFrame({windowId});
                if (!active()) return;

                root[motionAttr] = 'true';
                me.applyViewportFullscreenStyle({
                    height  : targetRect.height + 'px',
                    left    : targetRect.x + 'px',
                    overflow: 'hidden',
                    position: 'fixed',
                    top     : targetRect.y + 'px',
                    width   : targetRect.width + 'px',
                    zIndex
                });
                await me.promiseUpdate();
                if (!active()) return;

                await me.timeout(duration);
                if (!active()) return;

                root[motionAttr] = null;
                me.restoreViewportFullscreenStyle(state.savedStyle);
                state.active     = false;
                state.rect       = null;
                state.savedStyle = null;
                onApplyState?.();
                await me.promiseUpdate();
                if (!active()) return;

                onSettled?.()
            }
        } catch (error) {
            if (error !== Neo.isDestroyed && !Neo.currentWorker.isDeparture(error, windowId)) {
                throw error
            }
        }
    }
}

export default Neo.setupClass(ViewportFullscreen);
