import Base      from './Base.mjs';
import DomAccess from '../DomAccess.mjs';

/**
 * Unforgeable brand tagging internal abort errors produced by {@link Neo.main.addon.EventSimulator.createDriveAbort}.
 * @type {Symbol}
 */
const driveAbortSymbol = Symbol('driveAbort');

/**
 * The pointer event the platform fires ahead of the compatibility mouse event of a press, a move and
 * a release.
 * @type {Object<String,String>}
 */
const pointerTypeByMouseType = Object.freeze({
    mousedown: 'pointerdown',
    mousemove: 'pointermove',
    mouseup  : 'pointerup'
});

/**
 * The contact lists of a `TouchEvent`.
 * @type {String[]}
 */
const touchListNames = Object.freeze(['changedTouches', 'targetTouches', 'touches']);

const gestureNodeGenerations = new WeakMap(),
      gestureReplays         = new WeakMap();

let nextGestureNodeGeneration = 0;

/**
 * @summary Main thread addon to simulate native DOM events, used by Neural Link for advanced E2E testing and automation.
 *
 * Main Thread Addon to simulate native DOM events.
 * Used by Neural Link for advanced E2E testing and automation.
 *
 * @class Neo.main.addon.EventSimulator
 * @extends Neo.main.addon.Base
 * @singleton
 */
class EventSimulator extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.addon.EventSimulator'
         * @protected
         */
        className: 'Neo.main.addon.EventSimulator',
        /**
         * Remote method access for other workers
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: ['cancelGesture', 'dispatch', 'driveDrag', 'driveGesture', 'getGestureTarget']
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Drag and touch replay share one input lock per owning Main document. An overlapping
     * automation transaction is refused rather than queued.
     * @member {Boolean} driveActive=false
     * @protected
     */
    driveActive = false

    /**
     * The one pointer identity every simulated mouse action carries. The drag sensor owns a gesture
     * by `pointerId`, so a press, its moves and its release must agree on one id, also across
     * separate `dispatch()` calls; and a real pointer, numbered upwards from 1 by the platform, must
     * never pass for the simulated one. The top of the platform's `long` range satisfies both.
     * @member {Number} syntheticPointerId=2147483647
     * @protected
     */
    syntheticPointerId = 2_147_483_647

    /**
     * @summary Builds an internal typed abort error converted to a structured failure receipt by the input drivers.
     * @param {Object} data
     * @param {String} data.code    Machine-readable abort code
     * @param {String} data.message Human-readable abort description
     * @param {String} data.phase   Stage or status associated with the abort
     * @returns {Error}
     * @protected
     * @static
     */
    static createDriveAbort({code, message, phase}) {
        let error = new Error(message);

        error.code              = code;
        error.phase             = phase;
        error[driveAbortSymbol] = true;

        return error
    }

    /**
     * @summary Linearly interpolates screen and source-client coordinates between two resolved points.
     * @param {Object} data
     * @param {{screen:Object,sourceEventClient:Object}} data.from  Start point
     * @param {Number}                                   data.ratio Normalized interpolation factor in `[0, 1]`
     * @param {{screen:Object,sourceEventClient:Object}} data.to    End point
     * @returns {{screen:Object,sourceEventClient:Object}}
     * @protected
     * @static
     */
    static interpolatePoint({from, ratio, to}) {
        let interpolate = (a, b) => a + (b - a) * ratio;

        return {
            screen: {
                x: interpolate(from.screen.x, to.screen.x),
                y: interpolate(from.screen.y, to.screen.y)
            },
            sourceEventClient: {
                x: interpolate(from.sourceEventClient.x, to.sourceEventClient.x),
                y: interpolate(from.sourceEventClient.y, to.sourceEventClient.y)
            }
        }
    }

    /**
     * @summary Computes the cumulative Euclidean length of a resolved drag polyline.
     * @param {Object}   source Starting resolved point
     * @param {Object[]} path   Subsequent resolved waypoints and destination
     * @returns {Number}
     * @protected
     * @static
     */
    static pathLength(source, path) {
        let prior = source,
            total = 0;

        path.forEach(point => {
            total += EventSimulator.pointDistance(prior.sourceEventClient, point.sourceEventClient);
            prior  = point
        });

        return total
    }

    /**
     * @summary Samples one resolved polyline at a physical distance from its source.
     * @param {Object}   data
     * @param {Number}   data.distance Distance along the polyline from `source`
     * @param {Object[]} data.path     Ordered resolved waypoints and destination
     * @param {Object}   data.source   Starting resolved point
     * @returns {Object}
     * @protected
     * @static
     */
    static pointAtDistance({distance, path, source}) {
        let prior     = source,
            traversed = 0;

        for (const point of path) {
            let segment = EventSimulator.pointDistance(prior.sourceEventClient, point.sourceEventClient);

            if (traversed + segment >= distance) {
                return EventSimulator.interpolatePoint({
                    from : prior,
                    ratio: segment === 0 ? 1 : (distance - traversed) / segment,
                    to   : point
                })
            }

            traversed += segment;
            prior      = point
        }

        return path.at(-1)
    }

    /**
     * @summary Computes Euclidean distance between two 2D points.
     * @param {{x:Number,y:Number}} a First point
     * @param {{x:Number,y:Number}} b Second point
     * @returns {Number}
     * @protected
     * @static
     */
    static pointDistance(a, b) {
        return Math.hypot(b.x - a.x, b.y - a.y)
    }

    /**
     * @summary Dispatches a native DOM event on a target element.
     *
     * A mouse press, move or release arrives as the platform delivers a real one: its pointer event
     * first ({@link #dispatchMouseAction}). Callers that script raw `mousedown`/`mousemove`/`mouseup`
     * sequences (the Neural Link's `simulate_event`, tour and demo gesture drivers) thereby keep
     * driving the pointer-based drag sensor, and every mouse listener keeps its event.
     * @param {Object} data
     * @param {String} data.id - The DOM ID of the target element
     * @param {String} data.type - The event type (e.g., 'click', 'keydown', 'mousedown')
     * @param {Object} [data.options] - The event constructor options (e.g., {bubbles: true, key: 'Enter'})
     * @returns {Boolean} true if the event was dispatched successfully
     */
    dispatch(data) {
        return (pointerTypeByMouseType[data.type] ? this.dispatchMouseAction(data) : this.dispatchNative(data)).success
    }

    /**
     * @summary Dispatches one simulated mouse press, move or release the way the platform delivers a
     * real one: the pointer event, then its compatibility mouse event, on the same target.
     *
     * The drag sensor listens to Pointer Events, so a mouse event alone no longer reaches it, while
     * every mouse listener keeps receiving exactly the event it received before. The pointer event
     * carries {@link #syntheticPointerId} as a primary `mouse` pointer; a move changes no button, so
     * its pointer event reports `button` -1 where the mouse event reports 0.
     * @param {Object} data
     * @param {String|HTMLElement|Document} data.id
     * @param {Object} [data.options]
     * @param {String} data.type `mousedown`, `mousemove` or `mouseup`
     * @param {Function} [onCreate] Receives the pointer event, the one the sensor reports as `originalEvent`.
     * @returns {{event: PointerEvent|null, success: Boolean}} The pointer event, and whether both dispatched.
     * @protected
     */
    dispatchMouseAction({id, options={}, type}, onCreate) {
        let me      = this,
            pointer = me.dispatchNative({
                id,
                options: {
                    ...options,
                    button     : type === 'mousemove' ? -1 : (options.button ?? 0),
                    isPrimary  : true,
                    pointerId  : me.syntheticPointerId,
                    pointerType: 'mouse'
                },
                type: pointerTypeByMouseType[type]
            }, onCreate);

        if (!pointer.success) {
            return pointer
        }

        return {event: pointer.event, success: me.dispatchNative({id, options, type}).success}
    }

    /**
     * Constructs and dispatches one native event. The optional creation callback runs before
     * `dispatchEvent()`, allowing an atomic gesture transaction to correlate synchronous
     * `drag:*` lifecycle frames to this exact native Event object.
     *
     * A touch event's contact lists arrive from a worker as plain objects, so they become `Touch`
     * instances here first ({@link #createTouches}).
     * @param {Object} data
     * @param {String|HTMLElement|Document} data.id
     * @param {String} data.type
     * @param {Object} [data.options]
     * @param {Function} [onCreate]
     * @returns {{event: Event|null, success: Boolean}}
     * @protected
     */
    dispatchNative(data, onCreate) {
        const
            {id, type, options = {}} = data,
            node = DomAccess.getElement(id);

        if (!node) {
            console.warn(`EventSimulator: Target node with id '${id}' not found.`);
            return {event: null, success: false}
        }

        let isTouch = false,
            event, ctor;

        // Default bubbling/cancelable if not specified
        if (options.bubbles === undefined)    options.bubbles    = true;
        if (options.cancelable === undefined) options.cancelable = true;

        // Determine the correct Event constructor based on the event type
        switch (type) {
            case 'click':
            case 'dblclick':
            case 'mousedown':
            case 'mouseenter':
            case 'mouseleave':
            case 'mousemove':
            case 'mouseout':
            case 'mouseover':
            case 'mouseup':
            case 'contextmenu':
                ctor = MouseEvent;
                break;
            case 'gotpointercapture':
            case 'lostpointercapture':
            case 'pointercancel':
            case 'pointerdown':
            case 'pointerenter':
            case 'pointerleave':
            case 'pointermove':
            case 'pointerout':
            case 'pointerover':
            case 'pointerup':
                ctor = PointerEvent;
                break;
            case 'keydown':
            case 'keypress':
            case 'keyup':
                ctor = KeyboardEvent;
                break;
            case 'focus':
            case 'blur':
            case 'focusin':
            case 'focusout':
                ctor = FocusEvent;
                break;
            case 'input':
            case 'change': // Change is technically a generic Event but InputEvent is often used for input
            case 'beforeinput':
                ctor = InputEvent;
                break;
            case 'wheel':
                ctor = WheelEvent;
                break;
            case 'touchstart':
            case 'touchend':
            case 'touchmove':
            case 'touchcancel':
                isTouch = typeof TouchEvent !== 'undefined' && typeof Touch !== 'undefined';
                ctor    = isTouch ? TouchEvent : Event;
                break;
            case 'drag':
            case 'dragstart':
            case 'dragend':
            case 'dragenter':
            case 'dragover':
            case 'dragleave':
            case 'drop':
                ctor = DragEvent;
                break;
            default:
                ctor = Event;
        }

        try {
            // Special handling for DataTransfer in DragEvents if needed,
            // but for now we trust the options object to be serializable or simple.
            // Note: DataTransfer itself is not easily serializable from the worker.
            // We might need a helper to construct it if advanced drag simulation is required.

            event = new ctor(type, isTouch ? this.createTouches(options, node) : options);
            onCreate?.(event);
            node.dispatchEvent(event);
            return {event, success: true}
        } catch (e) {
            console.error(`EventSimulator: Failed to dispatch event '${type}' on '${id}'`, e);
            return {event: event || null, success: false}
        }
    }

    /**
     * @summary Turns the plain contacts of a touch event's lists into `Touch` instances.
     *
     * The `TouchEvent` constructor accepts `Touch` objects only, and a `Touch` needs an `EventTarget`
     * of the window that dispatches it, so only Main can build one. The dispatch node names that
     * window: its `Touch` constructor builds a contact and its document resolves a contact's `target`
     * id, so a node inside a same-origin iframe gets contacts of that iframe. Every given field passes
     * through unchanged, which keeps explicit screen coordinates authoritative. An entry that already
     * is a `Touch` stays as it is, whichever window built it: each window has its own constructor, so
     * the test is the object's brand.
     * @param {Object} options The event options; they are not modified
     * @param {HTMLElement|Document|Window} node The dispatch node, a contact's target unless it names its own
     * @returns {Object} The options, with each given contact list holding `Touch` instances
     * @throws {Error} For a contact whose `target` id resolves to no element
     * @protected
     */
    createTouches(options, node) {
        const
            doc    = node.ownerDocument || (node.nodeType === 9 ? node : node.document) || document,
            view   = doc.defaultView || globalThis,
            result = {...options};

        touchListNames.forEach(name => {
            if (Array.isArray(options[name])) {
                result[name] = options[name].map(contact => {
                    if (Object.prototype.toString.call(contact) === '[object Touch]') {
                        return contact
                    }

                    const target = contact?.target == null ? node : DomAccess.getElement(contact.target, doc);

                    if (!target) {
                        throw new Error(`Touch target with id '${contact.target}' not found.`)
                    }

                    return new view.Touch({...contact, target})
                })
            }
        });

        return result
    }

    /**
     * @summary Resolves the exact Pointer sensor retained by the source Main realm's DragDrop addon.
     * @returns {Promise<Neo.main.draggable.sensor.Pointer|null>}
     * @protected
     */
    async resolvePointerSensor() {
        return await Neo.main.addon.DragDrop?.getPointerSensor?.() || null
    }

    /**
     * @summary Returns this Main realm's document. Kept as a seam so single-thread unit specs can
     * pin one listener surface even when another spec installs a different global document.
     * @returns {Document}
     * @protected
     */
    getDriveDocument() {
        return document
    }

    /**
     * @summary Resolves the exact gesture node in its owning Main document.
     * @param {String} target
     * @param {Document} documentRef
     * @returns {HTMLElement|null}
     * @protected
     */
    getGestureNode(target, documentRef) {
        const node      = DomAccess.getElement(target, documentRef),
              bodyAlias = target === 'body' || target === 'document.body';

        return node?.isConnected && node.ownerDocument === documentRef &&
            (bodyAlias ? node === documentRef.body : DomAccess.getNodeId(node) === target) ? node : null
    }

    /**
     * @summary Snapshots physical ancestry from target to root. A recycled id does not reuse a node generation.
     * @param {HTMLElement} node
     * @returns {Object[]}
     * @protected
     */
    getGestureTargetPath(node) {
        const path = [];

        for (let current = node; current; current = current.parentElement) {
            let generation = gestureNodeGenerations.get(current);

            if (generation === undefined) {
                generation = ++nextGestureNodeGeneration;
                gestureNodeGenerations.set(current, generation)
            }

            path.push({id: DomAccess.getNodeId(current), generation})
        }

        return path
    }

    /**
     * @summary Provides App with a live, window-local target path to resolve its managed write owner.
     * @param {Object} request
     * @param {String} request.target
     * @param {String} request.windowId
     * @returns {Object[]|null}
     */
    getGestureTarget({target, windowId}={}) {
        if (typeof target !== 'string' || !target || !windowId || windowId !== Neo.worker.Manager?.windowId) return null;

        let node;

        try {
            node = this.getGestureNode(target, this.getDriveDocument())
        } catch {
            return null
        }

        return node ? this.getGestureTargetPath(node) : null
    }

    /**
     * @summary Interrupts the matching replay. The original drive settles only after its contact cleanup.
     * @param {Object} request
     * @param {String} request.replayId Internal replay identity assigned by App.
     * @param {String} request.windowId Owning Main window.
     * @returns {Boolean} Whether this call interrupted the replay.
     */
    cancelGesture({replayId, windowId}={}) {
        const replay = gestureReplays.get(this);

        if (!replay || replay.replayId !== replayId || replay.windowId !== windowId || replay.controller.signal.aborted) {
            return false
        }

        replay.controller.abort(EventSimulator.createDriveAbort({
            code   : 'GESTURE_WRITER_DEPARTED',
            message: 'the replay writer disconnected',
            phase  : 'interrupted'
        }));
        return true
    }

    /**
     * @summary Executes a validated contact plan in this document and receipts actual TouchEvents.
     * The initial border box anchors client coordinates, and target identity is checked through the
     * last dispatch. Interruptions cancel the open contacts while this drive still owns the lock.
     * Consecutive offsets set the minimum gap between frames. Correlated event timestamps anchor
     * the next gap and the receipt in this document's clock.
     * @param {Object} plan
     * @param {Object[]} plan.frames Normalized timed dispatch groups from InteractionService.
     * @param {String} [plan.replayId] Internal replay identity for a writer-owned drive.
     * @param {String} plan.target Exact node id in this window.
     * @param {Object[]} [plan.targetPath] Target path observed by App before write admission.
     * @param {Number} plan.timeoutMs Whole replay execution deadline.
     * @param {String} plan.windowId Window selected by App routing.
     * @returns {Promise<Object>}
     */
    async driveGesture({frames, replayId, target, targetPath, timeoutMs, windowId}) {
        const receipt = {
            cleanup             : {attempted: false, succeeded: true},
            observed            : [],
            observationAvailable: true,
            phases              : [],
            provider            : 'engine',
            sequences           : [],
            status              : 'busy',
            success             : false,
            terminal            : 'none',
            trusted             : null
        };

        if (this.driveActive) {
            return {...receipt, error: {code: 'GESTURE_BUSY', message: 'another atomic input drive owns this window'}}
        }

        this.driveActive = true;

        const controller = new AbortController(),
              {signal}   = controller,
              events     = ['touchstart', 'touchmove', 'touchend', 'touchcancel'];

        let documentRef, node, observer, clock, deadline, deadlineAt, expected, observed,
            active = new Map(),
            sequenceOpen = false;

        const onTouch = event => {
            if (event === expected) {
                observed = event
            }
        };

        const interrupt   = (code, message) => controller.abort(EventSimulator.createDriveAbort({code, message, phase: 'interrupted'})),
              onPageHide  = () => interrupt('GESTURE_WINDOW_DEPARTED', 'the owning document is departing'),
              onDeadline  = () => interrupt('GESTURE_TIMEOUT', 'the contact trace exceeded its execution deadline'),
              matchesPath = () => {
                  if (targetPath === undefined) return true;

                  const currentPath = this.getGestureTargetPath(node);

                  return currentPath.length === targetPath.length && currentPath.every(({id, generation}, index) =>
                      id === targetPath[index]?.id && generation === targetPath[index]?.generation)
              },
              checkTargetIdentity = () => {
                  if (this.getGestureNode(target, documentRef) !== node) {
                      interrupt('GESTURE_TARGET_REMOVED', 'the original target was removed or replaced during replay')
                  } else if (!matchesPath()) {
                      interrupt('GESTURE_TARGET_OWNER_MISMATCH', 'the original target changed its live DOM ancestry during replay')
                  }
              },
              checkTarget = () => {
                  signal.throwIfAborted();

                  if (clock.now() >= deadlineAt) {
                      onDeadline()
                  }

                  checkTargetIdentity();
                  signal.throwIfAborted()
              };

        // Keep the original target in each contact even if a cancellation has to travel through
        // the stable document body after the node detaches.
        const dispatch = (carrier, type, touches, changedTouches) => {
            expected = observed = null;
            const result = this.dispatchNative({
                id     : carrier,
                options: {changedTouches, composed: true, targetTouches: carrier === node ? touches : [], touches},
                type
            }, event => {expected = event});

            return result.success && observed instanceof documentRef.defaultView.TouchEvent ? observed : null
        };

        try {
            if (windowId !== Neo.worker.Manager?.windowId) {
                throw EventSimulator.createDriveAbort({code: 'GESTURE_WINDOW_MISMATCH', message: 'the request did not reach its named Main window', phase: 'unavailable'})
            }

            documentRef = this.getDriveDocument();
            const view = documentRef.defaultView;

            if (typeof view?.Touch !== 'function' || typeof view.TouchEvent !== 'function') {
                throw EventSimulator.createDriveAbort({code: 'TOUCH_UNAVAILABLE', message: 'the owning window cannot construct TouchEvents', phase: 'unavailable'})
            }

            node = this.getGestureNode(target, documentRef);

            if (!node) {
                throw EventSimulator.createDriveAbort({code: 'GESTURE_TARGET_UNAVAILABLE', message: 'the target is not live in the owning document', phase: 'unavailable'})
            }

            if (replayId !== undefined || targetPath !== undefined) {
                if (typeof replayId !== 'string' || !replayId || !Array.isArray(targetPath) || !matchesPath()) {
                    throw EventSimulator.createDriveAbort({code: 'GESTURE_TARGET_OWNER_MISMATCH', message: 'the target no longer matches the admitted DOM ancestry', phase: 'unavailable'})
                }

                gestureReplays.set(this, {controller, replayId, windowId})
            }

            const initialRect = node.getBoundingClientRect();

            if (!Number.isFinite(initialRect.left) || !Number.isFinite(initialRect.top) || !(initialRect.width > 0 && initialRect.height > 0)) {
                throw EventSimulator.createDriveAbort({code: 'GESTURE_TARGET_UNAVAILABLE', message: 'the target has no rendered border box', phase: 'unavailable'})
            }

            const toTouch = ({id, identifier, x, y}) => {
                const clientX = initialRect.left + x,
                      clientY = initialRect.top  + y;

                if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
                    throw EventSimulator.createDriveAbort({code: 'GESTURE_COORDINATE_OVERFLOW', message: 'a contact does not resolve to finite client coordinates', phase: 'invalid'})
                }

                return {clientX, clientY, id, identifier, target: node}
            },
            plan = frames.map(({t, events}) => ({
                t,
                events: events.map(({active, changed, terminal, type}) => ({
                    touches: active.map(toTouch), changed: changed.map(toTouch), terminal, type
                }))
            }));

            events.forEach(type => documentRef.addEventListener(type, onTouch, {capture: true, passive: true, signal}));
            view.addEventListener('pagehide', onPageHide, {signal});

            if (view.MutationObserver) {
                observer = new view.MutationObserver(checkTargetIdentity);
                observer.observe(documentRef, {
                    childList: true,
                    subtree  : true,
                    ...(targetPath !== undefined && {attributeFilter: ['id', 'data-neo-id']})
                })
            }

            const verify = (list, expectedList) => Array.from(list, (touch, index) => {
                      const point = expectedList[index];

                      if (touch.identifier !== point?.identifier || touch.target !== node) {
                          throw EventSimulator.createDriveAbort({code: 'GESTURE_OBSERVATION_MISMATCH', message: 'the observed contacts do not match the dispatched identities', phase: 'interrupted'})
                      }

                      return {clientX: touch.clientX, clientY: touch.clientY, id: point.id}
                  });

            receipt.status = 'interrupted';
            clock = view.performance;
            const start = clock.now();
            deadlineAt = start + timeoutMs;
            deadline = setTimeout(onDeadline, timeoutMs);

            let deliveredAt = start, previousTime = 0;
            for (const [index, frame] of plan.entries()) {
                const wait = deliveredAt + (frame.t - previousTime) - clock.now();

                if (wait > 0) {
                    await this.timeout(Math.ceil(wait), {signal})
                }

                checkTarget();

                // Empty frames still consume their gap. A delivered event supersedes frame arrival.
                deliveredAt = clock.now();
                const sample = {active: [], changed: [], events: [], frame: index, t: frame.t};

                for (const step of frame.events) {
                    checkTarget();

                    const {touches, changed} = step;

                    // A missing observation cannot prove a release. Keep previous contacts and
                    // remember every attempted down until a correlated event confirms the snapshot.
                    sequenceOpen = true;
                    touches.forEach(point => active.set(point.identifier, point));

                    const event = dispatch(node, step.type, touches, changed);

                    if (!event) {
                        throw EventSimulator.createDriveAbort({code: 'GESTURE_EVENT_NOT_OBSERVED', message: `no correlated ${step.type} was observed`, phase: 'interrupted'})
                    }

                    if (event.touches.length !== touches.length || event.changedTouches.length !== changed.length) {
                        throw EventSimulator.createDriveAbort({code: 'GESTURE_OBSERVATION_MISMATCH', message: 'the observed contact counts differ from the dispatched frame', phase: 'interrupted'})
                    }

                    const activePoints = verify(event.touches, touches), changedPoints = verify(event.changedTouches, changed);

                    active = new Map(touches.map(point => [point.identifier, point]));
                    if (!sample.events.length) receipt.observed.push(sample);

                    sample.active = activePoints.map(point => point.id);
                    sample.changed.push(...changedPoints.map(point => point.id));
                    // The native timestamp precedes any synchronous listener work.
                    deliveredAt = event.timeStamp;
                    sample.events.push({active: activePoints, changed: changedPoints, elapsedMs: Math.max(0, deliveredAt - start), type: event.type});
                    receipt.trusted = event.isTrusted;

                    if (step.terminal) {
                        sequenceOpen = false;
                        receipt.sequences.push(step.terminal);
                        receipt.terminal = step.terminal
                    }
                }

                previousTime = frame.t
            }

            receipt.status  = 'complete';
            receipt.success = true
        } catch (error) {
            const cause = signal.reason ?? error,
                  code  = cause?.code ?? 'GESTURE_DISPATCH_FAILED';

            receipt.error = {code, message: cause?.message || String(cause)};
            receipt.status = cause?.phase ?? 'interrupted';

            if (sequenceOpen) {
                receipt.sequences.push('none');
                receipt.terminal = 'none'
            }
        } finally {
            clearTimeout(deadline);
            observer?.disconnect();

            try {
                if (active.size) {
                    receipt.cleanup.attempted = true;
                    const carrier = node.isConnected && matchesPath() ? node : documentRef.body || documentRef,
                          changed = [...active.values()];

                    // The deadline may have aborted the regular capture listeners. Install one
                    // cleanup observer independently, then always remove it before releasing the lock.
                    documentRef.addEventListener('touchcancel', onTouch, true);
                    try {
                        const cancellation = dispatch(carrier, 'touchcancel', [], changed);
                        receipt.cleanup.succeeded = cancellation?.touches.length === 0 &&
                            cancellation.changedTouches.length === changed.length && Array.from(cancellation.changedTouches)
                                .every((touch, index) => touch.identifier === changed[index].identifier && touch.target === node)
                    } finally {
                        documentRef.removeEventListener('touchcancel', onTouch, true)
                    }
                }
            } catch {
                receipt.cleanup.succeeded = false
            } finally {
                controller.abort();
                gestureReplays.delete(this);
                this.driveActive = false
            }
        }

        return receipt
    }

    /**
     * @summary Executes and observes one complete Pointer-sensor drag in this source Main realm.
     *
     * The App worker has already resolved every node/window descriptor into global screen and
     * source-realm client coordinates. This method owns the one atomic physical transaction:
     * it reads the live sensor's mouse thresholds, presses on the source node, then uses the
     * stable document body for every move/release (the source node may disappear mid-gesture),
     * and correlates `drag:start/move/end` by native Event object identity. Every action is a
     * pointer event carrying {@link #syntheticPointerId}, followed by its compatibility mouse event
     * ({@link #dispatchMouseAction}). It never calls sensor lifecycle methods directly and never
     * claims a consumer-specific semantic outcome.
     *
     * @param {Object} request Fully resolved drive request.
     * @returns {Promise<Object>} Typed success/failure receipt; never throws for gesture outcomes.
     */
    async driveDrag({destination, durationMs, path, source, steps}) {
        const receipt = {
            cleanup : {attempted: false, succeeded: true},
            destination,
            dispatch: {down: false, moveCount: 0, up: false},
            observed: {ended: false, moveCount: 0, started: false},
            phase   : 'busy',
            released: false,
            sensor  : null,
            source,
            success : false
        };

        if (this.driveActive) {
            return {...receipt, error: {code: 'DRAG_BUSY', message: 'another atomic drag is already active in this window'}}
        }

        this.driveActive = true;

        let abort,
            downEvent = null,
            upEvent   = null,
            listenersInstalled = false,
            sensor,
            ownedMoveEvents = new WeakSet();

        const documentRef = this.getDriveDocument();

        const
            onStart = event => {
                if (event.detail?.originalEvent === downEvent) {
                    receipt.observed.started = true
                }
            },
            onMove = event => {
                if (ownedMoveEvents.has(event.detail?.originalEvent)) {
                    receipt.observed.moveCount++
                }
            },
            onEnd = event => {
                if (event.detail?.originalEvent === upEvent) {
                    receipt.observed.ended = true;
                    receipt.released       = true
                }
            },
            eventOptions = (point, buttons) => ({
                bubbles   : true,
                button    : 0,
                buttons,
                cancelable: true,
                clientX   : point.sourceEventClient.x,
                clientY   : point.sourceEventClient.y,
                screenX   : point.screen.x,
                screenY   : point.screen.y
            }),
            dispatchMove = point => {
                const result = this.dispatchMouseAction({
                    id     : 'document.body',
                    options: eventOptions(point, 1),
                    type   : 'mousemove'
                }, event => ownedMoveEvents.add(event));

                result.success && receipt.dispatch.moveCount++;

                return result.success
            },
            fail = (phase, code, message) => {
                throw EventSimulator.createDriveAbort({code, message, phase})
            };

        try {
            sensor = await this.resolvePointerSensor();

            if (!sensor) {
                fail('busy', 'POINTER_SENSOR_UNAVAILABLE', 'the source window has no live Pointer sensor')
            }

            if (sensor.currentElement || sensor.dragging) {
                fail('busy', 'POINTER_SENSOR_BUSY', 'the source window Pointer sensor is already engaged')
            }

            const
                delayMs     = Number(sensor.delay),
                minDistance = Number(sensor.minDistance);

            receipt.sensor = {delayMs, minDistance};

            if (!Number.isFinite(delayMs) || delayMs < 0 || !Number.isFinite(minDistance) || minDistance < 0) {
                fail('arming', 'INVALID_SENSOR_THRESHOLDS', 'the live Pointer sensor thresholds are invalid')
            }

            if (!Array.isArray(path) || path.length === 0) {
                fail('arming', 'EMPTY_DRAG_PATH', 'the resolved drag path is empty')
            }

            const
                total       = EventSimulator.pathLength(source, path),
                armDistance = minDistance + 1;

            if (total < armDistance) {
                fail('arming', 'PATH_TOO_SHORT', 'the resolved path does not cross the live Pointer minimum distance')
            }

            documentRef.addEventListener('drag:start', onStart, true);
            documentRef.addEventListener('drag:move',  onMove,  true);
            documentRef.addEventListener('drag:end',   onEnd,   true);
            listenersInstalled = true;

            const down = this.dispatchMouseAction({
                id     : source.targetId,
                options: eventOptions(source, 1),
                type   : 'mousedown'
            }, event => {downEvent = event});

            receipt.dispatch.down = down.success;

            if (!down.success) {
                fail('dispatch', 'POINTERDOWN_DISPATCH_FAILED', 'the source pointerdown could not be dispatched')
            }

            await this.timeout(delayMs);

            if (!dispatchMove(EventSimulator.pointAtDistance({distance: armDistance, path, source}))) {
                fail('dispatch', 'ARMING_MOVE_DISPATCH_FAILED', 'the threshold-crossing move could not be dispatched')
            }

            if (!receipt.observed.started) {
                fail('arming', 'DRAG_NOT_ARMED', 'the live Pointer sensor emitted no correlated drag:start')
            }

            const interval = durationMs / steps;

            for (let index = 1; index <= steps; index++) {
                await this.timeout(interval);

                const distance = armDistance + (total - armDistance) * index / steps;

                if (!dispatchMove(EventSimulator.pointAtDistance({distance, path, source}))) {
                    fail('dispatch', 'MOVE_DISPATCH_FAILED', `post-arm move ${index} could not be dispatched`)
                }
            }

            if (receipt.observed.moveCount < 1) {
                fail('movement', 'DRAG_MOVE_NOT_OBSERVED', 'no correlated drag:move was observed')
            }

            const up = this.dispatchMouseAction({
                id     : 'document.body',
                options: eventOptions(path.at(-1), 0),
                type   : 'mouseup'
            }, event => {upEvent = event});

            receipt.dispatch.up = up.success;

            if (!up.success) {
                fail('release', 'POINTERUP_DISPATCH_FAILED', 'the terminal pointerup could not be dispatched')
            }

            if (!receipt.observed.ended) {
                fail('release', 'DRAG_END_NOT_OBSERVED', 'no correlated drag:end was observed')
            }

            receipt.phase   = 'complete';
            receipt.success = true
        } catch (error) {
            abort = error?.[driveAbortSymbol] ? error :
                EventSimulator.createDriveAbort({code: 'DRIVE_DRAG_FAILED', message: error?.message || String(error), phase: 'dispatch'})
        } finally {
            if (receipt.dispatch.down && !receipt.released) {
                receipt.cleanup.attempted = true;

                const point   = path?.at?.(-1) || source,
                      cleanup = this.dispatchMouseAction({
                          id     : 'document.body',
                          options: eventOptions(point, 0),
                          type   : 'mouseup'
                      }, event => {upEvent = event});

                receipt.cleanup.succeeded = cleanup.success;

                if (!cleanup.success) {
                    abort = EventSimulator.createDriveAbort({code: 'CLEANUP_RELEASE_FAILED', message: 'best-effort pointerup cleanup failed', phase: 'cleanup'})
                }
            }

            if (listenersInstalled) {
                documentRef.removeEventListener('drag:start', onStart, true);
                documentRef.removeEventListener('drag:move',  onMove,  true);
                documentRef.removeEventListener('drag:end',   onEnd,   true)
            }

            this.driveActive = false
        }

        if (abort) {
            receipt.phase   = abort.phase;
            receipt.success = false;
            receipt.error   = {code: abort.code, message: abort.message}
        }

        return receipt
    }
}

export default Neo.setupClass(EventSimulator);
