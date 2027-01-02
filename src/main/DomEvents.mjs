import Base           from '../core/Base.mjs';
import Observable     from '../core/Observable.mjs';
import RouteMixin     from './mixin/Route.mjs';
import StringUtil     from '../util/String.mjs';
import TouchDomEvents from './mixin/TouchDomEvents.mjs';

const globalDomEvents = [
    {name: 'change',      handler: 'onChange'},
    {name: 'click',       handler: 'onClick'},
    {name: 'contextmenu', handler: 'onContextMenu'},
    {name: 'dblclick',    handler: 'onDoubleClick'},
    {name: 'focusin',     handler: 'onFocusIn'},
    {name: 'focusout',    handler: 'onFocusOut'},
    {name: 'input',       handler: 'onChange'},
    {name: 'keydown',     handler: 'onKeyDown'},
    {name: 'keyup',       handler: 'onKeyUp'},
    {name: 'mousedown',   handler: 'onMouseDown'},
    {name: 'mouseenter',  handler: 'onMouseEnter', options: {capture: true}},
    {name: 'mouseleave',  handler: 'onMouseLeave', options: {capture: true}},
    {name: 'mouseup',     handler: 'onMouseUp'},
    {name: 'pointerdown', handler: 'onPointerDown', options: {capture: true, passive: true}},
    {name: 'scroll',      handler: 'onScroll',     options: {capture: true}},
    {name: 'wheel',       handler: 'onWheel',      options: {passive: true}}
];

// Will get applied to the document.body in case Neo.config.hasTouchEvents === true
const touchEvents = [
    {name: 'touchcancel', handler: 'onTouchCancel'},
    {name: 'touchend',    handler: 'onTouchEnd'},
    {name: 'touchenter',  handler: 'onTouchEnter'},
    {name: 'touchleave',  handler: 'onTouchLeave'},
    {name: 'touchmove',   handler: 'onTouchMove', options: {passive: false}},
    {name: 'touchstart',  handler: 'onTouchStart'}
];

// wheel events fire very often, so we limit the targets to avoid unnecessary post messages from main to the app worker
const globalWheelTargets = [
    'neo-c-m-scrollcontainer',
    'neo-c-w-scrollcontainer',
    'neo-calendar-yearcomponent',
    'neo-circle-component',
    'neo-dateselector',
    'neo-gallery',
    'neo-helix'
];

// separated from globalWheelTargets => performance
// buffer in ms
const globalWheelTargetsBuffer = {
    'neo-c-m-scrollcontainer'   : 100,
    'neo-c-w-scrollcontainer'   : 100,
    'neo-calendar-yearcomponent': 300,
    'neo-dateselector'          : 300
};

// separated from globalWheelTargets => performance
const globalWheelTargetsKeepEvent = [
    'neo-c-m-scrollcontainer',
    'neo-c-w-scrollcontainer'
];

const lastWheelEvent = {
    date  : null,
    target: null
};

const
    disabledInputKeys         = {},
    preventClickTargets       = [],
    preventContextmenuTargets = [],
    preventDefaultKeys        = {};

/**
 * @summary Listens for DOM events in the main thread and sends them to the App worker.
 *
 * It reports route changes too. App worker code can call `Neo.main.DomEvents.registerPreventDefaultKeys()` and
 * `registerPreventDefaultTargets()` to cancel browser defaults.
 * @class Neo.main.DomEvents
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 * @mixes Neo.main.mixin.Route
 * @mixes Neo.main.mixin.TouchDomEvents
 * @singleton
 */
class DomEvents extends Base {
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.main.DomEvents'
         * @protected
         */
        className: 'Neo.main.DomEvents',
        /**
         * todo: conditional dynamic import once the build processes can handle it
         * @member {Array} mixins=[RouteMixin,TouchDomEvents]
         */
        mixins: [RouteMixin, TouchDomEvents],
        /**
         * @member {boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * Remote method access for other workers
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'addDomListener',
                'registerDisabledInputChars',
                'registerPreventDefaultKeys',
                'registerPreventDefaultTargets',
                'unregisterDisabledInputChars',
                'unregisterPreventDefaultKeys'
            ]
        }
    }

    /**
     * @member {String} lastFragment=''
     * @protected
     */
    lastFragment = ''

    /**
     * @summary Secondary press on a surface that opts into drag-aware context menus.
     * @member {Object|null} secondaryDrag=null
     * @protected
     */
    secondaryDrag = null
    /**
     * @member {Object|null} lastMouseMoveData=null
     */
    lastMouseMoveData = null
    /**
     * The route the App worker last received, in `'pathname'` mode
     * @member {String|null} lastRoute=null
     * @protected
     */
    lastRoute = null
    /**
     *
     * @member {Object} touch
     */
    lastTouch = null
    /**
     * @member {Number|null} mouseMoveReqId=null
     */
    mouseMoveReqId = null
    /**
     * @member {Promise|null} pageResume=null Resolves when this cached document becomes active again.
     * @protected
     */
    pageResume = null

    /**
     * @member {Boolean} #departed=false Whether this window already told the SharedWorkers it leaves
     */
    #departed = false
    /**
     * Native font subscription owned by this document.
     * @member {Object|null} #fontEvents=null
     */
    #fontEvents = null
    /**
     * What was under the pointer when it last went down on a pooled row: the nodes, their boxes, and the `data-`
     * attributes of those that name a record
     * @member {Object|null} #press=null
     */
    #press = null

    /**
     * @summary Registers main-thread DOM and native font events.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        document.addEventListener('DOMContentLoaded',  me.onDomContentLoaded .bind(me));
        document.addEventListener('selectionchange',   me.onSelectionChange  .bind(me));
        document.addEventListener('visibilitychange',  me.onVisibilitychange .bind(me));
        window  .addEventListener('orientationchange', me.onOrientationChange.bind(me));
        window  .addEventListener('hashchange',        me.onHashChange       .bind(me));
        window  .addEventListener('blur',              me.onWindowBlur       .bind(me));
        window  .addEventListener('focus',             me.onWindowFocus      .bind(me));

        me.watchPixelRatio();

        if (Neo.config.useSharedWorkers) {
            window.addEventListener('pagehide', me.onPageHide.bind(me))
        }

        // The History API fires no hashchange: Back and Forward report a 'pathname' route as popstate. A #/… URL
        // from hash mode becomes its path before any worker reads the route.
        if (Neo.config.routerMode === 'pathname') {
            me.resolveRouterBasePath();
            window.addEventListener('popstate', me.sendRoute.bind(me));
            me.upgradeHashRoute(true);
            me.lastRoute    = me.getRouteKey();
            me.lastFragment = location.hash?.length > 1 ? location.hash.substring(1) : ''
        } else {
            me.recordHashSearchEntry(true)
        }

        // Unsupported browsers keep the measurements made with their currently available fonts.
        let fonts = document.fonts;

        if (typeof fonts?.addEventListener === 'function' && typeof fonts.removeEventListener === 'function') {
            let listener = me.onFontChange.bind(me);

            me.#fontEvents = {fonts, listener};
            fonts.addEventListener('loadingdone',  listener);
            fonts.addEventListener('loadingerror', listener)
        }
    }

    /**
     * @summary Releases the native font listeners with their main-thread owner.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        if (me.#fontEvents) {
            let {fonts, listener} = me.#fontEvents;

            fonts.removeEventListener('loadingdone',  listener);
            fonts.removeEventListener('loadingerror', listener);
            me.#fontEvents = null
        }

        super.destroy(...args)
    }

    /**
     * @param {Object} data
     */
    addDomListener(data) {
        let me       = this,
            i        = 0,
            len      = data.events.length,
            failedId = null,
            event, id, targetNode;

        for (; i < len; i++) {
            event = data.events[i];

            if (!me[event.handler]) {
                me[event.handler] = Neo.emptyFn
            }

            id = event.vnodeId || data.vnodeId;

            if (id === 'document.body') {
                targetNode = document.body
            } else if (Neo.config.useDomIds) {
                targetNode = document.getElementById(id)
            } else {
                targetNode = document.querySelector(`[data-neo-id='${id}']`)
            }

            if (targetNode) {
                targetNode.addEventListener(event.name, me[event.handler].bind(me), event.options)
            } else {
                failedId = id
            }
        }

        if (failedId && Neo.config.environment === 'development') {
            console.warn('DomEvents:addDomListener() => target node not found:', failedId)
        }

        Neo.worker.Manager.sendMessage(data.origin, {
            action : 'reply',
            data,
            replyId: data.id,
            success: !failedId
        })
    }

    /**
     *
     */
    addGlobalDomListeners() {
        let me = this;

        [...globalDomEvents].concat(Neo.config.hasTouchEvents ? touchEvents : []).forEach(event => {
            document.body.addEventListener(event.name, me[event.handler].bind(me), event.options)
        });
    }

    /**
     * @summary Forwards local DOM events to the App Worker unless an active `Clipboard` addon registration owns the gesture.
     * @param {Event} event
     */
    domEventListener(event) {
        if (
            (event.type === 'copy' || event.type === 'cut' || event.type === 'paste') &&
            Neo.main.addon?.Clipboard?.claimsEvent?.(event)
        ) {
            return
        }

        let me       = this,
            {target} = event,

            config = {
                action   : 'domEvent',
                eventName: event.type,

                data: {
                    ...me.getEventData(event),
                    id   : target.id,
                    value: target.value
                }
            };

        switch (event.type) {
            case 'dragover':
                if (event.cancelable) {
                    event.preventDefault()
                }
                break
            case 'drop': {
                let files = me.extractTransferFiles(event.dataTransfer);

                if (files.length > 0) {
                    config.data.files = files;

                    if (event.cancelable) {
                        event.preventDefault()
                    }
                }
                break
            }
            case 'mousemove':
            case 'pointerenter':
            case 'pointerleave':
                Object.assign(config.data, me.getMouseEventData(event));
                break
            case 'paste': {
                let files      = me.extractTransferFiles(event.clipboardData),
                    isEditable = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || Boolean(target?.isContentEditable),
                    plainText  = event.clipboardData?.getData?.('text/plain');

                if (files.length > 0) {
                    config.data.files = files;

                    if (!plainText && event.cancelable) {
                        event.preventDefault()
                    }
                } else if (!isEditable && event.cancelable) {
                    event.preventDefault()
                }
                break
            }
            default:
                if (event.cancelable) {
                    event.preventDefault()
                }
                break
        }

        Neo.worker.Manager.sendMessage('app', config)
    }

    /**
     * @summary Extracts dropped or pasted `File` entries from a `DataTransfer`, falling back to `items` when `files` is empty.
     * @param {DataTransfer|null|undefined} transfer
     * @returns {File[]}
     * @protected
     */
    extractTransferFiles(transfer) {
        if (!transfer) {
            return []
        }

        let files = transfer.files ? Array.from(transfer.files) : [];

        if (files.length === 0 && transfer.items) {
            files = Array.from(transfer.items)
                .filter(item => item?.kind === 'file')
                .map(item => item.getAsFile?.())
                .filter(Boolean)
        }

        return files
    }

    /**
     *
     * @param {HTMLElement} node
     * @returns {Object}
     */
    geAriaAttributes(node) {
        let ariaAttributes = {},
            {attributes}   = node,
            i              = 0,
            len            = attributes?.length || 0,
            attribute;

        for (; i < len; i++) {
            attribute = attributes[i];

            if (attribute.name.startsWith('aria-')) {
                ariaAttributes[attribute.name.substring(5)] = attribute.value
            }
        }

        return ariaAttributes
    }

    /**
     * Returns the distance between two points
     * @param  {Number} x1 The X position of the first point
     * @param  {Number} y1 The Y position of the first point
     * @param  {Number} x2 The X position of the second point
     * @param  {Number} y2 The Y position of the second point
     * @returns {Number}
     */
    getDistance(x1, y1, x2, y2) {
        return Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2)
    }

    /**
     * @summary Describes an event for the App worker: its target, and the nodes from there to the document.
     *
     * A pooled row can change its record between press and release. A click then names the record that was pressed.
     * @param {Event} event
     * @returns {Object}
     */
    getEventData(event) {
        let me       = this,
            {target} = event,
            path     = event.composedPath(),
            // `detail` counts the clicks of a pointer. A key and `element.click()` pressed nothing.
            press    = event.isTrusted && event.detail > 0 ? me.#press : null,
            pressed  = press && event.type === 'click' ? me.getPressedPath(event, path) : null,
            describe, result;

        if (pressed) {
            path     = pressed;
            [target] = pressed
        } else if (path.length < 1) {
            // our draggable implementation will generate paths, so we do need to check for them
            path = event.path || []
        }

        describe = (node, isTarget) => {
            let data = me.getTargetData(node, event.type, isTarget);

            return press?.records.has(node) ? {...data, data: press.records.get(node)} : data
        };

        result = {
            path     : path.map(node => describe(node, false)),
            target   : describe(target, true),
            timeStamp: event.timeStamp,
            type     : event.type
        };

        if (event.relatedTarget) {
            result.relatedTarget = me.getTargetData(event.relatedTarget, event.type, false)
        }

        return result
    }

    /**
     * @param {KeyboardEvent} event
     * @returns {Object}
     */
    getKeyboardEventData(event) {
        let {altKey, code, ctrlKey, isComposing, key, keyCode, metaKey, shiftKey} = event;

        return {
            ...this.getEventData(event),
            altKey,
            code,
            ctrlKey,
            isComposing: Boolean(isComposing),
            key,
            keyCode,
            metaKey,
            shiftKey
        }
    }

    /**
     * `pointerType` names the pointer behind a `PointerEvent` (`'mouse'`, `'pen'` or `'touch'`), as a click is in
     * current Chromium. A `MouseEvent` (a dblclick, a mousedown, a click in a browser that dispatches one) leaves it
     * `undefined`: no signal, which a consumer answers from the device (`Neo.config.hasTouchEvents`), never as a mouse.
     * @param {MouseEvent|PointerEvent} event
     * @returns {Object}
     */
    getMouseEventData(event) {
        let {altKey, button, buttons, clientX, clientY, ctrlKey, detail, metaKey, offsetX, offsetY, pageX, pageY, pointerType, screenX, screenY, shiftKey} = event;

        return {
            ...this.getEventData(event),
            altKey,
            button,
            buttons,
            clientX,
            clientY,
            ctrlKey,
            detail,
            metaKey,
            offsetX,
            offsetY,
            pageX,
            pageY,
            pointerType,
            screenX,
            screenY,
            shiftKey
        }
    }

    /**
     * @param {Element} element
     * @returns {Element[]}
     */
    getPathFromElement(element) {
        let path = [];

        if (element) {
            path.push(element);

            while (element.parentNode) {
                path.push(element.parentNode);
                element = element.parentNode
            }
        }

        return path
    }

    /**
     * @summary The path of a click that lost its button, because the row under the pointer has another record by now.
     *
     * The browser gives a click to what press and release have in common. That is only the cell, if its button is disabled
     * or hidden for the new record. A pointer that has left the pressed button clicks what is around it, as always.
     * @param {MouseEvent}    event
     * @param {EventTarget[]} path
     * @returns {EventTarget[]|null} `null` if the path of the browser is right
     */
    getPressedPath({clientX, clientY}, path) {
        let {boxes, path: pressed, records} = this.#press,
            hasChanged                      = path.some(node => records.has(node) && records.get(node).recordId !== node.dataset.recordId),
            depth                           = hasChanged ? pressed.findIndex(node => path.includes(node)) : 0,
            index                           = boxes.slice(0, depth).findIndex(box =>
                clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom);

        return index > -1 ? pressed.slice(index) : null
    }

    /**
     * @param {Object[]} path
     * @param {HTMLElement} target
     * @param {String} [eventName]
     * @returns {Object[]}
     */
    getSelectionPath(path, target, eventName) {
        if (target.parentNode && target.id.split('__').length > 1) {
            path = this.getSelectionPath(path, target.parentNode, eventName);
        }

        path.push(this.getTargetData(target, eventName, false));

        return path
    }

    /**
     * @param {HTMLElement} node
     * @param {String} [eventName]
     * @param {Boolean} [isTarget=true]
     * @returns {Object}
     */
    getTargetData(node, eventName, isTarget=true) {
        // Fast path: eliminate layout thrashing on continuous events.
        // We skip bounding rect and layout dimensions for scroll & wheel.
        let skipLayout = eventName === 'scroll' || eventName === 'wheel',
            r          = !skipLayout && node.getBoundingClientRect?.(),
            rect       = r && this.parseDomRect(r) || undefined;

        return {
            aria             : this.geAriaAttributes(node),
            checked          : node.checked,
            childElementCount: node.childElementCount,
            clientHeight     : skipLayout ? undefined : node.clientHeight,
            clientLeft       : node.clientLeft,
            clientTop        : node.clientTop,
            clientWidth      : skipLayout ? undefined : node.clientWidth,
            cls              : node.classList ? [...node.classList] : [],
            data             : {...node.dataset},
            draggable        : node.draggable,
            hidden           : node.hidden,
            id               : Neo.config.useDomIds ? node.id : node.dataset?.['neoId'],
            inert            : node.inert,
            isConnected      : node.isConnected,
            isContentEditable: node.isContentEditable,
            nodeType         : node.nodeType,
            offsetHeight     : skipLayout ? undefined : node.offsetHeight,
            offsetLeft       : node.offsetLeft,
            offsetTop        : node.offsetTop,
            offsetWidth      : skipLayout ? undefined : node.offsetWidth,
            rect,
            role             : node.role,
            scrollHeight     : skipLayout ? undefined : node.scrollHeight,
            scrollLeft       : skipLayout && !isTarget ? undefined : node.scrollLeft,
            scrollTop        : skipLayout && !isTarget ? undefined : node.scrollTop,
            scrollWidth      : skipLayout ? undefined : node.scrollWidth,
            style            : node.style?.cssText,
            tabIndex         : node.getAttribute?.('tabindex') ? node.tabIndex : null,
            tagName          : node.tagName?.toLowerCase()
        }
    }

    /**
     * Returns the first touch event found in touches or changedTouches of a TouchEvent
     * @param {TouchEvent} event
     * @returns {Touch}
     */
    getTouchCoords(event) {
        let {touches, changedTouches} = event;
        return touches?.[0] || changedTouches?.[0]
    }

    /**
     * @summary Tests whether a registered prevent-default key rule matches the incoming keyboard event.
     * Supports plain key strings (matching `event.key`) and modifier-qualified rule objects
     * (`{key, altKey?, ctrlKey?, metaKey?, shiftKey?}`).
     * @param {String|Object} entry
     * @param {KeyboardEvent} event
     * @returns {Boolean}
     * @protected
     */
    matchesPreventDefaultKey(entry, event) {
        if (Neo.isString(entry)) {
            return entry === event.key
        }

        if (!Neo.isObject(entry) || (entry.key !== undefined && entry.key !== event.key)) {
            return false
        }

        for (const mod of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
            if (entry[mod] !== undefined && Boolean(event[mod]) !== Boolean(entry[mod])) {
                return false
            }
        }

        return true
    }

    /**
     * @summary Disconnects each app this window knows of on committed departure. A window that knows
     * none yet — it unloads before its first `registerAppName` arrives, while the workers already hold its port —
     * disconnects as a whole.
     * @param {PageTransitionEvent} [event] The non-persisted pagehide, unless an aborted reply already saw a closed window
     */
    onBeforeUnload(event) {
        let {Manager}            = Neo.worker,
            {appNames, windowId} = Manager;

        if (this.#departed) return;
        this.#departed = true;

        if (appNames.length) {
            appNames.forEach(appName => {
                Manager.broadcast({action: 'disconnect', appName, windowId})
            })
        } else {
            Manager.broadcast({action: 'disconnect', windowId})
        }
    }

    /**
     * @summary Forwards what an input holds. `badInput` tells text the browser can't read from an empty input: a number
     * input reports an empty value for both.
     * @param {InputEvent} event
     */
    onChange(event) {
        let me       = this,
            {target} = event,

            data = {
                ...me.getEventData(event),
                badInput: target.validity?.badInput,
                valid   : target.checkValidity?.(),
                value   : target.value
            };

        // input and change events can pass a FileList for input type file
        if (target.files) {
            data.files = target.files
        }

        me.sendMessageToApp(data)
    }

    /**
     * @summary Forwards pointer clicks to the App Worker and prevents default browser navigation on registered
     * targets, managed pathname links, or unmodified primary clicks inside `[data-neo-worker-click]` controls
     * (preserving modified and middle-click native open-in-new-tab behavior).
     * @param {MouseEvent} event
     */
    onClick(event) {
        let me          = this,
            workerClick = (event.button ?? 0) === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
                Boolean(event.target?.closest?.('[data-neo-worker-click]'));

        me.flushPendingMouseMove();
        me.sendMessageToApp(me.getMouseEventData(event));

        if (workerClick || me.testPathInclusion(event, preventClickTargets) || me.handlePathnameLinkClick(event)) {
            event.preventDefault()
        }
    }

    /**
     * @param {MouseEvent} event
     */
    onContextMenu(event) {
        let me = this, drag = me.secondaryDrag;

        me.flushPendingMouseMove();
        me.sendMessageToApp(me.getMouseEventData(event));

        if (!event.target?.closest?.('.neo-form-field, input, textarea, [contenteditable="true"]') &&
            (event.ctrlKey || me.testPathInclusion(event, preventContextmenuTargets) ||
                (event.button === 2 && drag?.moved))) {
            event.preventDefault()
        }

        me.secondaryDrag = null
    }

    /**
     *
     */
    onDomContentLoaded() {
        this.addGlobalDomListeners();
        this.fire('domContentLoaded')
    }

    /**
     * @param {MouseEvent} event
     */
    onDoubleClick(event) {
        let me = this;

        me.flushPendingMouseMove();
        me.sendMessageToApp(me.getMouseEventData(event));

        me.testPathInclusion(event, preventClickTargets) && event.preventDefault()
    }

    /**
     * @param {FocusEvent} event
     */
    onFocusIn(event) {
        this.sendMessageToApp(this.getEventData(event))
    }

    /**
     * A focusout raised while `Neo.main.DeltaUpdates` removes a node carries that node's id as
     * `removedNodeId`, so the app worker can tell the leave of a removed mount from a leave to elsewhere.
     * @param {FocusEvent} event
     */
    onFocusOut(event) {
        let data             = this.getEventData(event),
            {removingNodeId} = Neo.main.DeltaUpdates;

        if (removingNodeId) {
            data.removedNodeId = removingNodeId
        }

        this.sendMessageToApp(data)
    }

    /**
     * @summary Preserves native editing defaults and cancels plain keys owned by a worker-driven region.
     * A focus region can name its space-separated keys with `data-neo-worker-keys`. Its descendants inherit
     * that policy, and a nested region can supply its own. Modified shortcuts keep their browser behavior, except a
     * `Ctrl` one the region names, such as `Ctrl+End`.
     * @param {KeyboardEvent} event
     */
    onKeyDown(event) {
        let me        = this,
            {target}  = event,
            {tagName} = target,
            isInput   = tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || !!target.closest?.('select');

        if (isInput && disabledInputKeys[target.id]?.includes(event.key)) {
            event.preventDefault()
        } else {
            me.sendMessageToApp(me.getKeyboardEventData(event));

            if ((event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) &&
                !isInput && !target.isContentEditable && !target.closest?.('.neo-form-field') &&
                me.testPathInclusion(event, ['neo-grid-command-entry'])) {
                event.preventDefault()
            }

            if (
                isInput &&
                event.key === 'Tab' &&
                me.testPathInclusion(event, ['neo-grid-editor', 'neo-table-editor'], true)
            ) {
                event.preventDefault()
            }

            // A picker field opens its own picker on Alt+ArrowDown; a date or time input would open the browser's too
            if (isInput && event.altKey && event.key === 'ArrowDown' && me.testPathInclusion(event, ['neo-pickerfield'])) {
                event.preventDefault()
            }

            // A key the App Worker handles for this exact node: it still gets the event, only the default is gone.
            // The worker cannot cancel a default after the fact, so it registers the node before the key arrives.
            // When the target is `document.body`, callers register against `'document.body'` because body often has no id.
            let isComposing    = Boolean(event.isComposing || event.keyCode === 229),
                preventId      = target === document.body ? (target.id || 'document.body') : target.id,
                registeredKeys = preventDefaultKeys[preventId],
                matchesKeyRule = !isComposing && Boolean(registeredKeys?.some(entry => me.matchesPreventDefaultKey(entry, event)));

            let keyRegion          = target.closest?.('[data-neo-worker-keys]'),
                ownsGridNavigation = keyRegion?.dataset?.neoOwnsGridNavigation === 'true',
                nestedNativeAction = ownsGridNavigation && target !== keyRegion && target.closest?.('button,a[href]') &&
                    (event.key === ' ' || event.key === 'Enter'),
                regionKey          = (event.ctrlKey ? 'Ctrl+' : '') + (ownsGridNavigation && event.key === ' ' ? 'Space' : event.key),
                regionKeys         = !nestedNativeAction && !isInput && !target.isContentEditable && !event.altKey &&
                    !event.metaKey && !event.shiftKey && keyRegion?.dataset?.neoWorkerKeys;

            if (matchesKeyRule || !isComposing && regionKeys && regionKeys.split(' ').includes(regionKey)) {
                event.preventDefault()
            }

            // A grid editor sits in grid.View's scroll area, and a key its input does not consume scrolls the View,
            // recycling the pooled row the editor is embodied in. PageUp/PageDown never move a single-line caret;
            // Home/End scroll under macOS key bindings and move the caret everywhere else. Bindings follow the host
            // OS, which `navigator.platform` reports even where the user agent is emulated.
            if (
                tagName === 'INPUT' &&
                (['PageDown', 'PageUp'].includes(event.key) || ['End', 'Home'].includes(event.key) && /Mac/.test(navigator.platform)) &&
                me.testPathInclusion(event, ['neo-grid-editor'])
            ) {
                event.preventDefault()
            }

            // Arrows drive roving / efficiency focus within a neo-selection region and may not scroll the
            // page. The app still receives the keydown (sendMessageToApp above) — this only suppresses the
            // browser's scroll default. Space is intentionally NOT suppressed here: native interactive
            // targets (buttons, selects, links, contenteditable) own Enter/Space activation.
            if (
                !isInput &&
                ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp'].includes(event.key) &&
                me.testPathInclusion(event, ['neo-selection', 'neo-accordion-header'], true)
            ) {
                event.preventDefault()
            }

            // A menu item, accordion header or role-button trigger/nav-button is not a native <button>: Space activates it, like Enter, and scrolls nothing
            if (!isInput && event.key === ' ' && me.testPathInclusion(event, ['neo-menu-list', 'neo-accordion-header', 'neo-field-trigger', 'neo-nav-button'])) {
                event.preventDefault()
            }
        }
    }

    /**
     * @param {KeyboardEvent} event
     */
    onKeyUp(event) {
        this.sendMessageToApp(this.getKeyboardEventData(event))
    }

    /**
     * @param {MouseEvent} event
     */
    onMouseDown(event) {
        // another button joining a held secondary one leaves its drag under way
        if (event.button === 2 || !(event.buttons & 2)) {
            this.secondaryDrag = event.button === 2 && event.target?.closest?.('[data-neo-secondary-drag]')
                ? {moved: false, x: event.clientX, y: event.clientY} : null
        }

        this.flushPendingMouseMove();
        this.sendMessageToApp(this.getMouseEventData(event))
    }

    /**
     * @param {MouseEvent} event
     */
    onMouseEnter(event) {
        let me       = this,
            appEvent = {...me.getMouseEventData(event), fromElementId: event.fromElement?.id || null, toElementId: event.toElement?.id || null};

        me.flushPendingMouseMove();
        me.sendMessageToApp(appEvent);
        me.fire('mouseEnter', appEvent)
    }

    /**
     * @param {MouseEvent} event
     */
    onMouseLeave(event) {
        let me       = this,
            appEvent = {...me.getMouseEventData(event), fromElementId: event.fromElement?.id || null, toElementId: event.toElement?.id || null};

        me.flushPendingMouseMove();
        me.sendMessageToApp(appEvent);
        me.fire('mouseLeave', appEvent)
    }

    /**
     * @param {MouseEvent} event
     */
    onMouseMove(event) {
        let me = this;

        // up to 4 pixels are a click held by an unsteady hand
        if (me.secondaryDrag && (event.buttons & 2) &&
            Math.hypot(event.clientX - me.secondaryDrag.x, event.clientY - me.secondaryDrag.y) > 4) {
            me.secondaryDrag.moved = true
        }

        me.lastMouseMoveData = me.getMouseEventData(event);

        if (!me.mouseMoveReqId) {
            me.mouseMoveReqId = requestAnimationFrame(me.flushMouseMove.bind(me))
        }
    }

    /**
     *
     */
    flushMouseMove() {
        let me = this;

        if (me.lastMouseMoveData) {
            me.sendMessageToApp(me.lastMouseMoveData);
            me.lastMouseMoveData = null
        }

        me.mouseMoveReqId = null
    }

    /**
     * Sends a coalesced move that is still waiting for its frame, ahead of the mouse event that calls this. Without
     * it a press overtakes the move and reaches the app worker as press-then-move, so a consumer deriving movement
     * from the last reported position (a canvas's mouse state) reads the whole jump as a held button's movement.
     * Call it only on the path that sends: an event the main thread keeps has no order to restore, and flushing for
     * it would spend the frame's one move.
     */
    flushPendingMouseMove() {
        let me = this;

        if (me.mouseMoveReqId) {
            cancelAnimationFrame(me.mouseMoveReqId);
            me.flushMouseMove()
        }
    }

    /**
     * @param {MouseEvent} event
     */
    onMouseUp(event) {
        this.flushPendingMouseMove();
        this.sendMessageToApp(this.getMouseEventData(event))
    }

    /**
     * @param {Event} event
     */
    onOrientationChange(event) {
        let {orientation} = screen,
            {angle, type} = orientation,
            layout        = angle === 0 || angle === 180 ? 'portrait' : 'landscape';

        Neo.worker.Manager.sendMessage('app', {
            action: 'orientationChange',
            data  : {angle, layout, type}
        })
    }

    /**
     * @summary Keep the connection through a cached visit. A tentative navigation can still be canceled, so only
     * a non-persisted pagehide announces departure. Late worker registrations wait for the document to resume.
     * @param {PageTransitionEvent} event Native page lifecycle notification
     */
    onPageHide(event) {
        let me = this;

        if (event.persisted) {
            me.pageResume ??= new Promise(resolve => window.addEventListener('pageshow', () => {
                me.pageResume = null;
                resolve()
            }, {once: true}))
        } else {
            me.onBeforeUnload(event)
        }
    }

    /**
     * @summary Notes which records are under the pointer, before a pooled row can show others.
     * @param {PointerEvent} event
     */
    onPointerDown(event) {
        let path    = event.composedPath(),
            records = new Map(path.filter(({dataset}) => dataset?.recordId).map(node => [node, {...node.dataset}]));

        this.#press = records.size > 0 ? {boxes: path.map(node => node.getBoundingClientRect?.()), path, records} : null
    }

    /**
     * @param {Event} event
     */
    onScroll(event) {
        let me                                                               = this,
            {firstTouch, lastTouch}                                          = me,
            {clientHeight, clientWidth, scrollHeight, scrollLeft, scrollTop} = event.target,
            data;

        event.preventDefault();

        data = {
            ...me.getEventData(event),
            clientHeight,
            clientWidth,
            scrollHeight,
            scrollLeft,
            scrollTop
        };

        // A view event can precede its horizontal scrollbar event after both native offsets moved.
        let gridScrollLeft = Neo.main.addon?.GridHorizontalScrollSync?.getViewScrollLeft(event.target);
        if (Number.isFinite(gridScrollLeft)) data.gridScrollLeft = gridScrollLeft;

        if (firstTouch) {
            data.touches = {
                firstTouch: {clientX: firstTouch.clientX, clientY: firstTouch.clientY},
                lastTouch : {clientX: lastTouch .clientX, clientY: lastTouch .clientY}
            }
        }

        me.sendMessageToApp(data)
    }

    /**
     * @param {Event} event
     */
    onSelectionChange(event) {
        let me       = this,
            {target} = event,
            element  = target.type ? target : target.activeElement,
            path, targetData;

        if (target.tagName === 'BODY') {
            return
        }

        path       = me.getSelectionPath([], element);
        targetData = me.getTargetData(element);

        me.sendMessageToApp({
            path,
            selection: {direction: element.selectionDirection, end: element.selectionEnd, start: element.selectionStart},
            target   : targetData,
            timeStamp: event.timeStamp,
            type     : 'selectionchange'
        })
    }

    /**
     * @param {Event} event
     */
    onVisibilitychange(event) {
        Neo.worker.Manager.sendMessage('app', {
            action: 'visibilityChange',
            data  : {
                hidden         : document.hidden,
                visibilityState: document.visibilityState,
                windowId       : Neo.worker.Manager.windowId
            }
        })
    }

    /**
     * @summary Announces a completed or failed font load in this document's current window.
     * @protected
     */
    onFontChange() {
        let binding = this.#fontEvents;

        if (binding && !this.isDestroyed) {
            Neo.worker.Manager.sendMessage('app', {
                action: 'fontChange',
                data  : {windowId: Neo.worker.Manager.windowId}
            })
        }
    }

    /**
     * A wheel listener a component mounted on its own node (`wheel: {local: true}`) fires with that node as the
     * `currentTarget`. The global target list does not know such a node, so the node itself is the target; the body
     * listener has no local target.
     * @param {WheelEvent} event
     * @returns {Object|Boolean} `{cls: null, node}` for a local listener, otherwise false
     */
    getLocalWheelTarget(event) {
        let node = event.currentTarget;

        return node && node !== document.body ? {cls: null, node} : false
    }

    /**
     * Wheel events reach the app worker for the global target list, and for any node a component listens on
     * locally (`getLocalWheelTarget`); everything else stays on the main thread.
     * @param {WheelEvent} event
     */
    onWheel(event) {
        let target        = this.testPathInclusion(event, globalWheelTargets) || this.getLocalWheelTarget(event),
            preventUpdate = false,
            targetCls;

        if (target) {
            targetCls = target.cls;

            if (globalWheelTargetsBuffer[target.cls]) {
                let date = new Date();

                if (lastWheelEvent.date && lastWheelEvent.target === targetCls && date - lastWheelEvent.date < globalWheelTargetsBuffer[targetCls]) {
                    preventUpdate = true
                } else {
                    Object.assign(lastWheelEvent, {
                        date,
                        target: targetCls
                    })
                }
            }

            if (!preventUpdate) {
                // A wheel event is a mouse event: the mouse serializer carries the pointer position, the held
                // buttons and the modifiers (a zooming consumer zooms towards the pointer, tells the trackpad
                // pinch — ctrl + wheel on macOS — from a scroll, and keeps a drag's buttons through a wheel tick);
                // the deltas and the target's scroll geometry ride beside them.
                let {deltaMode, deltaX, deltaY, deltaZ} = event;

                this.flushPendingMouseMove();
                this.sendMessageToApp({
                    ...this.getMouseEventData(event),
                    clientHeight: target.node.clientHeight,
                    clientWidth : target.node.clientWidth,
                    deltaMode,
                    deltaX,
                    deltaY,
                    deltaZ,
                    scrollLeft  : target.node.scrollLeft,
                    scrollTop   : target.node.scrollTop
                })
            }

            if (!globalWheelTargetsKeepEvent.includes(targetCls)) {
                if (event.currentTarget !== document.body) {
                    event.preventDefault();
                    event.stopPropagation()
                }
            }
        }
    }

    /**
     * @summary Forwards settled iframe focus after an instance-owned task deferral.
     * Focus crossing into a nested document is invisible to the focus events this document forwards:
     * the element losing focus fires `focusout` with no `relatedTarget`, the `<iframe>` element that
     * now holds it fires no `focusin`, and only the window's `blur` says anything happened. Without a
     * `focusin` the app worker's focus manager reads the `focusout` as a leave after its gap — a
     * click into an iframe INSIDE a focus-holding subtree looks like leaving it. This forwards the
     * frame element as the focus target, so the worker sees a move to the component that hosts the
     * frame. `activeElement` settles after `blur`, hence the deferral; a blur that leaves the
     * document altogether (another window) has no iframe at the active element and forwards nothing.
     */
    onWindowBlur() {
        let me = this;

        me.timeout(0).then(() => {
            let node = document.activeElement,
                path = [];

            if (node?.tagName !== 'IFRAME') {
                return
            }

            for (let current = node; current; current = current.parentNode) {
                path.push(current)
            }

            me.sendMessageToApp(me.getEventData({
                composedPath: () => path,
                target      : node,
                timeStamp   : performance.now(),
                type        : 'focusin'
            }))
        })
    }

    /**
     * Tells the App Worker that this window regained focus, e.g. a user coming back from another application
     */
    onWindowFocus() {
        Neo.worker.Manager.sendMessage('app', {
            action: 'windowFocus',
            data  : {windowId: Neo.worker.Manager.windowId}
        })
    }

    /**
     * DOMRects are not spreadable => {...DOMRect} => {}
     * @param {DOMRect} rect
     * @returns {Object}
     */
    parseDomRect(rect) {
        let {bottom, height, left, right, top, width, x, y} = rect;

        return {bottom, height, left, right, top, width, x, y}
    }

    /**
     * @param {Object} data
     * @param {String[]} data.chars
     * @param {String} data.id
     */
    registerDisabledInputChars(data) {
        disabledInputKeys[data.id] = data.chars
    }

    /**
     * Cancels the browser default of `keys` while the node `id` is the keydown target, except during active IME
     * composition (`event.isComposing || event.keyCode === 229`). Unlike {@link #registerDisabledInputChars} the
     * event is still delivered to the App Worker, and the node need not be an input: this is for a key the worker
     * handles itself on a focusable container, where letting the default through as well — Tab leaving the
     * component, say — would undo what the handler does. Each entry in `keys` may be a `KeyboardEvent.key` string
     * or a modifier-qualified rule object `{key, altKey?, ctrlKey?, metaKey?, shiftKey?}`.
     * @param {Object}            data
     * @param {String}            data.id
     * @param {(String|Object)[]} data.keys `KeyboardEvent.key` strings or modifier-qualified rule objects
     */
    registerPreventDefaultKeys(data) {
        preventDefaultKeys[data.id] = data.keys
    }

    /**
     * @param {Object} data
     * @param {Array|String} data.cls
     * @param {String} data.name
     */
    registerPreventDefaultTargets(data) {
        let preventArray;

        if (!Array.isArray(data.cls)) {
            data.cls = [data.cls];
        }

        switch (data.name) {
            case 'click':
                preventArray = preventClickTargets;
                break;
            case 'contextmenu':
                preventArray = preventContextmenuTargets;
                break;
        }

        data.cls.forEach(cls => {
            !preventArray.includes(cls) && preventArray.push(cls)
        })
    }

    /**
     * Sends the parsed event data to the app worker
     * @param {Object} data
     * @protected
     */
    sendMessageToApp(data) {
        Neo.worker.Manager.sendMessage('app', {
            action   : 'domEvent',
            eventName: data.type,
            data
        })
    }

    /**
     * hello <foo>world thorsten! 3 < 4 and 5 > 3
     * @param {String} value
     * @returns {String}
     */
    stripHtml(value) {
        let doc = new DOMParser().parseFromString(value, 'text/html');

        return doc.body.textContent || ''
    }

    /**
     * @param {Object} event
     * @param {Object} targetArray
     * @param {Object} testSubstring=false
     * @returns {Object|Boolean} target cls & node if found, false otherwise
     */
    testPathInclusion(event, targetArray, testSubstring=false) {
        let countTargets = targetArray.length,
            path         = event.path || event.composedPath(),
            i            = 0,
            len          = path.length,
            j, node;

        for (; i < len; i++) {
            node = path[i];

            for (j = 0; j < countTargets; j++) {
                if (
                    testSubstring && node.classList?.value?.includes(targetArray[j]) ||
                    node.classList?.contains(targetArray[j])
                ) {
                    return {cls: targetArray[j], node}
                }
            }
        }

        return false
    }

    /**
     * @param {Object} data
     * @param {String} data.id
     */
    unregisterDisabledInputChars(data) {
        delete disabledInputKeys[data.id]
    }

    /**
     * @param {Object} data
     * @param {String} data.id
     */
    unregisterPreventDefaultKeys(data) {
        delete preventDefaultKeys[data.id]
    }

    /**
     * @summary Tells the app when this window's pixel ratio changes, because it moved to another monitor or was zoomed.
     * A moved window keeps its size in CSS pixels, so nothing else reports it. A media query asks for one ratio only,
     * so each change starts the next one.
     * @protected
     */
    watchPixelRatio() {
        let me = this;

        matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
            me.watchPixelRatio();

            Neo.worker.Manager.sendMessage('app', {
                action: 'pixelRatioChange',
                data  : {devicePixelRatio: window.devicePixelRatio}
            })
        }, {once: true})
    }
}

/**
 * Fires when the document becomes ready, after the global DOM listeners are registered. Carries no data.
 * @event domContentLoaded
 */

/**
 * Fires when the pointer enters a registered target, after the event is forwarded to the App Worker.
 * @event mouseEnter
 * @param {Object} data
 * @param {Boolean} data.altKey
 * @param {Number} data.button
 * @param {Number} data.buttons
 * @param {Number} data.clientX
 * @param {Number} data.clientY
 * @param {Boolean} data.ctrlKey
 * @param {Number} data.detail
 * @param {String|null} data.fromElementId The previous element id, or null
 * @param {Boolean} data.metaKey
 * @param {Number} data.offsetX
 * @param {Number} data.offsetY
 * @param {Number} data.pageX
 * @param {Number} data.pageY
 * @param {Object[]} data.path The composed event path
 * @param {String} [data.pointerType] The pointer type for a PointerEvent
 * @param {Object} [data.relatedTarget] The related event target, when present
 * @param {Number} data.screenX
 * @param {Number} data.screenY
 * @param {Boolean} data.shiftKey
 * @param {Object} data.target The event target data
 * @param {Number} data.timeStamp
 * @param {String|null} data.toElementId The entered element id, or null
 * @param {String} data.type The native event type
 */

/**
 * Fires when the pointer leaves a registered target, after the event is forwarded to the App Worker.
 * @event mouseLeave
 * @param {Object} data
 * @param {Boolean} data.altKey
 * @param {Number} data.button
 * @param {Number} data.buttons
 * @param {Number} data.clientX
 * @param {Number} data.clientY
 * @param {Boolean} data.ctrlKey
 * @param {Number} data.detail
 * @param {String|null} data.fromElementId The exited element id, or null
 * @param {Boolean} data.metaKey
 * @param {Number} data.offsetX
 * @param {Number} data.offsetY
 * @param {Number} data.pageX
 * @param {Number} data.pageY
 * @param {Object[]} data.path The composed event path
 * @param {String} [data.pointerType] The pointer type for a PointerEvent
 * @param {Object} [data.relatedTarget] The related event target, when present
 * @param {Number} data.screenX
 * @param {Number} data.screenY
 * @param {Boolean} data.shiftKey
 * @param {Object} data.target The event target data
 * @param {Number} data.timeStamp
 * @param {String|null} data.toElementId The next element id, or null
 * @param {String} data.type The native event type
 */

export default Neo.setupClass(DomEvents);
