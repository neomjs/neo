import Button    from '../../../../src/button/Base.mjs';
import Container from '../../../../src/container/Base.mjs';
import Toolbar   from '../../../../src/toolbar/Base.mjs';

/**
 * @summary Responsive device-environment filter control for the Portal examples catalog: renders an accessible
 * segmented `radiogroup` on desktop/tablet and collapses into a compact menu button on phone viewports.
 * @class Portal.view.examples.EnvironmentControl
 * @extends Neo.container.Base
 */
class EnvironmentControl extends Container {
    /**
     * Supported device-environment filter options in display order.
     * @member {Object[]} options
     * @static
     */
    static options = [
        {id: 'all',     text: 'All'},
        {id: 'phone',   text: 'Phone-ready'},
        {id: 'desktop', text: 'Desktop only'}
    ]

    static config = {
        /**
         * @member {String} className='Portal.view.examples.EnvironmentControl'
         * @protected
         */
        className: 'Portal.view.examples.EnvironmentControl',
        /**
         * @member {Object} bind
         */
        bind: {
            compact: data => data.size === 'x-small',
            value  : data => data.environmentFilter
        },
        /**
         * @member {String[]} cls=['portal-examples-environment-control']
         * @reactive
         */
        cls: ['portal-examples-environment-control'],
        /**
         * True at phone width (`size: 'x-small'`), switching the segmented radiogroup to the compact menu button.
         * @member {Boolean} compact_=false
         * @reactive
         */
        compact_: false,
        /**
         * @member {Object} layout={ntype:'hbox',align:'center'}
         * @reactive
         */
        layout: {ntype: 'hbox', align: 'center'},
        /**
         * Active device-environment filter id (`'all'`, `'phone'`, or `'desktop'`).
         * @member {String} value_='all'
         * @reactive
         */
        value_: 'all'
    }

    /**
     * @summary Toggles between the desktop radiogroup and phone menu button via `hidden` (`removeDom`).
     * @param {Boolean} value
     * @param {Boolean|undefined} oldValue
     * @protected
     */
    afterSetCompact(value, oldValue) {
        if (oldValue !== undefined) {
            let me         = this,
                group      = me.getGroup(),
                menuButton = me.getMenuButton();

            group      && (group.hidden      = Boolean(value));
            menuButton && (menuButton.hidden = !value)
        }
    }

    /**
     * @summary Synchronizes radiogroup `pressed`/`aria-checked` state and the phone menu button label when `value` changes.
     * @param {String} value
     * @param {String|undefined} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        if (oldValue === undefined) {
            return
        }

        let me         = this,
            group      = me.getGroup(),
            menuButton = me.getMenuButton();

        group?.items.forEach(button => {
            let checked = button.environmentValue === value;

            button.changeVdomRootKey('aria-checked', String(checked));
            button.pressed = checked
        });

        if (menuButton) {
            menuButton.text = 'Show: ' + me.getOptionLabel(value)
        }
    }

    /**
     * @summary Builds the desktop radiogroup toolbar and the phone menu button.
     * @protected
     */
    createItems() {
        let me           = this,
            compact      = Boolean(me.compact),
            currentLabel = me.getOptionLabel(me.value);

        me.items = [{
            module            : Toolbar,
            cls               : ['portal-examples-environment-group'],
            flex              : 'none',
            hidden            : compact,
            keyboardNavigation: true,
            reference         : 'environment-group',
            role              : 'radiogroup',
            vdom              : {'aria-label': 'Filter examples by device'},
            items             : EnvironmentControl.options.map(option => {
                let checked = option.id === me.value;

                return {
                    module          : Button,
                    cls             : ['portal-examples-environment-option'],
                    environmentValue: option.id,
                    handler         : 'onSelectEnvironment',
                    pressed         : checked,
                    role            : 'radio',
                    text            : option.text,
                    ui              : 'ghost',
                    vdom            : {'aria-checked': String(checked)}
                }
            })
        }, {
            module      : Button,
            cls         : ['portal-examples-environment-menu-button'],
            flex        : 'none',
            hidden      : !compact,
            iconCls     : 'fa fa-chevron-down',
            iconPosition: 'right',
            reference   : 'environment-menu-button',
            showOnFocus : false,
            text        : 'Show: ' + currentLabel,
            ui          : 'secondary',
            menu        : {
                cls  : ['portal-examples-environment-menu'],
                items: EnvironmentControl.options.map(option => ({
                    handler: 'onSelectEnvironmentMenu',
                    id     : option.id,
                    text   : option.text
                }))
            }
        }];

        super.createItems()
    }

    /**
     * @summary Returns the desktop segmented radiogroup toolbar.
     * @returns {Neo.toolbar.Base|null}
     */
    getGroup() {
        return this.down({reference: 'environment-group'})
    }

    /**
     * @summary Returns the phone dropdown menu button.
     * @returns {Neo.button.Base|null}
     */
    getMenuButton() {
        return this.down({reference: 'environment-menu-button'})
    }

    /**
     * @summary Resolves the human-readable option label for an environment filter id.
     * @param {String} value
     * @returns {String}
     */
    getOptionLabel(value) {
        return EnvironmentControl.options.find(option => option.id === value)?.text || EnvironmentControl.options[0].text
    }
}

export default Neo.setupClass(EnvironmentControl);
