import ComponentManager from '../manager/Component.mjs';
import Handle           from '../sheet/Handle.mjs';
import NeoArray         from '../util/Array.mjs';
import Panel            from '../container/Panel.mjs';
import Rectangle        from '../util/Rectangle.mjs';
import Toolbar          from './header/Toolbar.mjs';
import VDomUtil         from '../util/VDom.mjs';

let DragZone;

/**
 * @summary A floating window or bottom-anchored sheet that keeps its mounted content across presentations.
 *
 * The floating presentation owns window placement. The compact presentation keeps the same items and uses
 * a sheet grip to resize from the bottom edge.
 *
 * A toolbar in {@link #headers} with `dock: 'bottom'` is the dialog's footer: it shows the dialog's own surface.
 * @class Neo.dialog.Base
 * @extends Neo.container.Panel
 */
class Dialog extends Panel {
    /**
     * Valid values for closeAction
     * @member {String[]} closeActions=['close','hide']
     * @protected
     * @static
     */
    static closeActions = ['close', 'hide']

    /**
     * @member {String[]} presentations=['dialog','sheet']
     * @protected
     * @static
     */
    static presentations = ['dialog', 'sheet']

    static config = {
        /**
         * @member {String} className='Neo.dialog.Base'
         * @protected
         */
        className: 'Neo.dialog.Base',
        /**
         * @member {String} ntype='dialog'
         * @protected
         */
        ntype: 'dialog',
        /**
         * @member {Boolean} animateOnDragEnd=false
         */
        animateOnDragEnd: false,
        /**
         * @member {String|null} animateTargetId_=null
         * @reactive
         */
        animateTargetId_: null,
        /**
         * @member {Boolean} autoInitVnode=true
         */
        autoInitVnode: true,
        /**
         * @member {Boolean} autoMount=true
         */
        autoMount: true,
        /**
         * @member {Boolean} autoShow=true
         */
        autoShow: true,
        /**
         * @member {String[]} baseCls=['neo-dialog','neo-panel','neo-container']
         * @protected
         */
        baseCls: ['neo-dialog', 'neo-panel', 'neo-container'],
        /**
         * Either a dom node id, 'document.body' or null. A move and a resize stay inside it, and so does a
         * {@link #keepInBoundary} dialog when it changes size.
         * @member {String|null} boundaryContainerId_='document.body'
         * @reactive
         */
        boundaryContainerId_: 'document.body',
        /**
         * Define what happens in case you click on the close button
         * close will destroy the instance, hide will keep it for later re-use.
         * Valid values: close, hide
         * @member {String} closeAction='close'
         */
        closeAction: 'close',
        /**
         * @member {Boolean} draggable_=true
         * @reactive
         */
        draggable_: true,
        /**
         * @member {Boolean} dragListenersAdded=false
         * @protected
         */
        dragListenersAdded: false,
        /**
         * @member {Neo.draggable.DragZone|null} dragZone=null
         */
        dragZone: null,
        /**
         * @member {Object} dragZoneConfig=null
         */
        dragZoneConfig: null,
        /**
         * @member {Boolean} floating=true
         */
        floating: true,
        /**
         * @member {Object} headerConfig=null
         */
        headerConfig: null,
        /**
         * @member {Neo.toolbar.Base|null} headerToolbar=null
         */
        headerToolbar: null,
        /**
         * @member {Boolean} isDragging=false
         * @protected
         */
        isDragging: false,
        /**
         * Keeps the dialog inside its {@link #boundaryContainerId} when that container changes size
         * ({@link #constrainToBoundary}). A grown container moves and sizes nothing.
         * @member {Boolean} keepInBoundary_=false
         * @reactive
         */
        keepInBoundary_: false,
        /**
         * @member {Object} keys={Escape:'onKeyDownEscape'}
         * @reactive
         */
        keys: {
            Escape: 'onKeyDownEscape'
        },
        /**
         * The maximize action's glyph while the dialog is not maximized. The window glyphs are one set: a line, a
         * square, two offset squares and a cross.
         * @member {String} maximizeCls='far fa-square'
         */
        maximizeCls: 'far fa-square',
        /**
         * @member {Boolean} maximized_=false
         * @reactive
         */
        maximized_: false,
        /**
         * The minimize action's glyph. The dialog has no minimize of its own: the action fires `headerAction`, and
         * a window manager that can restore the dialog handles it (`Neo.desktop.WindowManager`).
         * @member {String} minimizeCls='fas fa-minus'
         */
        minimizeCls: 'fas fa-minus',
        /**
         * @member {Boolean} modal_=false
         * @reactive
         */
        modal_: false,
        /**
         * Presents the same mounted form as a floating dialog or a bottom-anchored sheet with a resize grip.
         * A caller can switch it through `responsive` and supply the initial value before the first mount.
         * @member {String} presentation_='dialog'
         * @reactive
         */
        presentation_: 'dialog',
        /**
         * @member {Boolean} resizable_=true
         * @reactive
         */
        resizable_: true,
        /**
         * @member {Object} resizablePluginConfig=null
         */
        resizablePluginConfig: null,
        /**
         * The maximize action's glyph while the dialog is maximized: a click restores it
         * @member {String} restoreCls='far fa-clone'
         */
        restoreCls: 'far fa-clone',
        /**
         * Both modal and non-modal dialog presentations expose the dialog boundary.
         * @member {String} role='dialog'
         * @reactive
         */
        role: 'dialog',
        /**
         * @member {String|null} title_=null
         * @reactive
         */
        title_: null,
        /**
         * Set to `true` to have tabbing wrap within a non-modal Dialog.
         * Modal dialogs always trap focus as part of their modal contract.
         * @member {Boolean} trapFocus_=false
         * @reactive
         */
        trapFocus_: false
    }

    /**
     * The animations moving or sizing the dialog now: a boundary check waits for them to end
     * @member {Number} #animations=0
     */
    #animations = 0
    /**
     * The last accessible title supplied by the dialog rather than by a caller.
     * @member {String|null} #automaticAccessibleTitle=null
     */
    #automaticAccessibleTitle = null
    /**
     * Counts the boundary checks: one that a newer check overtook writes nothing
     * @member {Number} #boundaryChecks=0
     */
    #boundaryChecks = 0
    /**
     * The `resize` listener on the boundary container, while {@link #keepInBoundary} observes one
     * @member {Object|null} #boundaryListener=null
     */
    #boundaryListener = null
    /**
     * The main-thread observation the boundary listener arms, `{componentId, id, windowId}`. Removing a `resize`
     * listener leaves its `Neo.main.addon.ResizeObserver` entry in place, so the dialog releases this one itself.
     * @member {Object|null} #boundaryObservation=null
     */
    #boundaryObservation = null
    /**
     * The boundary container's size at the last check: a notification of the same size checks nothing
     * @member {Object|null} #boundarySize=null
     */
    #boundarySize = null
    /**
     * What the running show or hide animation ends with: 'show', 'hide' or 'close'. Null while none runs.
     * @member {String|null} #landing=null
     */
    #landing = null

    /**
     * A newer gesture or a hidden dialog invalidates a pending snap measurement.
     * @member {Number} #sheetGesture=0
     */
    #sheetGesture = 0
    /**
     * The shared grip, created the first time this dialog presents as a sheet.
     * @member {Neo.sheet.Handle|null} #sheetHandle=null
     */
    #sheetHandle = null
    /**
     * The current compact position: 0 for the lower position, 1 for the upper position.
     * @member {Number} #sheetSnapIndex=0
     */
    #sheetSnapIndex = 0

    /**
     * The geometry a move, a resize, or a size config write sets: a boundary check measured before one of them landed
     * must not overwrite it
     * @returns {String}
     */
    get #geometry() {
        let me                         = this,
            {height, left, top, width} = me.style || {};

        return [left, top, width, height, me.width, me.height].join()
    }

    /**
     * The component the animation starts from. Null when `animateTargetId` names a node without a component, such as
     * a list item: the animation still runs, and the dialog keeps its own `windowId` and `appName`.
     * @member {Neo.component.Base|null} animateTarget=null
     */
    get animateTarget() {
        return Neo.getComponent(this.animateTargetId)
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.createHeader()
    }

    /**
     * Triggered after the animateTargetId config got changed.
     * A dialog with an animation target mounts through animateShow(), so it is created unmounted.
     * Without one, autoInitVnode and autoMount keep their own value.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAnimateTargetId(value, oldValue) {
        if (value) {
            this.autoMount     = false;
            this.autoInitVnode = false
        }
    }

    /**
     * Triggered after the appName config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAppName(value, oldValue) {
        let me        = this,
            resizable = me.getPlugin('resizable');

        if (me.dragZone) {
            me.dragZone.appName = value
        }

        if (resizable) {
            resizable.appName = value
        }

        super.afterSetAppName(value, oldValue)
    }

    /**
     * Triggered after the boundaryContainerId config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetBoundaryContainerId(value, oldValue) {
        oldValue !== undefined && this.#syncBoundaryListener()
    }

    /**
     * Triggered after the draggable config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDraggable(value, oldValue) {
        let me = this,
            cls;

        if (!value && oldValue !== undefined) {
            me.onDragCancel()
        }

        if (oldValue !== undefined && me.headerToolbar) {
            cls = me.headerToolbar.cls;
            NeoArray[value ? 'add' : 'remove'](cls, 'neo-draggable');
            me.headerToolbar.cls = cls
        }

        value && import('../draggable/DragZone.mjs').then(module => {
            DragZone = module.default;

            if (!me.isDestroyed && me.draggable && !me.dragListenersAdded) {
                let dragListeners = [
                    {'drag:cancel': me.onDragCancel, scope: me, delegate: '.neo-header-toolbar'},
                    {'drag:end'   : me.onDragEnd,    scope: me, delegate: '.neo-header-toolbar'},
                    {'drag:start' : me.onDragStart,  scope: me, delegate: '.neo-header-toolbar'}
                ];

                if (me.dragZoneConfig?.alwaysFireDragMove) {
                    dragListeners.push(
                        {'drag:move': me.onDragMove, scope: me, delegate: '.neo-header-toolbar'}
                    )
                }

                me.domListeners       = [...me.domListeners, ...dragListeners];
                me.dragListenersAdded = true
            }
        })
    }

    /**
     * Triggered after the keepInBoundary config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetKeepInBoundary(value, oldValue) {
        oldValue !== undefined && this.#syncBoundaryListener()
    }

    /**
     * Triggered after the maximized config got changed. A restore returns the geometry the dialog had before, which
     * a {@link #keepInBoundary} dialog then keeps inside its boundary container.
     * @summary Routes the neo-maximized class through this.cls so later cls writes cannot drop it from vdom.cls.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetMaximized(value, oldValue) {
        let me        = this,
            firstCall = oldValue === undefined,
            cls       = [...me.cls];

        !firstCall && NeoArray.add(cls, 'animated-hiding-showing');
        me.cls = cls;
        me.toggleCls('neo-maximized', value);

        me.syncMaximizeAction();

        if (!firstCall) {
            await me.#afterAnimation(me.timeout(250));

            if (!me.isDestroyed) {
                cls = [...me.cls];
                NeoArray.remove(cls, 'animated-hiding-showing');
                me.cls = cls
            }
        }
    }

    /**
     * Triggered after the modal config got changed
     * @summary Routes the neo-modal class through this.cls so later cls writes cannot drop it from vdom.cls.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetModal(value, oldValue) {
        let me = this;

        me.toggleCls('neo-modal', value);

        if (me.vnodeInitialized) {
            me.syncModalMask();
            me.syncTrapFocus()
        }
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        // Ensure focus trapping is up-to-date, enabled or disabled.
        oldValue !== undefined && me.syncTrapFocus();

        if (value) {
            // A mounted modal dialog is on the page now: the mask goes below it
            me.syncModalMask();

            // The container may have changed size while the dialog was away
            me.keepInBoundary && me.constrainToBoundary()
        } else if (oldValue) {
            me.retireSheetGesture()
        }
    }

    /**
     * @summary Changes the root layout in place and invalidates any measurement from the previous presentation.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    async afterSetPresentation(value, oldValue) {
        let me    = this,
            sheet = value === 'sheet';

        if (sheet || oldValue !== undefined) {
            me.#boundaryChecks++;
            sheet && me.onDragCancel();
            me.toggleCls('neo-dialog-sheet', sheet);
            me.isConstructed && me.syncSheetHandle();
            me.syncDesktopResize();
            me.syncTrapFocus();

            if (!sheet && me.mounted && me.keepInBoundary) {
                // Wait for Main to see the restored floating box before measuring it.
                await me.#afterAnimation(me.promiseUpdate())
            }
        }
    }

    /**
     * Triggered after the resizable config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetResizable(value, oldValue) {
        let me = this;

        if (value && !me.getPlugin('resizable')) {
            let {default: Resizable} = await me.trap(import('../plugin/Resizable.mjs'));

            if (me.resizable && !me.getPlugin('resizable')) {
                let plugins = me.plugins || [];

                plugins.push({
                    module       : Resizable,
                    appName      : me.appName,
                    delegationCls: 'neo-dialog',
                    // A move writes the dialog's geometry into `style` (onDragEnd), which would mask a resize in
                    // `wrapperStyle`
                    styleConfig  : 'style',
                    ...me.resizablePluginConfig,
                    suspended: me.presentation === 'sheet'
                });

                me.plugins = plugins
            }
        }

        me.syncDesktopResize()
    }

    /**
     * @summary Suspends desktop resizing without changing the caller's options.
     * @protected
     */
    syncDesktopResize() {
        let plugin = this.getPlugin('resizable');

        if (plugin) {
            plugin.suspended = !this.resizable || this.presentation === 'sheet'
        }
    }

    /**
     * Triggered after the title config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTitle(value, oldValue) {
        let me              = this,
            {headerToolbar} = me;

        if (headerToolbar) {
            headerToolbar.title = value
        }

        me.syncAccessibleTitle(value)
    }

    /**
     * Triggered after the trapFocus config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetTrapFocus(value, oldValue) {
        this.syncTrapFocus()
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        let me          = this,
            observation = me.#boundaryObservation,
            resizable   = me.getPlugin('resizable');

        if (me.dragZone) {
            me.dragZone.windowId = value
        }

        if (resizable) {
            resizable.windowId = value
        }

        // The old window releases its observation of the boundary container; the mount in the new one registers anew
        if (observation && observation.windowId !== value) {
            me.#releaseBoundaryObservation();
            me.#boundaryObservation = {...observation, windowId: value}
        }

        super.afterSetWindowId(value, oldValue)
    }

    /**
     * @summary Shrinks the dialog onto {@link #animateTargetId} while suppressing pointer hits.
     * @returns {Promise<void>}
     */
    async animateHide() {
        let me                  = this,
            {animateTarget, id} = me,
            rects, windowId;

        // Assuming that we want to show the dialog inside the same browser window as the animation target
        if (animateTarget) {
            me.windowId = animateTarget.windowId;
            me.appName  = animateTarget.appName
        }

        windowId = me.windowId;

        rects = await me.getDomRect([id, me.animateTargetId]);

        await Neo.applyDeltas(windowId, {
            id,
            cls: {
                add: ['neo-animating']
            },
            style: {
                height   : `${rects[0].height}px`,
                left     : `${rects[0].left  }px`,
                top      : `${rects[0].top   }px`,
                transform: 'none',
                width    : `${rects[0].width }px`
            }
        });

        await me.timeout(30);

        await Neo.applyDeltas(windowId, {
            id,
            cls: {
                add: ['animated-hiding-showing']
            },
            style: {
                height: `${rects[1].height}px`,
                left  : `${rects[1].left  }px`,
                top   : `${rects[1].top   }px`,
                width : `${rects[1].width }px`
            }
        });

        await me.timeout(250)
    }

    /**
     * @summary Mounts and expands the dialog from {@link #animateTargetId}, suppressing pointer hits until settled.
     * @returns {Promise<void>}
     */
    async animateShow() {
        let me                         = this,
            {animateTarget, id, style} = me,
            rect;

        // Assuming that we want to show the dialog inside the same browser window as the animation target
        if (animateTarget) {
            me.windowId = animateTarget.windowId;
            me.appName  = animateTarget.appName
        }

        rect = await me.getDomRect(me.animateTargetId);

        if (style.left || style.top) {
            // Ensure that the initial mounting happens outside the visible area
            me.style = {...style, left: null, top: null};

            // Silent update & ensure that a given starting position won't get lost
            me._style = style
        }

        // rendered outside the visible area
        await me.initVnode(true);

        let [dialogRect, bodyRect] = await me.waitForDomRect({id: [me.id, 'document.body']});

        // Move to cover the animation target
        await Neo.applyDeltas(me.windowId, {
            id,
            cls: {
                add: ['neo-animating']
            },
            style: {
                height: `${rect.height}px`,
                left  : `${rect.left  }px`,
                top   : `${rect.top   }px`,
                width : `${rect.width }px`
            }
        });

        // Wait for the element to achieve its initial rectangle
        await me.timeout(50);

        // Expand to final state
        await Neo.applyDeltas(me.windowId, {
            id,
            cls: {
                add: ['animated-hiding-showing']
            },
            style: {
                height: style?.height || `${dialogRect.height}px`,
                left  : style?.left   || `${Math.round(bodyRect.width  / 2 - dialogRect.width  / 2)}px`,
                top   : style?.top    || `${Math.round(bodyRect.height / 2 - dialogRect.height / 2)}px`,
                width : style?.width  || `${dialogRect.width}px`
            }
        });

        await me.timeout(200);

        // Remove the animation classes. The measured height was only its end point: a dialog whose height nothing
        // declares follows its content again, so a message its form shows below a field has room.
        await Neo.applyDeltas(me.windowId, {
            id,
            cls: {remove: ['animated-hiding-showing', 'neo-animating']},
            ...!(me.height || style?.height || me.wrapperStyle?.height) && {style: {height: null}}
        })
    }

    /**
     * @summary Runs the show or hide animation, then reports what the dialog ended on, once. Called again meanwhile, it
     * only changes where the running animation ends: the latest call counts, and nothing takes back a close.
     * @param {'close'|'hide'|'show'} action
     * @returns {Promise<void>}
     * @protected
     */
    async animateTo(action) {
        let me     = this,
            isShow = action === 'show',
            animation, landing;

        if (me.#landing) {
            me.#landing === 'close' || (me.#landing = action);
            return
        }

        me.#landing = action;

        animation = me.#afterAnimation(isShow ? me.animateShow() : me.animateHide()).finally(() => {
            landing     = me.#landing;
            me.#landing = null
        });

        if (isShow) {
            // Lands on the latest hidden: a dialog hidden meanwhile is off the page before it reports that
            me.startMountFlight(animation);
            await me.mountFlight
        } else {
            await animation
        }

        if (me.isDestroyed) {
            return
        }

        if (landing === 'close') {
            me.close(false)
        } else if (isShow) {
            me.fire(landing, {id: me.id});
            me.syncModalMask()
        } else if (landing === 'hide') {
            me.hide(false)
        } else {
            // Shown again while it shrank: the dialog comes back from its target
            me.unmount();
            me.show()
        }
    }

    /**
     * Triggered before the closeAction config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetCloseAction(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'closeAction')
    }

    /**
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetPresentation(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'presentation')
    }

    /**
     * @summary Fires `close` and destroys the dialog, after its animation if it has one. To keep it, call {@link #hide}.
     * @param {Boolean} animate=!!this.animateTargetId
     */
    close(animate=!!this.animateTargetId) {
        let me = this;

        me.revertFocus();

        if (animate && me.presentation !== 'sheet') {
            me.animateTo('close')
        } else {
            // destroy() takes the mask along and retires the instance and its timers
            me.fire('close');
            me.destroy(true)
        }
    }

    /**
     * Runs the {@link #closeAction}: what the close button and Escape do
     * @param {Boolean} animate=!!this.animateTargetId
     */
    closeOrHide(animate=!!this.animateTargetId) {
        this[this.closeAction](animate)
    }

    /**
     * Action when clicking the X button inside the header toolbar.
     * @param {Object} data
     * @protected
     */
    closeOrHideAction(data) {
        this.closeOrHide()
    }

    /**
     * @summary Keeps the dialog inside its {@link #boundaryContainerId}: it moves back by the smallest distance and
     * shrinks only on an axis it cannot fit on (`Neo.util.Rectangle#fitTo`), never below its `minWidth` and `minHeight`
     * in px. A minimum larger than the container keeps the top-left corner inside. A dialog inside gets no write.
     *
     * Nothing is written while the dialog is hidden, maximized, animating or held in a move or resize, nor once a newer
     * check, a move, a resize or a change of {@link #keepInBoundary} or the container overtook the measurement, nor
     * when either box measures no area (a hidden or missing container). A {@link #keepInBoundary} dialog checks when
     * its container changes size, when it mounts, and when an animation or a restore from maximized ends; a move lands
     * inside on its own ({@link #onDragEnd}).
     * @returns {Promise<void>}
     */
    async constrainToBoundary() {
        let me                        = this,
            check                     = ++me.#boundaryChecks,
            {boundaryContainerId, id} = me,
            changes                   = {},
            bounds, fitted, geometry, rect;

        if (!boundaryContainerId || me.#isGeometryHeld()) {
            return
        }

        geometry       = me.#geometry;
        [rect, bounds] = await me.getDomRect([id, boundaryContainerId]);

        // A container that is hidden (0 × 0) or gone ({}) gives no box to keep inside, and a boxless dialog none to keep
        if (check !== me.#boundaryChecks || me.#isGeometryHeld() || me.#geometry !== geometry || !me.#hasArea(rect) ||
            !me.#hasArea(bounds)) {
            return
        }

        fitted = me.#fitToBoundary(rect, bounds);

        // Half a pixel is measuring noise, not a move
        if (Math.abs(fitted.x - rect.x) >= .5 || Math.abs(fitted.y - rect.y) >= .5) {
            Object.assign(changes, {left: `${fitted.x}px`, top: `${fitted.y}px`, transform: 'none'})
        }

        if (Math.abs(fitted.height - rect.height) >= .5) {
            changes.height = `${fitted.height}px`
        }

        if (Math.abs(fitted.width - rect.width) >= .5) {
            changes.width = `${fitted.width}px`
        }

        Object.keys(changes).length > 0 && me.set({
            ...me.getFittedSize(rect, fitted),
            style: {...me.style, ...changes}
        })
    }

    /**
     * Creates the header toolbar. Its vocabulary gets the window controls the dialog dresses from its own configs
     * ({@link #getWindowActionMap}); an entry of `headerConfig.actionMap` with the same name replaces one.
     */
    createHeader() {
        let me                  = this,
            {appName, windowId} = me,
            headerConfig        = me.headerConfig || {},
            cls                 = ['neo-header-toolbar', 'neo-toolbar'],
            headers             = me.headers || [];

        me.draggable && cls.push('neo-draggable');

        me.headerToolbar = Neo.create({
            module   : Toolbar,
            appName,
            cls,
            dock     : 'top',
            flex     : 'none',
            id       : me.getHeaderToolbarId(),
            // A rebuilt action list builds maximize unpressed: the sync states it again
            listeners: {actionsChange: me.syncMaximizeAction, headerAction: me.executeHeaderAction, scope: me},
            title    : me.title,
            windowId,
            ...headerConfig,
            actionMap: {...me.getWindowActionMap(), ...headerConfig.actionMap}
        });

        // A dialog created maximized offers the restore at once
        me.maximized && me.syncMaximizeAction();

        headers.unshift(me.headerToolbar);

        me.headers = headers
    }

    /**
     * @summary Tears down the dialog's drag zone, sheet gesture, boundary observation, and modal mask before destruction.
     * A modal dialog on the page releases its mask however it leaves: through close(), or destroyed by its owner.
     * @param {...*} args Arguments to pass to the superclass destroy method.
     */
    destroy(...args) {
        let me = this;

        me.retireSheetGesture();
        me.dragStartAbortController?.abort();
        me.dragZone?.destroy();
        me.dragZone = null;
        me.mounted && me.modal && me.syncModalMask(me.id, false);
        me.#releaseBoundaryObservation();

        super.destroy(...args)
    }

    /**
     * {Object} data
     */
    executeHeaderAction(data) {
        let me = this,

        map = {
            close   : me.closeOrHideAction,
            maximize: me.maximize
        };

        map[data.action]?.call(me, data);

        me.fire('headerAction', {
            dialog: me,
            ...data
        })
    }

    /**
     * @summary A dialog opens on its first field, so a form takes input at once: the window controls of its header
     * come first in the DOM. Without a field, it takes focus as every floating component does.
     * @protected
     */
    focusOnArrival() {
        let field = this.getFirstField();

        field ? field.focus({children: true}) : super.focusOnArrival()
    }

    /**
     * Returns the id of the animation node
     * @returns {String}
     */
    getAnimateTargetId() {
        return this.id + '-animate'
    }

    /**
     * @summary Includes the state-derived classes so cls writes cannot drop them.
     * @returns {String[]}
     */
    getBaseClass() {
        let baseClass = super.getBaseClass();

        this.maximized && !baseClass.includes('neo-maximized') && baseClass.push('neo-maximized');
        this.modal && !baseClass.includes('neo-modal') && baseClass.push('neo-modal');

        return baseClass
    }

    /**
     * @summary The first enabled, visible field in item order, which is the order on the page. `down()` walks the
     * order components registered in, so a form that rebuilt its fields would answer with a later one.
     * @param {Neo.component.Base} [component=this]
     * @returns {Neo.form.field.Base|null}
     * @protected
     */
    getFirstField(component=this) {
        for (let item of component.items || []) {
            if (!item.hidden && !item.disabled) {
                let field = ComponentManager.hasPrototypePropertyValue(item, 'ntype', 'basefield') ?
                    item : this.getFirstField(item);

                if (field) {
                    return field
                }
            }
        }

        return null
    }

    /**
     * @summary Returns rounded `width` and `height` config updates for axes whose fitted dimension changed by at least
     * half a pixel, ignoring sub-pixel measurement noise.
     * @param {{height: Number, width: Number}} from The pre-fit dimensions
     * @param {{height: Number, width: Number}} to   The fitted dimensions
     * @returns {Object} Dimension config updates (`width` and/or `height`)
     * @protected
     */
    getFittedSize(from, to) {
        let size = {};

        Math.abs(to.height - from.height) >= .5 && (size.height = Math.round(to.height));
        Math.abs(to.width  - from.width)  >= .5 && (size.width  = Math.round(to.width));

        return size
    }

    /**
     * A dialog hands focus back to the component focus came from, else to its opener, the {@link #animateTarget} it
     * grows out of: focus enters from the body when the opener disables itself, or when a browser does not focus a
     * clicked button.
     * @returns {Neo.component.Base|null}
     */
    getFocusReturnTarget() {
        return super.getFocusReturnTarget() || this.animateTarget
    }

    /**
     * Returns the id of the header toolbar
     * @returns {String}
     */
    getHeaderToolbarId() {
        return this.id + '-header-toolbar'
    }

    /**
     * @returns {Object} vdom
     */
    getProxyVdom() {
        return VDomUtil.clone(this.vdom)
    }

    /**
     * The window controls the dialog dresses from its own configs. Maximize is a `Neo.toolbar.ActionButton`
     * toggle: `maximized` presses it ({@link #syncMaximizeAction}), also when the header builds it anew, and its glyph
     * and accessible name then say what a click does next. Minimize is listed in no default `actions`: it belongs on a
     * dialog a window manager can restore.
     * @returns {Object} Action name → config factory
     * @protected
     */
    getWindowActionMap() {
        let me = this;

        return {
            maximize: () => ({
                action            : 'maximize',
                actionLabel       : 'maximize',
                cls               : ['neo-dialog-desktop-action'],
                iconCls           : me.maximizeCls,
                ntype             : 'toolbar-action-button',
                pressedActionLabel: 'restore',
                pressedIconCls    : me.restoreCls
            }),
            minimize: () => ({action: 'minimize', cls: ['neo-dialog-desktop-action'], iconCls: me.minimizeCls})
        }
    }

    /**
     * Hides the dialog and writes `hidden`. A landed dialog can animate out, and one that is animating ends hidden.
     * Otherwise component.Base#hide removes it, and leaves a dialog still in its mount flight to the flight.
     * @param {Boolean} animate=!!this.animateTargetId
     */
    async hide(animate=!!this.animateTargetId) {
        let me = this;

        me.retireSheetGesture();

        if (me.#landing || (animate && me.presentation !== 'sheet' && me.mounted && !me.mountFlight)) {
            me._hidden = true;
            me.animateTo('hide')
        } else {
            super.hide()
        }

        await me.timeout(30);

        me.syncModalMask()
    }

    /**
     * A dialog with an animation target is created unmounted ({@link #afterSetAnimateTargetId}): `autoShow` shows it
     */
    init() {
        super.init();

        let me = this;

        me.animateTargetId && me.autoShow && me.show()
    }

    /**
     * The maximize action's handler: maximizes the dialog, or restores a maximized one
     * @param {Object} [data]
     */
    maximize(data) {
        this.maximized = !this.maximized
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.headerToolbar = me.down({
            id: me.getHeaderToolbarId()
        });

        me.syncAccessibleTitle(me.headerToolbar?.title ?? me.title);
        me.syncSheetHandle();
        me.#syncBoundaryListener()
    }

    /**
     * @summary Restores pre-drag opacity and resets drag state when a header drag is cancelled without moving the dialog.
     * @param {Object} [data]
     */
    onDragCancel(data) {
        let me = this,
            style;

        if (!me.isDragging) {
            return
        }

        me.dragStartAbortController?.abort();

        style         = me.style || {};
        style.opacity = me.dragStartOpacity ?? null;

        me.set({
            dragStartAbortController: null,
            dragStartOpacity        : undefined,
            dragStartRect           : null,
            isDragging              : false,
            style
        });

        if (me.dragZone) {
            if (!data?.dragZoneId || Neo.get(data.dragZoneId) !== me.dragZone) {
                me.dragZone.dragEnd({...data, cancelled: true})
            }

            me.dragZone.boundaryContainerId = null
        }
    }

    /**
     * @summary Moves the dialog to where the gesture ended: the size from the drag start, the position from the pointer.
     * It never measures the drag proxy, because a quick drop can come before the proxy is in the DOM.
     * @param {Object} data
     */
    async onDragEnd(data) {
        let me                        = this,
            {dragStartRect, dragZone} = me,
            {proxyPosition}           = data,
            gesture                   = me.dragStartAbortController,
            bounds, initialTransitionProperty, rect, style;

        if (!me.isDragging || me.maximized || me.presentation === 'sheet') {
            me.onDragCancel();
            return
        }

        // A drop at the edge can land a pixel or two past it, and the container may have changed size during the
        // move: a keepInBoundary dialog lands inside it
        if (me.keepInBoundary && me.boundaryContainerId) {
            bounds = await me.getDomRect(me.boundaryContainerId);

            if (me.isDestroyed || me.presentation === 'sheet' || gesture.signal.aborted) {
                return
            }
        }

        // The drop can overtake its own drag start, which then must not bring up a proxy
        gesture.abort();

        me.set({
            dragStartAbortController: null,
            dragStartOpacity        : undefined,
            dragStartRect           : null
        });

        rect = new Rectangle(
            dragZone.moveHorizontal ? proxyPosition.left : dragStartRect.left,
            dragZone.moveVertical   ? proxyPosition.top  : dragStartRect.top,
            dragStartRect.width,
            dragStartRect.height
        );

        // A hidden or gone container leaves the drop where the gesture ended
        if (me.#hasArea(bounds)) {
            rect = me.#fitToBoundary(rect, bounds)
        }

        style = me.style;

        Object.assign(style, {
            height   : `${rect.height}px`,
            left     : `${rect.left}px`,
            opacity  : 1,
            top      : `${rect.top}px`,
            transform: 'none',
            width    : `${rect.width}px`
        });

        if (!me.animateOnDragEnd) {
            initialTransitionProperty = style.transitionProperty || null;

            style.transitionProperty = 'none';

            me.timeout(50).then(() => {
                style = me.style;

                style.transitionProperty = initialTransitionProperty;

                me.style = style
            })
        }

        me.set({...me.getFittedSize(dragStartRect, rect), style});

        dragZone.dragEnd(data);

        // we need a reset, otherwise we do not get a change event for the next onDragStart() call
        dragZone.boundaryContainerId = null;
        me.isDragging                = false;

        me.focus({children: true})
    }

    /**
     * This method will only get triggered in case alwaysFireDragMove is included inside the dragZoneConfig
     * @param data
     */
    onDragMove(data) {
        this.isDragging && this.dragZone?.dragMove(data)
    }

    /**
     * @param data
     */
    onDragStart(data) {
        let me                      = this,
            {appName, id, windowId} = me,
            style                   = me.style || {};

        if (me.draggable && me.presentation !== 'sheet' && !me.maximized) {
            me.dragStartAbortController?.abort();
            me.set({
                dragStartAbortController: new AbortController(),
                dragStartOpacity        : style.opacity,
                isDragging              : true
            });

            me.getPlugin('resizable')?.removeAllNodes();

            if (!me.dragZone) {
                me.dragZone = Neo.create({
                    module             : DragZone,
                    appName,
                    bodyCursorStyle    : 'move !important',
                    boundaryContainerId: me.boundaryContainerId,
                    dragElement        : me.vdom,
                    dragProxyConfig    : {vdom: me.getProxyVdom()},
                    owner              : me,
                    useProxyWrapper    : false,
                    windowId,
                    ...me.dragZoneConfig
                });

                me.dragZone.on('dragCancel', me.onDragCancel, me);
                me.fire('dragZoneCreated', {dragZone: me.dragZone, id})
            } else {
                me.dragZone.boundaryContainerId = me.boundaryContainerId
            }

            me.dragStartRect = me.dragZone.getDragElementRect(data);
            me.dragZone.dragStart(data, me.dragStartAbortController.signal, data.gestureId);

            style.opacity = 0.7;

            me.style = style
        }
    }

    /**
     * Holds the boundary check while animated or newly projected geometry reaches Main.
     * @param {Promise} animation
     * @returns {Promise<void>}
     */
    async #afterAnimation(animation) {
        let me = this;

        me.#animations++;

        try {
            await animation
        } finally {
            me.#animations--
        }

        me.keepInBoundary && me.constrainToBoundary()
    }

    /**
     * @param {Neo.util.Rectangle} rect The dialog's box
     * @param {Neo.util.Rectangle} bounds The boundary container's box
     * @returns {Neo.util.Rectangle} The box inside the container (`Neo.util.Rectangle#fitTo`)
     */
    #fitToBoundary(rect, bounds) {
        let me = this;

        // Only a minimum in px takes part: one in other units still holds in the browser
        rect.minHeight = Neo.isNumber(me.minHeight) ? me.minHeight : null;
        rect.minWidth  = Neo.isNumber(me.minWidth)  ? me.minWidth  : null;

        return rect.fitTo(bounds)
    }

    /**
     * @param {Object} [rect]
     * @returns {Boolean} Whether a measured box has an area: a hidden node measures 0 × 0, a missing one `{}`
     */
    #hasArea(rect) {
        return rect?.width > 0 && rect.height > 0
    }

    /**
     * Whether the dialog's geometry is not its own to keep now: destroyed, unmounted, hidden, maximized, animating, or
     * held in a move or resize
     * @returns {Boolean}
     */
    #isGeometryHeld() {
        let me = this;

        return me.isDestroyed || !me.mounted || me.hidden || me.presentation === 'sheet' || me.maximized ||
            me.isDragging || me.#animations > 0 ||
            Boolean(me.getPlugin('resizable')?.isDragging)
    }

    /**
     * A size the boundary container did not have at the last check runs {@link #constrainToBoundary}. The `resize`
     * listeners of a component share one stream, so a notification for another node is not this listener's.
     * @param {Object} data
     * @param {String} data.id
     * @param {Object} data.rect
     * @protected
     */
    onBoundaryContainerResize({id, rect}) {
        let me   = this,
            size = me.#boundarySize;

        if (id === me.boundaryContainerId && (rect.height !== size?.height || rect.width !== size?.width)) {
            me.#boundarySize = {height: rect.height, width: rect.width};
            me.constrainToBoundary()
        }
    }

    /**
     * Escape does what the close button does, with or without the animation
     */
    onKeyDownEscape() {
        this.closeOrHide()
    }

    /**
     * @summary Chooses a resting height from the same CSS limits that Main uses for the live resize.
     * @param {Object} data
     * @param {Number} data.height The preview height in px at release
     * @param {Number} data.velocity The release velocity in px/ms
     * @protected
     */
    onSheetRelease({height, velocity}) {
        let me = this;

        if (me.mounted && !me.hidden && me.presentation === 'sheet') {
            me.settleSheetSnap(async () => {
                let styles = await Neo.main.DomAccess.getComputedStyle({
                        id: me.vdom.id, style: ['min-height', 'max-height'], windowId: me.windowId
                    }),
                    heights = ['min-height', 'max-height'].map(property => parseFloat(styles[property]));

                return Number.isFinite(height) && heights.every(Number.isFinite)
                    ? Handle.resolveSnapIndex({heights, size: height, velocity})
                    : me.#sheetSnapIndex
            })
        } else {
            me.retireSheetGesture()
        }
    }

    /**
     * @summary Moves between the two resting heights from the grip's keyboard controls.
     * @param {Object} data
     * @param {Number} [data.delta] Direction of the step
     * @param {String} [data.to] First or last position
     * @protected
     */
    onSheetStep({delta, to}) {
        let me = this;

        if (me.mounted && !me.hidden && me.presentation === 'sheet') {
            me.settleSheetSnap(() => to ? Number(to === 'last') : Math.min(1, Math.max(0, me.#sheetSnapIndex + delta)))
        }
    }

    /**
     * Lifecycle override: show() mounts a dialog through initVnode(), so the revert of the initial
     * offscreen positioning from .neo-floating has to ride that method. An override parked on a
     * differently named lifecycle method would never run, leaving a dialog shown without an
     * animation target at its offscreen position.
     * @param {Boolean} [mount] Mount the DOM after the vnode got created
     * @returns {Promise<Object>}
     */
    async initVnode(mount) {
        let me             = this,
            {wrapperStyle} = me;

        // A dialog opened as a sheet skips the centering animation. Give its first wide
        // presentation a desktop placement when the caller has not supplied one.
        if (me.presentation === 'sheet' && !me.hasBeenMounted && me.animateTargetId &&
            !wrapperStyle.left && !wrapperStyle.top && !me.style.left && !me.style.top) {
            me.wrapperStyle = {...wrapperStyle, left: '50%', top: '50%', transform: 'translate(-50%, -50%)'}
        }

        // If there is no animation target, we need to ensure that the initial offscreen positioning
        // from .neo-floating gets reverted
        if (!me.animateTargetId) {
            if (!wrapperStyle.left) {
                wrapperStyle.left = 'initial'
            }

            if (!wrapperStyle.top) {
                wrapperStyle.top = 'initial'
            }

            me.wrapperStyle = wrapperStyle
        }

        return super.initVnode(mount)
    }

    /**
     * @summary Invalidates old measurements and releases any terminal that Main is holding for this dialog.
     * @protected
     */
    retireSheetGesture() {
        this.#sheetGesture++;
        this.#sheetHandle?.settle(true)
    }

    /**
     * @summary Paints the chosen position before clearing the transient preview. A late release cannot settle a
     * newer gesture or write into the floating presentation.
     * @param {Function} resolveIndex Resolves the next compact position
     * @protected
     */
    async settleSheetSnap(resolveIndex) {
        let me         = this,
            generation = ++me.#sheetGesture;

        try {
            let index = await resolveIndex();

            if (generation === me.#sheetGesture && index !== me.#sheetSnapIndex) {
                me.#sheetSnapIndex = index;
                me.#sheetHandle.valueNow = index;
                me.toggleCls('neo-dialog-sheet-expanded', index === 1);
                await me.promiseUpdate()
            }
        } catch (error) {
            error !== Neo.isDestroyed && console.error('Neo.dialog.Base: settling the sheet resize failed', error)
        } finally {
            if (generation === me.#sheetGesture) {
                me.#sheetHandle.settle(true)
            }
        }
    }

    /**
     * Shows the dialog and writes `hidden`. An animated show is a mount flight of its own, and a dialog that is
     * animating ends shown. Otherwise component.Base#show mounts it, unless it is mounted or in flight.
     * @param {Boolean} animate=!!this.animateTargetId
     */
    show(animate=!!this.animateTargetId) {
        let me = this;

        if (me.presentation === 'sheet' && !me.mounted && !me.mountFlight) {
            let target = me.animateTarget;

            target && me.set({appName: target.appName, windowId: target.windowId})
        }

        if (me.#landing || (animate && me.presentation !== 'sheet' && !me.mounted && !me.mountFlight)) {
            me._hidden = false;
            me.animateTo('show')
        } else {
            super.show()
        }

        me.syncModalMask()
    }

    /**
     * @summary Uses the visible dialog title as its accessible name unless the caller supplied a name.
     * @param {String|null} value
     */
    syncAccessibleTitle(value) {
        let me   = this,
            root = me.getVdomRoot();

        if (!root['aria-labelledby'] && (!root['aria-label'] || root['aria-label'] === me.#automaticAccessibleTitle)) {
            me.#automaticAccessibleTitle = value || null;
            me.changeVdomRootKey('aria-label', me.#automaticAccessibleTitle)
        }
    }

    /**
     * States `maximized` as the maximize action's `pressed`, for a click and a programmatic change alike. A header
     * without that action has nothing to sync.
     * @protected
     */
    syncMaximizeAction() {
        this.headerToolbar?.getAction?.('maximize')?.set({pressed: this.maximized})
    }

    /**
     * @summary Creates the grip ahead of the header and disconnects its resize target in the floating presentation.
     * @protected
     */
    syncSheetHandle() {
        let me = this;

        if (me.presentation === 'sheet') {
            if (!me.#sheetHandle) {
                me.#sheetHandle = me.insert(0, {
                    module   : Handle,
                    ariaLabel: 'Resize dialog',
                    flex     : 'none',
                    listeners: {
                        cancel   : me.retireSheetGesture,
                        dragStart: me.retireSheetGesture,
                        release  : me.onSheetRelease,
                        step     : me.onSheetStep,
                        scope    : me
                    },
                    previewProperty: '--neo-dialog-sheet-preview-height',
                    target         : me,
                    valueMax       : 1
                })
            } else {
                me.#sheetHandle.target = me
            }
        } else if (me.#sheetHandle) {
            me.retireSheetGesture();
            me.#sheetHandle.target = null
        }
    }

    /**
     * Releases the main-thread observation {@link #syncBoundaryListener} armed, in the window it armed it: removing
     * the `resize` listener alone leaves the observation, and the hidden-document poll, running
     */
    #releaseBoundaryObservation() {
        let observation = this.#boundaryObservation;

        if (observation) {
            this.#boundaryObservation = null;
            Neo.main.addon.ResizeObserver?.unregister(observation)
        }
    }

    /**
     * Observes the boundary container while {@link #keepInBoundary} is on, and only then. A new container starts from
     * no known size, and a measurement already in flight, taken for the old state, writes nothing.
     */
    #syncBoundaryListener() {
        let me       = this,
            id       = me.keepInBoundary && me.boundaryContainerId || null,
            listener = me.#boundaryListener;

        me.#boundaryChecks++;

        if (listener?.delegate !== `#${id}`) {
            if (listener) {
                me.removeDomListeners(listener);
                me.#releaseBoundaryObservation()
            }

            me.#boundaryListener    = id && {resize: me.onBoundaryContainerResize, delegate: `#${id}`, scope: me};
            me.#boundaryObservation = id && {componentId: me.id, id, windowId: me.windowId};
            me.#boundarySize        = null;

            id && me.addDomListeners(me.#boundaryListener)
        }
    }

    /**
     * Syncs the visibility and position of the modal mask element
     * @param {String}  id=this.id
     * @param {Boolean} modal=this.modal `false` releases the mask while the dialog is still on the page
     */
    syncModalMask(id=this.id, modal=this.modal) {
        Neo.main.DomAccess.syncModalMask({id, modal, windowId: this.windowId})
    }

    /**
     *
     */
    syncTrapFocus() {
        let me             = this,
            {id, windowId} = me;

        if (me.mounted) {
            let trap = me.trapFocus || me.modal;

            Neo.main.DomAccess.trapFocus({id, trap, windowId})
        }
    }

    /**
     * @summary Syncs the modal mask once the node has left the DOM, since `Neo.main.DomAccess#syncModalMask`
     * keys the mask to the dialogs present there. Covers a hide() that lands with an animated show's mount flight,
     * whose own sync ran while the node was still in the DOM.
     * @returns {Promise<void>}
     */
    async unmount() {
        await super.unmount();

        !this.isDestroyed && this.syncModalMask()
    }
}

/**
 * Fires when the dialog closes for good, right before it gets destroyed. With `closeAction: 'hide'`, `hide` fires
 * instead. Carries no data.
 * @event close
 */

/**
 * Fires once the dialog has the drag zone that moves it, so its settings can be changed.
 * @event dragZoneCreated
 * @param {Object}                 data
 * @param {Neo.draggable.DragZone} data.dragZone
 * @param {String}                 data.id The id of the dialog
 */

/**
 * Fires after a click on a header action ran, also for actions of your own. A close that destroys the dialog at once
 * fires only `close`.
 * @event headerAction
 * @param {Object}             data
 * @param {String}             data.action    The name of the action, such as `'close'` or `'maximize'`
 * @param {Neo.component.Base} data.component The clicked button
 * @param {Neo.dialog.Base}    data.dialog
 */

/**
 * Fires when the dialog gets hidden, after its animation if it has one. Shown again before that ends, it does not fire.
 * @event hide
 * @param {Object} data
 * @param {String} data.id The id of the dialog
 */

/**
 * Fires when the dialog gets shown, after its animation if it has one. Hidden again before that ends, it does not fire.
 * @event show
 * @param {Object} data
 * @param {String} data.id The id of the dialog
 */

export default Neo.setupClass(Dialog);
