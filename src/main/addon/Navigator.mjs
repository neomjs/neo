import Base      from './Base.mjs';
import DomAccess from '../DomAccess.mjs';
import DomEvents from '../DomEvents.mjs';
import DomUtils  from '../DomUtils.mjs';

// We do not need to inject a synthesized "click" event when we detect an ENTER
// keypress on these element types.
const enterActivatedTags = {
    A     : 1,
    BUTTON: 1
};

// The keys a `workerChords` subscriber leaves to the App Worker while Ctrl or Cmd is down
const chordKeys = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home']);

/**
 * @summary Addon for Navigator, moving focus through a subject's navigable descendants with roving tabindex.
 *
 * Addon for Navigator
 * @class Neo.main.addon.Navigator
 * @extends Neo.main.addon.Base
 */
class Navigator extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.addon.Navigator'
         * @protected
         */
        className: 'Neo.main.addon.Navigator',
        /**
         * Remote method access for other workers
         * @member {Object} remote={app: [//...]}
         * @protected
         * @reactive
         */
        remote: {
            app: [
                'navigateTo',
                'subscribe',
                'unsubscribe'
            ]
        }
    }

    /**
     * Subscriptions outlive their subject's DOM node until the owner unsubscribes.
     * @member {Map<String,Object>} subscriptions
     * @protected
     */
    subscriptions = new Map()

    /**
     * @param {HTMLElement} el
     */
    clickItem(el) {
        // The element knows how to click itself.
        if (typeof el.click === 'function') {
            el.click()
        }
        // It operates through a listener, so needs an event firing into it.
        else {
            let
                rect    = el.getBoundingClientRect(),
                clientX = rect.x + (rect.width / 2),
                clientY = rect.y + (rect.height / 2);

            el.dispatchEvent(new MouseEvent('click', {
                bubbles : true,
                altKey  : Neo.altKeyDown,
                ctrlKey : Neo.controlKeyDown,
                metaKey : Neo.metaKeyDown,
                shiftKey: Neo.shiftKeyDown,
                clientX,
                clientY
            }))
        }
    }

    /**
     * @summary Releases the observers and listeners owned by this addon.
     */
    destroy() {
        let me = this;

        for (const id of me.subscriptions.keys()) {
            me.unsubscribe({id})
        }

        super.destroy()
    }

    /**
     * Finds a focusable item starting from a descendant element within one of our selector items.
     * @param {HTMLElement} el
     * @param {Object} data Navigator subscription descriptor
     * @returns {HTMLElement|null}
     * @protected
     */
    findFocusable(el, data) {
        let {subject} = data;

        return DomUtils.closest(el, node =>
            // We're looking for an element that is focusable
            DomUtils.isFocusable(node) &&
            // And within our subject element
            (subject.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_CONTAINED_BY) &&
            // And within an element that matches our selector
            node.closest(data.selector)
        )
    }

    /**
     * @summary Ensures exactly one navigable descendant inside `data.subject` is tabbable (`tabIndex = 0`).
     *
     * The navigables we are dealing with, if they are focusable must *not* be tabbable.
     * Only *one* must be tabbable, so that tabbing into the subject element goes to the
     * one active element. Tabbing *from* that must exit the subject element.
     *
     * Keeps `data.tabStop` pinned to the roving stop among `data.selector` items and evaluates
     * `inert` strictly within `data.subject` so external inert ancestors cannot wipe internal stops.
     * @param {Object} data Navigator subscription descriptor
     * @param {HTMLElement|null} [data.tabStop] Current roving Tab stop element among `data.selector` items
     */
    fixItemFocusability(data) {
        // The subscriber renders its own Tab stop
        if (data.focusOnly) {
            return
        }

        // If the key events are being read from an external element, then that will always contain
        // focus, so we have nothing to do here. The navigable items wil be inert and not
        // focusable. Navigation will be "virtual". Select field navigates its dropdowns like this.
        if (!data.subject.contains(data.eventSource)) {
            return
        }

        let {subject}   = data,
            isFocusable = el => DomUtils.isFocusable(el, subject),
            activeEl    = subject.ownerDocument?.activeElement,
            items       = Array.from(subject.querySelectorAll(data.selector)),
            focusables  = items.reduce((value, item) => {
                let f = DomUtils.query(item, isFocusable);

                if (f) {
                    value.push(f)
                }
                return value
            }, []),
            activeFocusable   = data.activeItem && subject.contains(data.activeItem)
                ? DomUtils.query(data.activeItem, isFocusable)
                : null,
            focusedItem       = focusables.find(e => e === activeEl || e.contains(activeEl)),
            preservedItem     = focusedItem
                || (activeFocusable && focusables.includes(activeFocusable) ? activeFocusable : null)
                || (data.tabStop && focusables.includes(data.tabStop) && data.tabStop.tabIndex === 0 ? data.tabStop : null)
                || focusables.find(e => e.tabIndex === 0),
            defaultActiveItem = preservedItem || focusables[0] || items.find(el => !DomUtils.isInert(el, subject)),
            demoteCandidates  = items.slice();

        for (let prior of [data.activeItem, data.tabStop]) {
            if (prior && subject.contains(prior) && !demoteCandidates.includes(prior)) {
                demoteCandidates.push(prior)
            }
        }

        // Ensure the items are not tabbable.
        // TAB navigates out of the subject.
        focusables.forEach(e => e !== defaultActiveItem && (e.tabIndex = -1));

        // Demote any formerly tabbable item that lost eligibility (e.g. became disabled or inert) so
        // restoring it later cannot leave duplicate tab stops in the group.
        demoteCandidates.forEach(item => {
            if (item !== defaultActiveItem && item.tabIndex === 0) {
                item.tabIndex = -1
            }

            item.querySelectorAll?.('[tabindex="0"]').forEach(el => {
                if (el !== defaultActiveItem) {
                    el.tabIndex = -1
                }
            })
        });

        // Make at least one thing tabbable so focus can move into the subject element
        if (defaultActiveItem) {
            defaultActiveItem.tabIndex = 0
        }

        data.tabStop = defaultActiveItem || null
    }

    /**
     * @param {MouseEvent} e
     * @param {Object} data
     */
    navigateClickHandler(e, data) {
        let target = e.target.closest(data.selector);

        // If there was a focusable under the mouse, mousedown will have focused it and and we
        // will have respond to that in navigateFocusInHandler.
        // If not, we navigate programmatically.
        if (target && !this.findFocusable(target, data)) {
            this.navigateTo({data, target});
        }
    }

    /**
     * @param {FocusEvent} e
     * @param {Object} data
     */
    navigateFocusInHandler(e, data) {
        let target          = e.target.closest(data.selector),
            {relatedTarget} = e,
            {subject}       = data;

        // If our targets are focusable and recieve focus, that is a navigation.
        if (target && subject.contains(target)) {
            this.setActiveItem(target, data);

            // This was internal navigation.
            // The items must be focusable, but *not* tabbable.
            // So remove tabbability on the last active item
            if (!data.focusOnly) {
                data.tabStop = e.target;

                if (subject.contains(relatedTarget) && relatedTarget.closest(data.selector)) {
                    relatedTarget.tabIndex = -1
                }
            }
        }
    }

    /**
     * @param {FocusEvent} e
     * @param {Object} data
     */
    navigateFocusOutHandler(e, data) {
        let {target}  = e,
            {subject} = data,
            item      = target.closest(data.selector);

        // Clear active class from the item we are leaving from.
        item?.classList.remove(data.activeCls);

        // On focusout, leave the last active navigable item as tabbable so user can TAB back in here.
        if (!data.focusOnly && item && subject.contains(item) && DomUtils.isFocusable(target, subject)) {
            if (!DomUtils.isTabbable(target, subject)) {
                target.tabIndex = 0
            }

            data.tabStop = target
        }
    }

    /**
     * @summary Returns the next matching item in the given direction, leaving wrapping to the caller.
     * @param {Number} direction
     * @param {Object} data
     * @returns {HTMLElement|null}
     */
    navigateGetAdjacent(direction=1, data) {
        let {treeWalker} = data;

        treeWalker.currentNode = this.navigatorGetActiveItem(data) || data.subject;
        return direction < 0 ? treeWalker.previousNode() : treeWalker.nextNode()
    }

    /**
     * The last element matching the selector. `:last-of-type` cannot express it: it matches the last element of
     * its tag, so a list whose last row is not navigable (disabled, a separator) would match nothing.
     * @param {Object} data
     * @returns {HTMLElement|undefined}
     */
    navigateGetLast(data) {
        return Array.from(data.subject.querySelectorAll(data.selector)).at(-1)
    }

    /**
     * @summary Moves focus using explicit keys or the subject's current painted axis.
     * @param {KeyboardEvent} keyEvent
     * @param {Object} data
     */
    navigateKeyDownHandler(keyEvent, data) {
        // A nested subscription can already have moved focus. The same key still bubbles so other listeners
        // (including the App worker) receive it, but it must not move the enclosing navigator a second time.
        if (keyEvent.defaultPrevented && DomUtils.closest(keyEvent.target, el => el.$navigator?.eventSource === el, data.eventSource)) {
            return
        }

        if (data.workerKeys?.includes(keyEvent.key) || data.workerChords && (keyEvent.ctrlKey || keyEvent.metaKey) && chordKeys.has(keyEvent.key)) {
            keyEvent.preventDefault();
            return
        }

        let me = this;

        let {key, target}                         = keyEvent,
            {nextKey, previousKey, subject, wrap} = data,
            newActiveElement;

        let firstItem = (!nextKey || !previousKey) && key.startsWith('Arrow')
            ? subject.querySelector(data.selector)
            : null;

        if (firstItem) {
            let
                containerStyle = getComputedStyle(subject),
                itemStyle      = getComputedStyle(firstItem),
                horizontal     = containerStyle.display === 'flex' && containerStyle.flexDirection === 'row'
                    || itemStyle.display === 'inline' || itemStyle.display === 'inline-block';

            previousKey ||= horizontal ? 'ArrowLeft' : 'ArrowUp';
            nextKey     ||= horizontal ? 'ArrowRight' : 'ArrowDown'
        }

        switch (key) {
            // Move to the previous navigable item
            case previousKey:
                newActiveElement = me.navigateGetAdjacent(-1, data);
                if (!newActiveElement && wrap) {
                    newActiveElement = me.navigateGetLast(data)
                }
                break;
            // Move to the next navigable item
            case nextKey:
                newActiveElement = me.navigateGetAdjacent(1, data);
                if (!newActiveElement && wrap) {
                    newActiveElement = subject.querySelector(data.selector)
                }
                break;
            // Move to the first navigable item
            case 'Home':
                newActiveElement = subject.querySelector(data.selector);
                break;
            // Move to the last navigable item
            case 'End':
                newActiveElement = me.navigateGetLast(data);
                break;
            // Click the currently active item if necessary
            case 'Enter':
                if (data.activeItem && !enterActivatedTags[target.tagName]) {
                    if (data.clickSelector) {
                        let clickTarget = data.activeItem.querySelector(data.clickSelector);

                        if (clickTarget) {
                            keyEvent.preventDefault();
                            this.clickItem(clickTarget)
                        }
                    } else {
                        this.clickItem(data.activeItem)
                    }
                }
        }

        if (newActiveElement) {
            keyEvent.preventDefault();
            me.navigateTo({data, target: newActiveElement})
        }
    }

    /**
     * @param {MouseEvent} e
     * @param {Object} data
     */
    navigateMouseDownHandler(e, data) {
        let target = e.target.closest(data.selector);

        // If there is a focusable under the mouse, it will take focus, and we respond to that in navigateFocusInHandler.
        // If not, we have to programmatically activate on click, but we must not draw focus away from
        // where it is, so preventDefault.
        if (target) {
            !this.findFocusable(target, data) && e.preventDefault()
        }
        // A press on no navigable item at all (a disabled row, a separator) activates nothing, so it keeps focus where
        // it is as well. Only the subject's own scrollbar keeps its default press.
        else if (!DomUtils.closest(e.target, DomUtils.isFocusable, data.subject.parentNode) && !this.isScrollbarPress(e, data.subject)) {
            e.preventDefault()
        }
    }

    /**
     * @param {HTMLElement} node
     * @param {Object} data
     */
    navigateNodeFilter(node, data) {
        return node.offsetParent && node.matches?.(data.selector) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
    }

    /**
     * This is called if mutations take place within the subject element.
     * We have to keep things in order if the list items change.
     * @param {MutationRecord[]} mutations
     * @param {Object} data
     */
    navigateTargetChildListChange(mutations, data) {
        this.fixItemFocusability(data);

        if (data.activeItem && !data.subject.contains(data.activeItem)) {
            let allItems = data.subject.querySelectorAll(data.selector);

            if (data.keepFocusIndex && allItems.length) {
                this.navigateTo({
                    data,
                    target: allItems[Math.max(Math.min(data.activeIndex, allItems.length - 1), 0)]
                })
            } else {
                this.setActiveItem(null, data)
            }
        }
    }

    /**
     * Navigates to the passed target
     * @param {Object} config
     * @param {Boolean} [config.autoClick] Per-call override, also applied to synchronous focusin handlers.
     * @param {Object} config.data The data block as passed to {@link #subscribe}
     * @param {HTMLElement|String} [config.fromTarget] Only navigate while browser focus is still
     * inside this source target. This prevents asynchronous reconciliation from stealing focus.
     * @param {HTMLElement|Number|String} config.target The new active element, id or index
     */
    navigateTo(config) {
        let {data, fromTarget, target} = config,
            autoClick                  = config.autoClick,
            overrideAutoClick          = autoClick !== undefined;

        if (!data.subject) {
            // If subject has been unmounted, we cannot navigate
            if (!(data = DomAccess.getElement(data.id)?.$navigator)) {
                return
            }
        }

        if (fromTarget !== undefined) {
            fromTarget = typeof fromTarget === 'string' ? DomAccess.getElement(fromTarget) : fromTarget;

            if (!this.isActiveTarget(fromTarget)) {
                return
            }
        }

        // Can navigate by index. This is useful if the active item is deleted.
        // We can navigate to the same index and preserve UI stability.
        if (typeof target === 'number') {
            target = data.subject.querySelectorAll(data.selector)?.[target]
        }
        else if (typeof target === 'string') {
            target = DomAccess.getElement(target)
        }

        // Could not do what was asked because we could not find the requested item
        if (!target) {
            return;
        }

        // Scroll the target into view smoothly before we focus it without triggering a scroll
        data.scrollIntoView !== false && target.scrollIntoView({
            behavior: 'smooth',
            block   : 'nearest'
        });

        // Find a focusable element which may be the item, or inside the item to draw focus to.
        // For example a Chip list in which .neo-list-items contain focusable Chips.
        let focusTarget       = DomUtils.query(target, DomUtils.isFocusable),
            previousAutoClick = data.autoClick;

        // focusin uses the subscribed object synchronously, so a remote override must be visible there too.
        if (overrideAutoClick) {
            data.autoClick = autoClick
        }

        try {
            // If the item contains a focusable, we focus it and then react in navigateFocusInHandler
            if (focusTarget) {
                focusTarget.focus({ preventScroll : true })
            }
            // If not, we programmatically navigate there
            else {
                this.setActiveItem(target, data)
            }
        } finally {
            if (overrideAutoClick) {
                data.autoClick = previousAutoClick
            }
        }
    }

    /**
     * True for a press on the scroller's own scrollbar: the scroller is the target, and the press lies outside its
     * client area.
     * @param {MouseEvent} e
     * @param {HTMLElement} scroller
     * @returns {Boolean}
     */
    isScrollbarPress({offsetX, offsetY, target}, scroller) {
        return target === scroller &&
            (offsetX < 0 || offsetY < 0 || offsetX >= scroller.clientWidth || offsetY >= scroller.clientHeight)
    }

    /**
     * Returns true when a target itself or one of its descendants owns browser focus.
     * @param {HTMLElement|null} target
     * @returns {Boolean}
     * @protected
     */
    isActiveTarget(target) {
        let activeElement = target?.ownerDocument?.activeElement;

        return Boolean(target && (target === activeElement || target.contains?.(activeElement)))
    }

    /**
     * @param {Object} data
     * @returns {HTMLElement|null}
     */
    navigatorGetActiveItem(data) {
        let activeItem = data.activeItem && DomAccess.getElement(data.activeItem.id) || null;

        if (!activeItem && ('activeIndex' in data)) {
            let allItems = data.subject.querySelectorAll(data.selector);

            activeItem = allItems[Math.max(Math.min(data.activeIndex, allItems.length - 1), 0)]
        }
        return activeItem
    }

    /**
     * @summary Updates the active option, or clears this subscription’s active reference when the option is null.
     * @param {HTMLElement|Number|null} newActiveElement
     * @param {Object} data
     */
    setActiveItem(newActiveElement, data) {
        let allItems = newActiveElement == null ? null : Array.from(data.subject.querySelectorAll(data.selector));

        // Can navigate by index. This is useful if the active item is deleted.
        // We can navigate to the same index and preserve UI stability.
        if (typeof newActiveElement === 'number') {
            newActiveElement = allItems[Math.max(Math.min(newActiveElement, allItems.length - 1), 0)]
        }

        data.previousActiveIndex = data.activeIndex;
        data.previousActiveRecordId = data.activeRecordId;
        (data.previousActiveItem = data.activeItem)?.classList.remove(data.activeCls);
        (data.activeItem = newActiveElement)?.classList.add(data.activeCls);
        data.activeRecordId = newActiveElement?.dataset.recordId;

        if (!newActiveElement) {
            delete data.activeIndex;

            if (!data.focusOnly && data.eventSource.getAttribute('aria-activedescendant') === data.previousActiveItem?.id) {
                data.eventSource.removeAttribute('aria-activedescendant')
            }

            return
        }

        data.activeIndex = allItems.indexOf(newActiveElement);

        data.scrollIntoView !== false && newActiveElement.scrollIntoView({
            behavior: 'smooth',
            block   : 'nearest',
            inline  : 'nearest'
        });

        // Link the event source or the encapsulating element to the active item for A11Y
        data.focusOnly || (data.eventSource || data.subject).setAttribute('aria-activedescendant', data.activeItem.id);

        // navigating to the same element should get ignored
        if (data.activeItem !== data.previousActiveItem || data.activeRecordId !== data.previousActiveRecordId) {
            /**
             * @event neonavigate
             * @param {String} activeItem Physical active element id.
             * @param {String|undefined} activeRecordId Record key captured at emission; a recycled-key change also fires.
             */
            DomEvents.sendMessageToApp({
                type  : 'neonavigate',
                target: data.id,
                path  : [{
                    id : data.id
                }],
                activeItem         : data.activeItem.id,
                activeRecordId     : data.activeRecordId,
                previousActiveItem : data.previousActiveItem?.id,
                activeIndex        : data.activeIndex,
                previousActiveIndex: data.previousActiveIndex,
                altKey             : Neo.altKeyDown,
                ctrlKey            : Neo.controlKeyDown,
                metaKey            : Neo.metaKeyDown,
                shiftKey           : Neo.shiftKeyDown
            })
        }

        // Navigation causes click if autoClick set.
        // TabPanels work like this.
        if (data.autoClick) {
            this.clickItem(newActiveElement)
        }
    }

    /**
     * Sets up keyboard based navigation within the passed element id.
     *
     * When navigation occurs from one navigable element to another, the `navigate` event
     * will be fired.
     *
     * Note that if focus is expected to enter the subject, the navigable elements
     * designated by the `selector` must be focusable in some way. So if not using natively
     * focusable elements, they must have `tabIndex="-1"`.
     *
     * Upon navigation, the `aria-activedescendant` property is automatically updated
     * on the `eventSource` element (which defaults to the subject element, but may be external)
     *
     * Pressing `Enter` when an item is active clicks that item.
     *
     * if `autoClick` is set to `true` in the data, simply navigating to an element will click it.
     * @param {*} data
     * @param {String} data.id The element id to navigate in.
     * @param {String} [data.eventSource] Optional - the element id to read keystrokes from.
     * defaults to the main element id. Select field uses this. Focus remains in the field's
     * `<input>` element while navigating its dropdown. Nothing subscribes while either element is
     * missing: a picker list can mount after its field's input has left the DOM, and its next mount
     * subscribes again.
     * @param {String} data.selector A CSS selector which identifies the navigable elements.
     * @param {String} data.activeCls A CSS class to add to the currently active navigable element.
     * @param {Boolean} data.wrap Pass as `true` to have navigation wrap from first to last and vice versa.
     * @param {Boolean} [data.autoClick=false] Pass as `true` to have navigation click the target navigated to.
     * TabPanels will use this on their tab toolbar.
     * @param {String} [data.clickSelector] Optional CSS selector inside `activeItem` clicked on `Enter` instead of `activeItem`.
     * @param {Boolean} [data.focusOnly=false] Pass as `true` when the items are real focusable elements whose Tab stop and
     * state the subscriber renders, as an index of links does: the keys only move focus, and no `tabIndex` or
     * `aria-activedescendant` is written.
     * @param {String[]} [data.workerKeys] Keys owned by logical App-Worker navigation. Cancels their
     * browser default without a mounted-DOM action; the event still reaches the worker.
     * @param {Boolean} [data.workerChords=false] True when the App Worker owns the arrow, Home and End keys pressed
     * with Ctrl or Cmd, as a launcher's reorder does: the same treatment as `workerKeys`, while plain keys navigate.
     * @param {Boolean} [data.scrollIntoView=true] False when the worker owns logical scrolling.
     */
    subscribe(data) {
        let
            me          = this,
            subject     = DomAccess.getElement(data.id),
            eventSource = data.eventSource ? DomAccess.getElement(data.eventSource) : subject;

        me.unsubscribe(data);

        data.subject     = subject;
        data.eventSource = eventSource;

        if (subject && eventSource) {
            if (!data.activeCls) {
                data.activeCls = 'neo-navigator-active-item'
            }

            // Ensure that only *one* of the child focusables is actually tabbable.
            // We use arrow keys for internal navigation. TAB must move out.
            me.fixItemFocusability(data);

            // TreeWalker so that we can easily move between navigable elements within the target.
            data.treeWalker = document.createTreeWalker(subject, NodeFilter.SHOW_ELEMENT, node => me.navigateNodeFilter(node, data));

            // Reconcile roving tab stops when navigable items are added, removed, disabled, or made inert.
            (data.targetMutationMonitor = new MutationObserver(e => me.navigateTargetChildListChange(e, data))).observe(subject, {
                attributeFilter: ['disabled', 'inert'],
                attributes     : true,
                childList      : true,
                subtree        : true
            });

            let controller = data.listenerController = new AbortController(),
                {signal}   = controller;

            eventSource.addEventListener('keydown', e => me.navigateKeyDownHandler(e, data), {signal});
            subject.addEventListener('mousedown',   e => me.navigateMouseDownHandler(e, data), {signal});
            subject.addEventListener('click',       e => me.navigateClickHandler(e, data), {signal});
            subject.addEventListener('focusin',     e => me.navigateFocusInHandler(e, data), {signal});
            subject.addEventListener('focusout',    e => me.navigateFocusOutHandler(e, data), {signal});

            subject.$navigator = data;
            me.subscriptions.set(data.id, data)
        }
    }

    /**
     * @summary Releases navigation state and event listeners even when the subject has left the DOM.
     * @param {Object} config
     * @param {String} config.id The subscribed subject's ID.
     */
    unsubscribe({id}) {
        let data = this.subscriptions.get(id);

        if (data) {
            let {subject} = data;

            this.subscriptions.delete(id);
            this.setActiveItem(null, data);
            data.tabStop = null;

            if (subject.$navigator === data) {
                delete subject.$navigator
            }

            data.targetMutationMonitor.disconnect();
            data.listenerController?.abort()
        }
    }
}

export default Neo.setupClass(Navigator);
