import Component  from '../component/Base.mjs';
import Effect     from '../core/Effect.mjs';
import NeoArray   from '../util/Array.mjs';
import StringUtil from '../util/String.mjs';

/**
 * @summary Reactive Effect-driven button component rendering its VDOM from reactive configs.
 * @class Neo.button.Effect
 * @extends Neo.component.Base
 */
class EffectButton extends Component {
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

    static config = {
        /**
         * @member {String} className='Neo.button.Effect'
         * @protected
         */
        className: 'Neo.button.Effect',
        /**
         * @member {String} ntype='effect-button'
         * @protected
         */
        ntype: 'effect-button',
        /**
         * WAI-ARIA `aria-current` token (`'page'`, `'step'`, `'location'`, `'date'`, `'time'`, `'true'`),
         * `Boolean` shorthand (`true -> 'true'`, `false -> null`), or `null` to omit.
         * @member {Boolean|String|null} ariaCurrent_=null
         * @reactive
         */
        ariaCurrent_: null,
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
         * @member {String[]} cls=[]
         * @reactive
         */
        cls: [],
        /**
         * false calls Neo.Main.setRoute()
         * @member {Boolean} editRoute=true
         */
        editRoute: true,
        /**
         * Shortcut for domListeners={click:handler}
         * A string based value assumes that the handlerFn lives inside a controller.Component
         * @member {Function|String|null} handler_=null
         * @reactive
         */
        handler_: null,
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
         * Change the browser hash value on click.
         * Use route for internal navigation and url for external links. Do not use both on the same instance.
         * Transforms the button tag into an a tag [optional]
         * @member {String|null} route_=null
         * @reactive
         */
        route_: null,
        /**
         * @member {String} tag='button'
         * @reactive
         */
        tag: 'button',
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
        useRippleEffect_: true
    }

    /**
     * Time in ms for the ripple effect when clicking on the button.
     * Only active if useRippleEffect is set to true.
     * @member {Number} rippleEffectDuration=400
     */
    rippleEffectDuration = 400
    /**
     * Internal flag to store the last setTimeout() id for ripple effect remove node callbacks
     * @member {Number} #rippleTimeoutId=null
     * @private
     */
    #rippleTimeoutId = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({
            click: me.onClick,
            scope: me
        });

        me.createVdomEffect()
    }

    /**
     * Triggered after the menu config got changed
     * @param {Object|Object[]|null} value
     * @param {Object|Object[]|null} oldValue
     * @protected
     */
    afterSetMenu(value, oldValue) {
        if (value) {
            import('../menu/List.mjs').then(module => {
                let me                         = this,
                    isArray                    = Array.isArray(value),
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

                me.menuList = Neo.create(config)
            })
        }
    }

    /**
     * Triggered after the theme config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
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
     * Triggered after the windowId config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let {menuList} = this;

        if (menuList) {
            menuList.windowId = value
        }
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
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetBadgePosition(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'badgePosition')
    }

    /**
     * Triggered before the iconCls config gets changed. Converts the string into an array if needed.
     * @param {Array|String|null} value
     * @param {Array|String|null} oldValue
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
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetIconPosition(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'iconPosition')
    }

    /**
     * @protected
     */
    changeRoute() {
        this.editRoute && Neo.Main.editRoute(this.route)
    }

    /**
     * Final. Should not be overridden.
     * This is the core reactive effect.
     * @returns {Neo.core.Effect}
     * @protected
     */
    createVdomEffect() {
        let me = this;

        return new Effect({
            fn        : () => {me._vdom = me.getVdomConfig()},
            subscriber: {
                id: me.id,
                // Render scheduling reads lifecycle state; it must run outside dependency collection.
                fn: running => {if (!running) me.update()}
            }
        })
    }

    /**
     * @param args
     */
    destroy(...args) {
        this.menuList?.destroy(true, false);
        super.destroy(...args)
    }

    /**
     * Builds the array of child nodes (the 'cn' property).
     * Subclasses can override this to add or remove children.
     * @returns {Object[]}
     * @protected
     */
    getVdomChildren() {
        let me = this;

        return [
            // iconNode
            {tag: 'span', cls: ['neo-button-glyph', ...me._iconCls || []], removeDom: !me.iconCls, style: {color: me.iconColor || null}},
            // textNode
            {tag: 'span', cls: ['neo-button-text'], id: `${me.id}__text`, removeDom: !me.text, text: me.text},
            // badgeNode
            {cls: ['neo-button-badge', 'neo-' + me.badgePosition], removeDom: !me.badgeText, text: me.badgeText},
            // rippleWrapper
            {cls: ['neo-button-ripple-wrapper'], removeDom: !me.useRippleEffect, cn: [{cls: ['neo-button-ripple']}]}
        ];
    }

    /**
     * Builds the array of CSS classes for the root element.
     * @returns {String[]}
     * @protected
     */
    getVdomCls() {
        let me      = this,
            vdomCls = [...me.baseCls, ...me.cls];

        NeoArray.toggle(vdomCls, 'no-text', !me.text);
        NeoArray.toggle(vdomCls, 'pressed', me.pressed === true);
        vdomCls.push('icon-' + me.iconPosition);

        return vdomCls;
    }

    /**
     * Builds the top-level VDOM object.
     * Subclasses can override this to add or modify root properties.
     * @returns {Object}
     * @protected
     */
    getVdomConfig() {
        let me         = this,
            link       = !me.editRoute && me.route ? StringUtil.toRouteHref(me.route, me.windowId) : me.url,
            tag        = link ? 'a' : 'button',
            vdomConfig = {
                tag,
                cls   : me.getVdomCls(),
                href  : link || null,
                id    : me.id,
                style : me.style,
                target: me.url ? me.urlTarget : null,
                type  : tag === 'button' ? 'button' : null,
                cn    : me.getVdomChildren()
            };

        if (me.ariaCurrent) {
            vdomConfig['aria-current'] = me.ariaCurrent
        }

        // A Boolean marks a toggle and renders aria-pressed, null marks a plain button.
        // aria-pressed is only valid for the button role, so a link root omits it.
        if (tag === 'button' && Neo.isBoolean(me.pressed)) {
            vdomConfig['aria-pressed'] = String(me.pressed === true)
        }

        return vdomConfig
    }

    /**
     * @param {Object} data
     */
    onClick(data) {
        let me = this;

        me.bindCallback(me.handler, 'handler', me.handlerScope || me);
        me.handler?.(data);

        me.menu            && me.toggleMenu();
        me.route           && me.changeRoute(); // only relevant for editRoute=true
        me.useRippleEffect && me.showRipple(data)
    }

    /**
     * @param {Object} data
     */
    async showRipple(data) {
        let me                   = this,
            buttonRect           = data.path[0].rect,
            diameter             = Math.max(buttonRect.height, buttonRect.width),
            radius               = diameter / 2,
            rippleEffectDuration = me.rippleEffectDuration,
            rippleWrapper        = me.getVdomRoot().cn[3],
            rippleEl             = rippleWrapper.cn[0],
            rippleTimeoutId;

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

        rippleEl.style.animation = `ripple ${rippleEffectDuration}ms linear`;
        me.update();

        me.#rippleTimeoutId = rippleTimeoutId = setTimeout(() => {
            // we do not want to break animations when clicking multiple times
            if (me.#rippleTimeoutId === rippleTimeoutId) {
                me.#rippleTimeoutId = null;

                rippleWrapper.removeDom = true;
                me.update()
            }
        }, rippleEffectDuration)
    }

    /**
     *
     */
    async toggleMenu() {
        let {menuList} = this,
            hidden     = !menuList.hidden;

        menuList.hidden = hidden;

        if (!hidden) {
            await this.timeout(50)
        }
    }
}

export default Neo.setupClass(EffectButton);
