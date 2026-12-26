import DomAccess from '../DomAccess.mjs';

/**
 * @summary Gesture-local DOM resizing owned by the main-thread DragDrop addon.
 *
 * Pointer frames mutate only the registered target's outer layout node. The App Worker receives
 * one terminal size and remains the durable `wrapperStyle` authority. Cancellation restores the
 * exact inline properties captured at gesture start.
 * @class Neo.main.draggable.Resize
 */
class Resize {
    /**
     * The native gesture identity retained so a late registration can still capture start geometry.
     * @member {Object|null} gesture=null
     * @protected
     */
    gesture = null

    /**
     * Resize descriptors keyed by DragZone root id.
     * @member {Object} registrations
     * @protected
     */
    registrations = {}

    /**
     * One opt-in terminal whose pixels await the App Worker's semantic commit verdict.
     * @member {Object|null} pendingTerminal=null
     * @protected
     */
    pendingTerminal = null

    /**
     * Monotonic identity for worker-settled terminals. A stale response can never settle a
     * successor gesture which happens to address the same zone and target.
     * @member {Number} settlementGeneration=0
     * @protected
     */
    settlementGeneration = 0

    /**
     * Active transient preview state.
     * @member {Object|null} state=null
     * @protected
     */
    state = null

    /**
     * The ms a pointer may rest before its release and still release its stroke. A longer rest ends the stroke the
     * release velocity measures, so a drag that stopped before its release measures 0.
     * @member {Number} velocityRestTime=40
     */
    velocityRestTime = 40

    /**
     * The px a frame may move and still count as rest, so release jitter is neither motion nor a reversal.
     * @member {Number} velocitySlop=1
     */
    velocitySlop = 1

    /**
     * The ms before a terminal over which its release velocity is measured.
     * @member {Number} velocityWindow=100
     */
    velocityWindow = 100

    /**
     * @returns {Boolean}
     */
    get active() {
        return Boolean(this.state)
    }

    /**
     * @summary Resolves one computed CSS bound into pixels against its owning layout axis.
     *
     * Computed styles resolve absolute units such as `rem` to pixels, but percentage min/max values
     * remain percentages. Treating `50%` as the number 50 silently turns a half-workspace ceiling into
     * a 50px ceiling, so percentages are resolved explicitly against the measured parent layout box.
     * @param {String} value      Computed CSS property value.
     * @param {Number} parentSize Parent layout extent on the resize axis.
     * @returns {Number} Pixel bound, or `NaN` when no finite bound exists.
     * @protected
     * @static
     */
    static resolveCssBound(value, parentSize) {
        let source = String(value ?? '').trim(),
            number = Number.parseFloat(source);

        if (!Number.isFinite(number)) return Number.NaN;

        return source.endsWith('%') ? parentSize * number / 100 : number
    }

    /**
     * Applies one pointer frame without crossing the worker boundary. A registered counter target
     * receives the complementary size in the same frame, so the pair total is conserved on this
     * thread by construction — the worker never sees a drifting intermediate.
     * @param {Object} data
     * @returns {Number|null}
     */
    apply(data) {
        let me               = this,
            {gesture, state} = me;

        if (gesture) {
            const clientX = Number(data.clientX),
                  clientY = Number(data.clientY);

            Number.isFinite(clientX) && (gesture.latestClientX = clientX);
            Number.isFinite(clientY) && (gesture.latestClientY = clientY)
        }

        if (!state) return null;

        const coordinate = Number(data[state.coordinate]);

        if (!Number.isFinite(coordinate)) return null;

        me.recordSample(state, coordinate, Number.isFinite(data.timeStamp) ? data.timeStamp : data.originalEvent?.timeStamp);

        const delta = coordinate - state.startCoordinate,
              value = Math.min(
                  Math.max(state.startSize + (state.resizeNext ? -delta : delta), state.minSize || 0),
                  state.maxSize
              );

        if (state.preview && value !== state.lastSize) {
            const {axis, counter, previewProperty, target} = state,
                  property                                 = previewProperty ?? axis;

            !previewProperty && target.style.setProperty('flex', 'none');
            target.style.setProperty(property, `${value}px`);

            if (counter) {
                !previewProperty && counter.style.setProperty('flex', 'none');
                counter.style.setProperty(property, `${state.pairTotal - value}px`)
            }
        }

        state.lastSize = value;

        return value
    }

    /**
     * Restores interrupted preview authority — both pair members when a counter is registered —
     * and clears the gesture.
     * @returns {Boolean}
     */
    cancel() {
        let {state} = this;

        this.restoreState(state);

        this.gesture = this.state = null;

        return Boolean(state)
    }

    /**
     * Restores the exact inline properties captured before transient resize ownership began —
     * both pair members when the state registered a counter. Every restoration authority
     * (cancel, degenerate finish, settlement rejection, stale-target replay) routes through here,
     * so the conserved pair can never be restored by halves.
     * @param {Object|null} state
     * @returns {Boolean}
     * @protected
     */
    restoreState(state) {
        if (!state) return false;

        this.restoreStyle(state.target, state.originalStyle);
        state.counter && this.restoreStyle(state.counter, state.counterOriginalStyle);

        return true
    }

    /**
     * Writes one captured inline-style snapshot back onto its element.
     * @param {HTMLElement} target
     * @param {Object} snapshot Property → {priority, value} map from `createState()`.
     * @protected
     */
    restoreStyle(target, snapshot) {
        Object.entries(snapshot || {}).forEach(([key, {priority, value}]) => {
            if (value) {
                target.style.setProperty(key, value, priority)
            } else {
                target.style.removeProperty(key)
            }
        })
    }

    /**
     * Captures transform-immune layout geometry and the exact inline properties touched by preview.
     * @param {Object|null} config
     * @param {Object} data
     * @returns {Object|null}
     * @protected
     */
    createState(config, data) {
        if (!config || !['height', 'width'].includes(config.axis)) return null;

        const
            parent          = DomAccess.getElement(config.parentId),
            target          = DomAccess.getElement(config.targetId),
            coordinate      = config.axis === 'width' ? 'clientX' : 'clientY',
            startCoordinate = Number(data[coordinate]);

        if (!parent || !target || !Number.isFinite(startCoordinate)) return null;

        const
            parentRect = DomAccess.getLayoutRect(parent),
            targetRect = DomAccess.getLayoutRect(target),
            startSize  = Number(targetRect[config.axis]),
            layoutMax  = Math.max(0, Number(parentRect[config.axis]) - Number(config.splitterSize || 0)),
            computed   = globalThis.getComputedStyle?.(target),
            minValue   = Resize.resolveCssBound(computed?.getPropertyValue(`min-${config.axis}`), Number(parentRect[config.axis])),
            maxValue   = Resize.resolveCssBound(computed?.getPropertyValue(`max-${config.axis}`), Number(parentRect[config.axis]));

        // A descriptor-supplied floor folds in beneath the CSS bounds: the registering owner
        // knows its commit domain (e.g. an edge extent must stay above zero), and the preview
        // must never paint a frame that domain refuses — CSS alone cannot guarantee that.
        let minSize = Math.max(
                Number.isFinite(minValue) ? Math.max(0, minValue) : 0,
                Number.isFinite(config.minSize) ? config.minSize : 0
            ),
            maxSize = Math.max(minSize, Math.min(layoutMax, Number.isFinite(maxValue) ? maxValue : layoutMax));

        if (!Number.isFinite(startSize) || !Number.isFinite(maxSize)) return null;

        if (!config.counterTargetId && (config.oppositeId || Number.isFinite(config.oppositeMinSize))) {
            const
                oppositeEl   = config.oppositeId ? DomAccess.getElement(config.oppositeId) : null,
                opposite     = oppositeEl && oppositeEl !== target ? oppositeEl : null,
                oppositeRect = opposite ? DomAccess.getLayoutRect(opposite) : null,
                oppositeSpan = Number(oppositeRect?.[config.axis]),
                oppositeComp = opposite ? globalThis.getComputedStyle?.(opposite) : null,
                oppositeMinV = Resize.resolveCssBound(oppositeComp?.getPropertyValue(`min-${config.axis}`), Number(parentRect[config.axis])),
                oppositeMin  = Math.max(
                    Number.isFinite(oppositeMinV) ? Math.max(0, oppositeMinV) : 0,
                    Number.isFinite(config.oppositeMinSize) ? Math.max(0, config.oppositeMinSize) : 0
                );

            if (oppositeMin > 0) {
                const pairSpan = Number.isFinite(oppositeSpan) ? startSize + oppositeSpan : layoutMax;

                maxSize = Math.max(minSize, Math.min(maxSize, pairSpan - oppositeMin))
            }
        }

        const previewProperty = this.resolvePreviewProperty(config.previewProperty),
              previewKeys     = previewProperty ? [previewProperty] : ['flex', config.axis];

        // Conserved-pair mode: a counter target turns the clamp window into the intersection of
        // both members' CSS bounds under a constant pair total, so every previewed frame is a
        // vector the semantic commit can reproduce exactly.
        let counter = null, counterOriginalStyle = null, pairTotal = null;

        if (config.counterTargetId) {
            counter = DomAccess.getElement(config.counterTargetId);

            if (!counter) return null;

            const
                counterRect  = DomAccess.getLayoutRect(counter),
                counterStart = Number(counterRect[config.axis]),
                counterComp  = globalThis.getComputedStyle?.(counter),
                counterMinV  = Resize.resolveCssBound(counterComp?.getPropertyValue(`min-${config.axis}`), Number(parentRect[config.axis])),
                counterMaxV  = Resize.resolveCssBound(counterComp?.getPropertyValue(`max-${config.axis}`), Number(parentRect[config.axis])),
                counterMin   = Math.max(
                    1,
                    Number.isFinite(counterMinV) ? Math.max(0, counterMinV) : 0,
                    Number.isFinite(config.counterMinSize) ? Math.max(0, config.counterMinSize) : 0
                );

            if (!Number.isFinite(counterStart)) return null;

            pairTotal = startSize + counterStart;

            const pairCeiling = Math.max(1, pairTotal - 1);

            minSize = Math.min(pairCeiling, Math.max(1, minSize, Number.isFinite(counterMaxV) ? pairTotal - counterMaxV : 0));
            maxSize = Math.max(minSize, Math.min(pairCeiling, maxSize, pairTotal - counterMin));

            counterOriginalStyle = {};

            previewKeys.forEach(key => {
                counterOriginalStyle[key] = {
                    priority: counter.style.getPropertyPriority(key),
                    value   : counter.style.getPropertyValue(key)
                }
            })
        }

        const originalStyle = {};

        previewKeys.forEach(key => {
            originalStyle[key] = {
                priority: target.style.getPropertyPriority(key),
                value   : target.style.getPropertyValue(key)
            }
        });

        return {
            axis                 : config.axis,
            awaitWorkerSettlement: config.awaitWorkerSettlement === true,
            configMinSize        : config.minSize,
            coordinate,
            counter,
            counterId            : config.counterTargetId,
            counterMinSize       : config.counterMinSize,
            counterOriginalStyle,
            dragZoneId           : config.dragZoneId,
            lastSize             : startSize,
            maxSize,
            minSize,
            oppositeId           : config.oppositeId,
            oppositeMinSize      : config.oppositeMinSize,
            originalStyle,
            pairTotal,
            parentId             : config.parentId,
            preview              : config.preview === true,
            previewProperty,
            resizeNext           : config.resizeNext === true,
            startCoordinate,
            startSize,
            target,
            targetId             : config.targetId
        }
    }

    /**
     * @summary The release velocity of a gesture in px/ms along its axis, positive while the target grows. It
     * measures the release stroke: walking back from the release through the frames inside `velocityWindow`, the
     * stroke ends where the pointer reversed or had rested for `velocityRestTime`. A drag that stopped before its
     * release measures 0, and one that reversed measures only its last direction. One frame alone measures nothing.
     * @param {Object} state
     * @returns {Number}
     * @protected
     */
    getReleaseVelocity({resizeNext, samples}) {
        let me        = this,
            index     = (samples?.length ?? 0) - 1,
            last      = samples?.[index],
            first     = last,
            direction = 0,
            rest      = 0,
            delta, previous, step, velocity;

        while (index > 0) {
            previous = samples[--index];
            delta    = first.coordinate - previous.coordinate;
            step     = Math.abs(delta) > me.velocitySlop ? Math.sign(delta) : 0;
            rest     = step ? 0 : rest + first.time - previous.time;

            if ((direction && step && step !== direction) || rest >= me.velocityRestTime) break;

            direction ||= step;
            first       = previous
        }

        if (!last || last.time <= first.time) return 0;

        velocity = (last.coordinate - first.coordinate) / (last.time - first.time);

        // A rest measures 0, never -0
        return (resizeNext ? -velocity : velocity) || 0
    }

    /**
     * Records a timed pointer frame and drops the frames older than `velocityWindow`. An untimed replay is skipped.
     * @param {Object} state
     * @param {Number} coordinate
     * @param {Number} [time] The event's `timeStamp`
     * @protected
     */
    recordSample(state, coordinate, time) {
        if (Number.isFinite(time)) {
            let samples = state.samples ??= [];

            samples.push({coordinate, time});

            while (time - samples[0].time > this.velocityWindow) {
                samples.shift()
            }
        }
    }

    /**
     * Resolves the terminal size and its release velocity, and relinquishes active gesture authority without undoing
     * success. Semantic consumers may opt into one generation-scoped pending terminal: success discards its
     * rollback snapshot, while rejection restores the exact pre-gesture inline properties.
     * @param {Object} data
     * @returns {{axis: String, generation: (Number|undefined), size: Number, targetId: String, velocity: Number}|null}
     */
    finish(data) {
        let me    = this,
            state = me.state,
            size  = me.apply(data),
            result;

        if (state && Number.isFinite(size)) {
            result = {axis: state.axis, size, targetId: state.targetId, velocity: me.getReleaseVelocity(state)};

            if (state.preview && state.awaitWorkerSettlement) {
                me.pendingTerminal && me.restoreState(me.pendingTerminal);

                const generation = ++me.settlementGeneration;

                me.pendingTerminal = {...state, generation};
                result.generation  = generation
            }
        } else if (state?.preview) {
            me.restoreState(state)
        }

        me.gesture = me.state = null;

        return result || null
    }

    /**
     * Settles one exact worker-owned semantic terminal. Success merely relinquishes the rollback
     * snapshot; rejection restores the transient target. All three identities must match so a late
     * response cannot mutate a newer gesture which reused the same DOM node.
     * @param {Object} data
     * @param {String} data.dragZoneId
     * @param {Number} data.generation
     * @param {Boolean} [data.restore=false]
     * @param {String} data.targetId
     * @returns {Boolean}
     */
    settle({dragZoneId, generation, restore=false, targetId}={}) {
        let me      = this,
            pending = me.pendingTerminal;

        if (
            !pending || pending.dragZoneId !== dragZoneId || pending.generation !== generation ||
            pending.targetId !== targetId
        ) return false;

        restore && me.restoreState(pending);
        me.pendingTerminal = null;

        return true
    }

    /**
     * Registers or clears one DragZone descriptor. A late same-gesture registration reuses the
     * immutable native start coordinate. When reconciliation replaced the target after eager
     * registration, it restores the stale target, captures the current one, and replays the latest
     * pointer frame so live preview cannot remain bound to retired DOM.
     * @param {Object} data
     */
    register(data) {
        let me = this;

        if (!data?.dragElementRootId || !data?.dragZoneId || !Object.hasOwn(data, 'resizeConfig')) return;

        if (data.resizeConfig) {
            me.registrations[data.dragElementRootId] = {
                ...data.resizeConfig,
                dragZoneId: data.dragZoneId
            };

            if (me.gesture?.dragZoneId === data.dragZoneId) {
                const
                    config  = me.registrations[data.dragElementRootId],
                    current = me.state,
                    changed = !current || current.axis !== config.axis || current.parentId !== config.parentId ||
                        current.targetId !== config.targetId || current.counterId !== config.counterTargetId ||
                        current.oppositeId !== config.oppositeId || current.configMinSize !== config.minSize ||
                        current.counterMinSize !== config.counterMinSize || current.oppositeMinSize !== config.oppositeMinSize ||
                        current.previewProperty !== me.resolvePreviewProperty(config.previewProperty);

                if (changed) {
                    me.restoreState(current);
                    me.state = me.createState(config, me.gesture);

                    me.state && me.apply({
                        clientX: me.gesture.latestClientX,
                        clientY: me.gesture.latestClientY
                    })
                }
            }
        } else {
            if (me.state?.dragZoneId === data.dragZoneId) {
                me.cancel()
            }

            delete me.registrations[data.dragElementRootId]
        }
    }

    /**
     * Resolves the descriptor for the first registered root in an event path.
     * @param {Array<HTMLElement>} path
     * @returns {Object|null}
     */
    resolve(path) {
        for (const node of path || []) {
            if (node?.id && this.registrations[node.id]) {
                return this.registrations[node.id]
            }
        }

        return null
    }

    /**
     * @summary Resolves an optional inline custom property for a resize preview.
     * @param {String|null|undefined} value
     * @returns {String|undefined}
     * @protected
     */
    resolvePreviewProperty(value) {
        return typeof value === 'string' && /^--[-\w\u0080-\u{10ffff}]+$/u.test(value) ? value : undefined
    }

    /**
     * Captures the native gesture before any App-Worker handshake is required.
     * @param {Array<HTMLElement>} path
     * @param {Object} data
     * @param {String|null} dragZoneId
     */
    start(path, data, dragZoneId) {
        let me = this;

        if (me.pendingTerminal) {
            me.restoreState(me.pendingTerminal);
            me.pendingTerminal = null
        }

        me.cancel();

        me.gesture = {
            clientX      : data.clientX,
            clientY      : data.clientY,
            dragZoneId,
            latestClientX: data.clientX,
            latestClientY: data.clientY
        };

        const config = me.resolve(path);

        me.state = config?.dragZoneId === dragZoneId ? me.createState(config, me.gesture) : null
    }

    /**
     * Removes every descriptor owned by a DragZone and restores an active target before teardown.
     * @param {Object} data
     */
    unregister(data) {
        let me = this;

        if (data?.dragZoneId && me.state?.dragZoneId === data.dragZoneId) {
            me.cancel()
        }

        if (data?.dragZoneId && me.pendingTerminal?.dragZoneId === data.dragZoneId) {
            me.restoreState(me.pendingTerminal);
            me.pendingTerminal = null
        }

        if (data?.dragElementRootId) {
            delete me.registrations[data.dragElementRootId]
        }

        if (data?.dragZoneId) {
            Object.keys(me.registrations).forEach(key => {
                if (me.registrations[key].dragZoneId === data.dragZoneId) {
                    delete me.registrations[key]
                }
            })
        }
    }
}

export default Neo.gatekeep(Resize, 'Neo.main.draggable.Resize');
