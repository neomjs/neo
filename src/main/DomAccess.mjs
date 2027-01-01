import Base       from '../core/Base.mjs';
import DomUtils   from './DomUtils.mjs';
import ModalScope from './ModalScope.mjs';
import Rectangle  from '../util/Rectangle.mjs';
import StringUtil from '../util/String.mjs';

const
    // A number with a unit made of letters: `%` has no px value without an axis and a containing block
    lengthRE = /^\d*\.?\d+[a-z]+$/i,

    capturePassive = {
        capture: true,
        passive: true
    },

    fontSizeProps = [
        'font-family',
        'font-kerning',
        'font-size',
        'font-size-adjust',
        'font-stretch',
        'font-style',
        'font-weight',
        'letter-spacing',
        'line-height',
        'text-decoration',
        'text-transform',
        'word-break'
    ],

    modifierKeys = {
        Shift  : 1,
        Alt    : 1,
        Meta   : 1,
        Control: 1
    };

/**
 * @summary Main-thread singleton providing remote DOM access, geometry reads, focus control, and floating alignment.
 * @class Neo.main.DomAccess
 * @extends Neo.core.Base
 * @singleton
 */
class DomAccess extends Base {
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.main.DomAccess'
         * @protected
         */
        className: 'Neo.main.DomAccess',
        /**
         * Construction config for this document's modal scope owner. The default module is
         * Neo.main.ModalScope; a compatible registered replacement may supply its own config.
         * The scope is created lazily on the first modal and then retained.
         * @member {Object|null} modalScopeConfig=null
         */
        modalScopeConfig: null,
        /**
         * Remote method access for other workers
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'addScript',
                'align',
                'applyBodyCls',
                'blur',
                'execCommand',
                'focus',
                'getAttributes',
                'getBoundingClientRect',
                'getChildNodeIds',
                'getComputedStyle',
                'getLayoutRect',
                'getMaxScrollHeight',
                'getNaturalRect',
                'getOffscreenCanvas',
                'getScrollingDimensions',
                'measure',
                'monitorAutoGrow',
                'monitorAutoGrowHandler',
                'scrollBy',
                'scrollIntoView',
                'scrollTo',
                'scrollToTableRow',
                'selectNode',
                'setBodyCls',
                'setStyle',
                'startViewTransition',
                'syncModalMask',
                'transferCanvasToWorker',
                'trapFocus',
                'unalign',
                'waitForAnimation',
                'waitForNextFrame',
                'windowScrollTo',
                'writeClipboardText'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * The scroll extent cap {@link #getMaxScrollHeight} measured, 0 until its first call
     * @member {Number} #maxScrollHeight=0
     */
    #maxScrollHeight = 0
    /**
     * Monotonic counter invalidating deferred visibility focus when a newer focus request runs
     * @member {Number} #focusGeneration=0
     */
    #focusGeneration = 0

    /**
     * The modal mask and its physical and accessibility scope share one main-thread owner.
     * @member {Neo.main.ModalScope|null} modalScope=null
     * @protected
     */
    modalScope = null

    /**
     * TreeWalker node filter accepting tabbable elements outside focus-trap sentinels.
     * @param {HTMLElement} node Candidate DOM element
     * @returns {Number}
     * @protected
     * @static
     */
    static filterTabbable(node) {return !node.classList.contains('neo-focus-trap') && DomUtils.isTabbable(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP}

    /**
     * @summary Identifies the JSON-safe viewport Rectangle accepted by floating alignment.
     * @param {*} value Candidate alignment target
     * @returns {Boolean}
     * @protected
     * @static
     */
    static isSerializedRectangle(value) {return Boolean(value) && !value.nodeType &&
        ['x', 'y', 'width', 'height'].every(key => Number.isFinite(value[key]))}

    /**
     * Cancels the default browser action for a DOM event listener.
     * @param {Event} event Native DOM event
     * @protected
     * @static
     */
    static preventDefault(event) {event.preventDefault()}

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.initGlobalListeners();

        // Set up our aligning callback which is called when things change which may
        // mean that alignments need to be updated.
        me.syncAligns = me.syncAligns.bind(me)
    }

    /**
     * @returns {HTMLElement}
     */
    get modalMask() {
        let me = this;

        if (!me._modalMask) {
            me._modalMask = document.createElement('div');
            me._modalMask.className = 'neo-dialog-modal-mask';
            me._modalMask.addEventListener('mousedown', DomAccess.preventDefault, {capture : true})
        }

        return me._modalMask
    }

    /**
     * @summary Registers one alignment so it is re-resolved whenever its geometry inputs change.
     *
     * Observes the subject, the target, the target's offset parent and any constraining element with a
     * shared `ResizeObserver`, and installs the document-level scroll and mutation listeners on first
     * use. Every one of those paths re-enters `align()`, which is why that method must be idempotent
     * for an unchanged result — a resync happens far more often than a real move.
     * @param {Object} alignSpec
     */
    addAligned(alignSpec) {
        let me                                           = this,
            {constrainToElement, id, subject, targetElement} = alignSpec,
            aligns                                       = me._aligns || (me._aligns = new Map()),
            previous                                     = aligns.get(id)?.resizeTargets || [],
            next                                         = [subject, targetElement, alignSpec.offsetParent, constrainToElement];

        // A shared tooltip can change targets while staying mounted. Keep the inputs observed for
        // that particular alignment even when syncAligns passes the previous record itself.
        if (next.some((node, i) => node !== previous[i])) {
            me.updateAlignObservers(previous, next)
        }
        alignSpec.resizeTargets = next;

        if (!me.hasDocumentScrollListener) {
            document.addEventListener('scroll', me.syncAligns, {
                capture: true,
                passive: true
            });

            // A zoom, or a pan under the on-screen keyboard, moves the visual viewport without a document scroll
            globalThis.visualViewport?.addEventListener('resize', me.syncAligns, {passive: true});
            globalThis.visualViewport?.addEventListener('scroll', me.syncAligns, {passive: true});

            me.hasDocumentScrollListener = true
        }

        if (!me.documentMutationObserver) {
            me.documentMutationObserver = new MutationObserver(me.onDocumentMutation.bind(me));

            me.documentMutationObserver.observe(document.body, {
                childList: true,
                subtree  : true
            })
        }

        aligns.set(id, alignSpec)
    }

    /**
     * @param {Object} data
     * @param {Boolean} data.async
     * @param {Boolean} [data.defer=false]
     * @param {String} [data.src=true]
     */
    addScript(data) {
        if (!Object.hasOwn(data, 'async')) {
            data.async = true
        }

        this.createAndAppendElement('script', data)
    }

    /**
     * @summary Aligns a physical subject to either an element or serialized viewport Rectangle.
     * @param {Object} data
     * @param {String} data.id
     * @param {String|HTMLElement|{x:Number,y:Number,width:Number,height:Number}} [data.target]
     * @param {String|HTMLElement} [data.constrainTo]
     * @param {Boolean} [data.exposeGap] Writes the gap to the target on the subject, see {@link #writeGap}
     * @param {Boolean} [data.exposeAnchor] Places the arrow using the target and resolved subject rectangles
     * @returns {Promise<void>}
     */
    async align(data) {
        // A subject that left the DOM before the call landed, like a tooltip hidden before its first paint, has
        // nothing to align
        if (!this.getElement(data.id)) {
            return
        }

        let me             = this,
            {constrainTo}  = data,
            subject        = data.subject = me.getElement(data.id),
            {style}        = subject,
            align          = {...data},
            lastAlign      = me._aligns?.get(data.id),
            targetIsObject = typeof data.target === 'object' && !data.target?.nodeType,
            targetIsRect   = DomAccess.isSerializedRectangle(data.target);

        // The previous zone class is NOT dropped here. Removing it before the zone search knows the
        // new result means every resync passes through a classless frame, even when the zone is
        // unchanged — and a class removed and re-added around a layout read does not resume a CSS
        // animation, it destroys one and starts another (measured: `currentTime` 949ms -> `none` with
        // zero animations -> a different Animation object at 0). The swap is therefore deferred to
        // the point where the new position is known, and skipped entirely when it matches.

        // Release any constrainTo or matchSize sizing which may have been imposed
        // by a previous align call.
        me.resetDimensions(align);

        data.targetElement = targetIsObject ? null : me.getElementOrBody(data.target);
        data.targetRect    = targetIsRect ? new Rectangle(
            data.target.x,
            data.target.y,
            data.target.width,
            data.target.height
        ) : null;

        // Rectangle targets are already viewport geometry; element targets retain clipping semantics.
        align.target = data.targetRect || (data.targetElement && me.getClippedRect({id: data.targetElement}));

        if (!align.target) {
            lastAlign?.exposeAnchor && me.writeAnchor({subject, target: null});
            // Set the Component with id data.id to hidden : true
            return Neo.worker.App.setConfigs({id: data.id, hidden: true})
        }

        data.offsetParent = data.targetElement?.offsetParent || null;

        if (constrainTo) {
            align.constrainTo = me.getBoundingClientRect({id : data.constrainToElement = me.getElementOrBody(constrainTo)})
        }

        // Get an aligned clone of myRect aligned according to the align object
        let myRect           = me.getBoundingClientRect(data),
            previousPosition = lastAlign?.result?.position, // syncAligns can pass the saved record itself
            result           = data.result = myRect.alignTo(align),
            origin           = me.getFixedOrigin(subject),
            positionCls      = `neo-aligned-${result.position}`;

        Object.assign(style, {
            top      : 0,
            left     : 0,
            transform: `translate(${result.x - origin.x}px,${result.y - origin.y}px)`
        });

        if (result.width !== myRect.width) {
            style.width = `${result.width}px`
        }

        if (result.height !== myRect.height) {
            style.height = `${result.height}px`
        }

        // Place box shadow at correct edge. Swapped only on a real zone change, so an ordinary
        // resync leaves the class — and anything keyed on it, including a CSS entrance animation and
        // the shadow repaint — completely untouched.
        // A remounted subject needs the class even if its recorded alignment side is unchanged.
        if (!subject.classList.contains(positionCls)) {
            previousPosition && subject.classList.remove(`neo-aligned-${previousPosition}`);
            subject.classList.add(positionCls)
        }

        data.exposeGap && me.writeGap(subject, Rectangle.gapBetween(align.target, result));
        if (data.exposeAnchor || lastAlign?.exposeAnchor) {
            let win     = subject.ownerDocument.defaultView,
                view    = win.visualViewport,
                visible = new Rectangle((view?.offsetLeft || 0) + origin.x, (view?.offsetTop || 0) + origin.y,
                    view?.width ?? win.innerWidth, view?.height ?? win.innerHeight);

            me.writeAnchor({box: result, subject, target: data.exposeAnchor && Rectangle.getIntersection(align.target, visible)})
        }

        // Register an alignment to be kept in sync
        me.addAligned(data)
    }

    /**
     * @param {Object} data
     * @param {String[]} data.cls
     */
    applyBodyCls(data) {
        let cls = data.cls || [];
        document.body.classList.add(...cls)
    }

    /**
     * Calls blur() on a node for a given dom node id
     * @param {Object} data
     * @returns {Object} obj.id => the passed id
     */
    blur(data) {
        this.getElement(data.id)?.blur();
        return {id: data.id}
    }

    /**
     * Shared DOM-element factory: creates an element of the given tag, assigns the props onto it via
     * Object.assign, and appends it to document.head. The common primitive behind addScript(),
     * loadScript() and loadStylesheet(). Returns the element for any post-append work the caller needs.
     * @param {String} tag The element tag, e.g. 'script'.
     * @param {Object} props Properties assigned onto the element.
     * @returns {Element} The created + appended element.
     */
    createAndAppendElement(tag, props) {
        let element = document.createElement(tag);

        Object.assign(element, props);
        document.head.appendChild(element);

        return element
    }

    /**
     * @summary Release the document's modal scope with its main-thread owner.
     */
    destroy() {
        this.modalScope?.destroy();
        super.destroy()
    }

    /**
     * @param {Object} data
     * @param {String} data.command
     * @returns {Object} data
     */
    execCommand(data) {
        document.execCommand(data.command);
        return data
    }

    /**
     * @summary Calls `focus()` on a node for a given DOM node id, deferring while a connected target is staged `visibility: hidden`.
     *
     * A target that is connected but `visibility: hidden` (a shell a dock move stages before revealing it) is not
     * focused at once: the call waits up to 500 ms for the reveal ({@link #settleFocusVisibility}), then focuses it
     * only if no newer `focus()` call ran and focus has not moved elsewhere; past the wait it leaves focus where it is.
     * @param {Object}  data
     * @param {Boolean} data.children
     * @param {String}  data.id
     * @param {String}  [data.modality] 'pointer' | 'keyboard' — explicit input-modality contract. :focus-visible
     * cannot tie an async worker→main programmatic focus back to the originating pointer gesture, so the caller
     * states it. Undefined preserves user-agent behavior.
     * @param {Boolean} [data.preventScroll=false]
     * @param {String}  [data.restoreFrom] The id of a departing element this call hands focus back from. The call
     * waits for the departure to settle ({@link #settleFocusDeparture}) and focuses only a lost focus, read as the
     * hand-back applies, so a focus the user moved on meanwhile stays where it is.
     * @param {String}  [data.unlessFocusWithin] The id of a container whose current focus wins: while focus sits
     * inside it, the call leaves focus where it is. A worker decides focus one round trip late, so a choice the user
     * made in between, such as a picked list item, would otherwise be taken back.
     * @param {String} [data.expectedFocusId] Move only if this exact DOM node still has focus. A virtualized
     * navigation owner can hold focus on a stable entry while it reveals its destination.
     * @returns {Object|Promise<Object>} obj.id => the passed id; focused when expectedFocusId is supplied
     */
    focus({children, id, modality, preventScroll, restoreFrom, unlessFocusWithin, expectedFocusId}) {
        let me     = this,
            result = focused => expectedFocusId ? {id, focused} : {id};

        if (expectedFocusId && document.activeElement !== me.getElement(expectedFocusId)) {
            return result(false)
        }

        if (restoreFrom) {
            return me.settleFocusDeparture(restoreFrom, {targetId: id}).then(lost =>
                lost() ? me.focus({children, id, modality, preventScroll, unlessFocusWithin, expectedFocusId}) : result(false))
        }

        if (unlessFocusWithin && me.getElement(unlessFocusWithin)?.contains(document.activeElement)) {
            return result(false)
        }

        let node       = me.getElement(id),
            generation = ++me.#focusGeneration;

        if (node?.isConnected && getComputedStyle(node).visibility === 'hidden') {
            return me.settleFocusVisibility({generation, node}).then(ready =>
                ready() ? me.focus({children, id, modality, preventScroll, unlessFocusWithin, expectedFocusId}) : result(false))
        }

        if (node && children && !DomUtils.isFocusable(node)) {
            node = DomUtils.query(node, DomUtils.isFocusable)
        }

        if (node) {
            // Apply modality before focus. The first key after a pointer gesture restores the keyboard ring.
            if (modality === 'pointer' || modality === 'keyboard') {
                let {classList} = node,
                    pointer     = 'neo-focus-pointer',
                    keyboard    = 'neo-focus-keyboard',
                    onKeydown   = () => classList.replace(pointer, keyboard);

                if (modality === 'pointer') {
                    classList.add(pointer);
                    node.addEventListener('keydown', onKeydown, {once: true})
                } else {
                    classList.add(keyboard);
                    classList.remove(pointer)
                }

                node.addEventListener('blur', () => {
                    classList.remove(pointer, keyboard);
                    node.removeEventListener('keydown', onKeydown)
                }, {once: true})
            }

            node.focus({preventScroll});

            if (Neo.isNumber(node.selectionStart)) {
                node.selectionStart = node.selectionEnd = node.value.length
            }
        }

        return result(!!node && document.activeElement === node)
    }

    /**
     * Returns the attributes for a given dom node id
     * @param {Object}          data
     * @param {String|String[]} data.attributes either an attribute or an array of attributes
     * @param {String|String[]} data.id either an id or an array of ids
     * @returns {Array|Object} In case id is an array, an array of attribute objects is returned, otherwise an object
     */
    getAttributes({attributes, id}) {
        let returnData;

        if (Array.isArray(id)) {
            returnData = [];

            id.forEach(id => {
                returnData.push(this.getAttributes({attributes, id}))
            })
        } else {
            let node = this.getElementOrBody(id);

            returnData = {};

            if (node) {
                if (!Array.isArray(attributes)) {
                    attributes = [attributes]
                }

                attributes.forEach(attribute => {
                    returnData[attribute] = node[attribute]
                })
            }
        }

        return returnData
    }

    /**
     * Returns node.getBoundingClientRect() for a given dom node id
     * @param {Object} data
     * @param {Array|String} data.id either an id or an array of ids
     * @returns {DOMRect|DOMRect[]} In case id is an array, an array of DomRects is returned, otherwise an DomRect object
     */
    getBoundingClientRect(data) {
        let me = this,
            returnData;

        if (Array.isArray(data.id)) {
            return data.id.map(id => me.getBoundingClientRect({id}))
        } else {
            let node = me.getElementOrBody(data.nodeType ? data : data.id),
                rect = {},
                minWidth, minHeight, style;

            returnData = {};

            if (node) {
                rect      = node.getBoundingClientRect();
                style     = node.ownerDocument.defaultView.getComputedStyle(node);
                minWidth  = style.getPropertyValue('min-width');
                minHeight = style.getPropertyValue('min-height');

                // DomRect does not support spreading => {...DomRect} => {}
                returnData = Rectangle.clone(rect);

                // Measure minWidth/minHeight in other units like em/rem etc
                // Note that 0px is what the DOM reports if no minWidth is specified
                // so we do not report a minimum in these cases.
                if (lengthRE.test(minWidth) && minWidth !== '0px') {
                    returnData.minWidth = me.measure({value: minWidth, id: node})
                }
                if (lengthRE.test(minHeight) && minHeight !== '0px') {
                    returnData.minHeight = me.measure({value: minHeight, id: node})
                }
            }
        }

        return returnData
    }

    /**
     * Returns the ids of a node's direct element children, in DOM order.
     * Consistency probe primitive: lets the App Worker compare its logical child order
     * (items / vdom) against the rendered DOM truth (e.g. duplicate-node detection).
     * @param {Object} data
     * @param {String} data.id
     * @returns {String[]|null} child ids (empty string for id-less nodes), or null if the node does not exist
     */
    getChildNodeIds(data) {
        let node = document.getElementById(data.id);

        return node ? Array.from(node.children).map(child => child.id) : null
    }

    /**
     * @summary Returns the visible Rectangle of `data`, clipped by ancestors in its CSS containing-block chain.
     *
     * Static, relative, and sticky boxes walk their DOM parent chain (`parentElement`). `position: absolute`
     * boxes skip intermediate `position: static` ancestors up to their positioned or fixed-containing ancestor.
     * `position: fixed` boxes stop at the viewport boundary rather than clipping against DOM ancestors above
     * the fixed container unless an ancestor establishes a fixed-position containing block (`transform`,
     * `perspective`, `filter`, `backdrop-filter`, or layout/paint `contain`).
     * @param {Object|String} data
     * @returns {Neo.util.Rectangle|Boolean}
     */
    getClippedRect(data) {
        let me                             = this,
            node                           = me.getElement(typeof data === 'object' ? data.id : data),
            {defaultView, documentElement} = node.ownerDocument,
            rect                           = me.getBoundingClientRect(node);

        for (
            let current = node, parentElement = me.getClippingParent({defaultView, documentElement, node: current});
            parentElement && rect && parentElement !== documentElement;
            current = parentElement, parentElement = me.getClippingParent({defaultView, documentElement, node: current})
        ) {
            if (defaultView.getComputedStyle(parentElement).getPropertyValue('overflow') !== 'visible') {
                let parentRect = me.getBoundingClientRect(parentElement);

                rect = parentRect.width > 0 && parentRect.height > 0 ? rect.intersects(parentRect) : false
            }
        }

        return rect
    }

    /**
     * @summary Resolves the next ancestor in the CSS containing-block chain that can clip `node`.
     * @param {Object}      data
     * @param {Window}      data.defaultView
     * @param {HTMLElement} data.documentElement
     * @param {HTMLElement} data.node
     * @returns {HTMLElement|null}
     * @protected
     */
    getClippingParent({defaultView, documentElement, node}) {
        let position = defaultView.getComputedStyle(node).getPropertyValue('position').trim(),
            parent   = node.parentElement;

        if (position === 'fixed') {
            for (let ancestor = parent; ancestor && ancestor !== documentElement; ancestor = ancestor.parentElement) {
                let style = defaultView.getComputedStyle(ancestor);

                if (this.isFixedContainingBlock(style)) {
                    return ancestor
                }
            }

            return null
        }

        if (!node.offsetParent) {
            return null
        }

        if (position === 'absolute') {
            for (let ancestor = parent; ancestor && ancestor !== documentElement; ancestor = ancestor.parentElement) {
                let style       = defaultView.getComputedStyle(ancestor),
                    ancPosition = style.getPropertyValue('position').trim();

                if ((ancPosition && ancPosition !== 'static') || this.isFixedContainingBlock(style)) {
                    return ancestor
                }
            }

            return node.offsetParent !== documentElement ? node.offsetParent : null
        }

        return parent && parent !== documentElement ? parent : null
    }

    /**
     * @param {Object} data
     * @param {String} data.id
     * @param {String|String[]} data.style
     * @returns {Object}
     */
    getComputedStyle({id, style}) {
        let node   = this.getElement(id),
            styles = {};

        if (node) {
            let computedStyle = window.getComputedStyle(node);

            if (!Array.isArray(style)) {
                style = [style]
            }

            style.forEach(prop => {
                styles[prop] = computedStyle.getPropertyValue(prop)
            })
        }

        return styles
    }

    /**
     * @param {String|HTMLElement|Window|Document} nodeId
     * @param {Document} [doc=document] The document an id resolves in: an iframe's own, for a node inside it
     * @returns {HTMLElement|Window|Document|null}
     * @protected
     */
    getElement(nodeId, doc=document) {
        if (nodeId === 'window') {
            return doc.defaultView || globalThis
        }

        if (nodeId === 'document') {
            return doc
        }

        if (nodeId === 'document.body' || nodeId === 'body') {
            return doc.body
        }

        let node = nodeId?.nodeType ?
            nodeId : Neo.config.useDomIds ?
                doc.getElementById(nodeId) :
                doc.querySelector(`[data-neo-id='${nodeId}']`);

        return node || null
    }

    /**
     * @param {String|HTMLElement} nodeId='document.body'
     * @returns {HTMLElement|null}
     * @protected
     */
    getElementOrBody(nodeId='document.body') {
        if (!nodeId) {
            return null
        }

        return this.getElement(nodeId)
    }

    /**
     * @summary Where a `position: fixed` box at `top: 0; left: 0` lies in `getBoundingClientRect()` space.
     * That is 0,0 unless the browser reads rects against a zoomed or panned visual viewport, which a focus zoom or an
     * on-screen keyboard produces. A subject that isn't fixed, or a document without a visual viewport, keeps 0,0.
     * @param {HTMLElement} [subject] None for a fixed box that is yet to mount
     * @returns {{x: Number, y: Number}}
     * @protected
     */
    getFixedOrigin(subject=null) {
        if (!globalThis.visualViewport || subject && getComputedStyle(subject).position !== 'fixed') {
            return {x: 0, y: 0}
        }

        let probe = this._fixedOriginProbe;

        if (!probe?.isConnected) {
            probe = this._fixedOriginProbe = document.createElement('div');
            probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none';
            document.body.appendChild(probe)
        }

        let {x, y} = probe.getBoundingClientRect();

        return {x, y}
    }

    /**
     * @summary Returns transform-immune layout-box metrics for a given dom node id.
     *
     * `getBoundingClientRect()` reports VISUAL (post-transform) geometry: while a presentation
     * layer animates an ancestor (e.g. the DockFlip inverse-transform window), rect widths and
     * heights are scaled fiction. Layout consumers that persist sizes (grid column generation,
     * buffered mounting math) must read the LAYOUT box instead, which transforms never affect.
     *
     * The size contract, per node state:
     * - Rendered box: fractional computed used values, normalized to border-box when an element
     *   opts into content-box sizing.
     * - No generated box (`display: none`, `display: contents`, detached subtree): the zero
     *   shape — matching `getBoundingClientRect()`. Computed styles would report SPECIFIED
     *   sizes for boxless nodes (phantom boxes), so this path never reads them.
     * - Rendered box whose used value does not resolve to px (defensive narrowing): integer
     *   `offsetWidth`/`offsetHeight` — still layout-truth, reduced precision.
     *
     * x/y are offset-parent-relative (`offsetLeft`/`offsetTop`). Use this for size and
     * sibling-relative position semantics; use `getBoundingClientRect()` whenever viewport-space
     * coordinates are required.
     * @param {Object} data
     * @param {Array|String} data.id either an id or an array of ids
     * @returns {Object|Object[]} rect-shaped layout metrics ({x, y, left, top, right, bottom, width, height})
     */
    getLayoutRect(data) {
        let me = this;

        if (Array.isArray(data.id)) {
            return data.id.map(id => me.getLayoutRect({id}))
        }

        let node       = me.getElementOrBody(data.nodeType ? data : data.id),
            returnData = {};

        if (node) {
            if (node.getClientRects().length < 1) {
                return {x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0}
            }

            let style  = node.ownerDocument.defaultView.getComputedStyle(node),
                read   = property => parseFloat(style.getPropertyValue(property)) || 0,
                width  = parseFloat(style.getPropertyValue('width')),
                height = parseFloat(style.getPropertyValue('height')),
                x      = node.offsetLeft,
                y      = node.offsetTop;

            if (Number.isFinite(width) && Number.isFinite(height)) {
                // Used width/height track the box-sizing mode; normalize to border-box metrics
                if (style.getPropertyValue('box-sizing') === 'content-box') {
                    width  += read('padding-left') + read('padding-right')  + read('border-left-width') + read('border-right-width');
                    height += read('padding-top')  + read('padding-bottom') + read('border-top-width')  + read('border-bottom-width')
                }
            } else {
                width  = node.offsetWidth;
                height = node.offsetHeight
            }

            returnData = {x, y, left: x, top: y, right: x + width, bottom: y + height, width, height}
        }

        return returnData
    }

    /**
     * @summary The largest scroll extent in px this browser lays out, measured on the first call.
     *
     * A browser caps the extent of a scroll container however its content is split. Past the cap, Blink and WebKit
     * clamp the extent to about 33.5M px, while Gecko drops it to nothing past 17.9M px. A binary search between a
     * million px, which every engine lays out, and a billion, which none does, finds the cap with one hidden probe.
     * Past 2^24 px layout values are float-rounded, so a height counts as laid out within a few px.
     * @returns {Number}
     */
    getMaxScrollHeight() {
        let me = this;

        if (!me.#maxScrollHeight) {
            let probe   = document.createElement('div'),
                content = document.createElement('div'),
                high    = 1e9,
                low     = 1e6,
                height;

            probe.style.cssText = 'height:1px;overflow:hidden;position:absolute;visibility:hidden;width:1px';
            probe.appendChild(content);
            document.body.appendChild(probe);

            while (high - low > 1) {
                height               = Math.floor((low + high) / 2);
                content.style.height = height + 'px';
                probe.scrollHeight >= height - 16 ? (low = height) : (high = height)
            }

            // A clamping engine reports its cap a few px below the last height the search accepted
            content.style.height = low + 'px';
            me.#maxScrollHeight  = Math.min(low, probe.scrollHeight);
            probe.remove()
        }

        return me.#maxScrollHeight
    }

    /**
     * @summary The layout boxes nodes would have with the named inline style properties released.
     *
     * A node that carries an inline `height` answers that height to every rect read, never its
     * content's — so a size written from a measurement answers every later one with itself. This read lifts
     * the properties off every node, reads every layout box ({@link #getLayoutRect}: transform-immune,
     * so the answer can be written back as a CSS length) and restores the inline values, all inside
     * one task: one forced layout for any number of nodes, and no frame is painted in between.
     * @param {Object} data
     * @param {Array|String} data.id either an id or an array of ids
     * @param {String[]} [data.properties=['height']] CSS property names, spelled as in a style attribute
     * @returns {Object|Object[]} rect-shaped layout metrics, an empty object for a node that is not in the DOM
     */
    getNaturalRect({id, properties=['height']}) {
        let me      = this,
            isArray = Array.isArray(id),
            nodes   = (isArray ? id : [id]).map(nodeId => me.getElement(nodeId)),
            inline  = nodes.map(node => !node ? [] : properties.map(name => [name, node.style.getPropertyValue(name), node.style.getPropertyPriority(name)])),
            rects;

        nodes.forEach(node => node && properties.forEach(name => node.style.removeProperty(name)));

        rects = nodes.map(node => node ? me.getLayoutRect(node) : {});

        nodes.forEach((node, index) => inline[index].forEach(([name, value, priority]) => value && node.style.setProperty(name, value, priority)));

        return isArray ? rects : rects[0]
    }

    /**
     * @summary The Neo id a DOM node carries, the inverse of {@link #getElement}: its `id` while
     * `Neo.config.useDomIds`, its `data-neo-id` otherwise.
     * @param {HTMLElement|Window|Document|null} node
     * @returns {String|null} Null for a node without one, like the document or the window
     */
    getNodeId(node) {
        return (Neo.config.useDomIds ? node?.id : node?.dataset?.neoId) || null
    }

    /**
     * @deprecated No caller left. It hands the OffscreenCanvas to the requesting worker, but a canvas renders in its
     * window's canvas worker: use `transferCanvasToWorker`, which sends it there directly.
     * @param {Object} data
     * @param {String} data.id
     * @param {String} data.nodeId
     * @returns {Object}
     */
    getOffscreenCanvas(data) {
        let me   = this,
            node = me.getElement(data.nodeId),
            offscreen;

        if (!node) {
            return {
                result: {success: false}
            }
        }

        try {
            offscreen = node.transferControlToOffscreen();

            return {
                result  : {offscreen},
                transfer: [offscreen]
            }
        } catch (e) {
            return {transferred: true}
        }
    }

    /**
     * @param {HTMLElement|Object} data
     * @param {String|String[]} data.id
     * @returns {Object}
     */
    getScrollingDimensions(data) {
        let me = this;

        if (Array.isArray(data.id)) {
            return data.id.map(id => me.getScrollingDimensions({id}))
        } else {
            let node = data.nodeType ? data : me.getElementOrBody(data.id);

            return {
                clientHeight: node?.clientHeight,
                clientWidth : node?.clientWidth,
                scrollHeight: node?.scrollHeight,
                scrollWidth : node?.scrollWidth
            }
        }
    }

    /**
     *
     */
    initGlobalListeners() {
        let me = this;

        document.addEventListener('blur',      me.onDocumentBlur     .bind(me), capturePassive);
        document.addEventListener('keydown',   me.onDocumentKeyDown  .bind(me), capturePassive);
        document.addEventListener('keyup',     me.onDocumentKeyUp    .bind(me), capturePassive);
        document.addEventListener('mousedown', me.onDocumentMouseDown.bind(me), {capture : true})
    }

    /**
     * @param {HTMLElement} el
     * @returns {Boolean}
     */
    isAlignSubject(el) {
        return [...this._aligns?.values()].some(align => align.subject === el)
    }

    /**
     * @summary Checks whether a computed style establishes a containing block for `position: fixed` descendants.
     * @param {CSSStyleDeclaration} style
     * @returns {Boolean}
     * @protected
     */
    isFixedContainingBlock(style) {
        let isSet = prop => {
            let val = style.getPropertyValue(prop).trim();
            return Boolean(val && val !== 'none')
        };

        if (isSet('transform') || isSet('perspective') || isSet('filter') || isSet('backdrop-filter')) {
            return true
        }

        let contain = style.getPropertyValue('contain').trim();

        if (/\b(paint|layout|strict|content)\b/.test(contain)) {
            return true
        }

        let willChange = style.getPropertyValue('will-change').trim();

        return /\b(transform|perspective|filter|backdrop-filter|contain)\b/.test(willChange)
    }

    /**
     * Include a script into the document.head
     * You can add more attributes if needed. See: https://developer.mozilla.org/en-US/docs/Web/HTML/Element/script
     * @param {String} src
     * @param {Object} opts={defer:true}
     * @param {Boolean} [opts.async]
     * @param {Boolean} [opts.defer]
     * @returns {Promise<unknown>}
     */
    loadScript(src, opts={defer:true}) {
        return new Promise((resolve, reject) => {
            this.createAndAppendElement('script', {
                ...opts,
                onerror: reject,
                onload : resolve,
                src
            })
        })
    }

    /**
     * @summary Loads a sheet from outside the theme build into the `neo.vendor` cascade layer.
     * @description Every built theme sheet starts with the layer order statement, and `neo.vendor` comes first in it
     * (`LAYER_ORDER` in `buildScripts/util/themeCssLayers.mjs`). So every engine and app layer outranks a vendor rule,
     * whatever its selector weighs: Font Awesome's, Highlight.js's, an editor's or a map's own. A `<link>` cannot name
     * a layer, and a strict `style-src` refuses an inline `<style>`. So the sheet loads by `<link>`, then its rules move
     * into a constructed stylesheet inside `@layer neo.vendor` that the document adopts, and the link's sheet is
     * disabled. A swapped `href` refills that one stylesheet, so the old sheet's rules leave with it: the Docs source
     * view swaps it, and so does a second load under the same `id`, as `HighlightJS#switchTheme` makes. A cross-origin
     * sheet hides its rules and stays unlayered, and so does one with an `@import`, which a constructed stylesheet drops.
     * @param {String} href
     * @param {Object} dataset=null
     * @param {String} id=null
     * @returns {Promise<void>} Rejects with an Error naming `href` when the sheet fails to load
     */
    loadStylesheet(href, dataset=null, id=null) {
        let existing = id && document.getElementById(id),
            layered  = null; // Every load of this link, the first and each swapped href, fills this one sheet

        // A second load under the same id swaps that link's href, so it keeps one link and one vendor sheet
        if (existing) {
            return existing.getAttribute('href') === href ? Promise.resolve() : new Promise((resolve, reject) => {
                existing.addEventListener('error', () => reject(new Error(`Stylesheet failed to load: ${href}`)), {once: true});
                existing.addEventListener('load',  () => resolve(), {once: true});
                existing.setAttribute('href', href)
            })
        }

        return new Promise((resolve, reject) => {
            let link = this.createAndAppendElement('link', {
                href,
                onerror: () => reject(new Error(`Stylesheet failed to load: ${href}`)),
                onload : () => {
                    let text = '';

                    try {
                        let rules = [...link.sheet.cssRules]; // throws for a cross-origin sheet

                        if (!rules.some(rule => rule instanceof CSSImportRule)) {
                            // An adopted sheet resolves a relative url() against the document: a font 404s
                            text = rules.map(rule => rule.cssText).join('\n').replace(
                                /url\("(?![a-z][a-z\d+.-]*:|\/|#)([^"]*)"\)/gi,
                                (match, url) => `url("${new URL(url, link.href)}")`
                            )
                        }
                    } catch {}

                    if (text && !layered) {
                        layered = new CSSStyleSheet();
                        document.adoptedStyleSheets = [...document.adoptedStyleSheets, layered]
                    }

                    layered?.replaceSync(text && `@layer neo.vendor {${text}}`);
                    // The sheet, not the link: a disabled link drops its sheet, which callers wait on
                    link.sheet.disabled = Boolean(text);
                    resolve()
                },
                rel    : 'stylesheet'
            });

            id      && (link.id = id);
            dataset && Object.assign(link.dataset, dataset)
        })
    }

    /**
     * @summary Converts a CSS length to px: a number or a px length directly, any other unit through an off-screen
     * div that takes the node's font properties, so font-relative units resolve as they would on the node.
     *
     * A percentage comes back unchanged: it has no px value without its axis and its containing block.
     * @param {Object} data
     * @param {String|HTMLElement} data.id
     * @param {Number|String} data.value
     * @returns {Number|String} px as a Number, or a percentage as it was passed
     */
    measure({ value, id }) {
        let me   = this,
            node = id.nodeType === 1 ? id : me.getElement(id);

        if (value.endsWith('%')) {
            return value
        }
        // If it's any other CSS unit than px, it needs to be measured using the DOM
        else if (isNaN(value) && !value.endsWith('px')) {
            let elStyle = node.ownerDocument.defaultView.getComputedStyle(node),
                d       = me._measuringDiv;

            if (!d) {
                d = me._measuringDiv = document.createElement('div');
                d.style = 'position:fixed;top:-10000px;left:-10000px'
            }

            // In case a DOM update cleared it out
            document.body.appendChild(d);

            // Set all the font-size, font-weight etc style properties so that
            // em/ex/rem etc units will match
            fontSizeProps.forEach(prop => {
                d.style[prop] = elStyle[prop];
            });
            d.className   = node.className;
            d.style.width = value;

            value = parseFloat(d.ownerDocument.defaultView.getComputedStyle(d).width)

        }
        // If it's a number, or ends with px, use the numeric value.
        else {
            value = parseFloat(value)
        }

        return value
    }

    /**
     * Checks the overflow status of a TextAreaField's &lt;textarea> element and updates the
     * height so that there is never a vertical scrollbar.
     * @param {Object} data
     */
    async monitorAutoGrow(data) {
        let me     = this,
            target = data.subject = me.getElement(data.id);

        // We need to update the height on every input event is autoGrow is truthy.
        target[data.autoGrow ? 'addEventListener' : 'removeEventListener']('input', me.monitorAutoGrowHandler);

        // Fix the height up immediately too
        data.autoGrow && me.monitorAutoGrowHandler({target})
    }

    /**
     * @summary Measures how tall a growing text area has to be for its text, without moving a scroller around or beside it.
     * @param {Event|Object} data
     * @param {String} [data.id]
     * @param {HTMLElement} [data.target]
     */
    monitorAutoGrowHandler(data) {
        let target = data.target || this.getElement(data.id);

        if (!target) return;

        let {style}                           = target,
            {offsetHeight, style: fieldStyle} = target.closest('.neo-textarea'),
            ownMinBlockSize                   = [fieldStyle.minBlockSize, fieldStyle.getPropertyPriority('min-block-size')];

        // If the field folded with its text area, a scroller there would lose scroll range, and the browser would move it.
        // For this moment `minBlockSize` wins over a `min-height` of the app, which stays as it is
        fieldStyle.minBlockSize = `${offsetHeight + 1}px`;

        // Measure the scrollHeight when forced to overflow, then set height to encompass the scrollHeight.
        // Below its label, a text area would otherwise fill the height which the field keeps
        Object.assign(style, {flex: 'none', height: 0, minHeight: 0});
        fieldStyle.setProperty('--neo-textfield-input-height', `${target.scrollHeight + 5}px`);

        style.flex = style.height = style.minHeight = fieldStyle.height = '';
        fieldStyle.setProperty('min-block-size', ...ownMinBlockSize)
    }

    /**
     *
     */
    onDocumentBlur() {
        Neo.altKeyDown = Neo.controlKeyDown = Neo.metaKeyDown = Neo.shiftKeyDown = false
    }

    /**
     * @param {KeyboardEvent} keyEvent
     */
    onDocumentKeyDown(keyEvent) {
        if (modifierKeys[keyEvent.key]) {
            // e.g. Neo.isShiftKeyDown = true or Neo.isControlKeyDown = true.
            // Selection can consult this value
            Neo[`${StringUtil.uncapitalize(keyEvent.key)}KeyDown`] = true
        }
    }

    /**
     * @param {KeyboardEvent} keyEvent
     */
    onDocumentKeyUp(keyEvent) {
        if (modifierKeys[keyEvent.key]) {
            Neo[`${StringUtil.uncapitalize(keyEvent.key)}KeyDown`] = false
        }
    }

    /**
     * @param {MouseEvent} e
     */
    onDocumentMouseDown(e) {
        let focusController = e.target?.closest('[data-focus]');

        // data-focus on an element means reject mousedown gestures, and move focus
        // to the referenced element.
        if (focusController) {
            e.preventDefault();
            document.getElementById(focusController.dataset.focus)?.focus()
        }
    }

    /**
     * @param {Array} mutations
     */
    onDocumentMutation(mutations) {
        let me = this;

        // If the mutations are purely align subjects being added or removed, take no action.
        if (!mutations.every(({ type, addedNodes, removedNodes }) => {
            if (type === 'childList') {
                let nodes = [...Array.from(addedNodes), ...Array.from(removedNodes)];

                return nodes.every(a => me.isAlignSubject(a))
            }
        })) {
            me.syncAligns()
        }
    }

    /**
     *
     */
    onDomContentLoaded() {
        Neo.config.applyBodyCls && this.applyBodyCls({cls: ['neo-body']});
        Neo.config.applyFixedPositionToHtmlTag && document.documentElement.style.setProperty('position', 'fixed')
    }

    /**
     * @param {Object} data
     * @param {String[]} data.attributes
     * @param {Array} data.functions An array containing strings and/or objects
     * @param {String[]} data.styles
     * @param {String} data.vnodeId
     * @protected
     */
    onReadDom(data) {
        let attributes    = data.attributes || [],
            functions     = data.functions  || [],
            styles        = data.styles     || [],
            {vnodeId}     = data,
            retAttributes = {},
            retFunctions  = {},
            retStyles     = {},
            element       = vnodeId ? this.getElement(vnodeId) : null,
            fnName, scope;

        attributes.forEach(key => {
            retAttributes[key] = element[key]
        });

        functions.forEach((key, index) => {
            if (Neo.isObject(key)) {
                key.params         = key.params         || [];
                key.paramIsDomNode = key.paramIsDomNode || [];

                scope = key.scope ? document[key.scope] : element;

                key.params.forEach((param, paramIndex) => {
                    if (key.paramIsDomNode[paramIndex] === true) {
                        key.params[paramIndex] = this.getElement(key.params[paramIndex])
                    }
                });

                fnName = key.returnFnName ? key.returnFnName : index;
                retFunctions[fnName] = scope[key.fn](...key.params);

                if (key.returnValue) {
                    retFunctions[fnName] = retFunctions[fnName][key.returnValue]
                }
            } else {
                retFunctions[key] = element[key]()
            }
        });

        styles.forEach(key => {
            retStyles[key] = element.style[key]
        });

        Object.assign(data, {
            attributes: retAttributes,
            functions : retFunctions,
            styles    : retStyles
        });

        Neo.worker.Manager.sendMessage(data.origin, {
            action : 'reply',
            data,
            replyId: data.id,
            success: true
        })
    }

    /**
     * @param {Object} data
     * @param {HTMLElement} data.target
     * @param {HTMLElement} data.relatedTarget
     */
    onTrappedFocusMovement({target, relatedTarget}) {
        let backwards = relatedTarget && (target.compareDocumentPosition(relatedTarget) & 4);

        if (target.matches('.neo-focus-trap')) {
            let containingElement = target.parentElement,
                treeWalker        = containingElement.$treeWalker,
                topFocusTrap      = containingElement.$topFocusTrap,
                bottomFocusTrap   = containingElement.$bottomFocusTrap;

            treeWalker.currentNode = backwards ? bottomFocusTrap : topFocusTrap;
            treeWalker[backwards ? 'previousNode' : 'nextNode']();

            requestAnimationFrame(() => treeWalker.currentNode.focus())
        }
    }

    /**
     * @param {Object} data
     * @protected
     */
    read(data) {
        Neo.isFunction(data) && data()
    }

    /**
     * Stops keeping an alignment in sync: releases the observers it registered and drops its zone class.
     * Shared by {@link #syncAligns}, for a subject or target that left the document, and {@link #unalign},
     * for a subject that stays.
     * @param {Object} align A registered alignment
     * @protected
     */
    removeAligned(align) {
        let me        = this,
            {subject} = align;

        me.updateAlignObservers(align.resizeTargets, []);
        subject.classList.remove(`neo-aligned-${align.result?.position}`);
        align.exposeAnchor && me.writeAnchor({subject, target: null});
        align.exposeGap && me.writeGap(subject, null);

        me._aligns.delete(align.id)
    }

    /**
     * Resets any DOM sizing configs to the last externally configured value.
     *
     * This is used during aligning to release any constraints applied by a previous alignment.
     * @param {Object} align
     * @protected
     */
    resetDimensions(align) {
        Object.assign(this.getElement(align.id).style, {
            flex     : align.configuredFlex,
            height   : align.configuredHeight,
            maxHeight: align.configuredMaxHeight,
            maxWidth : align.configuredMaxWidth,
            minHeight: align.configuredMinHeight,
            minWidth : align.configuredMinWidth,
            width    : align.configuredWidth
        })
    }

    /**
     * See: https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollBy
     * @param {Object} data
     * @param {String} data.behavior='auto' auto, instant, smooth
     * @param {String} data.direction='top' left, top
     * @param {String} data.id
     * @param {Number} data.value
     * @returns {Object} obj.id => the passed id
     */
    scrollBy({behavior='auto', direction='top', id, value}) {
        this.getElement(id)?.scrollBy({behavior, [direction]: value});
        return {id}
    }

    /**
     * You can either pass the id or a querySelector
     * @param {Object} data
     * @param {String} [data.id]
     * @param {String} data.behavior='smooth'
     * @param {String} data.block='start'
     * @param {Number} data.delay=500
     * @param {String} data.inline='nearest'
     * @param {String} [data.querySelector]
     * @returns {Promise<any>}
     */
    scrollIntoView({id, behavior='smooth', block='start', delay=500, inline='nearest', querySelector}) {
        let node = id ? this.getElement(id) : document.querySelector(querySelector),
            opts = {behavior, block, inline};

        if (behavior !== 'smooth') {
            node?.scrollIntoView(opts)
        } else {
            // scrollIntoView() does not provide a callback yet.
            // See: https://github.com/w3c/csswg-drafts/issues/3744
            return new Promise(resolve => {
                if (node) {
                    let hasListener = 'scrollend' in window;

                    hasListener && document.addEventListener('scrollend', () => resolve(), {capture: true, once: true});

                    node.scrollIntoView(opts);

                    !hasListener && this.timeout(delay).then(() => {resolve()})
                } else {
                    resolve()
                }
            })
        }
    }

    /**
     * See: https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollTo
     * @param {Object} data
     * @param {String} data.behavior='auto' auto, instant, smooth
     * @param {String} data.direction='top' left, top
     * @param {String} data.id
     * @param {Number} data.value
     * @returns {Object} obj.id => the passed id
     */
    scrollTo({behavior='auto', direction='top', id, value}) {
        this.getElement(id)?.scrollTo({behavior, [direction]: value});
        return {id}
    }

    /**
     * @param {Object} data
     * @param {String} data.id
     * @param {String} data.behavior='smooth'
     * @param {Number} data.offset=34
     * @returns {Object} obj.id => the passed id
     */
    scrollToTableRow({id, behavior='smooth', offset=34}) {
        let node = this.getElement(id); // tr tag

        if (node) {
            let tableNode   = node.parentNode.parentNode,
                wrapperNode = tableNode.parentNode,
                tableTop    = tableNode.getBoundingClientRect().top,
                top         = node.getBoundingClientRect().top;

            wrapperNode.scrollTo({
                behavior,
                top: top - tableTop - offset
            })
        }

        return {id}
    }

    /**
     * @param {Object} data
     * @param {String} data.id
     * @param {Number} [data.start=0]
     * @param {Number} [data.end=99999]
     * @returns {Object} obj.id => the passed id
     */
    selectNode(data) {
        let node  = this.getElement(data.id),
            start = Neo.isNumber(data.start) ? data.start : 0,
            end   = Neo.isNumber(data.end)   ? data.end   : 99999;

        if (node) {
            node.select();

            // `setSelectionRange()` THROWS on an input whose type has no selection API — `number`, `date`, `email`
            // and friends — where `selectionStart` reads null and `select()` has already taken the whole value, the
            // only range such an input can express. Measured in Chromium: `select()` selects, the range call throws
            // "The input element's type ('number') does not support selection."
            node.selectionStart !== null && node.setSelectionRange(start, end)
        }

        return {id: data.id}
    }

    /**
     * @param {Object} data
     * @param {String[]} data.add
     * @param {Object[]} data.remove
     */
    setBodyCls(data) {
        document.body.classList.remove(...data.remove || []);
        document.body.classList.add(...data.add || [])
    }

    /**
     * @summary Writes inline styles directly, preserving the spelling of CSS custom properties.
     * Not recommended to use => stick to vdom updates.
     * Can be handy for custom CSS based animations though.
     * @param {Object} data
     * @param {String} data.id A node id or 'document.body'
     * @param {Object} data.style
     * @returns {Object} obj.id => the passed id
     */
    setStyle(data) {
        let node = this.getElementOrBody(data.id);

        if (node) {
            Object.entries(data.style).forEach(([key, value]) => {
                let name = Neo.styleKeyToCssProperty(key);

                if (Neo.isString(value) && value.includes('!important')) {
                    node.style.setProperty(name, value.replace('!important', '').trim(), 'important')
                } else {
                    node.style.setProperty(name, value)
                }
            })
        }

        return {id: data.id}
    }

    /**
     * @summary Settles where focus went after an element departs, and resolves the read of whether it is lost.
     * @description A worker component that departs while holding focus hands it back before its own DOM removal
     * arrives here. DOM containment cannot decide while the departure plays out: a dock refresh moves the element the
     * user just focused out of the subtree it removes, and a floating descendant that holds the focus, such as a
     * picker on the body or a submenu beside its menu, leaves before its owner or after it. The read therefore settles
     * once the departing element has left the document with focus on the body, or when `timeout` passes. A pair of
     * buttons can stay mounted: settle as soon as the source disables and its successor is enabled, in either order.
     * While the source stays mounted, only the original button can receive that handoff. Once the source leaves,
     * the destination can be redrawn under its id. Focus is
     * lost when it fell to the body, or when the element still holds it at the timeout; a focus that still lives on
     * elsewhere then is the user's. The promise resolves the read itself, not its answer: a caller applies it in the
     * same step as its focus, since a later mutation observer or microtask can move focus after the settle.
     * @param {String} id                    The departing element
     * @param {Object} [options]             Handoff options
     * @param {String} [options.targetId]    The destination element id
     * @param {Number} [options.timeout=200] Maximum wait in ms
     * @returns {Promise<Function>} Resolves `() => Boolean`, true while focus is lost
     * @protected
     */
    settleFocusDeparture(id, {targetId, timeout=200}={}) {
        let me      = this,
            node    = me.getElement(id),
            target  = node?.localName === 'button' && targetId && me.getElement(targetId),
            buttons = target?.localName === 'button',
            onBody  = () => !document.activeElement || document.activeElement === document.body,
            ready   = () => node?.isConnected ? buttons && node.disabled && target.isConnected && !target.matches(':disabled') : onBody(),
            lost    = () => (!buttons || !node.isConnected || me.getElement(targetId) === target) &&
                (onBody() || Boolean(node?.isConnected && node.contains(document.activeElement))),
            handoff = () => (!buttons || ready()) && lost();

        if (ready()) {
            return Promise.resolve(handoff)
        }

        return new Promise(resolve => {
            let observer = new MutationObserver(() => ready() && settle(handoff)),
                timer    = setTimeout(() => settle(lost), timeout),
                settle   = read => {
                    observer.disconnect();
                    clearTimeout(timer);
                    resolve(read)
                };

            observer.observe(document, {childList: true, subtree: true});
            if (buttons) {
                let filter = {attributeFilter: ['disabled']};

                observer.observe(node, filter);
                observer.observe(target, filter)
            }
        })
    }

    /**
     * @summary Settles when a connected `visibility: hidden` focus target reveals, and resolves the read of whether it may still take focus.
     * @description Waits up to the `timeout` reveal budget for a staged shell (such as one a dock move holds
     * `visibility: hidden` before revealing it) to become visible, settling early if a newer {@link #focus} call runs,
     * the node disconnects, or focus moves elsewhere; past the 500 ms budget it leaves focus where it is.
     * @param {Object}      data
     * @param {Number}      data.generation `#focusGeneration` snapshot of the requesting {@link #focus} call
     * @param {HTMLElement} data.node       The connected `visibility: hidden` target
     * @param {Number}      [data.timeout=500] Maximum wait in ms for the target to reveal before leaving focus where it is
     * @returns {Promise<Function>} Resolves `() => Boolean`, true while the revealed target may still take focus
     * @protected
     */
    settleFocusVisibility({generation, node, timeout=500}) {
        let me            = this,
            activeAtStart = document.activeElement,
            isVisible     = () => node.isConnected && getComputedStyle(node).visibility !== 'hidden',
            isCurrent     = () => me.#focusGeneration === generation && node.isConnected &&
                (document.activeElement === activeAtStart || !document.activeElement || document.activeElement === document.body),
            ready         = () => isCurrent() && isVisible();

        if (isVisible()) {
            return Promise.resolve(ready)
        }

        return new Promise(resolve => {
            let check    = () => (!isCurrent() || isVisible()) && settle(),
                observer = new MutationObserver(check),
                timer    = setTimeout(() => settle(), timeout),
                settle   = () => {
                    observer.disconnect();
                    document.removeEventListener('focusin', check, true);
                    clearTimeout(timer);
                    resolve(ready)
                };

            document.addEventListener('focusin', check, true);

            for (let el = node; el; el = el.parentElement) {
                observer.observe(el, {attributes: true, attributeFilter: ['style', 'class'], childList: true})
            }
        })
    }

    /**
     * @summary Starts a view transition, optionally revealing the new state from a point.
     *
     * Resolves once the browser has captured the old state and entered its update callback. The
     * caller then applies its DOM change during `data.delay`, before the new state is captured.
     * Resolving earlier races old-state capture; awaiting `transition.ready` would instead close
     * the update window and capture unchanged DOM as both states.
     *
     * Built-in reveals own both snapshot layers' opacity and blending until the transition
     * settles. Consumers need no cancellation CSS; raw `data.animate` payloads remain caller-owned.
     * @param {Object} data
     * @param {Object} [data.animate] Raw keyframes and options, passed to `animate()` unchanged
     * @param {Number} [data.delay=50] Milliseconds the caller has to apply its DOM change
     * @param {Object} [data.reveal] Origin for a circular reveal, or an `edge` for a soft edge that crosses the
     * viewport — see DomUtils.createRevealAnimation()
     * @param {Number} [data.reveal.startAt] The `Date.now()` moment at which the reveal begins, for several windows that
     * run one together. A window that is ready later joins it where it is by then. By default it begins when it is ready
     * @returns {Promise<Boolean>} False when native capture is unavailable, fails to start or ends before its callback,
     * and in a window nobody sees, which the browser shows no transition in
     */
    async startViewTransition(data) {
        if (!document.startViewTransition || document.hidden) {
            return false
        }

        let captureStarted, transition,
            captured = new Promise(resolve => captureStarted = resolve),
            reveal   = data.animate ? null : DomUtils.createRevealAnimation(data.reveal),
            animate  = data.animate || reveal,
            effects  = [],
            cleanup  = () => effects.forEach(effect => effect.cancel());

        try {
            transition = document.startViewTransition(async () => {
                captureStarted(true);
                // `??`, not `||`: `delay: 0` is a caller asking for no window at all.
                await this.timeout(data.delay ?? 50)
            })
        } catch (error) {
            console.warn('Neo.main.DomAccess: the view transition could not start.', error);
            return false
        }

        if (reveal) {
            // Finished filled effects must survive until the pseudo tree is removed, including
            // a zero-duration reveal. Cancel only our effects so later transitions start clean.
            transition.finished.then(cleanup, cleanup)
        }

        if (animate) {
            transition.ready.then(() => {
                if (reveal) {
                    DomUtils.animateReveal({effects, reveal, startAt: data.reveal.startAt})
                } else {
                    document.documentElement.animate(animate.keyframes, animate.options)
                }
            }).catch(error => {
                cleanup();
                // Catches a rejected `ready` or a registration that throws — NOT a reveal that
                // registers and then rasterises wrongly, which is what actually happened here and
                // stays invisible to every runtime signal this method can read. The reveal is
                // decorative, so a failure must not reject the transition; it must not be silent
                // either, which is what returning success unconditionally amounted to.
                console.warn('Neo.main.DomAccess: the view transition reveal was not applied.', error)
            })
        }

        return Promise.race([captured, transition.finished.then(() => false, () => false)])
    }

    /**
     * @param {Event|ResizeObserverEntry[]} [arg1]
     */
    syncAligns(arg1) {
        let me          = this,
            {_aligns}   = me,
            isScroll    = arg1?.type === 'scroll',
            evtTarget   = isScroll ? arg1.target : null,
            // Document scroll (window) target is document. A visual viewport pan moves every target alike.
            isDocScroll = isScroll && (evtTarget === document || evtTarget === document.documentElement || evtTarget === globalThis.visualViewport);

        // Keep all registered aligns aligned on any detected change
        _aligns?.forEach(align => {
            let {targetElement} = align,
                targetPresent   = targetElement ? document.contains(targetElement) : Boolean(align.targetRect);

            // Align subject and target still in the DOM - correct its alignment
            if (document.contains(align.subject) && targetPresent) {
                // If it's a scroll event, optimization:
                if (isScroll && !isDocScroll) {
                    // If the scrolling element does NOT contain the reference target,
                    // then the reference target did not move relative to viewport.
                    let targetMoved = (targetElement && evtTarget.contains(targetElement)) ||
                        (align.constrainToElement && evtTarget.contains(align.constrainToElement));

                    if (!targetMoved) {
                        return // Skip this alignment
                    }
                }

                me.align(align)
            }
            // Align subject or target no longer in the DOM - remove it.
            else {
                // If target is no longer in the DOM, hide the subject component
                if (targetElement && !targetPresent) {
                    Neo.worker.App.setConfigs({ id: align.id, hidden: true })
                }

                me.removeAligned(align)
            }
        })
    }

    /**
     * @summary Reconciles the mask, background inertness and accessibility ownership of the top modal.
     * @description The main-thread scope follows the latest displayed modal in this document. It excludes a
     * departing dialog that has already relinquished modality even if its DOM removal is still in flight.
     * @param {Object}  data
     * @param {String}  data.id
     * @param {Boolean} data.modal
     */
    syncModalMask({id, modal}) {
        let me = this;

        if (modal) me.modalScope ||= Neo.create({module: ModalScope, ...me.modalScopeConfig});
        me.modalScope?.sync({id, mask: me.modalMask, modal})
    }

    /**
     * @summary Extracts an OffscreenCanvas and transfers it directly to the Canvas Worker.
     *
     * This method implements a "Triangular Communication" pattern required to bypass a core limitation in Firefox Nightly (and potentially other browsers) regarding SharedWorkers.
     * Firefox fails silently when attempting to transfer an `OffscreenCanvas` from the Main Thread to the App Worker (SharedWorker), and then again from the App Worker to the Canvas Worker.
     * By calling this method, the Main Thread extracts the canvas and sends it directly to the Canvas Worker, bypassing the App Worker entirely for the buffer transfer.
     * Connect this window first: retained components do not repeat their worker bootstrap after a window hop.
     *
     * @param {Object} data
     * @param {String} data.componentId
     * @param {String} data.nodeId
     * @param {String} [data.transferId]
     * @returns {{reason: (String|undefined), transferred: Boolean}}
     */
    transferCanvasToWorker({componentId, nodeId, transferId}) {
        let me   = this,
            node = me.getElement(nodeId);

        if (!node) {
            return {transferred: false, reason: 'missing-node'}
        }

        try {
            if (!Neo.worker.Manager.startWorker({name: 'canvas'})) {
                return {transferred: false, reason: 'worker-unavailable'}
            }

            let offscreen;

            try {
                offscreen = node.transferControlToOffscreen()
            } catch (error) {
                if (error.name === 'InvalidStateError') {
                    return {transferred: false, reason: 'invalid-canvas-state'}
                }

                throw error
            }

            let message = Neo.worker.Manager.sendMessage('canvas', {
                action: 'registerCanvasDirect',
                componentId,
                node  : offscreen,
                nodeId,
                ...(transferId !== undefined ? {transferId} : {})
            }, [offscreen]);

            return message ? {transferred: true} : {transferred: false, reason: 'worker-unavailable'}
        } catch {
            return {transferred: false, reason: 'transfer-failed'}
        }
    }

    /**
     * Traps (or stops trapping) focus within a Component
     * @param {Object} data
     * @param {String} data.id The Component to trap focus within.
     * @param {Boolean} [data.trap=true] Pass `false` to stop trapping focus inside the Component.
     */
    async trapFocus(data) {
        let me                     = this,
            onTrappedFocusMovement = me.$boundOnTrappedFocusMovement || (me.$boundOnTrappedFocusMovement = me.onTrappedFocusMovement.bind(me)),
            subject                = data.subject = me.getElement(data.id),
            {trap=true}            = data;

        // Called before DOM has been created.
        if (!subject) {
            return
        }

        let topFocusTrap    = subject.$topFocusTrap,
            bottomFocusTrap = subject.$bottomFocusTrap;

        if (trap) {
            if (!subject.$treeWalker) {
                subject.$treeWalker = document.createTreeWalker(subject, NodeFilter.SHOW_ELEMENT, {
                    acceptNode: DomAccess.filterTabbable
                });
                topFocusTrap = subject.$topFocusTrap = document.createElement('div');
                bottomFocusTrap = subject.$bottomFocusTrap = document.createElement('div');

                // The two focus trapping elements must be invisible but tabbable.
                topFocusTrap.className = bottomFocusTrap.className = 'neo-focus-trap';
                topFocusTrap.setAttribute('tabIndex', 0);
                bottomFocusTrap.setAttribute('tabIndex', 0);
            }

            // Reattach on every activation: detrap removes the listener but retains the reusable sentinels.
            subject.addEventListener('focusin', onTrappedFocusMovement);

            // Ensure content is encapsulated by the focus trap elements
            subject.insertBefore(topFocusTrap, subject.firstChild);
            subject.appendChild(bottomFocusTrap)
        } else {
            subject.removeEventListener('focusin', onTrappedFocusMovement);
            topFocusTrap?.remove();
            bottomFocusTrap?.remove()
        }
    }

    /**
     * Releases a subject from alignment and gives back what {@link #align} wrote to it.
     *
     * {@link #syncAligns} only releases a subject that left the document. One that stays — a component
     * that stops floating — would keep its transform and zone class, and be aligned again by the next
     * resize or scroll.
     * @param {Object} data
     * @param {String} data.id
     * @param {Object} [data.style={}] The subject's own `left`, `top` and `transform`, restored in place of
     * the values alignment wrote
     */
    unalign({id, style={}}) {
        let me      = this,
            align   = me._aligns?.get(id),
            subject = me.getElement(id);

        align && me.removeAligned(align);

        if (subject) {
            // the registered spec carries the owner's configured sizing
            align && me.resetDimensions(align);

            Object.assign(subject.style, {
                left     : style.left      ?? '',
                top      : style.top       ?? '',
                transform: style.transform ?? ''
            })
        }
    }

    /**
     * @summary Changes the resize subscriptions of one alignment. A node shared by multiple alignments stays
     * observed until its last user leaves. Coordinate targets and fixed targets can have absent DOM inputs.
     * @param {Array<HTMLElement|null>} previous
     * @param {Array<HTMLElement|null>} next
     * @protected
     */
    updateAlignObservers(previous, next) {
        let me       = this,
            users    = me._alignResizeUsers ||= new WeakMap(),
            observer = me._alignResizeObserver ||= new ResizeObserver(me.syncAligns);

        for (let node of new Set(previous)) {
            if (node && !next.includes(node)) {
                let count = users.get(node) - 1;

                if (count) {
                    users.set(node, count)
                } else {
                    users.delete(node);
                    observer.unobserve(node)
                }
            }
        }
        for (let node of new Set(next)) {
            if (node && !previous.includes(node)) {
                let count = users.get(node) || 0;

                if (!count) observer.observe(node);
                users.set(node, count + 1)
            }
        }
    }

    /**
     * @summary Awaits one named CSS animation on a physical node through the browser's Animation API.
     *
     * App-worker components can be born with an animation class before their local DOM listeners
     * finish mounting. The main thread already owns the physical animation, so `Animation.finished`
     * is the race-free settlement authority. A missing, already-finished, or cancelled animation
     * resolves safely; presentation must never wedge projection truth. The node's own pseudo-elements
     * count as the node (an overlay drawn by `::after`); descendants do not.
     * @param {Object} data
     * @param {String} data.animationName CSS animation name to match on the node or its pseudo-elements.
     * @param {String} data.id Physical DOM node id.
     * @returns {Promise<Boolean>} Whether a live named animation was observed.
     */
    async waitForAnimation({animationName, id}) {
        let node      = this.getElement(id),
            animation = node?.getAnimations?.({subtree: true})
                .find(candidate => candidate.animationName === animationName && candidate.effect?.target === node);

        if (!animation) {
            return false
        }

        try {
            await animation.finished
        } catch (error) {/* cancellation is settlement */}

        return true
    }

    /**
     * @summary Awaits one browser animation frame, bounded by a timer dam so rendering-starved documents never wedge.
     *
     * Used by two-step CSS transitions (such as `Neo.grid.plugin.AnimateRows`) after the first VDOM update resolves:
     * resolving inside `requestAnimationFrame` lets the browser finish that frame's style recalculation and paint
     * before the App Worker's second update arrives in a subsequent main-thread task.
     * @param {Object} [data={}]
     * @param {Number} [data.budgetMs=100] Timer fallback in ms when `requestAnimationFrame` is throttled or starved
     * @returns {Promise<Boolean>} True when `requestAnimationFrame` serviced the wait; false when the timer dam fired
     */
    waitForNextFrame({budgetMs=100}={}) {
        return new Promise(resolve => {
            if (typeof globalThis.requestAnimationFrame !== 'function') {
                resolve(false);
                return
            }

            let frameId = null,
                settled = false,
                timer   = null,
                finish  = framed => {
                if (settled) return;

                settled = true;

                if (timer !== null) {
                    clearTimeout(timer);
                    timer = null
                }

                if (!framed && frameId !== null) {
                    globalThis.cancelAnimationFrame?.(frameId)
                }

                resolve(framed)
            };

            timer   = setTimeout(() => finish(false), budgetMs);
            frameId = globalThis.requestAnimationFrame(() => finish(true))
        })
    }

    /**
     * @param {Object} data
     * @param {String} [data.behavior='smooth'] // auto or smooth
     * @param {String} [data.left=0]
     * @param {String} [data.top=0]
     */
    windowScrollTo(data) {
        window.scrollTo({
            behavior: data.behavior || 'smooth',
            left    : data.left     || 0,
            top     : data.top      || 0
        })
    }

    /**
     * @summary Writes the tip's cross-axis offset on the edge facing the visible target. Suppresses it if the
     * final offset or constraint leaves the boxes overlapping or with no common span on that edge.
     * @param {Object}                  data
     * @param {Neo.util.Rectangle}      [data.box]    Final aligned border box in viewport coordinates
     * @param {HTMLElement}             data.subject
     * @param {Neo.util.Rectangle|null} data.target   Clipped target in viewport coordinates
     * @protected
     */
    writeAnchor({box, subject, target}) {
        let anchor = target && Rectangle.anchorBetween(target, box);

        if (anchor) {
            let offset = anchor.offset - (anchor.vertical ? subject.clientLeft : subject.clientTop);

            subject.style.setProperty('--neo-align-anchor-offset', `${offset}px`);
            subject.style.setProperty('--neo-align-anchor-gap', `${anchor.gap}px`);
            subject.dataset.neoAlignAnchor = box.position
        } else {
            delete subject.dataset.neoAlignAnchor;
            subject.style.removeProperty('--neo-align-anchor-offset');
            subject.style.removeProperty('--neo-align-anchor-gap')
        }
    }

    /**
     * @summary Reports whether this window's clipboard accepted an explicit text write.
     * @param {Object} data
     * @param {String} data.text
     * @returns {Promise<Boolean>}
     */
    async writeClipboardText({text}) {
        if (typeof navigator.clipboard?.writeText !== 'function') return false;

        try {
            await navigator.clipboard.writeText(text);
            return true
        } catch {
            return false
        }
    }

    /**
     * @summary Writes the gap between an aligned subject and its target ({@link Neo.util.Rectangle.gapBetween}) as
     * the custom properties `--neo-align-gap-{height|left|top|width}` on the subject, or removes them once the boxes
     * touch. The offsets are in px relative to the subject's padding box, the containing block of what bridges the
     * gap in CSS, like a hoverable tooltip's hit area: measured from the border box, a border would leave its width of
     * the gap uncovered. Every alignment writes them, a resync of a resize or scroll included, so the bridge follows
     * each realign Main makes alone.
     * @param {HTMLElement} subject
     * @param {{height: Number, left: Number, top: Number, width: Number}|null} gap In px, relative to the border box
     * @protected
     */
    writeGap(subject, gap) {
        let style  = gap && subject.ownerDocument.defaultView.getComputedStyle(subject),
            border = side => parseFloat(style.getPropertyValue(`border-${side}-width`)) || 0,
            values = gap && {...gap, left: gap.left - border('left'), top: gap.top - border('top')};

        ['height', 'left', 'top', 'width'].forEach(key => {
            let name = `--neo-align-gap-${key}`;

            values ? subject.style.setProperty(name, `${values[key]}px`) : subject.style.removeProperty(name)
        })
    }
}

export default Neo.setupClass(DomAccess);
