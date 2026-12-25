import Base        from './Base.mjs';
import DomAccess   from '../DomAccess.mjs';
import DomEvents   from '../DomEvents.mjs';
import Observable  from '../../core/Observable.mjs';
import TapPress    from '../gesture/TapPress.mjs';
import Transform   from '../gesture/Transform.mjs';
import Translation from '../gesture/Translation.mjs';

const pointerEvents           = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'],
      touchEvents             = ['touchstart', 'touchmove', 'touchend', 'touchcancel'],
      webKitGestureEvents     = ['gesturestart', 'gesturechange', 'gestureend'],
      passive                 = {capture: true, passive: true},
      panScrollStartAttribute = 'data-neo-pan-at-scroll-start',
      releaseMenuMs           = 250;

/**
 * @summary Tracks contact ownership for subscribed nodes in one Main document, and owns the recognizers
 * that read it: `Neo.main.gesture.TapPress` for tap and press, `Neo.main.gesture.Transform` for pinch and
 * rotation, and `Neo.main.gesture.Translation` for pan and swipe. The contact stream stays in Main.
 * Native events continue through the existing raw path.
 * The pan default uses Android's density-independent slop in browser CSS pixels at normal zoom:
 * one Android dp corresponds to one CSS px in Chrome's DIP coordinate space.
 * @class Neo.main.addon.Gesture
 * @extends Neo.main.addon.Base
 */
class Gesture extends Base {
    static config = {
        /** @member {String} className='Neo.main.addon.Gesture' */
        className: 'Neo.main.addon.Gesture',
        /**
         * @member {Array} mixins=[Observable]
         * @protected
         */
        mixins: [Observable],
        /**
         * Minimum translation in CSS px before pan starts, from Android's ViewConfiguration touch slop.
         * @member {Number} panDistance=8
         * @see https://android.googlesource.com/platform/frameworks/base/+/1cdfff555f4a21f71ccc978290e2e212e2f8b168/core/java/android/view/ViewConfiguration.java
         */
        panDistance: 8,
        /**
         * Wait in ms for the touch sequence's next event after a `pointercancel`. A final `touchend` stamped
         * first means the contact had lifted; anything else, or no event in time, means the browser took it.
         * @member {Number} pointerCancelHoldMs=50
         */
        pointerCancelHoldMs: 50,
        /** @member {Boolean} preloadFilesDelay=false */
        preloadFilesDelay: false,
        /** @member {Number} pressHoldMs=500 Hold time in milliseconds before a press starts. */
        pressHoldMs: 500,
        /** @member {Number} pressMoveTolerance=8 Maximum contact movement in CSS px during a press. */
        pressMoveTolerance: 8,
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {app: ['register', 'unregister']},
        /** @member {Number} repeatDistance=24 Maximum distance in CSS px between repeated tap lifts. */
        repeatDistance: 24,
        /** @member {Number} repeatInterval=350 Maximum time in milliseconds between repeated tap lifts. */
        repeatInterval: 350,
        /** @member {Number} swipeDirectionRatio=1.2 Required dominant-to-cross-axis travel ratio. */
        swipeDirectionRatio: 1.2,
        /** @member {Number} swipeDistance=30 Minimum travel in CSS px on the dominant axis. */
        swipeDistance: 30,
        /** @member {Number} swipeReleaseWindow=100 Movement history in ms relative to the latest sample. */
        swipeReleaseWindow: 100,
        /** @member {Number} swipeRestMs=50 Maximum ms from the latest sample and from meaningful forward movement to lift. */
        swipeRestMs: 50,
        /** @member {Number} swipeSampleGapMs=40 Movement-sample gap in ms above which the swipe fit starts a new history. */
        swipeSampleGapMs: 40,
        /** @member {Number} swipeSampleLimit=32 Total contact samples retained for release qualification. */
        swipeSampleLimit: 32,
        /**
         * Inherited terminal swipe cutoff on the dominant axis, in CSS px/ms. This is distinct from the platform
         * fling floor and has not been calibrated on a handset.
         * @member {Number} swipeVelocity=0.25
         */
        swipeVelocity: 0.25,
        /** @member {Number} tapDuration=250 Maximum time in milliseconds from first contact to final lift. */
        tapDuration: 250,
        /** @member {Number} tapTolerance=8 Maximum movement in CSS px from a tap contact's start. */
        tapTolerance: 8
    }

    /** @member {Document} #document */
    #document = globalThis.document
    /** @member {Map} #nodes */
    #nodes = new Map()
    /** @member {Map} #touchSequences */
    #touchSequences = new Map()
    /** @member {Map} #pointerSequences */
    #pointerSequences = new Map()
    /** @member {Map<Number,PointerEvent>} #touchPointers */
    #touchPointers = new Map()
    /** @member {Neo.main.gesture.TapPress|null} #tapPress */
    #tapPress = null
    /** @member {Map<Number,Object>} #releasedPressMenus */
    #releasedPressMenus = new Map()
    /** @member {AbortController|null} #listeners */
    #listeners = null
    /** @member {MutationObserver|null} #observer */
    #observer = null
    /** @member {Map<String,{node: HTMLElement|null, listener: AbortController|null}>} #panScrollNodes */
    #panScrollNodes = new Map()
    /** @member {AbortController|null} #panScrollListener */
    #panScrollListener = null
    /** @member {Number} #nextGestureId */
    #nextGestureId = 0
    /** @member {Neo.main.gesture.Transform|null} #transform */
    #transform = null
    /** @member {Neo.main.gesture.Translation|null} #translation */
    #translation = null

    /**
     * @summary Creates the owned recognizers: tap and press, which the contact pipeline calls, and
     * pinch, rotation, pan and swipe, which observe `contact` frames.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me      = this,
            publish = me.publish.bind(me);

        me.#tapPress = Neo.create(TapPress, {
            cancel  : claim => me.cancelClaim(claim, [...new Set([...claim.ids.values(), ...claim.frame.changed])]),
            doc     : me.#document,
            publish,
            settings: me
        });

        me.#transform   = Neo.create(Transform,   {doc: me.#document, publish});
        me.#translation = Neo.create(Translation, {doc: me.#document, publish, settings: me});

        me.on('contact', me.#transform.track,   me.#transform);
        me.on('contact', me.#translation.track, me.#translation)
    }

    /**
     * @summary Replaces the phases observed by one component at a node without disturbing other subscribers.
     * @param {Object} data
     * @param {String} data.componentId
     * @param {String} data.id
     * @param {Number} data.registrationId App mount identity.
     * @param {String[]} data.events
     * @param {Object} [data.gestureOptions] Recognition options chosen by App for this owner.
     * @returns {Boolean}
     */
    register({componentId, id, registrationId, events, gestureOptions}) {
        let owners = this.#nodes.get(id);

        if (!owners) {
            owners = new Map();
            this.#nodes.set(id, owners)
        }

        const families = new Set(events.map(name => name.split(':')[0])),
              previous = owners.get(componentId);

        if (previous && previous.registrationId === registrationId) {
            if (!families.has('tap')) {
                this.#tapPress.clearTapHistory(previous)
            }

            previous.families = families;
            this.pruneClaims()
        } else {
            if (previous) {
                this.revoke(previous)
            }

            owners.set(componentId, {componentId, id, registrationId, families, gestureOptions})
        }

        this.syncPanScrollRegistration(id);
        this.listen();
        return true
    }

    /**
     * @summary Releases an App registration and cancels its active claims.
     * @param {Object} data
     * @param {String} data.componentId
     * @param {String} data.id
     * @param {Number} data.registrationId
     * @returns {Boolean}
     */
    unregister({componentId, id, registrationId}) {
        const owners = this.#nodes.get(id),
              owner  = owners?.get(componentId);

        if (owner && owner.registrationId === registrationId) {
            this.revoke(owner);
            owners.delete(componentId);

            if (!owners.size) {
                this.#nodes.delete(id)
            }

            this.syncPanScrollRegistration(id);

            if (!this.#nodes.size) {
                this.stopListening()
            }
        }

        return true
    }

    /** @summary Cancels active claims and releases document listeners before destroying the recognizers. */
    destroy() {
        let me = this;

        me.stopListening();
        me.#tapPress?.destroy();
        me.#nodes.clear();

        [me.#transform, me.#translation].forEach(recognizer => {
            if (recognizer) {
                me.un('contact', recognizer.track, recognizer);
                recognizer.destroy()
            }
        });

        super.destroy()
    }

    /**
     * @summary Delivers a recognizer's result through the existing Main-to-App event stream.
     * @param {Object} claim The owner supplied with a `contact` frame.
     * @param {String} eventName
     * @param {Object} data Family-specific values for the phase.
     * @returns {Boolean} Whether the phase belonged to the current claim and was sent.
     */
    publish(claim, eventName, data={}) {
        const [family, phase] = eventName.split(':');

        if ((!claim.live && phase !== 'cancel') || family !== claim.family) {
            return false
        }

        // A held pointercancel freezes its sequence: until the next touch event settles it, only a cancel publishes
        if (claim.sequence.heldCancel && phase !== 'cancel') {
            return false
        }

        let gestureId = claim.gestureId;

        if (phase === 'start') {
            if (gestureId !== null) {
                return false
            }

            gestureId = claim.gestureId = ++this.#nextGestureId;
            this.capturePointer(claim.sequence, claim.node)
        } else if (phase) {
            if (gestureId === null) {
                return false
            }

            if (phase === 'end' || phase === 'cancel') {
                claim.gestureId = null;

                if (family === 'press' && phase === 'end') {
                    this.retainPressMenu(claim)
                }

                if (![...claim.sequence.claims.values()].some(owner => owner.gestureId !== null)) {
                    this.releaseCapture(claim.sequence)
                }
            }
        } else {
            gestureId = ++this.#nextGestureId
        }

        const {componentId, id, registrationId} = claim.owner;

        DomEvents.sendMessageToApp({
            ...claim.frame,
            ...data,
            gestureId,
            ...(phase && {phase}),
            gestureOwner: {componentId, id, registrationId},
            path        : claim.sequence.path,
            type        : eventName
        });

        return true
    }

    /**
     * @summary Observes input only while this window has at least one registration.
     * @protected
     */
    listen() {
        if (this.#listeners) {
            return
        }

        const doc       = this.#document,
              signal    = (this.#listeners = new AbortController()).signal,
              options   = {...passive, signal},
              onPointer = this.onPointer.bind(this),
              onTouch   = this.onTouch.bind(this);

        pointerEvents.forEach(name => doc.addEventListener(name, onPointer, options));
        // touchmove can cancel, so an owned pair stays the recognizer's (see onTouch)
        touchEvents.forEach(name => doc.addEventListener(name, onTouch, name === 'touchmove' ? {...options, passive: false} : options));

        if (doc.defaultView.GestureEvent) {
            const onWebKitGesture = this.onWebKitGesture.bind(this);

            webKitGestureEvents.forEach(name => doc.addEventListener(name, onWebKitGesture, {capture: true, signal}))
        }

        doc.defaultView.addEventListener('drag:start', this.onDragStart.bind(this), options);
        doc.addEventListener('contextmenu', this.onContextMenu.bind(this), {capture: true, signal});
        doc.addEventListener('visibilitychange', this.onVisibility.bind(this), {signal});
        doc.defaultView.addEventListener('pagehide', this.onPageHide.bind(this), {signal})
    }

    /**
     * @summary Clears document input and cancels claims before releasing native listeners.
     * @protected
     */
    stopListening() {
        for (const entry of this.#panScrollNodes.values()) {
            this.releasePanScrollNode(entry)
        }

        this.#panScrollNodes.clear();
        this.#panScrollListener?.abort();
        this.#panScrollListener = null;
        this.onPageHide();
        this.#listeners?.abort();
        this.#listeners = null
    }

    /**
     * @summary Cancels live gestures when this document is no longer visible.
     * @protected
     */
    onVisibility() {
        if (this.#document.hidden) {
            this.onPageHide()
        } else {
            this.refreshPanScrollNodes()
        }
    }

    /**
     * @summary Invalidates live ownership on window loss or when the document goes into the background.
     * @protected
     */
    onPageHide() {
        for (const sequence of this.getSequences()) {
            this.finishNativeScrollPull(sequence);
            this.cancelSequence(sequence)
        }

        this.#pointerSequences.clear();
        this.#touchSequences.clear();
        this.#touchPointers.clear();
        this.#tapPress.reset();
        this.#releasedPressMenus.clear();
        this.syncObserver()
    }

    /**
     * @summary Tracks an opted scroll host before contact and leaves other gesture surfaces unobserved.
     * @param {String} id
     * @protected
     */
    syncPanScrollRegistration(id) {
        const owners  = this.#nodes.get(id),
              optedIn = owners && [...owners.values()].some(owner =>
                  owner.families.has('pan') && owner.gestureOptions?.pan?.atScrollStart);

        if (optedIn) {
            this.updatePanScrollNode(id, DomAccess.getElement(id, this.#document));

            if (!this.#panScrollListener) {
                const {signal} = this.#panScrollListener = new AbortController();

                this.#document.addEventListener('scroll', event => {
                    const node = event.target,
                          key  = DomAccess.getNodeId(node);

                    if (this.#panScrollNodes.has(key)) {
                        this.updatePanScrollNode(key, node);
                        this.observeNativeScrollPull(this.#touchSequences.get(true), node)
                    }
                }, {...passive, signal});
                this.#document.defaultView.addEventListener('pageshow', () => this.refreshPanScrollNodes(), {signal})
            }

            this.observeDetachment()
        } else if (this.#panScrollNodes.has(id)) {
            this.releasePanScrollNode(this.#panScrollNodes.get(id));
            this.#panScrollNodes.delete(id);

            if (!this.#panScrollNodes.size) {
                this.#panScrollListener?.abort();
                this.#panScrollListener = null
            }

            this.syncObserver()
        }
    }

    /**
     * @summary Projects the scroll offset onto the CSS marker or installs a node-local listener where directional
     * touch-action is unavailable. The fallback is in place before the browser starts a contact sequence.
     * @param {String} id
     * @param {HTMLElement|null} node
     * @protected
     */
    updatePanScrollNode(id, node) {
        const me       = this,
              previous = me.#panScrollNodes.get(id);

        if (previous?.node !== node) {
            me.releasePanScrollNode(previous);

            const listener = node && !me.#document.defaultView.CSS?.supports('touch-action', 'pan-x pan-down pinch-zoom')
                ? new AbortController() : null;

            listener && node.addEventListener('touchmove', event => me.onPanScrollTouchMove(event), {
                capture: true,
                passive: false,
                signal : listener.signal
            });
            me.#panScrollNodes.set(id, {node, listener})
        }

        if (node && !me.#panScrollNodes.get(id).listener) {
            node.toggleAttribute(panScrollStartAttribute, node.scrollTop <= 0)
        }
    }

    /**
     * @summary Releases the marker and any non-passive listener when the owning scroll host goes away.
     * @param {Object} [entry]
     * @protected
     */
    releasePanScrollNode(entry) {
        const sequence = this.#touchSequences.get(true);

        if (entry?.node && sequence?.nativeScrollPull?.node === entry.node) {
            this.finishNativeScrollPull(sequence)
        }

        entry?.node?.removeAttribute(panScrollStartAttribute);
        entry?.listener?.abort()
    }

    /**
     * @summary Defers to the scroll region under the contact before a fallback pull can own it.
     * @param {EventTarget[]} path
     * @param {HTMLElement} host
     * @returns {Boolean}
     * @protected
     */
    hasNestedScrollHost(path, host) {
        const {defaultView} = this.#document;

        return path.slice(0, path.indexOf(host)).some(node => node.nodeType === 1 && node.scrollHeight > node.clientHeight &&
            /^(auto|overlay|scroll)$/.test(defaultView.getComputedStyle(node).overflowY))
    }

    /**
     * @summary Keeps a downward pull at the original scroll boundary before the browser takes it. Only moves whose
     * native default was canceled enter the fallback Pan recognizer. The usual Pan slop and App threshold still apply.
     * @param {TouchEvent} event
     * @protected
     */
    onPanScrollTouchMove(event) {
        const me       = this,
              sequence = me.#touchSequences.get(event.isTrusted),
              claim    = sequence?.claims.get('pan'),
              pull     = claim?.scrollPull,
              point    = event.touches[0];

        if (!pull || claim.node !== event.currentTarget) return;

        if (event.touches.length !== 1 || point.identifier !== pull.id || !event.cancelable ||
            (!pull.owned && (claim.node.scrollTop > 0 || sequence.nativeScrollPull?.started))) {
            me.cancelClaim(claim, undefined, event.timeStamp);
            return
        }

        if (!pull.owned) {
            const dx = point.clientX - pull.x,
                  dy = point.clientY - pull.y;

            if (!dx && !dy) return;

            if (dy <= Math.abs(dx)) {
                me.cancelClaim(claim, undefined, event.timeStamp);
                return
            }
        }

        event.preventDefault();

        if (event.defaultPrevented) {
            pull.owned = true;
            me.finishNativeScrollPull(sequence);
            me.sample(sequence, 'move', event.touches, event.changedTouches, event.timeStamp, claim)
        } else {
            me.cancelClaim(claim, undefined, event.timeStamp)
        }
    }

    /**
     * @summary Reads offsets restored while the window was hidden or cached.
     * @protected
     */
    refreshPanScrollNodes() {
        for (const id of this.#panScrollNodes.keys()) {
            this.updatePanScrollNode(id, DomAccess.getElement(id, this.#document))
        }
    }

    /**
     * @summary Reports the current native overscroll during this contact, including a return to zero inside the list.
     * @param {Object} [sequence]
     * @param {HTMLElement} node The scroller whose offset changed.
     * @protected
     */
    observeNativeScrollPull(sequence, node) {
        const pull = sequence?.nativeScrollPull;

        if (pull && pull.node === node) {
            const distance = Math.max(0, -node.scrollTop);

            if (distance !== pull.distance) {
                const phase = pull.started ? 'move' : 'start';

                pull.started = true;
                pull.distance = distance;
                this.publishNativeScrollPull(pull, phase)
            }
        }
    }

    /**
     * @summary Hands WebKit's two-finger recognition to `Transform` for the touch sequence of the same trust, and
     * keeps the native zoom off a pinch or rotation that a claim owns: one that admitted both contacts. A pair with a
     * contact outside the claim's node, and page pinch-zoom elsewhere, stay native.
     * @param {GestureEvent} event
     * @protected
     */
    onWebKitGesture(event) {
        const sequence = this.#touchSequences.get(event.isTrusted);

        if (this.ownsPair(sequence)) {
            event.cancelable && event.type !== 'gestureend' && event.preventDefault();
            this.#transform.trackWebKit(sequence, event)
        }
    }

    /**
     * @summary Ends a native observation once and drops it before the post-release bounce can report again.
     * @param {Object} sequence
     * @param {String} [phase='cancel']
     * @protected
     */
    finishNativeScrollPull(sequence, phase='cancel') {
        const pull = sequence.nativeScrollPull;

        sequence.nativeScrollPull = null;
        pull?.started && this.publishNativeScrollPull(pull, phase)
    }

    /**
     * @summary Sends native geometry to the same registered scroll host without emitting a Pan phase.
     * @param {Object} pull
     * @param {String} phase
     * @protected
     */
    publishNativeScrollPull({owner, distance}, phase) {
        const {componentId, id, registrationId} = owner;

        DomEvents.sendMessageToApp({type: 'nativeScrollPull', gestureOwner: {componentId, id, registrationId}, phase, distance})
    }

    /**
     * @summary Whether a live pinch or rotate claim of the touch sequence admitted both contacts of a pair.
     * @param {Object|undefined} sequence
     * @returns {Boolean}
     * @protected
     */
    ownsPair(sequence) {
        return !!sequence && ['pinch', 'rotate'].some(family => {
            const claim = sequence.claims.get(family);
            return claim?.live && claim.ids.size >= 2
        })
    }

    /**
     * @summary Tracks physical touch membership independently of native pointer cancellation.
     * @param {TouchEvent} event
     * @protected
     */
    onTouch(event) {
        const me                                         = this,
              {changedTouches, isTrusted, touches, type} = event;
        let sequence = me.#touchSequences.get(isTrusted);

        // On a fresh start all active contacts are new. A detached start target can keep its
        // terminal event off the document path, leaving an empty cohort here until the next start.
        if (type === 'touchstart' && touches.length > 0 && touches.length === event.changedTouches.length && !this.#document.hidden) {
            if (sequence) {
                me.finishNativeScrollPull(sequence);
                me.cancelSequence(sequence)
            }

            sequence = me.createSequence(event, 'touch');

            if (sequence.claims.has('press') || sequence.claims.has('tap')) {
                const first = event.changedTouches[0];

                sequence.sourcePointer = [...me.#touchPointers.values()].find(pointer => pointer.target === first.target &&
                    Math.abs(pointer.clientX - first.clientX) <= 1 && Math.abs(pointer.clientY - first.clientY) <= 1)
            }

            me.#touchSequences.set(isTrusted, sequence)
        }

        if (!sequence) {
            return
        }

        const kind = type.substring(5);

        if (sequence.heldCancel) {
            me.resolveHeldCancel(sequence, kind === 'end' && !touches.length && event.timeStamp <= sequence.heldCancel.timeStamp)
        }

        const pan  = sequence.claims.get('pan'),
              pull = sequence.nativeScrollPull;

        if (kind === 'start' && pan?.scrollPull && touches.length > 1) {
            me.cancelClaim(pan, undefined, event.timeStamp)
        }

        if (pull) {
            if (touches.length > 1 || kind === 'cancel') {
                me.finishNativeScrollPull(sequence)
            } else if (kind === 'move') {
                me.observeNativeScrollPull(sequence, pull.node)
            } else if (!touches.length) {
                const released = kind === 'end' && [...changedTouches].some(contact => contact.identifier === pull.identifier);
                me.finishNativeScrollPull(sequence, released ? 'end' : 'cancel')
            }
        }

        me.sample(sequence, kind, touches, changedTouches, event.timeStamp);

        // An owned pair stays the recognizer's. Under `touch-action: pan-y` the browser would take it as a native pan.
        kind === 'move' && event.cancelable && this.ownsPair(sequence) && event.preventDefault();

        if (!touches.length) {
            me.#touchSequences.delete(isTrusted);

            if (isTrusted) {
                me.#touchPointers.clear()
            }
        }

        if (kind === 'end' || kind === 'cancel') {
            me.syncObserver()
        }
    }

    /**
     * @summary Uses Pointer Events for mouse and pen, and observes browser ownership for touch.
     * @param {PointerEvent} event
     * @protected
     */
    onPointer(event) {
        const {pointerId, pointerType, type} = event;

        if (type === 'pointerdown') {
            this.#releasedPressMenus.delete(pointerId)
        }

        if (pointerType === 'touch') {
            if (!event.isTrusted) {
                return
            }

            if (type === 'pointerdown') {
                this.#touchPointers.set(pointerId, event)
            } else if (type === 'pointercancel' && this.#touchPointers.delete(pointerId)) {
                const sequence = this.#touchSequences.get(true);

                // An uncancelable TouchEvent is also possible on an eligible horizontal stroke, so pointer
                // cancellation decides ownership; Touch still owns the physical cohort's lifetime.
                if (sequence && !sequence.heldCancel) {
                    this.holdCancel(sequence, event.timeStamp)
                }
            } else if (type === 'pointerup') {
                this.#touchPointers.delete(pointerId)
            }

            return
        }

        let sequence = this.#pointerSequences.get(pointerId);

        if (type === 'pointerdown' && event.button === 0 && !this.#document.hidden) {
            if (sequence) {
                this.cancelSequence(sequence)
            }

            sequence = this.createSequence(event, pointerType, pointerId);
            sequence.sourcePointer = event;
            this.#pointerSequences.set(pointerId, sequence)
        }

        if (!sequence || (type === 'lostpointercapture' && sequence.capture !== event.target)) {
            return
        }

        const point = {identifier: pointerId, clientX: event.clientX, clientY: event.clientY, target: event.target},
              kind  = ({pointerdown: 'start', pointermove: 'move', pointerup: 'end'})[type] || 'cancel';

        this.sample(sequence, kind, kind === 'start' || kind === 'move' ? [point] : [], [point], event.timeStamp);

        if (kind === 'end' || kind === 'cancel') {
            this.#pointerSequences.delete(pointerId);
            this.releaseCapture(sequence);
            this.syncObserver()
        }
    }

    /**
     * @summary Holds a touch `pointercancel` until the sequence's next touch event decides what it was.
     * WebKit can dispatch a lift's `pointercancel` directly before the final `touchend` that it stamps after:
     * the contact had already lifted, so the browser took nothing. While the cancel is held, the sequence publishes
     * nothing but a cancel, so a frame queued before it cannot move an owner. Without a touch event within
     * `pointerCancelHoldMs`, the cancel applies.
     * @param {Object} sequence  The trusted touch sequence
     * @param {Number} timeStamp The `pointercancel`'s native time
     * @protected
     */
    holdCancel(sequence, timeStamp) {
        let me   = this,
            hold = {timeStamp};

        hold.timer = me.#document.defaultView.setTimeout(() => {
            sequence.heldCancel === hold && me.resolveHeldCancel(sequence, false)
        }, me.pointerCancelHoldMs);

        sequence.heldCancel = hold
    }

    /**
     * @summary Settles a held `pointercancel`. A lift stamped first ends the sequence as a release; anything
     * else makes the sequence browser-owned, cancelled at the `pointercancel`'s time.
     * @param {Object}  sequence The trusted touch sequence
     * @param {Boolean} lifted   True when the cohort's final `touchend` is stamped at or before the cancel
     * @protected
     */
    resolveHeldCancel(sequence, lifted) {
        let me                 = this,
            {timeStamp, timer} = sequence.heldCancel;

        me.#document.defaultView.clearTimeout(timer);
        sequence.heldCancel = null;

        if (!lifted) {
            me.cancelSequence(sequence, timeStamp);
            me.syncObserver()
        }
    }

    /**
     * @summary Yields tap and press when the existing pointer sensor arms the drag for this contact.
     * @param {CustomEvent} event
     * @protected
     */
    onDragStart(event) {
        const pointer = event.detail?.originalEvent;
        if (!pointer) return;

        const sequence = this.getSequences().find(candidate => candidate.sourcePointer === pointer);
        if (!sequence) return;

        for (const family of ['tap', 'press']) {
            const claim = sequence.claims.get(family);

            if (claim) {
                this.cancelClaim(claim, undefined, event.timeStamp)
            }
        }

        this.syncObserver()
    }

    /**
     * @summary Prevents the native default only for the contact that owns a started press.
     * @param {PointerEvent} event
     * @protected
     */
    onContextMenu(event) {
        if (!event.pointerType || event.pointerType === 'mouse' || !event.cancelable) return;

        for (const sequence of this.getSequences()) {
            const claim   = sequence.claims.get('press'),
                  pointer = sequence.sourcePointer;

            if (claim?.live && claim.node.isConnected && sequence.trusted === event.isTrusted && pointer &&
                pointer.pointerId === event.pointerId && pointer.pointerType === event.pointerType && claim.node.contains(event.target)) {
                if (claim.gestureId !== null) {
                    claim.menuHandled = true;
                    event.preventDefault()
                } else {
                    this.cancelClaim(claim, undefined, event.timeStamp);
                    this.syncObserver()
                }
                return
            }
        }

        const released = this.#releasedPressMenus.get(event.pointerId);

        if (released?.pointerType === event.pointerType &&
            released.trusted === event.isTrusted && released.node.isConnected && event.timeStamp <= released.expires &&
            released.node.contains(event.target) && this.#nodes.get(released.owner.id)?.get(released.owner.componentId) === released.owner &&
            released.owner.families.has('press')) {
            this.#releasedPressMenus.delete(event.pointerId);
            event.preventDefault()
        }
    }

    /**
     * @summary Retains the just-released contact for platforms that dispatch the menu on pointerup.
     * @param {Object} claim
     * @protected
     */
    retainPressMenu(claim) {
        const {node, owner, sequence: {sourcePointer, trusted}} = claim;

        if (!claim.menuHandled && sourcePointer && sourcePointer.pointerType !== 'mouse') {
            const now = this.#document.defaultView.performance.now();

            for (const [pointerId, menu] of this.#releasedPressMenus) {
                if (menu.expires < now) this.#releasedPressMenus.delete(pointerId)
            }

            this.#releasedPressMenus.set(sourcePointer.pointerId, {
                node, owner, trusted,
                pointerType: sourcePointer.pointerType,
                expires    : now + releaseMenuMs
            })
        }
    }

    /**
     * @summary Pins each family to its innermost eligible start surface.
     * A boundary Pan samples the scroll host on initial touch, before any movement changes the offset.
     * @param {Event} event
     * @param {String} pointerType
     * @param {Number} [pointerId]
     * @returns {Object}
     * @protected
     */
    createSequence(event, pointerType, pointerId) {
        const me       = this,
              path     = event.composedPath(),
              sequence = {claims: new Map(), elapsed: 0, pointerId, pointerType, startedAt: event.timeStamp, trusted: event.isTrusted};

        for (const node of path) {
            const id = node === me.#document.body ? 'document.body' : DomAccess.getNodeId(node);

            for (const owner of me.#nodes.get(id)?.values() ?? []) {
                for (const family of owner.families) {
                    const atScrollStart = family === 'pan' && owner.gestureOptions?.pan?.atScrollStart,
                          fallback      = atScrollStart && me.#panScrollNodes.get(id)?.listener,
                          fallbackTouch = fallback && pointerType === 'touch' && event.touches.length === 1 &&
                              !me.hasNestedScrollHost(path, node),
                          eligible      = !atScrollStart || (pointerType === 'touch' && node.scrollTop <= 0 &&
                              (fallback ? fallbackTouch : node.hasAttribute(panScrollStartAttribute)));

                    if (fallbackTouch && event.isTrusted && node.scrollTop >= 0 && !sequence.nativeScrollPull && !sequence.claims.has('pan')) {
                        sequence.nativeScrollPull = {node, owner, identifier: event.changedTouches[0].identifier, distance: 0, started: false}
                    }

                    if (!sequence.claims.has(family) && eligible) {
                        const claim = {family, gestureId: null, ids: new Map(), live: true, nextId: 0, node, owner, sequence};

                        if (fallback) {
                            const {identifier, clientX, clientY} = event.changedTouches[0];
                            claim.scrollPull = {id: identifier, x: clientX, y: clientY, owned: false}
                        }

                        sequence.claims.set(family, claim)
                    }
                }
            }
        }

        if (sequence.claims.size) {
            sequence.path = DomEvents.getEventData(event).path;
            me.observeDetachment()
        }

        return sequence
    }

    /**
     * @summary Normalizes positions and changed identities for each still-owning family.
     * @param {Object} sequence
     * @param {String} kind
     * @param {TouchList|Object[]} active
     * @param {TouchList|Object[]} changed
     * @param {Number} timeStamp
     * @param {Object} [onlyClaim] Scroll-host Pan claim whose touchmove default was canceled locally.
     * @protected
     */
    sample(sequence, kind, active, changed, timeStamp, onlyClaim) {
        sequence.elapsed = Math.max(sequence.elapsed, timeStamp - sequence.startedAt);

        const rects = new Map();

        for (const claim of onlyClaim ? [onlyClaim] : sequence.claims.values()) {
            if (kind === 'move' && claim.scrollPull && !onlyClaim) continue;

            const {ids, node} = claim;

            if (!node.isConnected) {
                this.cancelClaim(claim);
                continue
            }

            const changedIds = [],
                  release    = kind === 'end' ? [] : null;

            for (const contact of changed) {
                const {identifier, target} = contact;

                if (kind === 'start' && !ids.has(identifier) && node.contains(target)) {
                    ids.set(identifier, claim.nextId++)
                }

                if (ids.has(identifier)) {
                    const id = ids.get(identifier);

                    changedIds.push(id);
                    release?.push({id, x: contact.clientX, y: contact.clientY});

                    if (kind === 'end' || kind === 'cancel') {
                        ids.delete(identifier)
                    }
                }
            }

            if (!changedIds.length) {
                continue
            }

            if (kind === 'cancel') {
                this.cancelClaim(claim, changedIds, timeStamp);
                continue
            }

            if (!rects.has(node)) {
                rects.set(node, node.getBoundingClientRect())
            }

            const {left, top} = rects.get(node),
                  contacts    = [];

            for (const point of active) {
                if (ids.has(point.identifier)) {
                    contacts.push({id: ids.get(point.identifier), x: point.clientX - left, y: point.clientY - top})
                }
            }

            const lifted = release?.map(({id, x, y}) => ({id, x: x - left, y: y - top}));

            claim.frame = {changed: changedIds, contacts, elapsed: sequence.elapsed, pointerType: sequence.pointerType, trusted: sequence.trusted};
            this.#tapPress.track(claim, kind, lifted);

            if (!claim.live) continue;

            this.fire('contact', {claim, kind, ...claim.frame, ...(lifted && {lifted})});

            if (!contacts.length) {
                sequence.claims.delete(claim.family);
                claim.live = false;

                if (claim.gestureId !== null) {
                    this.publish(claim, `${claim.family}:cancel`)
                }
            }
        }
    }

    /**
     * @summary Cancels an owner exactly once and removes it from the current physical sequence.
     * @param {Object} claim
     * @param {Number[]} [changed]
     * @param {Number} [timeStamp] Native time, or the owning window's clock for lifecycle cancellation.
     * @protected
     */
    cancelClaim(claim, changed=[...claim.ids.values()], timeStamp=this.#document.defaultView?.performance?.now() ?? performance.now()) {
        claim.sequence.elapsed = Math.max(claim.sequence.elapsed, timeStamp - claim.sequence.startedAt);
        claim.sequence.claims.delete(claim.family);
        claim.live  = false;
        claim.frame = {changed, contacts: [], elapsed: claim.sequence.elapsed, pointerType: claim.sequence.pointerType, trusted: claim.sequence.trusted};

        this.#tapPress.track(claim, 'cancel');
        this.fire('contact', {claim, kind: 'cancel', ...claim.frame});

        if (claim.gestureId !== null) {
            this.publish(claim, `${claim.family}:cancel`)
        }
    }

    /**
     * @param {Object} sequence
     * @param {Number} [timeStamp]
     * @protected
     */
    cancelSequence(sequence, timeStamp) {
        for (const claim of sequence.claims.values()) {
            this.cancelClaim(claim, undefined, timeStamp)
        }

        this.releaseCapture(sequence)
    }

    /**
     * @param {Object} owner
     * @protected
     */
    revoke(owner) {
        for (const sequence of this.getSequences()) {
            if (sequence.nativeScrollPull?.owner === owner) {
                this.finishNativeScrollPull(sequence)
            }

            for (const claim of sequence.claims.values()) {
                if (claim.owner === owner) {
                    this.cancelClaim(claim)
                }
            }
        }

        this.syncObserver()
    }

    /**
     * @returns {Object[]} The live contact cohorts in this document.
     * @protected
     */
    getSequences() {
        return [...this.#touchSequences.values(), ...this.#pointerSequences.values()]
    }

    /**
     * @summary Ends claims whose original node or family registration no longer exists.
     * @protected
     */
    pruneClaims() {
        for (const sequence of this.getSequences()) {
            for (const claim of sequence.claims.values()) {
                if (!claim.node.isConnected || !claim.owner.families.has(claim.family)) {
                    this.cancelClaim(claim)
                }
            }
        }

        this.syncObserver()
    }

    /**
     * @summary Watches detached claims and replacements of opted-in scroll hosts.
     * @protected
     */
    observeDetachment() {
        const doc = this.#document;

        if (!this.#observer && doc.defaultView.MutationObserver) {
            this.#observer = new doc.defaultView.MutationObserver(() => {
                for (const [id, {node}] of this.#panScrollNodes) {
                    if (!node?.isConnected) {
                        this.updatePanScrollNode(id, DomAccess.getElement(id, doc))
                    }
                }

                this.pruneClaims()
            });
            this.#observer.observe(doc, {childList: true, subtree: true})
        }
    }

    /**
     * @summary Releases pointer capture and disconnects the observer once neither claims nor scroll hosts need it.
     * @protected
     */
    syncObserver() {
        const sequences = this.getSequences();

        for (const sequence of sequences) {
            if (!sequence.claims.size) {
                this.releaseCapture(sequence)
            }
        }

        if (!this.#panScrollNodes.size && !sequences.some(sequence => sequence.claims.size)) {
            this.#observer?.disconnect();
            this.#observer = null
        }
    }

    /**
     * @param {Object} sequence
     * @param {HTMLElement} node
     * @protected
     */
    capturePointer(sequence, node) {
        if (sequence.pointerId !== undefined && sequence.trusted && !sequence.capture) {
            node.setPointerCapture(sequence.pointerId);
            sequence.capture = node
        }
    }

    /**
     * @param {Object} sequence
     * @protected
     */
    releaseCapture(sequence) {
        const {capture, pointerId} = sequence;

        sequence.capture = null;

        if (capture?.hasPointerCapture(pointerId)) {
            capture.releasePointerCapture(pointerId)
        }
    }
}

/**
 * Fires for each live claim's contact start, move or end sample, and when a claim is canceled.
 * @event contact
 * @param {Object} data
 * @param {Number[]} data.changed The stable ids of contacts changed in this frame
 * @param {Object} data.claim     The owning gesture claim
 * @param {Object[]} data.contacts Active contacts as `{id, x, y}`, relative to the claimed node
 * @param {Number} data.elapsed   Elapsed milliseconds in the physical contact sequence
 * @param {String} data.kind      `'start'`, `'move'`, `'end'` or `'cancel'`
 * @param {Object[]} [data.lifted] Released contacts as `{id, x, y}` for an end sample
 * @param {String} data.pointerType The originating pointer type
 * @param {Boolean} data.trusted  Whether the originating native event was trusted
 */

export default Neo.setupClass(Gesture);
