import AccountChip from './AccountChip.mjs';
import Taskbar     from '../../../src/desktop/Taskbar.mjs';

/**
 * @summary The engine's taskbar with this demo's permission, command, theme, account, and sign-out actions.
 * The start button stays disabled while the account holds no permission.
 * @class WebDesktop.view.Taskbar
 * @extends Neo.desktop.Taskbar
 */
class WebDesktopTaskbar extends Taskbar {
    static config = {
        /**
         * @member {String} className='WebDesktop.view.Taskbar'
         * @protected
         */
        className: 'WebDesktop.view.Taskbar',
        /**
         * Merged into the engine's items by key
         * @member {Object} items
         */
        items: {
            'start-button': {
                bind: {disabled: data => data.permissions.length === 0}
            },
            permissions: {
                bind   : {pressed: data => data.permissionsPanel},
                handler: 'onPermissionsButtonClick',
                iconCls: 'fas fa-user-shield',
                text   : 'Permissions',
                weight : 40
            },
            commands: {
                handler: 'onOpenCommands',
                iconCls: 'fa fa-terminal',
                vdom   : {'aria-label': 'Commands'},
                weight : 45
            },
            theme: {
                bind   : {iconCls: data => data.theme === 'neo-theme-neo-light' ? 'fas fa-moon' : 'fas fa-sun'},
                handler: 'onThemeButtonClick',
                vdom   : {'aria-label': 'Switch theme'},
                weight : 50
            },
            account: {
                module: AccountChip,
                bind  : {account: data => data.account},
                weight: 60
            },
            'sign-out': {
                handler: 'onSignOutButtonClick',
                iconCls: 'fas fa-right-from-bracket',
                text   : 'Sign out',
                weight : 70
            }
        }
    }
}

export default Neo.setupClass(WebDesktopTaskbar);
