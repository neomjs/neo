import Action         from '../manager/Action.mjs';
import Component      from '../component/Base.mjs';
import NeoArray       from '../util/Array.mjs';
import StringUtil     from '../util/String.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

// How long after a held press ends the click its release dispatches still belongs to it: iOS can dispatch it late
const releaseClickMs = 400;

/**
 * @summary A button with text, an icon and a badge, which runs a handler, opens a menu or a URL, or changes the route.
 *
 * This class extends `Neo.component.Base` and offers comprehensive configurations for
 * text, icons, badges, sizes, and event handling. It supports advanced features like
 * internal routing, external URL redirection, and optional ripple effects on click.
 * This class serves as the foundation for other specialized button types like
 * SplitButton, TabHeaderButton, and GridHeaderButton.
 *
 * @class Neo.button.Base
 * @extends Neo.component.Base
 * @see Neo.examples.button.base.MainContainer
 */
class Button extends Component {
    /**
     * Valid WAI-ARIA `aria-current` token values (plus `null` to omit the attribute).
     * @member {Array} ariaCurrentValues=['date','location','page','step','time','true',null]
     * @protected
     * @static
     */
    static ariaCurrentValues = ['date', 'location', 'page', 'step', 'time', 'true', null]
    /**
     * Valid values for badgePosition
     * @member {String[]} badgePositions=['bottom-end','bottom-start','top-end','top-start']
     * @protected
     * @static
     */
    static badgePositions = ['bottom-end', 'bottom-start', 'top-end', 'top-start']
    /**
     * Valid values for iconPosition
     * @member {String[]} iconPositions=['bottom','end','start','top']
     * @protected
     * @static
     */
    static iconPositions = ['bottom', 'end', 'start', 'top']
    /**
     * Valid values for size
     * @member {Array} sizes=[null,'small','medium','large']
     * @protected
     * @static
     */
    static sizes = [null, 'small', 'medium', 'large']
    /**
     * Valid values for tone
     * @member {Array} tones=[null,'danger','warning','success','info']
     * @protected
     * @static
     */
    static tones = [null, 'danger', 'warning', 'success', 'info']

    static config = {
        /**
         * @member {String} className='Neo.button.Base'
         * @protected
         */
        className: 'Neo.button.Base',
        /**
         * @member {String} ntype='button'
         * @protected
         */
        ntype: 'button',
        /**
         * WAI-ARIA `aria-current` token for the button or route link (`'page'`, `'step'`, `'location'`,
         * `'date'`, `'time'`, `'true'`), `Boolean` shorthand (`true -> 'true'`, `false -> null`), or `null` to omit.
         * @member {Boolean|String|null} ariaCurrent_=null
         * @reactive
         */
        ariaCurrent_: null,
        /**
         * Accessible name projected onto the button's VDOM root (`aria-label`), or `null` to omit.
         * @member {String|null} ariaLabel_=null
         * @reactive
         */
        ariaLabel_: null,
        /**
         * The corner of the button where the badge stands
         * @member {'bottom-end'|'bottom-start'|'top-end'|'top-start'} badgePosition_='top-end'
         * @reactive
         */
        badgePosition_: 'top-end',
        /**
         * The text of the badge. Without one, the button has no badge.
         * @member {String|null} badgeText_=null
         * @reactive
         */
        badgeText_: null,
        /**
         * @member {String[]} baseCls=['neo-button']
         */
        baseCls: ['neo-button'],
        /**
         * `true` calls `Neo.Main.editRoute()` on click instead of rendering an anchor tag
         * @member {Boolean} editRoute=false
         */
        editRoute: false,
        /**
         * Shortcut for domListeners={click:handler}.
         * A string-based value assumes that the handlerFn lives inside a controller.Component.
         *
         * This config uses a custom `isEqual` function to ensure proper reactivity.
         * When the handler is a function, it's often a closure that changes on each render
         * (e.g., in recycled components like grid cells). The default deep comparison
         * (`Neo.isEqual`) would incorrectly treat structurally identical functions as unchanged,
         * preventing updates. The custom `isEqual` forces an update for new function instances,
         * while performing a standard equality check for string-based handlers.
         * A saved action or ordered list runs through {@link Neo.manager.Action} with this button as its host.
         * The action is resolved on each activation, including when a pooled button shows a different record.
         * @member {Function|String|Object|Object[]|null} handler_
         * @reactive
         */
        handler_: {
            [isDescriptor]: true,
            value         : null,

            isEqual: (a, b) => {
                if (Neo.isFunction(a) && Neo.isFunction(b)) {
                    return false
                }
                return a === b
            }
        },
        /**
         * The scope (this pointer) inside the handler function.
         * Points to the button instance by default.
         * You can use 'this' as a string for convenience reasons
         * @member {Object|String|null} handlerScope=null
         */
        handlerScope: null,
        /**
         * The CSS class to use for an icon, e.g. 'fa fa-home'
         * @member {String|null} [iconCls_=null]
         * @reactive
         */
        iconCls_: null,
        /**
         * The color to use for an icon, e.g. '#ff0000' [optional]
         * @member {String|null} iconColor_=null
         * @reactive
         */
        iconColor_: null,
        /**
         * The position of the icon in case iconCls has a value.
         * Valid values are: 'bottom', 'end', 'start', 'top'
         * @member {'bottom'|'end'|'start'|'top'} iconPosition_='start'
         * @reactive
         */
        iconPosition_: 'start',
        /**
         * When true on a subclass with its own `ntype`, mirrors `ui` onto `neo-button-<ui>` while `tone` is active so
         * toned appearances reuse the generic button skin without altering untoned fallback styling. Self-painted
         * subclasses leave this false.
         * @member {Boolean} mapToneUiCls=false
         * @protected
         */
        mapToneUiCls: false,
        /**
         * An array representing the configuration of the menu items.
         *
         * Or a configuration object which adds custom configuration to the menu to be
         * created and includes an `items` property to define the menu items.
         * @member {Object|Object[]|null} menu_=null
         * @reactive
         */
        menu_: null,
        /**
         * The pressed state of the Button. `null` marks a plain button (no toggle semantics),
         * a Boolean value renders the `aria-pressed` attribute for assistive technology.
         * @member {Boolean|null} pressed_=null
         * @reactive
         */
        pressed_: null,
        /**
         * Holding the button repeats its handler, like a held arrow key. `true` uses the defaults. An object sets
         * `delay`, the hold in ms before the first repeat (the Gesture addon's `pressHoldMs` when omitted), and
         * `interval`, the ms between repeats (100 when omitted). `null` keeps one activation per tap or click.
         * @member {Boolean|Object|null} repeat_=null
         * @reactive
         */
        repeat_: null,
        /**
         * Change the browser hash value on click.
         * Use route for internal navigation and url for external links. Do not use both on the same instance.
         * Transforms the button tag into an a tag [optional]
         * @member {String|null} route_=null
         * @reactive
         */
        route_: null,
        /**
         * The button's size: `'small'`, `'medium'` or `'large'`, in every theme and over the size of its context.
         * `null` takes the context's size: compact in a toolbar, and the theme's default elsewhere.
         * The size is independent of `ui`, which carries a state such as `'primary'`.
         * @member {'small'|'medium'|'large'|null} size_=null
         * @reactive
         */
        size_: null,
        /**
         * The text displayed on the button [optional]
         * You can either pass a string, or a vdom cn array.
         * @example
         *  text: [{tag: 'span', style: {color: '#bbbbbb'}, text: '●'}, {vtype: 'text', text: ' Cases'}]
         * @member {Object[]|String|null} text=null
         * @reactive
         */
        text: null,
        /**
         * Semantic status tone painted over whichever `ui` appearance is active: `'danger'`, `'warning'`,
         * `'success'`, `'info'`, or `null` for the untoned `ui` surface.
         * @member {'danger'|'warning'|'success'|'info'|null} tone_=null
         * @reactive
         */
        tone_: null,
        /**
         * The button's surface role: `null` is the neutral bordered control for toolbars, headers and layouts;
         * `'primary'` is the filled call to action for free-floating placements such as the Portal hero (while the
         * classic themes declare it equal to their neutral default); `'secondary'`, `'ghost'` and `'tertiary'`
         * select their respective variants.
         * @member {String|null} ui=null
         * @reactive
         */
        ui: null,
        /**
         * Transforms the button tag into an a tag [optional]
         * @member {String|null} url_=null
         * @reactive
         */
        url_: null,
        /**
         * If url is set, applies the target attribute on the top level vdom node [optional]
         * @member {String} urlTarget_='_blank'
         * @reactive
         */
        urlTarget_: '_blank',
        /**
         * True adds an expanding circle on click
         * @member {Boolean} useRippleEffect_=true
         * @reactive
         */
        useRippleEffect_: true,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'button', type: 'button', cn: [
            {tag: 'span', cls: ['neo-button-glyph']},
            {tag: 'span', cls: ['neo-button-text']},
            {cls: ['neo-button-badge']},
            {cls: ['neo-button-ripple-wrapper'], cn: [
                {cls: ['neo-button-ripple']}
            ]}
        ]}
    }

    /**
     * @member {Object} rippleWrapper
     */
    get badgeNode() {
        return this.getVdomRoot().cn[2]
    }
    /**
     * @member {Object} rippleWrapper
     */
    get iconNode() {
        return this.getVdomRoot().cn[0]
    }
    /**
     * Tracks the mirrored `neo-button-<ui>` class currently stamped by {@link #syncToneUiCls}, or `null` when none
     * is active, so clearing `tone` removes only what the mapping added.
     * @member {String|null} mappedToneUiCls=null
     * @protected
     */
    mappedToneUiCls = null
    /**
     * Settles once the `menu` config's list exists: its module loads on demand, so a click can arrive first.
     * Every `menu` change replaces it, and only the latest one builds a list; a cleared menu sets it to `null`.
     * @member {Promise|null} menuListReady=null
     * @protected
     */
    menuListReady = null
    /**
     * Aborts the repeat of the press being held, `null` while none runs.
     * @member {AbortController|null} #repeatController=null
     * @private
     */
    #repeatController = null
    /**
     * The press listeners the `repeat` config registered, kept to remove exactly them.
     * @member {Object|null} #repeatListeners=null
     * @private
     */
    #repeatListeners = null
    /**
     * Aborts the ripple cleanup wait of the latest click. Null while no ripple runs.
     * @member {AbortController|null} #rippleController=null
     * @private
     */
    #rippleController = null
    /**
     * Time in ms for the ripple effect when clicking on the button.
     * Only active if useRippleEffect is set to true.
     * @member {Number} rippleEffectDuration=400
     */
    rippleEffectDuration = 400
    /**
     * @member {Object} rippleWrapper
     */
    get rippleWrapper() {
        return this.getVdomRoot().cn[3]
    }
    /**
     * Until this `performance.now()` time, a click ends a held press instead of running the handler.
     * @member {Number} #swallowClickUntil=0
     * @private
     */
    #swallowClickUntil = 0
    /**
     * @member {Object} textNode
     */
    get textNode() {
        return this.getVdomRoot().cn[1]
    }

    /**
     * @param {Object} config The configuration object for the button instance.
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({
            click: me.onClick,
            scope: me
        })
    }



    /**
     * @summary Projects `aria-current` onto the button's VDOM root, omitting the attribute when `null`.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAriaCurrent(value, oldValue) {
        if (oldValue !== undefined || value) {
            this.changeVdomRootKey('aria-current', value)
        }
    }

    /**
     * @summary Projects `aria-label` onto the button's VDOM root, omitting the attribute when `null` or empty.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAriaLabel(value, oldValue) {
        if (oldValue !== undefined || value) {
            this.changeVdomRootKey('aria-label', value || null)
        }
    }

    /**
     * Triggered after the badgePosition config got changed
     * @param {String} value    The new value of the badgePosition config.
     * @param {String} oldValue The old value of the badgePosition config.
     * @protected
     */
    afterSetBadgePosition(value, oldValue) {
        let me          = this,
            {badgeNode} = me,
            cls         = badgeNode.cls || [];

        NeoArray.remove(cls, 'neo-' + oldValue);
        NeoArray.add(cls, 'neo-' + value);

        badgeNode.cls = cls;

        me.update()
    }

    /**
     * Triggered after the badgeText config got changed
     * @param {String|null} value    The new value of the badgeText config.
     * @param {String|null} oldValue The old value of the badgeText config.
     * @protected
     */
    afterSetBadgeText(value, oldValue) {
        let {badgeNode} = this;

        badgeNode.removeDom = !Boolean(value);
        badgeNode.text      = value;

        this.update()
    }

    /**
     * Mirrors the disabled state, which every component has, onto an effective native button root.
     * The parent hook keeps toggling the `neo-disabled` class, which remains the sole styling
     * authority: projecting the attribute activates the UA `button:disabled` cascade, so
     * `button/Base.css` pins the one axis the class does not declare (`color`), and the
     * render-equivalence component spec witnesses that the attribute contributes no paint.
     * The DOM-event manager remains defense in depth. URL and non-editing route configs turn the
     * root into an anchor, where the native `disabled` attribute has no semantics and must not
     * be projected. Disabling also ends a running repeat.
     * @param {Boolean} value    The new value of the disabled config.
     * @param {Boolean} oldValue The old value of the disabled config.
     * @protected
     */
    afterSetDisabled(value, oldValue) {
        let me = this;

        super.afterSetDisabled(value, oldValue);
        value && me.stopRepeat();
        me.syncNativeDisabledState();
        me.update()
    }

    /**
     * Triggered after the iconCls config got changed
     * @param {String} value    The new value of the iconCls config.
     * @param {String} oldValue The old value of the iconCls config.
     * @protected
     */
    afterSetIconCls(value, oldValue) {
        let {iconNode} = this;

        NeoArray.remove(iconNode.cls, oldValue);
        NeoArray.add(   iconNode.cls, value);

        iconNode.removeDom = !value || value === '';
        this.update()
    }

    /**
     * Triggered after the iconColor config got changed
     * @param {String|null} value    The new value of the iconColor config.
     * @param {String|null} oldValue The old value of the iconColor config.
     * @protected
     */
    afterSetIconColor(value, oldValue) {
        let {iconNode} = this;

        if (!iconNode.style) {
            iconNode.style = {};
        }

        if (value === '') {
            value = null
        }

        iconNode.style.color = value;
        this.update()
    }

    /**
     * Triggered after the iconPosition config got changed
     * @param {String} value    The new value of the iconPosition config.
     * @param {String} oldValue The old value of the iconPosition config.
     * @protected
     */
    afterSetIconPosition(value, oldValue) {
        this.removeAddCls('icon-' + oldValue, 'icon-' + value)
    }

    /**
     * Triggered after the menu config got changed. A button holds one menu list, built from its latest menu; a cleared
     * menu is the latest too, so it takes the list with it and no build still in flight lands.
     * @param {Object|Object[]|null} value    The new value of the menu config.
     * @param {Object|Object[]|null} oldValue The old value of the menu config.
     * @protected
     */
    afterSetMenu(value, oldValue) {
        let me = this;

        if (!value) {
            if (oldValue) {
                me.menuListReady = null;
                me.menuList?.destroy(true, false);
                me.menuList = null
            }
        } else {
            let ready = me.menuListReady = me.loadMenuModule().then(module => {
                // Two imports of one module can settle in either order: a menu that changed meanwhile builds instead
                if (ready !== me.menuListReady || me.isDestroyed) {
                    return
                }

                let isArray                    = Array.isArray(value),
                    items                      = isArray ? value : value.items,
                    menuConfig                 = isArray ? {} : value,
                    stateProvider              = me.getStateProvider(),
                    {appName, theme, windowId} = me,

                    config = Neo.merge({
                        module         : module.default,
                        align          : {edgeAlign: 't0-b0', target: me.id},
                        appName,
                        displayField   : 'text',
                        floating       : true,
                        hidden         : true,
                        parentComponent: me,
                        theme,
                        windowId
                    }, menuConfig);

                if (items) {
                    config.items = items
                }

                if (stateProvider) {
                    config.stateProvider = {parent: stateProvider}
                }

                let list    = Neo.create(config),
                    retired = me.menuList;

                if (retired) {
                    retired.destroy(true, false)
                }

                me.menuList = list
            })
        }
    }

    /**
     * Triggered after the pressed config got changed
     * @param {Boolean|null} value    The new value of the pressed config.
     * @param {Boolean|null} oldValue The old value of the pressed config.
     * @protected
     */
    afterSetPressed(value, oldValue) {
        this.syncAriaPressedState();
        this.updatePressedCls(value === true)
    }

    /**
     * @summary Registers the press lifecycle that drives the repeat, replacing the one an older value registered.
     * @param {Object|null} value    The new value of the repeat config.
     * @param {Object|null} oldValue The old value of the repeat config.
     * @protected
     */
    afterSetRepeat(value, oldValue) {
        let me = this;

        if (oldValue) {
            me.stopRepeat();
            me.removeDomListeners(me.#repeatListeners)
        }

        if (value) {
            me.#repeatListeners = {
                'press:cancel': me.onRepeatPressEnd,
                'press:end'   : me.onRepeatPressEnd,
                'press:start' : {fn: me.onRepeatPressStart, holdMs: value.delay},
                scope         : me,
                tap           : me.onRepeatTap
            };

            me.addDomListeners(me.#repeatListeners)
        }

        me.toggleCls('neo-repeat', Boolean(value))
    }

    /**
     * @summary Reconciles `aria-pressed` when the explicit ARIA role changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetRole(value, oldValue) {
        this.syncAriaPressedState();
        super.afterSetRole(value, oldValue)
    }

    /**
     * Triggered after the route config got changed
     * @param {String|null} value    The new value of the route config.
     * @param {String|null} oldValue The old value of the route config.
     * @protected
     */
    afterSetRoute(value, oldValue) {
        !this.editRoute && this.updateTag()
    }

    /**
     * Triggered after the size config got changed
     * @param {String|null} value    The new value of the size config.
     * @param {String|null} oldValue The old value of the size config.
     * @protected
     */
    afterSetSize(value, oldValue) {
        // Outside `ui`'s `neo-button-<ui>` namespace, so neither config can remove the other's class
        this.removeAddCls(oldValue ? `neo-size-${oldValue}` : [], value ? `neo-size-${value}` : [])
    }

    /**
     * Triggered after the text config got changed
     * @param {Object[]|String|null} value    The new value of the text config.
     * @param {Object[]|String|null} oldValue The old value of the text config.
     * @protected
     */
    afterSetText(value, oldValue) {
        let me         = this,
            isEmpty    = !value || value === '',
            vdomRoot   = me.getVdomRoot(),
            {textNode} = me;

        NeoArray.toggle(me._cls,      'no-text', isEmpty);
        NeoArray.toggle(vdomRoot.cls, 'no-text', isEmpty);
        textNode.removeDom = isEmpty;

        if (!isEmpty) {
            if (Neo.isArray(value)) {
                textNode.cn = value;
                delete textNode.text
            } else {
                textNode.text = value;
                delete textNode.cn
            }
        }

        me.update()
    }

    /**
     * Triggered after the theme config got changed
     * @param {String|null} value    The new value of the theme config.
     * @param {String|null} oldValue The old value of the theme config.
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);

        let {menuList} = this;

        if (menuList) {
            menuList.theme = value
        }
    }

    /**
     * @summary Updates the button's orthogonal semantic tone class (`neo-tone-<tone>`) and reconciles opted-in subclass UI skinning.
     * @param {String|null} value    The new value of the tone config.
     * @param {String|null} oldValue The old value of the tone config.
     * @protected
     */
    afterSetTone(value, oldValue) {
        let me = this;

        me.removeAddCls(oldValue ? `neo-tone-${oldValue}` : [], value ? `neo-tone-${value}` : []);
        me.syncToneUiCls()
    }

    /**
     * @summary Updates the component UI class and reconciles opted-in subclass button skinning when `tone` is active.
     * @param {String|null} value    The new value of the ui config.
     * @param {String|null} oldValue The old value of the ui config.
     * @protected
     */
    afterSetUi(value, oldValue) {
        super.afterSetUi(value, oldValue);
        this.syncToneUiCls()
    }

    /**
     * Triggered after the url config got changed
     * @param {String|null} value    The new value of the url config.
     * @param {String|null} oldValue The old value of the url config.
     * @protected
     */
    afterSetUrl(value, oldValue) {
        this.updateTag()
    }

    /**
     * Triggered after the urlTarget config got changed
     * @param {String} value    The new value of the urlTarget config.
     * @param {String} oldValue The old value of the urlTarget config.
     * @protected
     */
    afterSetUrlTarget(value, oldValue) {
        this.updateTag()
    }

    /**
     * Triggered after the useRippleEffect config got changed
     * @param {Boolean} value    The new value of the useRippleEffect config.
     * @param {Boolean} oldValue The old value of the useRippleEffect config.
     * @protected
     */
    afterSetUseRippleEffect(value, oldValue) {
        // setting the config to false ends running ripple animations
        this.rippleWrapper.removeDom = true;
        this.update()
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number|null} value    The new value of the windowId config.
     * @param {Number|null} oldValue The old value of the windowId config.
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let me         = this,
            {menuList} = me;

        if (menuList) {
            menuList.windowId = value
        }

        !me.editRoute && me.route && me.updateTag()
    }

    /**
     * Converts the iconCls array into a string on beforeGet
     * @returns {String}
     * @protected
     */
    beforeGetIconCls() {
        let iconCls = this._iconCls;

        if (Array.isArray(iconCls)) {
            return iconCls.join(' ')
        }

        return iconCls
    }

    /**
     * @summary Normalizes boolean shorthand (`false -> null`, `true -> 'true'`) and validates `ariaCurrentValues`.
     * @param {Boolean|String|null} value
     * @param {String|null} oldValue
     * @returns {String|null}
     * @protected
     */
    beforeSetAriaCurrent(value, oldValue) {
        if (value === false) {
            return null
        }

        if (value === true) {
            value = 'true'
        }

        return this.beforeSetEnumValue(value, oldValue, 'ariaCurrent', 'ariaCurrentValues')
    }

    /**
     * Triggered before the badgePosition config gets changed
     * @param {String} value    The new value of the badgePosition config.
     * @param {String} oldValue The old value of the badgePosition config.
     * @returns {String}
     * @protected
     */
    beforeSetBadgePosition(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'badgePosition')
    }

    /**
     * Triggered before the iconCls config gets changed. Converts the string into an array if needed.
     * @param {Array|String|null} value    The new value of the iconCls config.
     * @param {Array|String|null} oldValue The old value of the iconCls config.
     * @returns {Array}
     * @protected
     */
    beforeSetIconCls(value, oldValue) {
        if (value && !Array.isArray(value)) {
            value = value.split(' ').filter(Boolean)
        }

        return value
    }

    /**
     * Triggered before the iconPosition config gets changed
     * @param {String} value    The new value of the iconPosition config.
     * @param {String} oldValue The old value of the iconPosition config.
     * @protected
     */
    beforeSetIconPosition(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'iconPosition')
    }

    /**
     * Triggered before the repeat config gets changed. Resolves `true` and a missing `interval` to their defaults.
     * @param {Boolean|Object|null} value    The new value of the repeat config.
     * @param {Object|null}         oldValue The old value of the repeat config.
     * @returns {Object|null}
     * @protected
     */
    beforeSetRepeat(value, oldValue) {
        return value ? {interval: 100, ...(value === true ? {} : value)} : null
    }

    /**
     * Triggered before the size config gets changed
     * @param {String|null} value    The new value of the size config.
     * @param {String|null} oldValue The old value of the size config.
     * @returns {String|null}
     * @protected
     */
    beforeSetSize(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'size')
    }

    /**
     * @summary Validates the `tone` config against `static tones`.
     * @param {String|null} value    The new value of the tone config.
     * @param {String|null} oldValue The old value of the tone config.
     * @returns {String|null}
     * @protected
     */
    beforeSetTone(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'tone')
    }

    /**
     * @summary Runs a UI action as a person or invokes the existing callback with the event.
     * @param {Object} data The event passed to a function or named handler
     * @returns {Object|Promise<Object>|undefined} The action result, or undefined for a callback.
     * @protected
     */
    callHandler(data) {
        let me     = this,
            action = me.handler;

        if (action && typeof action === 'object') {
            return Action.run({action, host: me, writer: 'person'})
        }

        me.bindCallback(me.handler, 'handler', me.handlerScope || me);
        me.handler?.(data)
    }

    /**
     * @summary True only while a ripple can still land on a visible mounted button.
     * @returns {Boolean}
     * @protected
     */
    canShowRipple() {
        let me = this;

        return !me.isDestroyed && !me.isDestroying && me.isVisible && !me.vdom?.removeDom &&
            !me.getParents().some(parent => parent.vdom?.removeDom)
    }

    /**
     * Changes the application's route based on the button's route config.
     * @protected
     */
    changeRoute() {
        this.editRoute && Neo.Main.editRoute(this.route)
    }

    /**
     * Destroys the button instance, its menu (if present), and calls the superclass destroy method.
     * @param {...*} args Arguments to pass to the superclass destroy method.
     */
    destroy(...args) {
        this.menuList?.destroy(true, false);
        super.destroy(...args)
    }

    /**
     * @returns {String[]}
     * @protected
     */
    getStateCls() {
        return [...super.getStateCls(), 'no-text', 'pressed', ...this.getStaticConfig('iconPositions').map(name => `icon-${name}`)]
    }

    /**
     * @summary Loads the default floating surface only when a button actually offers a menu.
     * @returns {Promise<Object>} The module whose default export is the popup class.
     * @protected
     */
    loadMenuModule() {
        return import('../menu/List.mjs')
    }

    /**
     * Handles the click event on the button.
     * Triggers the configured handler, toggles the menu this button built, updates the route, and shows the ripple
     * effect if applicable. The click that releases a held, repeating press runs none of it.
     * @param {Object} data The click event data object.
     */
    onClick(data) {
        let me = this;

        // The release can dispatch its click before or after press:end arrives. A keyboard or scripted click
        // (`detail` 0) is always an activation of its own
        if (data.detail !== 0 && (me.#repeatController || performance.now() < me.#swallowClickUntil)) {
            me.stopRepeat();
            me.#swallowClickUntil = 0;
            return
        }

        me.callHandler(data);

        // The handler can hide or destroy the button. Nothing after it may touch a gone button.
        if (me.isDestroyed || me.isDestroying) {
            return
        }

        me.menu            && me.menuListReady && me.toggleMenu();
        me.route           && me.changeRoute(); // only relevant for editRoute=true
        me.useRippleEffect && me.showRipple(data)
    }

    /**
     * @summary Ends a running repeat with its press, and keeps the click its release still dispatches from adding a step.
     * @param {Object} data The `press:end` or `press:cancel` event data
     * @protected
     */
    onRepeatPressEnd(data) {
        let me = this;

        if (me.#repeatController) {
            me.stopRepeat();
            me.#swallowClickUntil = performance.now() + releaseClickMs
        }
    }

    /**
     * @summary Repeats the handler while the press is held: once now, then once per `repeat.interval`.
     * The repeat ends with the press, when the button gets disabled or destroyed, or when `repeat` changes.
     * @param {Object} data The `press:start` event data, passed to the handler
     * @protected
     */
    async onRepeatPressStart(data) {
        let me         = this,
            {repeat}   = me,
            controller = new AbortController(),
            {signal}   = controller;

        if (!repeat) {
            return
        }

        me.stopRepeat();
        me.#repeatController = controller;

        try {
            while (!signal.aborted && !me.disabled) {
                me.callHandler(data);
                await me.timeout(repeat.interval, {signal})
            }
        } catch (error) {
            // An abort or destroy ends the repeat, a handler error propagates
            if (!signal.aborted && error !== Neo.isDestroyed) {
                throw error
            }
        } finally {
            if (me.#repeatController === controller) {
                me.#repeatController = null
            }
        }
    }

    /**
     * @summary A tap comes from a fresh contact, never from the release of a held press, so its click is a step again.
     * Main cancels the tap of a contact whose press started.
     * @param {Object} data The `tap` event data
     * @protected
     */
    onRepeatTap(data) {
        this.#swallowClickUntil = 0
    }

    /**
     * Displays a ripple animation effect on the button.
     * @param {Object} data The click event data object used to calculate the ripple position.
     */
    async showRipple(data) {
        let me         = this,
            buttonRect = data?.path?.[0]?.rect;

        if (!buttonRect || !me.canShowRipple()) {
            return
        }

        let diameter             = Math.max(buttonRect.height, buttonRect.width),
            radius               = diameter / 2,
            rippleEffectDuration = me.rippleEffectDuration,
            {rippleWrapper}      = me,
            rippleEl             = rippleWrapper?.cn?.[0];

        if (!rippleEl) {
            return
        }

        let controller = new AbortController(),
            {signal}   = controller;

        // A newer click aborts the cleanup wait of the ripple before it. That wait then
        // ends without removing the node the newer ripple still plays on.
        me.#rippleController?.abort();
        me.#rippleController = controller;

        try {
            rippleEl.style = Object.assign(rippleEl.style || {}, {
                animation: 'none',
                height   : `${diameter}px`,
                left     : `${data.clientX - buttonRect.left - radius}px`,
                top      : `${data.clientY - buttonRect.top  - radius}px`,
                width    : `${diameter}px`
            });

            delete rippleWrapper.removeDom;
            me.update();

            await me.timeout(1);

            if (signal.aborted) {
                return
            }

            if (!me.canShowRipple()) {
                if (!me.isDestroyed && !me.isDestroying) {
                    rippleWrapper.removeDom = true
                }

                return
            }

            rippleEl.style.animation = `ripple ${rippleEffectDuration}ms linear`;
            me.update();

            await me.timeout(rippleEffectDuration, {signal});

            rippleWrapper.removeDom = true;
            me.update()
        } catch (error) {
            // An abort or destroy ends the ripple. Any other error propagates.
            if (!signal.aborted && error !== Neo.isDestroyed) {
                throw error
            }
        } finally {
            if (me.#rippleController === controller) {
                me.#rippleController = null
            }
        }
    }

    /**
     * Ends a running repeat: a press that is still held repeats nothing more.
     * @protected
     */
    stopRepeat() {
        let me = this;

        me.#repeatController?.abort();
        me.#repeatController = null
    }

    /**
     * @summary Reconciles `aria-pressed` with the Button's effective root tag and role.
     * @protected
     */
    syncAriaPressedState() {
        let me       = this,
            vdomRoot = me.getVdomRoot(),
            {role}   = me;

        if (vdomRoot.tag === 'button' && (!role || role === 'button') && me.pressed !== null) {
            vdomRoot['aria-pressed'] = String(me.pressed === true)
        } else {
            delete vdomRoot['aria-pressed']
        }
    }

    /**
     * @summary Reconciles the native disabled attribute with the Button's effective root tag.
     *
     * Button roots are polymorphic: URL and non-editing route configs render anchors, while the
     * default shape renders a native button. Only the latter understands the `disabled` attribute.
     *
     * @protected
     */
    syncNativeDisabledState() {
        let vdomRoot = this.getVdomRoot();

        if (vdomRoot.tag === 'button' && this.disabled) {
            vdomRoot.disabled = true
        } else {
            delete vdomRoot.disabled
        }
    }

    /**
     * @summary Reconciles the mirrored `neo-button-<ui>` class for opted-in subclasses while `tone` is active.
     * @protected
     */
    syncToneUiCls() {
        let me   = this,
            next = me.mapToneUiCls && me.ntype !== 'button' && me.tone && me.ui ? `neo-button-${me.ui}` : null,
            prev = me.mappedToneUiCls;

        if (next !== prev) {
            me.mappedToneUiCls = next;
            me.removeAddCls(prev ? [prev] : [], next ? [next] : [])
        }
    }

    /**
     * Serializes the button into a JSON-compatible object.
     * @returns {Object}
     */
    toJSON() {
        let me      = this,
            handler = me.handler;

        return {
            ...super.toJSON(),
            ariaCurrent  : me.ariaCurrent,
            ariaLabel    : me.ariaLabel,
            badgePosition: me.badgePosition,
            badgeText    : me.badgeText,
            handler      : Neo.isString(handler) ? handler : (Neo.isFunction(handler) ? 'function' : null),
            iconCls      : me.iconCls,
            iconColor    : me.iconColor,
            iconPosition : me.iconPosition,
            pressed      : me.pressed,
            repeat       : me.repeat,
            route        : me.route,
            text         : me.text,
            url          : me.url,
            urlTarget    : me.urlTarget
        }
    }

    /**
     * Toggles the visibility of the button's menu, if one is configured.
     */
    async toggleMenu() {
        let me = this,
            ready;

        // A click can land before the lazily loaded menu exists: it toggles once the latest menu's list does,
        // and does nothing once the menu was cleared
        while (ready !== me.menuListReady) {
            ready = me.menuListReady;

            if (!ready) {
                return
            }

            await me.trap(ready)
        }

        let {menuList} = me,
            hidden     = !menuList.hidden;

        menuList.hidden = hidden;

        if (!hidden) {
            await me.timeout(50)
        }
    }

    /**
     * Toggles the pressed CSS class and publishes it together with the `aria-pressed` state
     * written by `afterSetPressed`, so one transition sends one update. Subclasses with a role
     * other than `button` (e.g. tab headers, which state their selection through `aria-selected`)
     * skip the `aria-pressed` projection while reusing this.
     * @param {Boolean} pressed
     * @protected
     */
    updatePressedCls(pressed) {
        let me     = this,
            {cls}  = me,
            hadCls = NeoArray.hasItem(cls, 'pressed');

        NeoArray.toggle(cls, 'pressed', pressed);

        if (hadCls === pressed) {
            // a null <-> false transition does not change the class list, so the cls
            // assignment would not fire afterSetCls — send the update directly
            me.update()
        } else {
            me.cls = cls // afterSetCls publishes the class change and the attribute together
        }
    }

    /**
     * @summary Updates the effective root tag and reconciles tag-owned native attributes.
     *
     * Switches between `button` and `a` based on URL/non-editing-route configuration. Since the
     * root is polymorphic, its tag-owned attributes are reconciled in the same transition owner: native
     * disabled semantics, and the `target` a `url` link takes from `urlTarget`, whichever of the two configs
     * arrives first. A route link navigates this window and carries no `target`.
     */
    updateTag() {
        let me                      = this,
            {editRoute, route, url} = me,
            link                    = !editRoute && route ? StringUtil.toRouteHref(route, me.windowId) : url,
            vdomRoot                = me.getVdomRoot();

        if (link) {
            vdomRoot.href = link;
            vdomRoot.tag  = 'a'
        } else {
            delete vdomRoot.href;
            vdomRoot.tag = 'button'
        }

        if (url && me.urlTarget) {
            vdomRoot.target = me.urlTarget
        } else {
            delete vdomRoot.target
        }

        me.syncAriaPressedState();
        me.syncNativeDisabledState();
        me.update()
    }
}

export default Neo.setupClass(Button);
