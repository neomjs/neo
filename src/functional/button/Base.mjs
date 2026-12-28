import Action         from '../../manager/Action.mjs';
import FunctionalBase from '../../functional/component/Base.mjs';
import NeoArray       from '../../util/Array.mjs';
import StringUtil     from '../../util/String.mjs';

/**
 * @summary A button written as a functional component: it runs a handler, opens a menu or changes the route.
 *
 * It takes `text`, `iconCls` and `badgeText`. Unlike {@link Neo.button.Base} it has no `size`, `tone` or `ui` configs.
 * @class Neo.functional.button.Base
 * @extends Neo.functional.component.Base
 */
class Button extends FunctionalBase {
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
    static iconPositions  = ['bottom', 'end', 'start', 'top']

    static config = {
        /**
         * @member {String} className='Neo.functional.button.Base'
         * @protected
         */
        className: 'Neo.functional.button.Base',
        /**
         * @member {String} ntype='functional-button'
         * @protected
         */
        ntype: 'functional-button',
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
         * false calls Neo.Main.setRoute()
         * @member {Boolean} editRoute=true
         */
        editRoute: true,
        /**
         * A function, a method name resolved against `handlerScope`, or a saved action or ordered list that runs
         * through {@link Neo.manager.Action} with this button as its host.
         * @member {Function|String|Object|Object[]|null} handler_=null
         * @reactive
         */
        handler_: null,
        /**
         * @member {Object|String|null} handlerScope=null
         */
        handlerScope: null,
        /**
         * The CSS class to use for an icon, e.g. 'fa fa-home'. Without one, the button has no icon.
         * @member {String[]|null} [iconCls_=null]
         * @reactive
         */
        iconCls_: null,
        /**
         * The color to use for the icon, e.g. '#ff0000', or `null` for the color of the theme
         * @member {String|null} iconColor_=null
         * @reactive
         */
        iconColor_: null,
        /**
         * The side of the text on which the icon stands, in case `iconCls` has a value
         * @member {'bottom'|'end'|'start'|'top'} iconPosition_='start'
         * @reactive
         */
        iconPosition_: 'start',
        /**
         * @member {Object|Object[]|null} menu_=null
         * @reactive
         */
        menu_: null,
        /**
         * @member {Boolean} pressed_=false
         * @reactive
         */
        pressed_: false,
        /**
         * Internal state for managing the ripple effect animations.
         * Each object in the array requires a unique `id`.
         * @member {Array} ripples_=[]
         * @protected
         * @reactive
         */
        ripples_: [],
        /**
         * Use route for internal navigation and url for external links. Do not use both on the same instance.
         * With `editRoute: false`, the button is a link to this route.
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
         * The text displayed on the button, or `null` for a button without text
         * @member {String|null} text_=null
         * @reactive
         */
        text_: null,
        /**
         * The button is a link to this address [optional]
         * @member {String|null} url_=null
         * @reactive
         */
        url_: null,
        /**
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
     * @member {Number|null} rippleCleanupTimeout=null
     * @protected
     */
    rippleCleanupTimeout = null

    /**
     * @param {Object} config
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
     * The single source of truth for the button's VDOM.
     * This method is automatically re-run when any of its dependent configs change.
     * @param {Object} config The component's config object (this instance).
     * @param {Object} data The hierarchical data from state.Provider.
     * @returns {Object}
     */
    createVdom(config, data) {
        let me = this,
            {
                ariaCurrent, badgePosition, badgeText, cls, editRoute, iconCls, iconColor, iconPosition,
                pressed, ripples, route, style, tag, text, url, urlTarget, useRippleEffect
            }  = config;

        let vdomCls = [...me.baseCls, ...cls || []];
        NeoArray.toggle(vdomCls, 'no-text', !text);
        NeoArray.toggle(vdomCls, 'pressed', pressed);
        vdomCls.push('icon-' + iconPosition);

        let link     = !editRoute && route ? StringUtil.toRouteHref(route, me.windowId) : url,
            finalTag = link ? 'a' : tag,
            vdom     = {
            tag   : finalTag,
            cls   : vdomCls,
            style,
            href  : link || null,
            target: url ? urlTarget : null,
            type  : finalTag === 'button' ? 'button' : null,
            cn    : [
                // iconNode
                {
                    tag      : 'span',
                    cls      : ['neo-button-glyph', ...iconCls || []],
                    removeDom: !iconCls,
                    style    : {color: iconColor || null}
                },
                // textNode
                {
                    tag      : 'span',
                    cls      : ['neo-button-text'],
                    removeDom: !text,
                    text
                },
                // badgeNode
                {
                    tag      : 'span',
                    cls      : ['neo-button-badge', 'neo-' + badgePosition],
                    removeDom: !badgeText,
                    text     : badgeText
                },
                // rippleWrapper
                {
                    cls      : ['neo-button-ripple-wrapper'],
                    removeDom: !(useRippleEffect && ripples.length > 0),
                    cn       : ripples.map(ripple => ({
                        cls  : ['neo-button-ripple'],
                        id   : ripple.id,
                        style: {
                            animation: `ripple ${me.rippleEffectDuration}ms linear`,
                            height   : `${ripple.diameter}px`,
                            left     : `${ripple.left}px`,
                            top      : `${ripple.top}px`,
                            width    : `${ripple.diameter}px`
                        }
                    }))
                }
            ]
        };

        if (ariaCurrent) {
            vdom['aria-current'] = ariaCurrent
        }

        return vdom
    }

    /**
     * @param {Object} data
     */
    onClick(data) {
        let me = this;

        Action.callHandler({event: data, host: me});

        me.menu && me.toggleMenu();
        me.route && me.changeRoute();

        if (me.useRippleEffect) {
            let buttonRect = data.path[0].rect,
                diameter   = Math.max(buttonRect.height, buttonRect.width),
                radius     = diameter / 2,
                rippleId   = Neo.getId('ripple');

            // Add a new ripple to the state
            me.ripples = [...me.ripples, {
                id  : rippleId,
                diameter,
                left: data.clientX - buttonRect.left - radius,
                top : data.clientY - buttonRect.top - radius
            }];

            // Clear any previously scheduled cleanup to ensure only the last
            // click's timer will execute the cleanup.
            clearTimeout(me.rippleCleanupTimeout);

            // Schedule the cleanup for the entire ripples array.
            me.rippleCleanupTimeout = me.timeout(me.rippleEffectDuration).then(() => {
                me.ripples = [];
            });
        }
    }

    /**
     * Triggered after the menu config got changed
     * @param {Object|Object[]|null} value
     * @param {Object|Object[]|null} oldValue
     * @protected
     */
    afterSetMenu(value, oldValue) {
        let me = this;

        if (value) {
            // Ensure menuList is destroyed before creating a new one
            me.menuList?.destroy(true, false);
            me.menuList = null;

            import('../../menu/List.mjs').then(module => {
                let isArray                    = Array.isArray(value),
                    items                      = isArray ? value : value.items,
                    menuConfig                 = isArray ? {} : value,
                    stateProvider              = me.getStateProvider(),
                    {appName, theme, windowId} = me,

                    config                     = Neo.merge({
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
        } else if (me.menuList) {
            me.menuList.destroy(true, false);
            me.menuList = null;
        }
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

        return this.beforeSetEnumValue(value, oldValue, 'ariaCurrent', this.constructor.ariaCurrentValues)
    }

    /**
     * Triggered before the badgePosition config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetBadgePosition(value, oldValue) {
        // Using `this.constructor.badgePositions` is superior to `Button.badgePositions` for future class extensions
        return this.beforeSetEnumValue(value, oldValue, 'badgePosition', this.constructor.badgePositions)
    }

    /**
     * Triggered before the iconCls config gets changed. Converts the string into an array if needed.
     * @param {Array|String|null} value
     * @param {Array|String|null} oldValue
     * @returns {Array|null}
     * @protected
     */
    beforeSetIconCls(value, oldValue) {
        if (value && !Array.isArray(value)) {
            return value.split(' ').filter(Boolean)
        }

        return value || null
    }

    /**
     * Triggered before the iconPosition config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetIconPosition(value, oldValue) {
        // Using `this.constructor.iconPositions` is superior to `Button.iconPositions` for future class extensions
        return this.beforeSetEnumValue(value, oldValue, 'iconPosition', this.constructor.iconPositions)
    }

    /**
     * @protected
     */
    changeRoute() {
        let me = this;
        me.editRoute && Neo.Main.editRoute(me.route)
    }

    /**
     * @param args
     */
    destroy(...args) {
        let me = this;

        clearTimeout(me.rippleCleanupTimeout);
        me.menuList?.destroy(true, false);
        super.destroy(...args)
    }

    /**
     *
     */
    async toggleMenu() {
        let me         = this,
            {menuList} = me,
            hidden     = !menuList?.hidden;

        if (menuList) {
            menuList.hidden = hidden;

            if (!hidden) {
                await me.timeout(50)
            }
        }
    }
}

export default Neo.setupClass(Button);
