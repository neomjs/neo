import BaseContainer      from '../container/Base.mjs';
import DragProxyContainer from '../draggable/DragProxyContainer.mjs';

/**
 * @summary A container that manages a dynamic layout of sortable items, with built-in support for detaching items into separate browser windows.
 *
 * This class extends `Neo.container.Base` to provide a drag-and-drop dashboard experience. Its most powerful feature is the
 * **"Detach to Window"** capability. When a user drags a dashboard item outside the container's boundary, this class automatically:
 * 1.  Opens a new browser popup window (app shell) based on the item's or container's `popupUrl`.
 * 2.  Moves the item's component instance into the new window's component tree.
 * 3.  Maintains a link between the detached item and its original dashboard slot.
 *
 * **Re-integration:**
 * If the user drags the detached window back over the original dashboard, this class detects the re-entry, closes the popup,
 * and seamlessly re-inserts the item into its previous position (or a new sort index).
 *
 * **Architecture:**
 * This class leverages the `Neo.worker.App`'s shared nature. It listens for global `connect` and `disconnect` events to track
 * the lifecycle of detached windows. It uses a robust `windowId` mapping to ensure that even if a window is closed manually by the user,
 * the widget is correctly reclaimed and restored to the dashboard, preventing data loss or "zombie" widgets.
 *
 * @class Neo.dashboard.Container
 * @extends Neo.container.Base
 * @see Neo.dashboard.Panel
 * @see Neo.draggable.container.SortZone
 */
class Container extends BaseContainer {
    static config = {
        /**
         * @member {String} className='Neo.dashboard.Container'
         * @protected
         */
        className: 'Neo.dashboard.Container',
        /**
         * @member {String} ntype='dashboard'
         * @protected
         */
        ntype: 'dashboard',
        /**
         * @member {String[]} baseCls=['neo-dashboard','neo-container']
         * @protected
         */
        baseCls: ['neo-dashboard', 'neo-container'],
        /**
         * Map of detached dashboard items keyed by widget name (defaults to a fresh `Map` per instance).
         * @member {Map} detachedItems
         * @protected
         */
        detachedItems: new Map(),
        /**
         * @member {Boolean} detachToNewWindow=true
         */
        detachToNewWindow: true,
        /**
         * Add extra CSS selectors to the drag proxy root.
         * @member {String[]} dragProxyExtraCls=[]
         */
        dragProxyExtraCls: [],
        /**
         * @member {Boolean} dragResortable=true
         * @reactive
         */
        dragResortable: true,
        /**
         * @member {Object|null} popupConfig=null
         */
        popupConfig: null,
        /**
         * @member {Function|String|null} popupUrl=null
         */
        popupUrl: null,
        /**
         * @member {String|null} sortGroup=null
         */
        sortGroup: null
    }

    /**
     * @member {Boolean} #isReintegrating=false
     * @private
     */
    #isReintegrating = false
    /**
     * @member {Boolean} #isWindowDragging=false
     * @private
     */
    #isWindowDragging = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.detachedItems = new Map();

        Neo.currentWorker.on({
            connect   : me.onWindowConnect,
            disconnect: me.onWindowDisconnect,
            scope     : me
        })
    }

    /**
     * @param {Object} config
     */
    createSortZone(config) {
        let me = this;

        Neo.merge(config, {
            allowOverdrag     : true,
            dragProxyConfig   : {module: DragProxyContainer, ...me.dragProxyConfig},
            dragProxyExtraCls : me.dragProxyExtraCls,
            enableProxyToPopup: me.detachToNewWindow,
            listeners         : {
                dragBoundaryEntry: data => me.onDragBoundaryEntry(data),
                dragBoundaryExit : data => me.onDragBoundaryExit(data),
                dragEnd          : data => me.onDragEnd(data)
            },
            sortGroup: me.sortGroup
        })

        super.createSortZone(config)
    }

    /**
     * @param {Neo.component.Base} item
     * @returns {String}
     */
    getPopupUrl(item) {
        let me  = this,
            url = item.popupUrl || me.popupUrl;

        if (Neo.isFunction(url)) {
            return url(item)
        }

        return url
    }

    /**
     * @returns {Promise<any>}
     */
    loadSortZoneModule() {
        return import('../draggable/dashboard/SortZone.mjs')
    }

    /**
     * @param {Object} data
     */
    async onDragBoundaryEntry(data) {
        let me         = this,
            {windowId} = me,
            {sortZone} = data,
            widget     = data.draggedItem,
            widgetName = widget.reference || widget.id;

        me.#isReintegrating = true;

        console.log('onDragBoundaryEntry', me.id, widget);

        sortZone.dragProxy.add(widget, true); // Silent add

        me.detachedItems.delete(widgetName);

        await Neo.Main.windowClose({names: widgetName, windowId});

        me.#isReintegrating  = false;
        me.#isWindowDragging = false;

        sortZone.isWindowDragging = false;
        sortZone.dragProxy.style  = {opacity: 1};

        Neo.main.addon.DragDrop.setConfigs({isWindowDragging: false, windowId});

        me.fire('dragBoundaryEntry', data)
    }

    /**
     * @summary Admits a dragged widget into a popup before engaging the OS-window drag embodiment.
     * A refused vessel restores the in-window gesture state the sort zone armed before firing the
     * boundary event.
     * @param {Object} data
     */
    async onDragBoundaryExit(data) {
        let me                                 = this,
            {draggedItem, proxyRect, sortZone} = data,
            popupData;

        me.#isWindowDragging = true;

        // Prohibit the size reduction inside #openWidgetInPopup().
        proxyRect.height += 50; // Adjust for header

        popupData = await me.openWidgetInPopup(draggedItem, proxyRect);

        if (!popupData) {
            me.#isWindowDragging      = false;
            sortZone.isWindowDragging = false;
            sortZone.reattachArmed    = false;
            return
        }

        sortZone.startWindowDrag({
            dragData: data,
            ...popupData
        });

        me.fire('dragBoundaryExit', data)
    }

    /**
     * @param {Object} data
     */
    onDragEnd(data) {
        // Reset the window dragging flag when any drag operation ends
        // This ensures proper cleanup even if the drag ends outside the viewport
        this.#isWindowDragging = false;

        // Fire the event for other listeners
        this.fire('dragEnd', data);
    }

    /**
     * @param {Object} data
     * @param {String} data.appName
     * @param {String} data.windowId
     */
    async onWindowConnect(data) {
        let me          = this,
            app         = Neo.apps[data.windowId],
            mainView    = app.mainView,
            {windowId}  = data,
            url         = await Neo.Main.getByPath({path: 'document.URL', windowId}),
            params      = new URL(url).searchParams,
            dashboardId = params.get('dashboardId'),
            widgetName  = params.get('name');

        if (dashboardId === me.id) {
            let detachedItem = me.detachedItems.get(widgetName);

            if (detachedItem) {
                detachedItem.windowId = windowId;

                detachedItem.widget.wrapperStyle = {};
                // A live gesture shares the widget, keeping it here for a re-entry; after the drop it moves
                mainView.add(detachedItem.widget, false, !me.#isWindowDragging || detachedItem.terminalDrop === true)
            }
        }
    }

    /**
     * @summary Returns the original widget once after its popup closes.
     * Retire popup ownership without rendering into the closed window, then replace any retained
     * source reservation. A mounted source acknowledges its removal before reinsertion, so the
     * unchanged reference cannot conceal a missing DOM node. Both removals preserve the widget.
     * @param {Object} data
     * @param {String} data.appName
     * @param {String} data.windowId
     */
    async onWindowDisconnect(data) {
        let me = this;

        if (me.#isWindowDragging || me.#isReintegrating) {
            me.#isWindowDragging = false;
            return
        }

        let {windowId} = data;

        for (const [widgetName, detachedItem] of me.detachedItems.entries()) {
            if (detachedItem.windowId === windowId) {
                if (detachedItem.returning) return;

                console.log('onWindowDisconnect: Re-integrating widget', me.id, widgetName);
                let {index, widget} = detachedItem,
                    retained;

                detachedItem.returning = true;

                try {
                    widget.parent?.remove(widget, false, true);
                    retained = me.remove(widget, false, true);

                    if (retained && me.mounted) {
                        await me.promiseUpdate()
                    }

                    if (me.detachedItems.get(widgetName) !== detachedItem) return;

                    me.insert(index, widget);
                    me.detachedItems.delete(widgetName)
                } finally {
                    delete detachedItem.returning
                }
                break
            }
        }
    }

    /**
     * @summary Marks a detached widget as intentionally left in its popup after a terminal window drop, and ends the
     * dashboard's mid-gesture hold on it (`onWindowConnect`): kept past the drop, it would render here again.
     * @param {Object} data
     * @param {Neo.component.Base} data.draggedItem
     * @param {Neo.draggable.dashboard.SortZone} data.sortZone
     */
    onWindowDragTerminalDrop(data) {
        let me            = this,
            {draggedItem} = data,
            widgetName    = draggedItem?.reference || draggedItem?.id,
            detachedItem  = widgetName ? me.detachedItems.get(widgetName) : null;

        if (detachedItem) {
            let {parent} = draggedItem;

            detachedItem.terminalDrop = true;

            // The popup parents and mounts the widget, so it stays mounted. remove() also clears this layout's child
            // attributes, which the popup's layout had set on the widget: that layout sets them again.
            if (parent && parent !== me && me.items.includes(draggedItem)) {
                me.remove(draggedItem, false, false, true);
                parent.layout?.applyChildAttributes(draggedItem, parent.indexOf(draggedItem), true)
            }
        }

        me.fire('windowDragTerminalDrop', {
            detachedItem,
            draggedItem,
            sortZone: data.sortZone
        })
    }

    /**
     * @summary Transactionally stages a widget for popup ownership and returns geometry only after
     * the main-thread vessel admission resolves true. Failed admission restores the exact prior
     * detached-item entry so the fast window-connect ordering never creates false ownership truth.
     * This owner explicitly grants generic physical close because `onWindowDisconnect()` is its
     * semantic return contract: an externally closed admitted popup reintegrates the exact widget.
     * @param {Neo.component.Base} widget
     * @param {DOMRect} rect
     * @returns {Promise<Object|null>}
     */
    async openWidgetInPopup(widget, rect) {
        let me              = this,
            {windowId}      = me,
            {windowConfigs} = Neo,
            firstWindowId   = Object.keys(windowConfigs)[0],
            {basePath}      = windowConfigs[firstWindowId],
            widgetName      = widget.reference || widget.id,
            url             = me.getPopupUrl(widget);

        if (!url) {
            console.error('No popupUrl defined for dashboard item', widget);
            return
        }

        if (!url.startsWith('http')) {
            url = basePath + url
        }

        // Append identification params
        url += `${url.includes('?') ? '&' : '?'}name=${widgetName}&dashboardId=${me.id}`;

        let winData               = await Neo.Main.getWindowData({windowId}),
            {height, width, x, y} = rect,
            popupHeight           = height - 50, // popup header adjustment
            popupLeft             = x + winData.screenLeft,
            popupTop              = y + (winData.outerHeight - winData.innerHeight + winData.screenTop),
            windowName            = widgetName;

        let hadDetachedItem = me.detachedItems.has(widgetName),
            previousItem    = me.detachedItems.get(widgetName),
            provisionalItem = {
                index : me.items.indexOf(widget),
                widget: widget
            };

        me.detachedItems.set(widgetName, provisionalItem);

        let opened = false;

        try {
            opened = await Neo.Main.windowOpen({
                nativeCapabilities: {close: true, focus: true, position: true},
                url,
                windowId,
                windowFeatures    : `height=${popupHeight},left=${popupLeft},top=${popupTop},width=${width}`,
                windowName
            })
        } catch (error) {
            console.error('Failed to open popup window for dashboard item', widget, error)
        }

        if (opened !== true) {
            // A newer admission attempt may already own this slot. Roll back only our provisional
            // write; otherwise a stale failure could erase the newer attempt's truth.
            if (me.detachedItems.get(widgetName) === provisionalItem) {
                hadDetachedItem
                    ? me.detachedItems.set(widgetName, previousItem)
                    : me.detachedItems.delete(widgetName)
            }

            return null
        }

        return {popupHeight, popupLeft, popupTop, popupWidth: width, windowName}
    }

    /**
     * @summary Contains the legacy popup reacquisition path until vessel park/re-show replaces it.
     * A refused re-open never arms pointer-follow or dereferences missing geometry.
     * Re-opens the popup window and resumes the window drag operation.
     * Called by the DragCoordinator when a remote drag leaves a target dashboard back into the void.
     * @param {String} widgetName
     * @param {DOMRect} proxyRect
     */
    async resumeWindowDrag(widgetName, proxyRect) {
        let me           = this,
            detachedItem = me.detachedItems.get(widgetName),
            popupData;

        if (detachedItem) {
            me.#isWindowDragging = true;

            popupData = await me.openWidgetInPopup(detachedItem.widget, proxyRect);

            if (!popupData) {
                me.#isWindowDragging = false;
                return
            }

            // We need to tell the DragDrop addon to resume window dragging
            Neo.main.addon.DragDrop.startWindowDrag({
                popupHeight: popupData.popupHeight,
                popupName  : popupData.windowName,
                popupWidth : popupData.popupWidth,
                windowId   : me.windowId
            });
        }
    }

    /**
     * Closes the popup window and suspends the window drag operation.
     * Called by the DragCoordinator when a remote drag enters a target dashboard.
     * @param {String} widgetName
     */
    async suspendWindowDrag(widgetName) {
        let me = this;

        // Prevent onWindowDisconnect from auto-reintegrating
        me.#isWindowDragging = true;

        // Break the parent chain to prevent circular config lookups during handover
        let detachedItem = me.detachedItems.get(widgetName);

        console.log('suspendWindowDrag', me.id, widgetName, detachedItem);

        if (detachedItem?.widget) {
            detachedItem.widget.parentId = null
        }

        await Neo.Main.windowClose({names: [widgetName], windowId: me.windowId});

        Neo.main.addon.DragDrop.setConfigs({isWindowDragging: false, windowId: me.windowId})
    }
}

/**
 * Fires after an item dragged out of the dashboard came back over it, once its popup window is closed.
 * @event dragBoundaryEntry
 * @param {Object}                           data
 * @param {Neo.component.Base}               data.draggedItem
 * @param {DOMRect}                          data.proxyRect   The rectangle of the drag proxy
 * @param {Neo.draggable.dashboard.SortZone} data.sortZone
 */

/**
 * Fires after an item dragged out of the dashboard got a popup window of its own. Needs `detachToNewWindow`. Nothing
 * fires when no window opens.
 * @event dragBoundaryExit
 * @param {Object}                           data
 * @param {Neo.component.Base}               data.draggedItem
 * @param {DOMRect}                          data.proxyRect   The rectangle of the drag proxy, already 50px higher for
 * the window header
 * @param {Neo.draggable.dashboard.SortZone} data.sortZone
 */

/**
 * Fires after a drag in this dashboard ended and the items are in their order; a cancelled drag fires it too. A drag
 * which came from another window fires it without any data, also when the item just leaves again.
 * @event dragEnd
 * @param {Object}             data
 * @param {Boolean}            [data.cancelled]   True for a cancelled drag
 * @param {Number}             data.clientX
 * @param {Number}             data.clientY
 * @param {Neo.component.Base} data.component
 * @param {String}             data.currentTarget
 * @param {String|null}        data.dragZoneId
 * @param {Boolean}            data.isDrop
 * @param {Number}             data.offsetX
 * @param {Number}             data.offsetY
 * @param {Object[]}           data.path
 * @param {Object}             data.proxyPosition
 * @param {Object}             data.target
 * @param {Object[]}           data.targetPath
 * @param {Number}             data.timeStamp
 * @param {String}             data.type
 */

/**
 * Fires when an item with its own popup window gets released outside every dashboard, before `dragEnd`. The item stays
 * in that window.
 * @event windowDragTerminalDrop
 * @param {Object}                           data
 * @param {Object|undefined}                 data.detachedItem What the dashboard knows about the window
 * @param {Neo.component.Base}               data.draggedItem
 * @param {Neo.draggable.dashboard.SortZone} data.sortZone
 */

export default Neo.setupClass(Container);
