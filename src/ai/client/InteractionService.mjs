import Service                   from './Service.mjs';
import WindowManager             from '../../manager/Window.mjs';
import {normalizeGestureRequest} from './gestureTrace.mjs';

const
    defaultAnchor     = Object.freeze({x: 0.5, y: 0.5}),
    defaultSteps      = 8,
    maxDurationMs     = 30000,
    maxSteps          = 120,
    minStepDurationMs = 16;

/**
 * @summary JSON-RPC service simulating real pointer, keyboard and drag interactions through an app's windows.
 *
 * Service for handling interaction simulation commands.
 *
 * @class Neo.ai.client.InteractionService
 * @extends Neo.ai.client.Service
 */
class InteractionService extends Service {
    /**
     * JSON-RPC method prefixes answered by this service.
     * @member {String[]} methodPrefixes
     * @protected
     * @static
     */
    static methodPrefixes = [
        'drive_drag',
        'drive_gesture',
        'simulate_event'
    ]

    static config = {
        /**
         * @member {String} className='Neo.ai.client.InteractionService'
         * @protected
         */
        className: 'Neo.ai.client.InteractionService'
    }

    /**
     * @summary Builds a structured failure receipt for {@link #driveDrag}.
     * @param {Object}      data
     * @param {String}      data.code               Machine-readable failure code
     * @param {Object|null} [data.destination=null] Resolved destination point, when available
     * @param {String}      data.message            Human-readable failure description
     * @param {String}      data.phase              Stage at which the drag failed
     * @param {Object|null} [data.source=null]      Resolved source point, when available
     * @returns {Object}
     * @protected
     * @static
     */
    static createDriveFailure({code, destination=null, message, phase, source=null}) {
        return {
            cleanup : {attempted: false, succeeded: true},
            destination,
            dispatch: {down: false, moveCount: 0, up: false},
            error   : {code, message},
            observed: {ended: false, moveCount: 0, started: false},
            phase,
            released: false,
            sensor  : null,
            source,
            success : false
        }
    }

    /** @member {Map<String,Set>} #gestureReplays Outstanding replays by their attributed writer. */
    #gestureReplays = new Map()
    /** @member {Number} #gestureSequence Distinguishes Main cancellation requests on the same worker. */
    #gestureSequence = 0

    /**
     * @summary Interrupts replay by this writer and waits for dispatched replays to finish Main cleanup.
     * Preparing requests are fenced synchronously and cannot dispatch or acquire after departure.
     * @param {Object} context The Bridge-stamped writer pair.
     * @returns {Promise<Array>|null}
     */
    cancelWriterGestures(context) {
        let   flights = this.#gestureReplays.get(this.transactionOwner(context)),
              pending = [];

        for (const flight of flights ?? []) {
            if (flight.dispatched) {
                pending.push(flight.settled);

                if (!flight.departed) {
                    // The original drive, or its window-departure rejection, owns settlement.
                    Promise.resolve().then(() => Neo.main.addon.EventSimulator.cancelGesture({
                        replayId: flight.replayId, windowId: flight.windowId
                    })).catch(() => {})
                }
            }

            flight.departed = true
        }

        return pending.length ? Promise.all(pending) : null
    }

    /**
     * @summary Dispatches one event through its window's EventSimulator, imported into that window once.
     * @param {Object} data          The event to dispatch
     * @param {String} data.id       The target's DOM id, or `'document.body'`
     * @param {Object} data.options  The event constructor options
     * @param {String} data.type     The event type, e.g. `'mousemove'`
     * @param {String} data.windowId The window that owns the target
     * @returns {Promise<Boolean>}
     */
    async dispatch({id, options, type, windowId}) {
        let EventSimulator = await Neo.currentWorker.getAddon('EventSimulator', windowId);

        return await EventSimulator.dispatch({id, options, type, windowId})
    }

    /**
     * @summary Resolves and executes one whole physical drag while preserving Engine/Brain ownership:
     * App validates and resolves geometry, source Main drives and observes the atomic Pointer lifecycle.
     * Every expected refusal returns a typed failure receipt rather than throwing metadata the current
     * JSON-RPC path cannot preserve.
     * @param {Object} request
     * @returns {Promise<Object>}
     */
    async driveDrag({destination, durationMs, source, steps=defaultSteps, waypoints=[]}={}) {
        let me                  = this,
            resolvedSource      = null,
            resolvedDestination = null,
            executionStarted    = false;

        try {
            if (!Neo.isObject(source)) {
                throw new Error('source is required')
            }

            if (!Number.isInteger(steps) || steps < 1 || steps > maxSteps) {
                throw new Error(`steps must be an integer in [1,${maxSteps}]`)
            }

            durationMs ??= Math.max(160, steps * 20);

            if (!Number.isFinite(durationMs) || durationMs < steps * minStepDurationMs || durationMs > maxDurationMs) {
                throw new Error(`durationMs must be between steps * ${minStepDurationMs} and ${maxDurationMs}`)
            }

            if (!Array.isArray(waypoints)) {
                throw new Error('waypoints must be an array')
            }

            let sourceWindow = await me.resolveWindow(source.windowId);

            resolvedSource      = await me.resolveNodePoint(source, sourceWindow);
            resolvedDestination = await me.resolveDescriptor(destination, resolvedSource, sourceWindow, true);

            let resolvedWaypoints = [];

            for (const waypoint of waypoints) {
                resolvedWaypoints.push(await me.resolveDescriptor(waypoint, resolvedSource, sourceWindow, false))
            }

            await Neo.Main.importAddon({name: 'DragDrop', windowId: source.windowId});
            await Neo.Main.importAddon({name: 'EventSimulator', windowId: source.windowId});

            executionStarted = true;

            let outcome = await Neo.main.addon.EventSimulator.driveDrag({
                destination: resolvedDestination,
                durationMs,
                path       : [...resolvedWaypoints, resolvedDestination],
                source     : resolvedSource,
                steps,
                windowId   : source.windowId
            });

            return Neo.isObject(outcome) ? outcome :
                InteractionService.createDriveFailure({
                    code       : 'INVALID_DRIVE_RESPONSE',
                    destination: resolvedDestination,
                    message    : 'source Main returned no structured drive receipt',
                    phase      : 'dispatch',
                    source     : resolvedSource
                })
        } catch (error) {
            return InteractionService.createDriveFailure({
                code       : executionStarted ? 'DRIVE_RPC_FAILED' : 'DRIVE_RESOLUTION_FAILED',
                destination: resolvedDestination,
                message    : error?.message || String(error),
                phase      : executionStarted ? 'dispatch' : 'resolution',
                source     : resolvedSource
            })
        }
    }

    /**
     * @summary Validates and routes one atomic, target-relative replay to its owning Main window.
     * @param {Object} request An explicit contact trace or preset with an owning window and target.
     * @param {Object|null} [context] The Bridge-stamped writer, when the request is attributed.
     * @returns {Promise<Object>} An observed Engine receipt or an explicit provider refusal.
     */
    async driveGesture(request, context) {
        let   me       = this,
              provider = request?.provider,
              fail     = (status, code, message, observationAvailable=true) => ({
                  error    : {code, message},
                  observed : [],
                  observationAvailable,
                  phases   : [],
                  provider,
                  sequences: [],
                  status,
                  success  : false,
                  terminal : 'none',
                  trusted  : null
              });

        let plan;

        try {
            plan = normalizeGestureRequest(request)
        } catch (error) {
            return fail('invalid', 'INVALID_GESTURE_TRACE', error.message)
        }

        if (provider === 'browser') {
            return fail('unavailable', 'BROWSER_PROVIDER_UNAVAILABLE', 'Engine Main has no attached browser-input driver')
        }

        let   {target, windowId} = plan,
              writer             = context == null ? null : me.transactionOwner(context),
              departed           = () => fail('interrupted', 'GESTURE_WRITER_DEPARTED', 'the writer departed before replay began');

        let acquisition, flight, flights, receipt,
            dispatched = false;

        if (Neo.currentWorker?.isSharedWorker === false && Neo.config.windowId && Neo.config.windowId !== windowId) {
            return fail('unavailable', 'GESTURE_WINDOW_MISMATCH', 'the named window does not own this dedicated App worker')
        }

        if (context != null && !writer) {
            return fail('denied', 'GESTURE_WRITE_DENIED', 'gesture replay needs a complete writer identity')
        }

        if (writer) {
            flights = me.#gestureReplays.get(writer);

            if (flights && [...flights].some(entry => entry.departed)) {
                return departed()
            }

            if (!flights) {
                flights = new Set();
                me.#gestureReplays.set(writer, flights)
            }

            flight = {
                departed  : false,
                dispatched: false,
                replayId  : (Neo.currentWorker?.id ?? me.id) + ':gesture:' + ++me.#gestureSequence,
                windowId
            };
            flight.settled = new Promise(resolve => {flight.settle = resolve});
            flights.add(flight)
        }

        try {
            await me.resolveDomRect(target, windowId);
            await Neo.Main.importAddon({name: 'EventSimulator', windowId});

            if (flight) {
                if (flight.departed) return departed();

                let targetPath = await Neo.main.addon.EventSimulator.getGestureTarget({target, windowId});

                if (flight.departed) return departed();

                // The component registry also resolves managed wrapper IDs in the physical path.
                let owner = targetPath?.map(({id}) => id && Neo.getComponent(id))
                    .find(component => component?.mounted && component.windowId === windowId);

                if (!owner) {
                    return fail('unavailable', 'GESTURE_TARGET_OWNER_UNAVAILABLE', 'the target has no live component owner in the selected window')
                }

                try {
                    acquisition = me.assertWritable(context, owner.id)
                } catch (error) {
                    return fail('denied', 'GESTURE_WRITE_DENIED', error.message)
                }

                Object.assign(plan, {replayId: flight.replayId, targetPath});
                flight.dispatched = true
            }

            dispatched = true;
            let outcome = await Neo.main.addon.EventSimulator.driveGesture(plan);

            if (!(Neo.isObject(outcome) && outcome.provider === 'engine' && typeof outcome.success === 'boolean' &&
                Array.isArray(outcome.observed) && Array.isArray(outcome.phases) && Array.isArray(outcome.sequences) &&
                ['none', 'end', 'cancel'].includes(outcome.terminal) && (outcome.trusted === null || typeof outcome.trusted === 'boolean'))) {
                return fail('interrupted', 'INVALID_GESTURE_RESPONSE', 'Main returned no complete gesture receipt', false)
            }

            receipt = outcome;
            return receipt
        } catch (error) {
            if (flight?.departed && !dispatched) return departed();

            if (Neo.currentWorker?.isDeparture?.(error, windowId)) {
                return fail('interrupted', 'GESTURE_WINDOW_DEPARTED', 'the owning window departed before its receipt was available', !dispatched)
            }

            return fail(
                dispatched ? 'interrupted' : 'unavailable',
                dispatched ? 'GESTURE_RPC_FAILED' : 'GESTURE_TARGET_UNAVAILABLE',
                error?.message || String(error),
                !dispatched
            )
        } finally {
            try {
                if (acquisition) {
                    if (receipt?.success) {
                        me.finishWritable(acquisition)
                    } else {
                        let refused = receipt?.observed.length === 0 && ['busy', 'invalid', 'unavailable'].includes(receipt.status);

                        me.failWritable(acquisition, receipt?.error?.message, refused ? 'pre-mutation' : 'unknown')
                    }
                }
            } finally {
                if (flight) {
                    flights.delete(flight);
                    if (!flights.size) me.#gestureReplays.delete(writer);
                    flight.settle()
                }
            }
        }
    }

    /**
     * @summary Validates one normalized node anchor.
     * @param {Object|null} anchor
     * @returns {{x:Number,y:Number}}
     * @protected
     */
    normalizeAnchor(anchor) {
        anchor ??= defaultAnchor;

        if (
            !Neo.isObject(anchor) || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y) ||
            anchor.x < 0 || anchor.x > 1 || anchor.y < 0 || anchor.y > 1
        ) {
            throw new Error('anchor must contain finite x/y values in [0,1]')
        }

        return {x: anchor.x, y: anchor.y}
    }

    /**
     * @summary Resolves one destination/waypoint descriptor through exactly one declared mode.
     * @param {Object} descriptor
     * @param {Object} source
     * @param {Object} sourceWindow
     * @param {Boolean} allowDelta
     * @returns {Promise<Object>}
     * @protected
     */
    async resolveDescriptor(descriptor, source, sourceWindow, allowDelta=true) {
        let me = this;

        if (!Neo.isObject(descriptor)) {
            throw new Error('destination and waypoints must be objects')
        }

        if (Object.hasOwn(descriptor, 'screenX') || Object.hasOwn(descriptor, 'screenY')) {
            throw new Error('caller-supplied screen coordinates are not accepted; Engine derives them from window geometry')
        }

        let
            nodeMode  = Object.hasOwn(descriptor, 'targetId'),
            pointMode = Object.hasOwn(descriptor, 'clientX') || Object.hasOwn(descriptor, 'clientY'),
            deltaMode = Object.hasOwn(descriptor, 'deltaX') || Object.hasOwn(descriptor, 'deltaY'),
            modeCount = Number(nodeMode) + Number(pointMode) + Number(deltaMode);

        if (modeCount !== 1 || (deltaMode && !allowDelta)) {
            throw new Error(`descriptor requires exactly one ${allowDelta ? 'node, point, or delta' : 'node or point'} mode`)
        }

        if (nodeMode) {
            return me.resolveNodePoint(descriptor, sourceWindow)
        }

        if (pointMode) {
            if (typeof descriptor.windowId !== 'string' || !descriptor.windowId) {
                throw new Error('point mode requires windowId')
            }

            return me.resolvePoint({...descriptor, sourceWindow})
        }

        if (!Number.isFinite(descriptor.deltaX) || !Number.isFinite(descriptor.deltaY)) {
            throw new Error('delta mode requires finite deltaX/deltaY')
        }

        return me.resolvePoint({
            clientX : source.targetClient.x + descriptor.deltaX,
            clientY : source.targetClient.y + descriptor.deltaY,
            sourceWindow,
            windowId: source.windowId
        })
    }

    /**
     * @summary Reads one target's visual viewport rect from its owning Main realm.
     * @param {String} targetId
     * @param {String} windowId
     * @returns {Promise<Object>}
     * @protected
     */
    async resolveDomRect(targetId, windowId) {
        let rect = await Neo.main.DomAccess.getBoundingClientRect({id: targetId, windowId});

        if (
            !rect || !Number.isFinite(rect.x) || !Number.isFinite(rect.y) ||
            !Number.isFinite(rect.width) || !Number.isFinite(rect.height) ||
            rect.width <= 0 || rect.height <= 0
        ) {
            throw new Error(`target '${targetId}' in window '${windowId}' has no finite rendered rectangle`)
        }

        return rect
    }

    /**
     * @summary Resolves one DOM node descriptor at its normalized visual anchor.
     * @param {Object} descriptor
     * @param {Object} sourceWindow
     * @returns {Promise<Object>}
     * @protected
     */
    async resolveNodePoint({anchor, targetId, windowId}, sourceWindow) {
        let me = this;

        if (typeof targetId !== 'string' || !targetId || typeof windowId !== 'string' || !windowId) {
            throw new Error('node mode requires non-empty targetId and windowId')
        }

        let
            normalized = me.normalizeAnchor(anchor),
            rect       = await me.resolveDomRect(targetId, windowId);

        return me.resolvePoint({
            clientX: rect.x + rect.width  * normalized.x,
            clientY: rect.y + rect.height * normalized.y,
            sourceWindow,
            targetId,
            windowId
        })
    }

    /**
     * @summary Converts a target-window local point into both global screen and source-event client
     * coordinates. Destination windows provide geometry only; every event still routes to source Main.
     * @param {Object} options
     * @param {Number} options.clientX
     * @param {Number} options.clientY
     * @param {Object} options.sourceWindow
     * @param {String} options.windowId
     * @returns {Promise<Object>}
     * @protected
     */
    async resolvePoint({clientX, clientY, sourceWindow, targetId, windowId}) {
        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
            throw new Error('target-local clientX/clientY must be finite')
        }

        let
            targetWindow = windowId === sourceWindow.id ? sourceWindow : await this.resolveWindow(windowId),
            screen       = {
                x: targetWindow.innerRect.x + clientX,
                y: targetWindow.innerRect.y + clientY
            };

        return {
            screen,
            sourceEventClient: {
                x: screen.x - sourceWindow.innerRect.x,
                y: screen.y - sourceWindow.innerRect.y
            },
            targetClient: {x: clientX, y: clientY},
            ...(targetId ? {targetId} : {}),
            windowId
        }
    }

    /**
     * @summary Reads one window's current Main-realm geometry with a finite inner-viewport origin.
     *
     * The Window manager is the cross-window projection, but an ordinary dedicated-worker window
     * can connect before publishing a geometry record. Atomic automation needs live geometry at
     * execution time anyway, so the owning Main realm is the authority and the manager's shared
     * calculator keeps browser-chrome normalization identical to the projection path.
     * @param {String} windowId
     * @returns {Promise<Object>}
     * @protected
     */
    async resolveWindow(windowId) {
        if (typeof windowId !== 'string' || !windowId) {
            throw new Error('windowId must be a non-empty string')
        }

        let
            windowData = await Neo.Main.getWindowData({windowId}),
            geometry   = windowData ? WindowManager.calculateGeometry(windowData) : null;

        if (!geometry?.innerRect || !Number.isFinite(geometry.innerRect.x) || !Number.isFinite(geometry.innerRect.y)) {
            throw new Error(`window '${windowId}' has no live inner-viewport geometry`)
        }

        return {id: windowId, ...geometry}
    }

    /**
     * Simulates a native DOM event sequence on the client.
     *
     * @param {Object} params
     * @param {Object[]} params.events - Sequence of event config objects
     * @returns {Promise<Boolean>}
     */
    async simulateEvent({events}) {
        let me      = this,
            success = true;

        if (!Array.isArray(events)) {
            throw new Error('InteractionService: events must be an array')
        }

        for (const event of events) {
            if (event.delay) {
                await me.timeout(event.delay)
            }

            let dispatched = await me.dispatch({
                id      : event.targetId,
                options : event.options,
                type    : event.type,
                windowId: event.windowId
            });

            success = dispatched && success
        }

        return success
    }
}

export default Neo.setupClass(InteractionService);
