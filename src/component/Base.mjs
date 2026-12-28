import Abstract                                                          from './Abstract.mjs';
import ClassSystemUtil                                                   from '../util/ClassSystem.mjs';
import ComponentManager                                                  from '../manager/Component.mjs';
import KeyNavigation                                                     from '../util/KeyNavigation.mjs';
import Logger                                                            from '../util/Logger.mjs';
import NeoArray                                                          from '../util/Array.mjs';
import Rectangle                                                         from '../util/Rectangle.mjs';
import Style                                                             from '../util/Style.mjs';
import VDomUpdate                                                        from '../manager/VDomUpdate.mjs';
import VDomUtil                                                          from '../util/VDom.mjs';
import {isDescriptor}                                                    from '../core/ConfigSymbols.mjs';
import {getStartTheme, isThemeClass, needsThemeScope, THEME_SCOPE_CLASS} from '../util/Theme.mjs';

const
    // A number with a unit made of letters: `%` has no px value without an axis and a containing block
    lengthRE      = /^\d*\.?\d+[a-z]+$/i,
    recordTokenRE = /\{record\.([\w-]+)\}/g;

/**
 * @typedef {Object} ComponentReferenceConfig
 * @property {String} componentId The id of the child component instance represented by this placeholder.
 * @property {String} [id] The root VNode id for the referenced component. Defaults to `componentId` when omitted.
 * @property {Boolean} [removeDom=false] Removes the referenced component's DOM while preserving the VDom placeholder.
 */

/**
 * @typedef {Object|ComponentReferenceConfig} VDomNodeConfig
 * @property {String} [tag='div'] The HTML tag name used to create the node. `fragment` creates a transparent container.
 * @property {String} [id] A stable VNode id. Component code usually lets the Engine generate this value.
 * @property {String|String[]} [cls] CSS classes to apply to the node.
 * @property {Object|String} [style] Inline style declaration for the node.
 * @property {String|Number} [html] Raw HTML content. Exclusive with `text` and `cn`.
 * @property {String|Number|Boolean} [text] Text content. Exclusive with `html` and `cn`.
 * @property {VDomNodeConfig[]} [cn] Child VDom node configs. Exclusive with `html` and `text`.
 * @property {'vnode'|'text'|'root'} [vtype='vnode'] VNode type. Use `text` for pure text nodes.
 * @property {Boolean} [static=false] Excludes this node and its children from delta updates.
 * @property {Boolean} [removeDom=false] Removes the corresponding DOM node while keeping the logical VDom node.
 * @property {Object.<String, String|Number|Boolean>} [data] Values rendered as `data-*` attributes.
 * @property {String} [flag] Component-local lookup marker for direct access to this VDom node.
 * @property {String|Number} [tabIndex] HTML tabindex attribute.
 * @property {String} [role] ARIA role attribute.
 * @property {Boolean} [disabled] HTML disabled attribute.
 */

/**
 * @summary The base class for all engine components, owning the VDOM root, styling, themes, focus handling and native drag behaviour.
 *
 * Base class for all Components which have a DOM representation
 * @class Neo.component.Base
 * @extends Neo.component.Abstract
 */
class Component extends Abstract {
    /**
     * Valid values for hideMode
     * @member {String[]} hideModes=['removeDom','visibility']
     * @protected
     * @static
     */
    static hideModes = ['removeDom', 'visibility']

    /**
     * Normalizes numeric CSS dimension values by appending `'px'`, leaving nullish or unit-bearing values unchanged.
     * @param {Number|String|null|undefined} value Raw dimension config value
     * @returns {String|null|undefined}
     * @protected
     * @static
     */
    static addUnits(value) {return value == null ? value : isNaN(value) ? value : `${value}px`}

    static config = {
        /**
         * @member {String} className='Neo.component.Base'
         * @protected
         */
        className: 'Neo.component.Base',
        /**
         * @member {String} ntype='component'
         * @protected
         */
        ntype: 'component',
        /**
         * The default alignment specification to position this Component relative to another
         * Component/Element id, or to a JSON-safe viewport Rectangle `{x,y,width,height}`. A zero-size
         * Rectangle is a point target (for example a context-menu pointer coordinate). Live DOM objects
         * never cross the worker boundary. Only applies in case floating = true.
         * @member {Object|String} align_={[isDescriptor]: true, merge: 'deep', value: {edgeAlign: 't-b',constrainTo: 'document.body'}}
         * @reactive
         */
        align_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                edgeAlign  : 't-b',
                constrainTo: 'document.body'
            }
        },
        /**
         * CSS selectors to apply to the root level node of this component
         * @member {String[]} baseCls=[]
         */
        baseCls: [],
        /**
         * True while DOM focus is inside this component's subtree; {@link Neo.manager.Focus} writes it. It answers
         * whether, never where: focus moving inside the subtree leaves it unchanged, and one node can hold DOM focus
         * for many items — a grid View does for its cells — so moving between those is no focus event at all.
         *
         * It is App-Worker state. It is set when the worker handles the focusin, and cleared
         * {@link Neo.manager.Focus#maxFocusInOutGap} after a focusout that no focusin makes a move, so a read in the
         * same tick as a gesture sees the state before it.
         * @member {Boolean} containsFocus_={[isDescriptor]: true, blueprint: false, value: false}
         * @protected
         * @reactive
         */
        containsFocus_: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * Assign a component controller to this component (pass an imported module or the string based class name)
         * @member {Neo.controller.Component|String} controller_=null
         * @reactive
         */
        controller_: null,
        /**
         * Set this config to true to dynamically import a DropZone module & create an instance
         * @member {Boolean} droppable_=false
         * @reactive
         */
        droppable_: false,
        /**
         * @member {Neo.draggable.DropZone|null} dropZone={[isDescriptor]: true, blueprint: false, value: null}
         */
        dropZone: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Object} dropZoneConfig=null
         */
        dropZoneConfig: null,
        /**
         * True to mount this component into the viewport outside of the document flow.
         *
         * Runtime-capable: flipping it on a live component moves it in and out of the fixed-position
         * layer through `neo-floating` — aligned on the way in and released on the way out while mounted.
         * It does NOT change which node owns the component in the DOM: `parentId` is the config that
         * roots a component elsewhere (`document.body`, typically), and callers that need both set both.
         * @member {Boolean} floating_=false
         * @reactive
         */
        floating_: false,
        /**
         * A floating component that mounts takes focus ({@link #focusOnArrival}): a popup takes the caret
         * with it. False mounts it without taking focus, for a surface that only previews content, like a submenu
         * shown because the pointer rests on its parent item.
         * @member {Boolean} focusOnMount=true
         */
        focusOnMount: true,
        /**
         * @summary Preserves the scroll position when a departing component returns focus.
         * @member {Boolean} focusReturnPreventScroll=false
         */
        focusReturnPreventScroll: false,
        /**
         * Internal flag which will get set to true on mount
         * @member {Boolean} hasBeenMounted={[isDescriptor]: true, blueprint: false, value: false}
         * @protected
         */
        hasBeenMounted: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * Shortcut for style.height, defaults to px
         * @member {Number|String|null} height_=null
         * @reactive
         */
        height_: null,
        /**
         * Initial setting to hide or show the component and
         * you can use either hide()/show() or change this config directly to change the hidden state
         * @member {Boolean} hidden_=false
         * @reactive
         */
        hidden_: false,
        /**
         * Used for hide and show and defines if the component
         * should use css visibility:'hidden' or vdom:removeDom
         * @member {String} hideMode_='removeDom'
         * @reactive
         */
        hideMode_: 'removeDom',
        /**
         * The top level innerHTML of the component
         * @member {String|null} html_=null
         * @reactive
         */
        html_: null,
        /**
         * Set to `true` to show a spinner centered in the component.
         * Set to a string to show a message next to a spinner centered in the component.
         * @member {Boolean|String} isLoading_=false
         * @reactive
         */
        isLoading_: false,
        /**
         * Using the keys config will create an instance of Neo.util.KeyNavigation.
         * @see {@link Neo.util.KeyNavigation KeyNavigation}
         * @member {Object} keys_=null
         * @reactive
         */
        keys_: null,
        /**
         * Gets used inside afterSetIsLoading() to define the CSS for the loading spinner icon
         * @member {String[]} loadingSpinnerCls_=['fa','fa-spinner','fa-spin']
         * @reactive
         */
        loadingSpinnerCls_: ['fa', 'fa-spinner', 'fa-spin'],
        /**
         * Shortcut for style.maxHeight, defaults to px
         * @member {Number|String|null} maxHeight_=null
         * @reactive
         */
        maxHeight_: null,
        /**
         * Shortcut for style.maxWidth, defaults to px
         * @member {Number|String|null} maxWidth_=null
         * @reactive
         */
        maxWidth_: null,
        /**
         * Shortcut for style.minHeight, defaults to px
         * @member {Number|String|null} minHeight_=null
         * @reactive
         */
        minHeight_: null,
        /**
         * Shortcut for style.minWidth, defaults to px
         * @member {Number|String|null} minWidth_=null
         * @reactive
         */
        minWidth_: null,
        /**
         * Declares part of this component's DOM as a native HTML5 drag source, so a drag can carry
         * a `DataTransfer` payload into content the synthetic drag pipeline cannot reach — an
         * embedded iframe, another window's foreign document, the OS. The declaration is pure JSON:
         * a `delegate` selector for the draggable nodes, a `types` map of mime type to record-field
         * (`'{record.id}'` reads the pre-pushed store field without requiring `useInternalId: false`)
         * or DOM attribute template (`'{data-record-id}'` reads that attribute off the source node at
         * drag time), and an optional `effectAllowed`. Requires the `NativeDragSource` main-thread
         * addon; see its class docs for the payload contract and the partition with the synthetic pipeline.
         * @member {Object|null} nativeDragZone_=null
         * @reactive
         */
        nativeDragZone_: null,
        /**
         * Array of Plugin Modules and / or config objects
         * @member {Array|null} plugins_=null
         * @protected
         * @reactive
         */
        plugins_: null,
        /**
         * Set a reference for accessing the component inside view controllers.
         * References will also get mapped into the vdom root (data-ref: value).
         * @member {String|null} reference_=null
         * @protected
         * @reactive
         */
        reference_: null,
        /**
         * Make the view Responsive by adding alternative configs.
         * The definition happens via responsiveCfg
         * @member {Object} responsive_=null
         * @protected
         * @reactive
         */
        responsive_: null,
        /**
         * Specify a role tag attribute for the vdom root.
         * See: https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Roles
         * @member {String|null} role_=null
         * @reactive
         */
        role_: null,
        /**
         * Set this to true for style 'overflow:auto'.
         * Set this to 'x' or 'y' to add style 'overflow-x' or 'overflow-y' to 'auto'
         * Other than false this will add cls 'neo-scrollable'.
         * @member {Boolean|"x"|"y"} scrollable_=false
         * @reactive
         */
        scrollable_: false,
        /**
         * Style attributes added to this vdom root. see: getVdomRoot()
         * Inline theme roles give that node a local CSS scope within its current theme.
         *
         * **Important:** When `vdom === vdomRoot` (single node component), the `wrapperStyle` mechanism
         * creates a persistent state loop to support runtime VDOM mutations.
         * This means that to *remove* a style property you previously set, you MUST set it to `null`.
         * Using `delete` or setting `undefined` will revert to the "previous state", which unfortunately
         * includes the very value you are trying to remove if it has leaked into `wrapperStyle`.
         *
         * @member {Object} style_={[isDescriptor]: true, merge: 'shallow', value: null}
         * @reactive
         */
        style_: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : null
        },
        /**
         * Assigning a theme to a container item gives its subtree its own theme, even when the value matches the container's current theme.
         * Assigning `null` to the item resumes inheritance from its container.
         * When the container switches themes, only inheriting items follow the switch.
         * A theme the window cannot paint yet waits for its load: until it is in, `theme` keeps the painted one (see {@link #beforeSetTheme}).
         * An own theme moving into such a window waits the same way, while the component paints its inherited theme (see {@link #holdOwnTheme}).
         * @member {String|null} theme_=null
         * @reactive
         */
        theme_: null,
        /**
         * While it is recommended to define tags inside the vdom of classes,
         * this shortcut enables us to change the vdom root tag on instance level.
         * Use cases: switch a Toolbar to a "nav" tag, switch a SideNav to an "aside" tag.
         * @member {String|null} tag_=null
         * @reactive
         */
        tag_: null,
        /**
         * The top level textContent of the component
         * @member {String|null} text_=null
         * @reactive
         */
        text_: null,
        /**
         * Add tooltip config object or a string containing the display text
         * See tooltip/Base.mjs
         *
         * By default, a single, shared Tooltip instance is used for all widgets that request
         * a tooltip. It reconfigures itself from the widget's definition just before showing.
         *
         * If a widget needs its own instance for any reason, include the property `ownInstance: true`
         * in the tooltip config object.
         * @member {Object|String} tooltip_=null
         * @reactive
         */
        tooltip_: null,
        /**
         * Add 'primary' and other attributes to make it an outstanding design
         * @member {String|null} ui_=null
         * @reactive
         */
        ui_: null,
        /**
         * Shortcut for style.width, defaults to px
         * @member {Number|String|null} width_=null
         * @reactive
         */
        width_: null,
        /**
         * @member {String[]|null} wrapperCls_=null
         * @reactive
         */
        wrapperCls_: null,
        /**
         * Top level style attributes. Useful in case getVdomRoot() does not point to the top level DOM node.
         *
         * **Note:** The getter for this config reads `vdom.style` as a default value to support runtime mutations.
         * This creates the persistent state loop described in the `style_` config documentation.
         *
         * @member {Object|null} wrapperStyle_={[isDescriptor]: true, merge: 'shallow', value: null}
         * @reactive
         */
        wrapperStyle_: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : null
        },
        /**
         * The vdom markup for this component.
         * @member {VDomNodeConfig} _vdom={[isDescriptor]: true, blueprint: false, value: {}}
         * @protected
         */
        _vdom: {[isDescriptor]: true, blueprint: false, value: {}}
    }

    /**
     * Monotonic guard for {@link #registerNativeDragZone}'s mount-gated sends: a pending send
     * whose generation no longer matches was superseded (reset, replaced, or moved) and drops.
     * @member {Number} nativeDragZoneGeneration=0
     * @protected
     */
    nativeDragZoneGeneration = 0

    /**
     * The windowId whose main thread currently holds this component's native drag registration —
     * the realm {@link #retireNativeDragZone} must address, which after a window transfer is not
     * the current `windowId`. `null` = not registered.
     * @member {Number|null} nativeDragZoneWindowId=null
     * @protected
     */
    nativeDragZoneWindowId = null

    /**
     * Whether an owner withholds this component's DOM while its own `hidden` is false. A container
     * that layers a second presence axis over a child's availability — `Neo.toolbar.Base` withdrawing
     * a focus-gated action, see `applyContextualActionState` — stamps `vdom.removeDom` and raises this
     * flag together; {@link #show} then leaves the marker in place on every path that un-hides the
     * child, including the second `show()` a batched `set()` runs after its silent pass. The owner
     * drops the flag and restores the marker to what `hidden` says.
     * @member {Boolean} domWithheld=false
     */
    domWithheld = false

    /**
     * The mount attempt a `document.body`-rooted {@link #show} started, from the call until its
     * `initVnode(true)` promise (or a subclass's own mount, see {@link #startMountFlight}) settles: theme
     * deferral and the main-thread insert included, which `isVnodeInitializing` does not span.
     * `null` while none is in the air.
     * @member {Promise|null} mountFlight=null
     * @protected
     */
    mountFlight = null

    /** @member {Object|null} #tooltipSetupToken=null @private */
    #tooltipSetupToken = null
    /**
     * The plugins which another config of this component brought along, see {@link #installPlugin}.
     * @member {WeakSet<Neo.plugin.Base>} #installedPlugins=new WeakSet()
     * @private
     */
    #installedPlugins = new WeakSet()

    /**
     * Distinguishes a parent update from an application's theme assignment.
     * @member {Boolean} #applyingParentTheme=false
     * @private
     */
    #applyingParentTheme = false
    /**
     * The theme this component waits to paint, `{auto, fromParent, theme}`: a held `theme` write (`auto`, and
     * `fromParent` when its container sent it) or a {@link #loadTheme} call.
     * @member {Object|null} #themeIntent=null
     * @private
     */
    #themeIntent = null

    /**
     * Tracks VDOM nodes whose scope class comes from inline roles rather than caller classes.
     * @type {WeakSet|null}
     */
    #inlineThemeScopes = null

    /**
     * @param {Object} config
     */
    construct(config) {
        let me = this;

        if (!Object.hasOwn(me, '_vdom') && me._vdom) {
            me._vdom = Neo.clone(me._vdom, true)
        }

        super.construct(config)
    }

    /**
     * The theme a held `theme` write waits to paint, else `null` ({@link #beforeSetTheme}).
     * @member {String|null} heldTheme
     * @protected
     */
    get heldTheme() {
        let intent = this.#themeIntent;

        return intent?.auto ? intent.theme : null
    }

    /**
     * Returns true if this Component is fully visible, that is it is not hidden and has no hidden ancestors
     */
    get isVisible() {
        return this.mounted && !this.hidden && (!this.parent || this.parent.isVisible);
    }

    /**
     * The setter will handle vdom updates automatically
     * @member {VDomNodeConfig} vdom=this._vdom
     */
    get vdom() {
        return this._vdom
    }
    set vdom(value) {
        this.afterSetVdom(value, value)
    }

    /**
     * @summary Adds one or more classes to the VDOM root.
     * @param {String|String[]} value
     */
    addCls(value) {
        let {cls} = this;

        NeoArray.add(cls, value);
        this.cls = cls
    }

    /**
     * Either a string like 'color: red; background-color: blue;'
     * or an object containing style attributes
     * @param {String|Object} value
     * @returns {Object} all styles of this.el
     */
    addStyle(value) {
        if (Neo.isString(value)) {
            value =  Neo.createStyleObject(value)
        }

        // todo: add a check if something has changed

        return this.style = Object.assign(this.style, value)
    }

    /**
     * @summary Adds one or more wrapper classes to the top-level node.
     * @param {String|String[]} value
     */
    addWrapperCls(value) {
        let {wrapperCls} = this;

        NeoArray.add(wrapperCls, value);
        this.wrapperCls = wrapperCls
    }

    /**
     * Triggered after the appName config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAppName(value, oldValue) {

    }

    /**
     * Triggered after the cls config got changed
     * @param {String[]|null} value
     * @param {String[]|null} oldValue
     * @protected
     */
    afterSetCls(value, oldValue) {
        oldValue = oldValue || [];

        let me       = this,
            vdom     = me.vdom,
            vdomRoot = me.getVdomRoot(),
            cls;

        if (vdom !== vdomRoot) {
            // we are using a wrapper node
            vdomRoot.cls = [...value]
        } else {
            // we need to merge changes
            cls = NeoArray.union(me.wrapperCls, value);
            NeoArray.remove(cls, NeoArray.difference(oldValue, value));
            vdom.cls = cls
        }

        me.syncInlineThemeScope(vdomRoot, value?.includes(THEME_SCOPE_CLASS) ||
            (vdom === vdomRoot && me.wrapperCls.includes(THEME_SCOPE_CLASS)));
        me.update()
    }

    /**
     * Triggered after the disabled config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDisabled(value, oldValue) {
        let cls = this.cls;

        NeoArray[value ? 'add' : 'remove'](cls, 'neo-disabled');
        this.cls = cls
    }



    /**
     * @summary Lazily creates the component's DropZone when `droppable` is enabled and destroys it when disabled.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDroppable(value, oldValue) {
        let me = this;

        if (value && !me.dropZone) {
            import('../draggable/DropZone.mjs').then(({default: module}) => {
                if (me.isDestroying || me.isDestroyed || !me.droppable || me.dropZone) {
                    return
                }

                me.dropZone = Neo.create({module, appName: me.appName, owner: me, windowId: me.windowId, ...me.dropZoneConfig})
            })
        } else if (!value && me.dropZone) {
            me.dropZone.destroy();
            me.dropZone = null
        }
    }

    /**
     * Triggered after the floating config got changed
     *
     * `getBaseClass()` already contributes `neo-floating` to every `cls` write, which covers the
     * component that is born floating. What it cannot do is notice a flip: nothing writes `cls` when
     * only `floating` changes, so the config and the rendered class used to diverge silently — the
     * component reported `floating: true` and kept `position: static`. Toggling here is that write.
     *
     * Aligning but not focusing is deliberate. `afterSetMounted` does both because a floating widget
     * *appearing* is a popup, and a popup takes the caret with it. A component that was already on
     * screen and merely changed how it is positioned is not that event, and pulling focus out of
     * whatever the user was typing in would be a surprise the caller never asked for.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetFloating(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            me.toggleCls('neo-floating', value);

            if (me.mounted) {
                if (value) {
                    me.alignTo()
                } else {
                    // `align()` wrote a transform and position into the element and registered it for
                    // resyncs. A subject that stays in the document is released by nothing else.
                    let {left, top, transform} = me.vdom.style || {};

                    Neo.main.DomAccess.unalign({
                        id      : me.id,
                        style   : {left: Component.addUnits(left), top: Component.addUnits(top), transform},
                        windowId: me.windowId
                    })
                }
            }
        }
    }

    /**
     * Triggered after the height config got changed
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetHeight(value, oldValue) {
        this.configuredHeight = Component.addUnits(value);
        this.changeVdomRootKey('height', value)
    }

    /**
     * Triggered after the hidden config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetHidden(value, oldValue) {
        let me        = this,
            isInitial = oldValue === undefined,
            state     = value ? 'hide' : 'show';

        if (!isInitial || (value && me.hideMode !== 'removeDom')) {
            me[state]() // fires the event
        } else {
            value && (me.vdom.removeDom = true);
            me.fire(state, {id: me.id})
        }

        me.fire('hiddenChange', {id: me.id, oldValue, value})
    }

    /**
     * Triggered after the html config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetHtml(value, oldValue) {
        this.changeVdomRootKey('html', value)
    }

    /**
     * Triggered after the id config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetId(value, oldValue) {
        super.afterSetId(value, oldValue);

        let me = this;

        if (me.configsApplied) {
            me.ensureStableIds();
            me.update()
        }
    }

    /**
     * Triggered after the isLoading config got changed
     * @param {Boolean|String} value
     * @param {Boolean|String} oldValue
     * @protected
     */
    afterSetIsLoading(value, oldValue) {
        if (value || oldValue !== undefined) {
            let me                 = this,
                {wrapperCls, vdom} = me,
                maskIndex;

            if (oldValue !== undefined && vdom.cn) {
                maskIndex = vdom.cn.findLastIndex(c => c.cls?.includes('neo-load-mask'));

                // Remove the load mask
                if (maskIndex !== -1) {
                    vdom.cn.splice(maskIndex, 1)
                }
            }

            if (value) {
                if (!vdom.cn) {
                    vdom.cn = []
                }

                vdom.cn.push(me.createLoadingMask(value))
            }

            NeoArray.toggle(wrapperCls, 'neo-masked', value);
            me.set({vdom, wrapperCls})
        }
    }

    /**
     * @summary Registers a navigation that replaces `keys` after construction; `onConstructed()` registers the first.
     * @param {Neo.util.KeyNavigation|null} value
     * @param {Neo.util.KeyNavigation|null} oldValue
     * @protected
     */
    afterSetKeys(value, oldValue) {
        this.isConstructed && value?.register(this)
    }

    /**
     * Triggered after the maxHeight config got changed
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetMaxHeight(value, oldValue) {
        this.configuredMaxHeight = Component.addUnits(value);
        this.changeVdomRootKey('maxHeight', value)
    }

    /**
     * Triggered after the maxWidth config got changed
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetMaxWidth(value, oldValue) {
        this.configuredMaxWidth = Component.addUnits(value);
        this.changeVdomRootKey('maxWidth', value)
    }

    /**
     * Triggered after the minHeight config got changed
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetMinHeight(value, oldValue) {
        this.configuredMinHeight = Component.addUnits(value);
        this.changeVdomRootKey('minHeight', value)
    }

    /**
     * @summary Applies the minimum width, preserving an explicit zero so flex items can shrink below their content width.
     * @param {Number|String|null} value    New minimum width, or null to clear it
     * @param {Number|String|null} oldValue Previous minimum width
     * @protected
     */
    afterSetMinWidth(value, oldValue) {
        this.configuredMinWidth = Component.addUnits(value);
        this.changeVdomRootKey('minWidth', value === 0 ? '0px' : value)
    }

    /**
     * Triggered after the nativeDragZone config got changed.
     *
     * A reset retires first — in the realm that actually holds the registration — and every set
     * issues a fresh, generation-guarded registration. See {@link #registerNativeDragZone} for the
     * mount gating and {@link #retireNativeDragZone} for why pending sends cannot fire stale.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetNativeDragZone(value, oldValue) {
        let me = this;

        oldValue && me.retireNativeDragZone();
        value    && me.registerNativeDragZone()
    }

    /**
     * @summary Overridable hook returning the `data-record-id` -> `{field: value}` projection map for `{record.<field>}` tokens.
     *
     * Record-rendering subclasses (such as {@link Neo.grid.Body}) override this method to project only their
     * currently rendered rows, keyed by the stable `data-record-id` attribute each rendered node carries rather
     * than pooled DOM slot ids (`__row-N`). By default, returns any explicit `nativeDragZone.records` map.
     * @returns {Object|undefined}
     * @protected
     */
    buildNativeDragZoneRecords() {
        return this.nativeDragZone?.records
    }

    /**
     * @summary Extracts the unique `<field>` names referenced by `{record.<field>}` tokens in `nativeDragZone.types`.
     * @returns {String[]}
     * @protected
     */
    getNativeDragZoneRecordFields() {
        let types = this.nativeDragZone?.types;

        if (!types) {
            return []
        }

        return [...new Set(Object.values(types).flatMap(template =>
            typeof template === 'string' ? [...template.matchAll(recordTokenRE)].map(match => match[1]) : []
        ))]
    }

    /**
     * @summary Re-pushes this component's native drag registration when rendered record projections change.
     * @protected
     */
    refreshNativeDragZoneRecords() {
        let me       = this,
             records = me.mounted && me.nativeDragZone && me.nativeDragZoneWindowId !== null ? me.buildNativeDragZoneRecords() : undefined;

        if (records !== undefined) {
            Neo.main?.addon?.NativeDragSource?.register({...me.nativeDragZone, ownerId: me.id, records, windowId: me.windowId})
        }
    }

    /**
     * Issues this component's {@link #nativeDragZone} declaration to the main-thread addon,
     * gated on the mount: the addon scopes matches to the LIVE DOM subtree, so registering
     * earlier could match nothing — and the gate doubles as the boot-order guard against the
     * addon's own remote registration. The send is generation-checked, so a declaration reset,
     * replaced, or moved between the listener attaching and the mount firing is dropped instead
     * of resurrecting stale state. Records the realm it registered with, for the retire side.
     * @protected
     */
    registerNativeDragZone() {
        let me   = this,
            gen  = ++me.nativeDragZoneGeneration,
            send = () => {
                if (gen === me.nativeDragZoneGeneration && me.nativeDragZone) {
                    let records = me.buildNativeDragZoneRecords();

                    me.nativeDragZoneWindowId = me.windowId;
                    Neo.main?.addon?.NativeDragSource?.register({...me.nativeDragZone, ownerId: me.id, windowId: me.windowId, ...(records !== undefined && {records})})
                }
            };

        me.mounted ? send() : me.on('mounted', send, me, {once: true})
    }

    /**
     * Retires this component's native drag registration in the realm that HOLDS it — after a
     * window transfer that is the old window, not the current one — and invalidates any pending
     * mount-gated send by bumping the generation. Never-registered declarations (a pre-mount
     * reset) skip the remote call entirely.
     * @protected
     */
    retireNativeDragZone() {
        let me = this;

        me.nativeDragZoneGeneration++;

        if (me.nativeDragZoneWindowId !== null) {
            Neo.main?.addon?.NativeDragSource?.unregister({ownerId: me.id, windowId: me.nativeDragZoneWindowId});
            me.nativeDragZoneWindowId = null
        }
    }

    /**
     * Triggered after the mounted config got changed
     *
     * A mount is confirmed after a round trip, so `mounted` can be written on a component its owner has destroyed
     * in the meantime. Its node still exists until the removal arrives: a floating component must not align to,
     * or take focus into, a node that is about to go — the focus would be lost to the document body with it.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (oldValue !== undefined) {
            let me = this;

            if (value) { // mount
                me.hasBeenMounted = true;

                if (me.floating && !me.isDestroyed) {
                    me.alignTo();

                    me.focusOnMount && me.focusOnArrival()
                }

                // Mounted, a shared-tooltip target knows its root, which may lie outside the main view
                !Neo.config.unitTestMode && me.cls.includes('neo-uses-shared-tooltip') && Neo.tooltip.Base.delegateFromRootOf(me);

                me.fire('mounted', me.id);
            } else { // unmount
                me.revertFocusOnDeparture()
            }
        }
    }

    /**
     * Triggered after the reference config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetReference(value, oldValue) {
        value && this.changeVdomRootKey('data-ref', value)
    }

    /**
     * Triggered after the responsive config got changed. The first value imports the Responsive plugin, which reads
     * `responsive` on every resize, so later values need no plugin of their own.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    async afterSetResponsive(value, oldValue) {
        if (value && !this.getPlugin('responsive')) {
            let me     = this,
                module = await me.trap(import(`../../src/plugin/Responsive.mjs`));

            // Values set before the import settles all passed the lookup above, so admission is decided here
            if (!me.getPlugin('responsive')) {
                let plugins = me.plugins || [];

                plugins.push({
                    module: module.default,
                    value
                });

                me.plugins = plugins
            }
        }
    }

    /**
     * Triggered after the role config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetRole(value, oldValue) {
        this.changeVdomRootKey('role', value)
    }

    /**
     * Triggered after the scrollable config got changed
     * @param {String|Boolean} value
     * @param {String|Boolean|null} oldValue
     * @protected
     */
    afterSetScrollable(value, oldValue) {
        if (oldValue === undefined && !value) {
            return
        }

        let me = this;

        if (oldValue) {
            let oldOverflowKey = 'overflow';

            if (!Neo.isBoolean(oldValue)) {
                oldOverflowKey += Neo.capitalize(oldValue)
            }

            me.removeStyle([oldOverflowKey])
        }

        if (!Neo.isEmpty(value)) {
            let overflowKey = 'overflow';

            if (value && !Neo.isBoolean(value)) {
                overflowKey += Neo.capitalize(value)
            }

            if (value) {
                me.addStyle(overflowKey + ':auto');
                me.addCls('neo-scrollable')
            } else {
                me.removeCls('neo-scrollable')
            }
        }
    }

    /**
     * Triggered after the style config got changed
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetStyle(value, oldValue) {
        if (!(!value && oldValue === undefined)) {
            this.updateStyle()
        }
    }

    /**
     * Triggered after the tag config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTag(value, oldValue) {
        value && this.changeVdomRootKey('tag', value)
    }

    /**
     * Triggered after the theme config got changed
     * @summary Carries an explicitly chosen theme on this component, and an inherited one when its DOM parent cannot supply it.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        this.syncThemeClass(value, oldValue)
    }

    /**
     * @summary Applies a container's theme without turning its child into a new theme boundary.
     * @param {String|null} theme
     * @param {Object} [config] Additional configs in the same adoption batch
     * @protected
     */
    applyParentTheme(theme, config) {
        this.#applyingParentTheme = true;
        try {
            if (config) {
                this.set({...config, theme})
            } else {
                this.theme = theme
            }
        } finally {
            this.#applyingParentTheme = false
        }
    }

    /**
     * @summary Holds a theme the window cannot paint yet, and records who chose the theme even when its value matches
     * the previous one.
     *
     * The hold comes first, so a held write leaves `theme` and its ownership as they were ({@link #holdTheme}). Any
     * other write, the painted theme or `null` included, replaces what was waiting.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @returns {String|null|undefined} `undefined` holds the write
     * @protected
     */
    beforeSetTheme(value, oldValue) {
        if (value && value !== oldValue && !this.canPaintTheme(value)) {
            this.holdTheme(value);
            return
        }

        this.#themeIntent = null;

        if (this.ownsTheme === null) {
            return value
        }
        if (this.isConfiguring) {
            this.ownsTheme &&= Boolean(value)
        } else {
            let release = this.ownsTheme && !value && !this.#applyingParentTheme;
            this.ownsTheme = Boolean(value) && !this.#applyingParentTheme;
            this.#applyingParentTheme = false;
            if (release) {
                value = this.parent?.theme ?? value
            }
        }
        if (value && value === oldValue) {
            this.syncThemeClass(value, oldValue)
        }
        return value
    }

    /**
     * @summary Whether this component's window can paint a theme now. Its container's theme is painted there, so an
     * item adopting it skips the registry; any other theme asks the window ({@link Neo.worker.App#canPaintTheme}).
     * @param {String} theme
     * @returns {Boolean}
     * @protected
     */
    canPaintTheme(theme) {
        let me       = this,
            parent   = me.parent,
            windowId = me.windowId;

        return parent?.theme === theme && parent.windowId === windowId || Neo.currentWorker.canPaintTheme(windowId, theme)
    }

    /**
     * @summary Holds this component's own theme when it moves into a window that cannot paint it: its latest choice, a
     * held write else that theme, becomes the pending intent and loads there ({@link #holdTheme}). Meanwhile the
     * component paints its inherited theme, and the theme stays its choice, so its container's switches pass it by.
     * @protected
     */
    holdOwnTheme() {
        let me                            = this,
            {heldTheme, ownsTheme, theme} = me;

        // A `null` write by the component releases its theme to its container's; this one only stops painting it
        me.ownsTheme &&= false;
        me.theme       = null;
        me.ownsTheme   = ownsTheme;

        me.holdTheme(heldTheme || theme)
    }

    /**
     * @summary Holds a `theme` write until this component's window can paint the theme. The write becomes this
     * component's one pending intent, replacing any other, and loads once the component has a window: a component
     * without one waits for it ({@link #afterSetWindowId}). Its load commits it as an ordinary write.
     * @param {String} theme
     * @protected
     */
    holdTheme(theme) {
        let me     = this,
            intent = me.#themeIntent = {auto: true, fromParent: me.#applyingParentTheme, theme};

        me.#applyingParentTheme = false;
        me.windowId && me.loadThemeIntent(intent)
    }

    /**
     * @summary Loads a theme into this component's window for a caller that commits it itself, e.g. inside a view
     * transition.
     *
     * The theme becomes this component's pending intent, and nothing commits on its own: the caller writes `theme`
     * once the promise resolves `true`. A later `theme` write supersedes the intent. A component without a window has
     * nothing to load into: it resolves whether it can paint the theme now ({@link #canPaintTheme}).
     * @param {String} theme
     * @returns {Promise<Boolean>} `true` once the theme is in and the intent is still current, `false` once a later
     * write superseded it. Rejects when the load fails, which drops the intent.
     */
    async loadTheme(theme) {
        let me = this;

        if (!me.windowId) {
            return me.canPaintTheme(theme)
        }

        return me.loadThemeIntent(me.#themeIntent = {auto: false, fromParent: false, theme})
    }

    /**
     * @summary Loads a pending theme into this component's window and settles its intent, if it is still current. A held
     * write commits once its theme is in: as the container's theme when the container sent it, so the item stays
     * inheriting. A failed load drops the intent: a held write reports the failure unless its window departed, and a
     * {@link #loadTheme} call rejects.
     * @param {Object} intent The pending intent, see {@link #themeIntent}
     * @returns {Promise<Boolean>} `true` once the theme is in and the intent is still current
     * @protected
     */
    async loadThemeIntent(intent) {
        let me = this, {windowId} = me;

        try {
            await Neo.currentWorker.loadThemeFiles(windowId, intent.theme)
        } catch (error) {
            if (me.isDestroyed || me.#themeIntent !== intent) {
                return false
            }

            me.#themeIntent = null;

            if (!intent.auto) {
                throw error
            }

            Neo.currentWorker?.isDeparture?.(error, windowId) || console.error(`${me.className}: theme '${intent.theme}' failed to load`, {error, id: me.id});
            return false
        }

        if (me.isDestroyed || me.#themeIntent !== intent) {
            return false
        }

        me.#themeIntent = null;

        if (intent.fromParent) {
            me.applyParentTheme(intent.theme)
        } else if (intent.auto) {
            me.theme = intent.theme
        }

        return true
    }

    /**
     * @summary Keeps a class on explicit and physically detached theme boundaries.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    syncThemeClass(value, oldValue) {
        if (value || oldValue !== undefined) {
            let me            = this,
                {cls, parent} = me,
                inheritsTheme = !me.ownsTheme && value === parent?.theme && me.parentId === parent?.id,
                needsUpdate   = false;

            if (oldValue && (oldValue !== value || inheritsTheme) && cls.includes(oldValue)) {
                NeoArray.remove(cls, oldValue);
                needsUpdate = true
            }

            // `parentComponent` can preserve logical focus / controller ancestry while `parentId`
            // roots a floating embodiment elsewhere. CSS inheritance crosses only the physical DOM
            // edge, so omit the local carrier exclusively when both parent roles are the same component.
            if (value && !inheritsTheme && !cls.includes(value)) {
                NeoArray.add(cls, value);
                needsUpdate = true
            }

            if (needsUpdate) {
                me.cls = cls
            }
        }
    }

    /**
     * Triggered after the text config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetText(value, oldValue) {
        this.changeVdomRootKey('text', value)
    }

    /**
     * @summary Reconciles shared-tooltip delegation and dedicated `ownInstance` tooltips across async module loads.
     * @param {Object|String|null} value
     * @param {Object|String|null} oldValue
     * @protected
     */
    afterSetTooltip(value, oldValue) {
        let me = this;

        me.#tooltipSetupToken = null;
        oldValue?.destroy?.();

        if (oldValue && (!value || value.ownInstance)) {
            me.removeCls('neo-uses-shared-tooltip')
        }

        if (value) {
            if (Neo.ns('Neo.tooltip.Base')) {
                me.createTooltip(value)
            } else {
                let token = me.#tooltipSetupToken = {};

                import('../tooltip/Base.mjs').then(() => {
                    if (!me.isDestroyed && me.#tooltipSetupToken === token && me._tooltip === value) {
                        me.createTooltip(value)
                    }
                })
            }
        }

        Neo.ns('Neo.tooltip.Base')?.syncActiveTarget(me)
    }

    /**
     * For styling purposes only.
     * To define button styles or component styles,
     * this will add a css class: neo-ntype-value
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetUi(value, oldValue) {
        let me  = this,
            cls = me.cls;

        if (oldValue) {
            NeoArray.remove(cls, `neo-${me.ntype}-${oldValue}`)
        }

        if (value && value !== '') {
            NeoArray.add(cls, `neo-${me.ntype}-${value}`)
        }

        me.cls = cls
    }

    /**
     * Triggered after the width config got changed
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetWidth(value, oldValue) {
        this.configuredWidth = Component.addUnits(value);
        this.changeVdomRootKey('width', value)
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let me         = this,
            controller = me.controller,
            intent     = me.#themeIntent;

        if (controller) {
            controller.windowId = value
        }

        /*
            A native drag source is registered with ONE window's main thread. Moving the component
            (a dock tear-out, a window transfer) must retire the registration in the realm that
            holds it and re-issue it in the new one — waiting for the new mount, exactly like the
            first registration did.
        */
        if (oldValue && me.nativeDragZone) {
            me.retireNativeDragZone();
            me.registerNativeDragZone()
        }

        // A held write that waited for a window, or loads for the one this component left, now serves this one: it
        // commits at once when this window paints its theme, before the adopting container's next update
        if (value && intent?.auto && !intent.fromParent && me.canPaintTheme(intent.theme)) {
            me.theme = intent.theme
        }
        // An own theme this window cannot paint stops painting, and its latest choice loads here, as a write of it would
        else if (value && !me.isConfiguring && me.ownsTheme !== false && me.theme && !me.canPaintTheme(me.theme)) {
            me.holdOwnTheme()
        }
        // Any other held write loads here as a fresh intent, which the window it left cannot settle. A container's
        // write waits for the load, since the adoption batch that delivers the window sends its own
        else if (value && intent?.auto) {
            me.loadThemeIntent(me.#themeIntent = {...intent})
        }
    }

    /**
     * Triggered after the wrapperCls config got changed
     * @param {String[]|null} value
     * @param {String[]|null} oldValue
     * @protected
     */
    afterSetWrapperCls(value, oldValue) {
        oldValue = oldValue || [];
        value    = value    || [];

        let me       = this,
            {vdom}   = me,
            vdomRoot = me.getVdomRoot(),
            cls      = vdom.cls || [];

        if (vdom === vdomRoot) {
            // we need to merge changes
            cls = NeoArray.union(cls, value);
            NeoArray.remove(cls, NeoArray.difference(oldValue, value));
            vdom.cls = cls
        } else {
            // we are not using a wrapper => cls & wrapperCls share the same node
            value = value ? value : [];

            oldValue && NeoArray.remove(cls, oldValue);
            NeoArray.add(cls, value);

            vdom.cls = cls
        }

        me.syncInlineThemeScope(vdom, value.includes(THEME_SCOPE_CLASS) ||
            (vdom === vdomRoot && me.cls.includes(THEME_SCOPE_CLASS)));
        me.update()
    }

    /**
     * Triggered after the wrapperStyle config got changed
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetWrapperStyle(value, oldValue) {
        if (!(!value && oldValue === undefined)) {
            this.updateStyle()
        }
    }

    /**
     * Aligns the top level node inside the main thread
     * @param {Object} spec={}
     * @returns {Promise<void>}
     */
    async alignTo(spec={}) {
        let
            me    = this,
            align = {
                ...me.align,
                ...spec,
                id                 : me.id,
                configuredFlex     : me.configuredFlex,
                configuredWidth    : me.configuredWidth,
                configuredHeight   : me.configuredHeight,
                configuredMinWidth : me.configuredMinWidth,
                configuredMinHeight: me.configuredMinHeight,
                configuredMaxWidth : me.configuredMaxWidth,
                configuredMaxHeight: me.configuredMaxHeight,
                windowId           : me.windowId
            };

        if (align.target) {
            await Neo.main.DomAccess.align(align)
        }
    }

    /**
     * Triggered when accessing the cls config
     * @param {String[]|null} value
     * @protected
     */
    beforeGetCls(value) {
        return value ? [...value] : []
    }

    /**
     * Triggered when accessing the style config
     * @param {Object} value
     * @protected
     */
    beforeGetStyle(value) {
        return {...value}
    }

    /**
     * Triggered when accessing the wrapperCls config
     * @param {String[]|null} value
     * @protected
     */
    beforeGetWrapperCls(value) {
        return value ? [...value] : []
    }

    /**
     * Triggered when accessing the wrapperStyle config.
     *
     * It merges the current `vdom.style` into the result to ensure that runtime style mutations
     * (hacks) or initial VDOM styles are preserved and not overwritten by the config value.
     *
     * **Warning:** This creates the persistent state loop described in the `style_` config.
     * Reading the output (`vdom.style`) as the default for the input (`wrapperStyle`) means
     * merged styles become permanent unless explicitly cleared with `null`.
     *
     * @param {Object} value
     * @protected
     */
    beforeGetWrapperStyle(value) {
        return {...this.vdom.style, ...value}
    }

    /**
     * Triggered before the align config gets changed.
     * @param {Object|String} value
     * @param {Object} oldValue
     * @returns {Object}
     * @protected
     */
    beforeSetAlign(value, oldValue) {
        let me = this;

        // Just a simple 't-b'
        if (typeof value === 'string') {
            value = {
                edgeAlign: value
            }
        }

        return value
    }

    /**
     * Triggered before the cls config gets changed.
     * @param {String[]} value
     * @param {String[]} oldValue
     * @returns {String[]}
     * @protected
     */
    beforeSetCls(value, oldValue) {
        return NeoArray.union(value || [], this.baseCls, this.getBaseClass());
    }

    /**
     * Triggered before the controller config gets changed.
     * Creates a controller.Component instance if needed.
     * @param {Neo.controller.Component|Object} value
     * @param {Neo.controller.Component|null} oldValue
     * @returns {Neo.controller.Component}
     * @protected
     */
    beforeSetController(value, oldValue) {
        oldValue?.destroy();

        if (value) {
            return ClassSystemUtil.beforeSetInstance(value, 'Neo.controller.Component', {
                component: this,
                windowId : this.windowId
            })
        }

        return value
    }

    /**
     * Triggered before the domListeners config gets changed.
     * @param {Object|Object[]} value
     * @param {Object[]} oldValue
     * @returns {Object[]}
     * @protected
     */
    beforeSetDomListeners(value, oldValue) {
        if (Neo.isObject(value)) {
            value = [value]
        }

        return value || []
    }

    /**
     * Triggered before the hideMode config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetHideMode(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'hideMode')
    }

    /**
     * Triggered before the keys config gets changed.
     * Creates a KeyNavigation instance if needed.
     * @param {Object} value
     * @param {Object} oldValue
     * @returns {Neo.util.KeyNavigation|null}
     * @protected
     */
    beforeSetKeys(value, oldValue) {
        oldValue?.destroy();

        if (value) {
            value = ClassSystemUtil.beforeSetInstance(value, KeyNavigation, {
                keyDownEventBubble: true,
                keys              : value
            })
        }

        return value
    }

    /**
     * Triggered before the plugins config gets changed.
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @returns {Neo.plugin.Base[]}
     * @protected
     */
    beforeSetPlugins(value, oldValue) {
        if (Array.isArray(value)) {
            value.forEach((item, index) => {
                value[index] = ClassSystemUtil.beforeSetInstance(item, null, {
                    owner: this
                })
            })
        }

        return value
    }

    /**
     * Triggered before the updateDepth config gets changed.
     * @param {Number} value
     * @param {Number} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetUpdateDepth(value, oldValue) {
        if (oldValue === undefined) {
            return value
        }

        return oldValue === -1 || value === -1 ? -1 : Math.max(value, oldValue)
    }

    /**
     * Changes the value of a vdom object attribute or removes it in case it has no value
     * @param {String} key
     * @param {Array|Number|Object|String|null} value
     */
    changeVdomRootKey(key, value) {
        let me   = this,
            root = me.getVdomRoot();

        if (value) {
            root[key] = value
        } else {
            delete root[key]
        }

        me.update()
    }

    /**
     * Override this method in case you need different mask markups.
     * The removal logic relies on the top level node having the cls 'neo-load-mask'
     * @param {Boolean|String} loadingMessage
     * @returns {Object} vdom
     */
    createLoadingMask(loadingMessage) {
        return {
            cls: ['neo-load-mask'],
            cn : [{
                cls: ['neo-load-mask-body'],
                cn : [{
                    cls: this.loadingSpinnerCls
                }, {
                    cls      : ['neo-loading-message'],
                    removeDom: !Neo.isString(loadingMessage),
                    text     : loadingMessage
                }]
            }]
        }
    }

    /**
     * Creates the tooltip instances
     * @param {Object|String} value
     * @protected
     */
    createTooltip(value) {
        if (typeof value === 'string') {
            value = {
                text: value
            }
        }

        let me = this;

        if (value.ownInstance) {
            me._tooltip = Neo.create('Neo.tooltip.Base', {
                ...value,
                appName    : me.appName,
                componentId: me.id,
                windowId   : me.windowId
            })
        } else {
            me._tooltip = value;

            // A target in a window reaches that window's shared tooltip now, before a pointer can reach the target, and
            // again on every mount, which may find it under another root. The unit harness runs without windows, so
            // the config stays readable on the owner — the same deliberate no-op `updateVdom()` takes in unit-test mode.
            !Neo.config.unitTestMode && me.windowId && Neo.tooltip.Base.delegateFromRootOf(me);

            me.addCls('neo-uses-shared-tooltip');
            me.update()
        }
    }

    /**
     * @summary Unregisters this component and tears down its owned controller, plugins, tooltip, and render flight.
     * @param {Boolean} updateParentVdom=false true to remove the component from the parent vdom => real dom
     * @param {Boolean} silent=false true to update the vdom silently (useful for destroying multiple child items in a row)
     */
    destroy(updateParentVdom=false, silent=false) {
        let me = this;

        me.#tooltipSetupToken = null;

        if (!me._tooltip?.isShared) {
            me._tooltip?.destroy?.()
        }

        me.revertFocusOnDeparture();

        // the main thread holds the registration, so nothing else would retire it with the component
        me.nativeDragZone && me.retireNativeDragZone();
        me.dropZone?.destroy();
        me.dropZone = null;

        me.controller = null; // triggers destroy()

        me.reference && me.getController()?.removeReference(me); // remove own reference from parent controllers

        me.plugins?.forEach(plugin => plugin.destroy());

        // Abstract#destroy takes the component out of its parent's vdom on request, then cancels its render flight
        super.destroy(updateParentVdom, silent);

        // We do want to prevent delayed calls after a component instance got destroyed.
        me.onFocusLeave = Neo.emptyFn;
        me.unmount      = Neo.emptyFn;

        // The instance no longer owns a vdom, so its class's template shows through: a late config write
        // must land on a dead copy, never on the template every later instance clones
        me._vdom = Neo.clone(me._vdom, true)
    }

    /**
     * Convenience shortcut for Neo.manager.Component.down
     * @param {Object|String} config
     * @param {Boolean} returnFirstMatch=true
     * @returns {Neo.component.Base|null} The matching instance or null
     */
    down(config, returnFirstMatch=true) {
        return ComponentManager.down(this, config, returnFirstMatch)
    }

    /**
     * Calls focus() on the top level DOM node of this component or on a given node via id.
     * Accepts either a target node id string or an options object.
     * @param {Object|String} [data={}]                Target DOM node id or focus options object
     * @param {Boolean}       [data.children=false]    True to focus the first focusable descendant when the target itself is not focusable
     * @param {String}        [data.id=this.id]        Target DOM node id
     * @param {String}        [data.modality]          Optional input modality ('pointer' | 'keyboard') carried across the worker-to-main seam
     * @param {Boolean}       [data.preventScroll]     True to prevent the browser from scrolling the focused element into view
     * @param {String}        [data.restoreFrom]       Id of a departing component this focus hands back from ({@link Neo.main.DomAccess#focus})
     * @param {String}        [data.unlessFocusWithin] Id of a container whose current focus wins
     */
    focus(data={}) {
        let {children=false, id=this.id, modality, preventScroll, restoreFrom, unlessFocusWithin} = Neo.isString(data) ? {id: data} : Neo.isObject(data) ? data : {};

        Neo.main.DomAccess.focus({children, id, modality, preventScroll, restoreFrom, unlessFocusWithin, windowId: this.windowId})
    }

    /**
     * @summary Takes focus into this floating component as it mounts with {@link #focusOnMount}: to its first
     * focusable item. The counterpart of {@link #revertFocusOnDeparture}.
     * @protected
     */
    focusOnArrival() {
        this.focus({children: true})
    }

    /**
     * @summary The plugins somebody wrote. One that came with another config, see {@link #installPlugin}, stays out,
     * since that config brings it along again.
     * @param {Neo.plugin.Base[]|null} value
     * @returns {Neo.plugin.Base[]|null}
     * @protected
     */
    getAuthoredPlugins(value) {
        return value?.filter(plugin => !this.#installedPlugins.has(plugin)) ?? null
    }

    /**
     * Override this method to add dynamic values into this.cls
     * @returns {String[]}
     */
    getBaseClass() {
        let result = [];

        if (this.floating) {
            result.push('neo-floating')
        }

        return result
    }

    /**
     * @summary Returns `this.controller` or the closest matching ancestor controller, traversing dynamically on each call.
     * @param {String} [ntype] Optional controller ntype to match along the ancestor chain
     * @returns {Neo.controller.Component|null}
     */
    getController(ntype) {
        return this.getConfigInstanceByNtype('controller', ntype)
    }

    /**
     * Convenience shortcut
     * @param {String[]|String} id=this.id
     * @param {String} windowId=this.windowId
     * @returns {Promise<Neo.util.Rectangle|Neo.util.Rectangle[]>}
     */
    async getDomRect(id=this.id, windowId=this.windowId) {
        let result = await this.trap(Neo.main.DomAccess.getBoundingClientRect({id, windowId}));

        if (Array.isArray(result)) {
            return result.map(rect => Rectangle.clone(rect))
        }

        return Rectangle.clone(result)
    }

    /**
     * @summary The component focus goes back to when this one gives it up: the one focus came from.
     * @returns {Neo.component.Base|null}
     */
    getFocusReturnTarget() {
        let id = this.focusEnterData?.relatedTarget?.id;

        return id ? Neo.getComponent(id) : null
    }

    /**
     * @summary Convenience shortcut for transform-immune layout-box metrics.
     *
     * Mirrors {@link #getDomRect}, but resolves the LAYOUT box via `Neo.main.DomAccess.getLayoutRect()`:
     * ancestor transforms (FLIP presentation windows, animated overlays) never distort the result,
     * so the returned sizes are safe to persist into layout state. Nodes without a generated box
     * (`display: none`, detached subtrees) resolve to the zero shape — matching
     * `getBoundingClientRect()` — never to phantom specified sizes. Coordinates are
     * offset-parent-relative — use {@link #getDomRect} when viewport space is required.
     * @param {String[]|String} id=this.id
     * @param {String} windowId=this.windowId
     * @returns {Promise<Neo.util.Rectangle|Neo.util.Rectangle[]>}
     */
    async getLayoutRect(id=this.id, windowId=this.windowId) {
        let result = await this.trap(Neo.main.DomAccess.getLayoutRect({id, windowId}));

        if (Array.isArray(result)) {
            return result.map(rect => Rectangle.clone(rect))
        }

        return Rectangle.clone(result)
    }

    /**
     * @summary Convenience shortcut for the layout boxes nodes would have with inline style properties released.
     *
     * The read for a size the caller writes itself: a node carrying an inline `height` answers
     * {@link #getDomRect} and {@link #getLayoutRect} with the written value, never with its content's.
     * @param {String[]|String} id=this.id
     * @param {String[]} properties=['height'] CSS property names, spelled as in a style attribute
     * @param {String} windowId=this.windowId
     * @returns {Promise<Neo.util.Rectangle|Neo.util.Rectangle[]>}
     */
    async getNaturalRect(id=this.id, properties=['height'], windowId=this.windowId) {
        let result = await this.trap(Neo.main.DomAccess.getNaturalRect({id, properties, windowId}));

        if (Array.isArray(result)) {
            return result.map(rect => Rectangle.clone(rect))
        }

        return Rectangle.clone(result)
    }

    /**
     * Get the parent components as an array
     * @returns {Neo.component.Base[]}
     */
    getParents() {
        return ComponentManager.getParents(this)
    }

    /**
     * @param {Object|String} opts
     * @returns {Neo.plugin.Base|null}
     */
    getPlugin(opts) {
        if (Neo.isString(opts)) {
            if (!opts.startsWith('plugin-')) {
                opts = 'plugin-' + opts
            }

            opts = {ntype: opts}
        }

        let me = this,
            hasMatch;

        for (const plugin of me.plugins || []) {
            hasMatch = true;

            for (const key in opts) {
                if (plugin[key] !== opts[key]) {
                    hasMatch = false;
                    break
                }
            }

            if (hasMatch) {
                return plugin
            }
        }

        return null
    }

    /**
     * convenience shortcut
     * @param {String} value
     * @returns {Neo.component.Base|null}
     */
    getReference(value) {
        return this.down({reference: value})
    }

    /**
     * @summary Returns the closest theme: this component's own, then the nearest ancestor's along
     * the component chain, then the theme the window's root last published onto the body, then the
     * theme the window paints first (`Neo.util.Theme#getStartTheme`).
     *
     * The inherited theme travels as a config (`container.Base#afterSetTheme` propagates it), and a
     * child inside a themed scope carries no theme class of its own by design, so an explicitly
     * owned `theme` config (`ownsTheme !== false`) is the first thing to read at every level;
     * inherited `ownsTheme: false` copies are skipped before checking `cls` so a nested
     * `neo-theme-*` container class beats an outer inherited `theme`, and then the walk continues
     * up to the owning ancestor. The walk follows components, not vdom nodes: a parent's vdom holds
     * its children as component references whose `cls` says nothing about the theme, so a vdom walk
     * sees a nested scope as empty and answers the app default instead.
     *
     * A chain that ends outside the window's root, as a toast's does, ends under the body. It
     * answers what the body paints: the theme the window's body last received from any of its apps'
     * viewports (`worker.App#bodyThemes`), or before any publication the theme the window paints first.
     * A viewport that owns the body never reads that back: its own `getTheme()` decides what it publishes,
     * and a root themed by its class alone never publishes.
     * @returns {String}
     */
    getTheme() {
        let me         = this,
            component  = me,
            {windowId} = me;

        while (component) {
            if (component.theme && component.ownsTheme !== false) {
                return component.theme
            }

            for (const item of component.cls || []) {
                if (isThemeClass(item)) {
                    return item
                }
            }

            component = component.parent
        }

        return (!me.ownsBodySurface && Neo.currentWorker.bodyThemes?.get(windowId)) ||
            getStartTheme(Neo.windowConfigs?.[windowId] || Neo.config)
    }

    /**
     * @summary Adds the plugins, and the selection model of a component which has one.
     * @returns {Neo.core.Base[]}
     * @protected
     */
    getThemedParts() {
        let {plugins, selectionModel} = this;

        return [...super.getThemedParts(), ...plugins || [], ...selectionModel ? [selectionModel] : []]
    }

    /**
     * Hide the component.
     * hideMode: 'removeDom'  uses vdom removeDom.
     * hideMode: 'visibility' uses css visibility.
     * If hideMode === 'removeDom' you can pass a timeout for custom css class hiding.
     * An override that does not call this method has to fire `hide` itself.
     * @param {Number} timeout
     */
    hide(timeout) {
        let me = this;

        if (me.hideMode !== 'visibility') {
            let removeFn = () => {
                if (me.parentId !== 'document.body') {
                    me.vdom.removeDom = true;
                    me.parent.updateDepth = 2;
                    // This child changed silently, so a sibling's update merging into the cycle must not make it sparse
                    me.parent.denseUpdate = true;
                    me.parent.update()
                } else if (!me.mountFlight) {
                    // A node still in its mount flight does not exist yet: the flight unmounts it when it lands
                    me.unmount()
                }
            }

            if (timeout) {
                me.timeout(timeout).then(removeFn)
            } else {
                removeFn()
            }
        } else {
            let style = me.style;
            style.visibility = 'hidden';
            me.style = style
        }

        me._hidden = true;

        me.fire('hide', {id: me.id})
    }

    /**
     *
     */
    init() {
        this.autoInitVnode && this.initVnode()
    }

    /**
     * @summary Adds the plugin that another config of this component asks for, such as `animate` of a list.
     *
     * The component remembers the instance, not its class, so {@link #getAuthoredPlugins} can tell it from a plugin of
     * the same class which somebody wrote into `plugins`. The caller decides whether the plugin is still wanted.
     * @param {Object} config
     * @returns {Neo.plugin.Base}
     * @protected
     */
    installPlugin(config) {
        let me     = this,
            plugin = ClassSystemUtil.beforeSetInstance(config, null, {owner: me});

        me.#installedPlugins.add(plugin);
        me.plugins = [...me.plugins || [], plugin];

        return plugin
    }

    /**
     * Check if this component or any of its parents is floating
     * @returns {Boolean}
     */
    isFloating() {
        let me = this;

        if (me.floating) {
            return true
        }

        if (!me.parent) {
            return false
        }

        return  me.parent.floating
    }

    /**
     * Converts a CSS length to px, asking the main thread for any unit other than px. A percentage, or anything that is
     * not a length, comes back unchanged.
     * @param {Number|String} value
     * @returns {Promise<Number|String>}
     */
    async measure(value) {
        if (value != null) {
            if (value.endsWith('px')) {
                value = parseFloat(value)
            } else if (lengthRE.test(value)) {
                let {id, windowId} = this;
                value = await this.trap(Neo.main.DomAccess.measure({id, value, windowId}))
            } else if (!isNaN(value)) {
                value = parseFloat(value)
            }
        }

        return value
    }

    /**
     * Override this method to change the order configs are applied to this instance.
     * @param {Object} config
     * @param {Boolean} [preventOriginalConfig] True prevents the instance from getting an originalConfig property
     * @returns {Object} config
     */
    mergeConfig(...args) {
        let config = super.mergeConfig(...args),
            vdom   = config.vdom || config._vdom || {};

        // It should be possible to modify root level vdom attributes on instance level.
        // Note that vdom is not a real config, but implemented via get() & set().
        this._vdom = Neo.clone({...vdom, ...this._vdom || {}}, true);

        this.ensureStableIds();

        delete config._vdom;
        delete config.vdom;

        return config
    }

    /**
     * Can get called after the component got vnodeInitialized. See the autoMount config as well.
     * We have decided to always force a new initVnode(true) call here.
     * Rationale:
     * 1. The overhead of tracking hasUnmountedVdomChanges on every vdom update is removed.
     * 2. The edge case of mounting a pre-calculated but untouched vnode tree is < 1%.
     * 3. The cost of re-generating the vnode tree is low enough to justify the robustness and simplicity.
     * 4. This ensures that the DOM is always mounted with the most up-to-date vdom state.
     */
    async mount() {
        return this.initVnode(true)
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();
        this.keys?.register(this)
    }

    /**
     * Captures scroll events from the main thread and syncs the logical vdom state.
     *
     * **Performance / Hot Path Note:**
     * Scroll events fire continuously. We explicitly check the most common scrolling targets
     * (the component's root, its wrapper, or its items root) in O(1) time before falling back
     * to `VDomUtil.getById`. A full `getById` recursive tree traversal is extremely expensive
     * (O(N) where N is all DOM nodes) and will lock up the App Worker during fast scrolling
     * on complex components like Grids.
     *
     * @param {Object} data
     */
    onScrollCapture(data) {
        super.onScrollCapture(data);

        let me = this;

        if (me._vdom) {
            let targetId = data.target.id,
                vdomNode;

            // Fast Path 1: Target is the root node itself
            if (me._vdom.id === targetId) {
                vdomNode = me._vdom;
            }
            // Fast Path 2: Target is the logical vdom root (e.g. GridBody scroll container)
            else if (me.id === targetId) {
                // me.getVdomRoot() returns the node assigned me.id by ensureStableIds
                let vdomRoot = me.getVdomRoot();
                if (vdomRoot && vdomRoot.id === targetId) {
                    vdomNode = vdomRoot;
                }
            }
            // Fast Path 3: Target is the designated items container
            else if (me.getVdomItemsRoot) {
                let itemsRoot = me.getVdomItemsRoot();
                if (itemsRoot && itemsRoot.id === targetId) {
                    vdomNode = itemsRoot;
                }
            }

            // Fallback: Expensive full tree traversal
            if (!vdomNode) {
                vdomNode = VDomUtil.getById(me._vdom, targetId);
            }

            if (vdomNode) {
                vdomNode.scrollTop  = data.scrollTop;
                vdomNode.scrollLeft = data.scrollLeft
            }
        }
    }

    /**
     * @param {Object} data
     */
    onFocusEnter(data) {
        // If we are hidden, or unmounted while we still contain focus, we have to revert
        // focus to where it came from if possible
        this.focusEnterData = data
    }

    /**
     * @param {Object} data
     */
    onFocusLeave(data) {
        this.focusEnterData = null
    }

    /**
     * Triggered by manager.Focus
     * @name onFocusEnter
     * @function
     * @param {Array} path dom element ids upwards
     */

    /**
     * Triggered by manager.Focus
     * @name onFocusLeave
     * @function
     * @param {Array} path dom element ids upwards
     */

    /**
     * Triggered by manager.Focus on the closest component the old and new focus paths share
     * @name onFocusMove
     * @function
     * @param {Object} opts
     * @param {Neo.component.Base} opts.component This component
     * @param {Array}  opts.path dom element infos upwards, of the element focus moved TO
     * @param {Array}  opts.oldPath dom element infos upwards, of the element focus moved FROM
     */

    /**
     * Swap classes on the vdomRoot inside a single vdom update.
     * You can pass single items or an array of items to remove or to add.
     * @param {String|String[]} removeItems
     * @param {String|String[]} addItems
     */
    removeAddCls(removeItems, addItems) {
        let {cls} = this;

        NeoArray.removeAdd(cls, removeItems, addItems);
        this.cls = cls
    }

    /**
     * @summary Removes one or more classes from the VDOM root.
     * @param {String|String[]} value
     */
    removeCls(value) {
        let cls = this.cls;

        NeoArray.remove(cls, value);
        this.cls = cls
    }



    /**
     * Either a string like 'color' or an array containing style attributes to remove
     * @param {String|Array} value camelCase only
     * @returns {Object} all styles of this.el
     */
    removeStyle(value) {
        if (!Array.isArray(value)) {
            value = [value]
        }

        let {style}  = this,
            doUpdate = false;

        Object.keys(style).forEach(key => {
            if (value.indexOf(key) > -1) {
                delete style[key];
                doUpdate = true
            }
        });

        if (doUpdate) {
            this.style = style
        }

        return style
    }

    /**
     * @summary Hands focus back to {@link #getFocusReturnTarget}, while this component holds it.
     */
    revertFocus() {
        this.containsFocus && this.getFocusReturnTarget()?.focus()
    }

    /**
     * @summary Hands focus back as this component departs (destroy, unmount), unless the user has moved it on.
     * @description The worker's `containsFocus` runs a round trip behind the DOM, and the departure's removal reaches
     * the main thread after this call. A dock refresh, for example, moves the tab the user just pressed out of the
     * shell it destroys, so that shell still reports focus. The focus therefore goes to {@link #getFocusReturnTarget}
     * through that component's own `focus()` with `restoreFrom`: the main thread settles the departure and applies
     * only a lost focus, in the same step, so a focus that arrives meanwhile is never taken back.
     */
    revertFocusOnDeparture() {
        let me = this;

        me.containsFocus && me.getFocusReturnTarget()?.focus({preventScroll: me.focusReturnPreventScroll, restoreFrom: me.id})
    }

    /**
     * Show the component.
     * hideMode: 'removeDom'  uses vdom removeDom.
     * hideMode: 'visibility' uses css visibility.
     * While {@link #domWithheld} is set, the `removeDom` marker stays: the owner holding the DOM back
     * decides presence, and this call only records the consumer's `hidden: false`.
     * A component rooted at `document.body` mounts in one flight at a time, which lands on the latest `hidden`.
     * An override that does not call this method has to fire `show` itself.
     */
    show() {
        let me = this;

        if (me.hideMode !== 'visibility') {
            if (!me.domWithheld) {
                delete me.vdom.removeDom
            }

            if (me.silentVdomUpdate) {
                me.needsVdomUpdate = true
            } else if (me.parentId !== 'document.body') {
                me.parent.updateDepth = -1;
                me.parent.update()
            } else if (!me.mounted && !me.mountFlight) {
                // One mount flight at a time: a second one would insert a second node with this id
                me.startMountFlight(me.initVnode(true))
            }
        } else {
            let style = me.style;
            // We need to set null, since the style might be inside wrapperStyle,
            // which would get re-applied in case we just delete the property.
            style.visibility = null;
            me.style = style
        }

        me._hidden = false;

        me.fire('show', {id: me.id})
    }

    /**
     * Holds a mount attempt as this component's {@link #mountFlight} until it settles, then lands it on the
     * latest `hidden`: a hide() while it flies is read here. The latch clears first, so a show() or hide()
     * arriving at the landing takes the ordinary path.
     * @param {Promise} attempt `initVnode(true)`, or a subclass's own mount, like an animated show
     * @protected
     */
    startMountFlight(attempt) {
        let me = this;

        me.mountFlight = attempt
            .finally(() => {me.mountFlight = null})
            .then(() => !me.isDestroyed && me.mounted && me._hidden && me.unmount())
    }

    /**
     * @summary Projects a theme role scope on a node carrying inline role overrides or a nested density class.
     * @param {Object} node VDOM node receiving the style or class list.
     * @param {Boolean} [explicitScope=false] The caller named the scope in its classes.
     * @protected
     */
    syncInlineThemeScope(node, explicitScope = false) {
        if (explicitScope) {
            this.#inlineThemeScopes?.delete(node);
            return
        }

        let needsScope = needsThemeScope(node),
            managed    = this.#inlineThemeScopes?.has(node);

        if (needsScope || managed) {
            let cls = typeof node.cls === 'string' ? node.cls.trim().split(/\s+/) : node.cls ?? [];

            if (needsScope && !cls.includes(THEME_SCOPE_CLASS)) {
                (this.#inlineThemeScopes ??= new WeakSet()).add(node);
                node.cls = [...cls, THEME_SCOPE_CLASS]
            } else if (!needsScope) {
                this.#inlineThemeScopes.delete(node);
                node.cls = cls.filter(name => name !== THEME_SCOPE_CLASS)
            }
        }
    }

    /**
     * Toggle a cls inside the vdomRoot of the component
     * @param {String} value
     * @param {Boolean} [add] Use this param to enforce an add() or remove() operation.
     */
    toggleCls(value, add) {
        let cls = this.cls;

        NeoArray.toggle(cls, value, add);
        this.cls = cls
    }

    /**
     * Removes the component DOM
     * @returns {Promise<any>} Settles once the main thread removed the node
     */
    unmount() {
        let me = this;

        me.vdom.removeDom = true;

        me._hidden = true; // silent update
        me.mounted = false;

        return Neo.applyDeltas(me.windowId, {action: 'removeNode', id: me.vdom.id})
    }

    /**
     * Convenience shortcut for Neo.manager.Component.up
     * @param {Object|String} config
     * @returns {Neo.component.Base|null} The matching instance or null
     */
    up(config) {
        return ComponentManager.up(this.id, config)
    }

    /**
     * Serializes the component into a JSON-compatible object.
     * Extends the core.Base serialization with component-specific properties.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            align       : me.align,
            cls         : me.cls,
            controller  : me.controller?.toJSON(),
            disabled    : me.disabled,
            height      : me.height,
            hidden      : me.hidden,
            keys        : me.keys?.toJSON(),
            reference   : me.reference,
            role        : me.role,
            style       : me.style,
            theme       : me.theme,
            ui          : me.ui,
            vdom        : me.vdom,
            vnode       : me.vnode,
            width       : me.width,
            wrapperCls  : me.wrapperCls,
            wrapperStyle: me.wrapperStyle
        }
    }

    /**
     * @summary Applies styles and local theme scopes to the matching VDOM nodes.
     */
    updateStyle() {
        let me       = this,
            {vdom}   = me,
            vdomRoot = me.getVdomRoot();

        if (vdom !== vdomRoot) {
            vdom    .style = me.wrapperStyle;
            vdomRoot.style = me.style;
            me.syncInlineThemeScope(vdomRoot)
        } else {
            vdom.style = {...me.wrapperStyle, ...me.style}
        }

        me.syncInlineThemeScope(vdom);
        me.update()
    }

    /**
     * In case you are sure a DOMRect exists, use getDomRect()
     * Otherwise you can wait for it using this method.
     * @example
     *     await this.initVnode(true);
     *     await this.waitForDomRect();
     * @param {Object}          opts
     * @param {Number}          opts.attempts=10 Reruns in case the rect height or width equals 0
     * @param {Number}          opts.delay=50    Time in ms before checking again
     * @param {String[]|String} opts.id=this.id
     * @param {String}          opts.windowId=this.windowId
     * @returns {Promise<Neo.util.Rectangle|Neo.util.Rectangle[]>}
     */
    async waitForDomRect({attempts=10, delay=50, id=this.id, windowId=this.windowId} = {}) {
        let me     = this,
            result = await me.getDomRect(id),
            reRun  = false;

        if (Array.isArray(result)) {
            result.forEach(rect => {
                if (rect.height < 1 || rect.width < 1) {
                    reRun = true
                }
            })
        } else if (result.height < 1 || result.width < 1) {
            reRun = true
        }

        if (reRun && attempts > 0) {
            await me.timeout(delay);
            return await me.waitForDomRect({attempts: attempts-1, delay, id, windowId})
        }

        return result
    }
}

/**
 * Fires when a drag ends on the component. It takes `droppable: true`, and a drag zone whose `dropZoneIdentifier` names
 * the component. While such a drag moves in and out, `drop:enter` and `drop:leave` fire with the same data.
 * @event drop
 * @param {Object} data             The `data` of the drag zone, a subclass can add to it
 * @param {Object} data.dragElement The vdom of the dragged element
 * @param {String} data.dragZoneId
 */

/**
 * Fires when the `hidden` config changes, and once at creation. The methods `hide()` and `show()` do not fire it.
 * @event hiddenChange
 * @param {Object}            data
 * @param {String}            data.id       The id of the component
 * @param {Boolean|undefined} data.oldValue Undefined at creation
 * @param {Boolean}           data.value
 */

/**
 * Fires when the component gets hidden, through the `hidden` config or `hide()`, and at creation if it starts hidden.
 * @event hide
 * @param {Object} data
 * @param {String} data.id The id of the component
 */

/**
 * Fires each time the component got mounted, so its DOM node is in the page.
 * @event mounted
 * @param {String} id The id of the component
 */

/**
 * Fires when the component gets shown, through the `hidden` config or `show()`, and at creation unless it starts hidden.
 * @event show
 * @param {Object} data
 * @param {String} data.id The id of the component
 */

export default Neo.setupClass(Component);
