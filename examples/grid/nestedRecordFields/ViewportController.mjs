import Component         from '../../../src/controller/Component.mjs';
import Toast             from '../../../src/component/Toast.mjs';
import {INITIAL_RECORDS} from './MainStore.mjs';

/**
 * @summary View controller for the dialog row-editing grid example, managing `EditUserDialog` instantiation,
 * country-name rendering, store reset, column drag mode, and dark/light theme switching.
 * @class Neo.examples.grid.nestedRecordFields.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.grid.nestedRecordFields.ViewportController'
         * @protected
         */
        className: 'Neo.examples.grid.nestedRecordFields.ViewportController'
    }

    /**
     * @member {Neo.dialog.Base|null} dialog=null
     */
    dialog = null

    /**
     * Resolves `record['address.country']` ISO codes through `stores.countries`.
     * @param {Object} data
     * @returns {String}
     */
    countryRenderer({gridContainer, record}) {
        let code         = record['address.country'],
            countryStore = gridContainer.getStateProvider().getStore('countries');

        if (countryStore.getCount() > 0) {
            return countryStore.get(code)?.name || code || ''
        }

        return code || ''
    }

    /**
     * @summary Opens the editor for the row represented by the activated Edit button.
     * @param {Object} data
     */
    editButtonHandler(data) {
        let button = data.component;

        return this.openEditor(button.record, button)
    }

    /**
     * @summary Resolves the other scheme of the active pair for the toolbar action.
     * @returns {String}
     */
    getAlternateTheme() {
        let theme    = this.component.getTheme(),
            opposite = theme?.endsWith('-light') ? 'dark' : 'light',
            mate     = theme?.replace(/-(dark|light)$/, '-' + opposite);

        return mate !== theme && Neo.config.themes.includes(mate) ? mate : 'neo-theme-' + opposite
    }

    /**
     * @summary Observes the root viewport theme so the toolbar toggle button and open dialog track the active scheme.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me = this;

        me.observeConfig(me.component, 'theme', () => me.syncThemeButton());
        me.syncThemeButton()
    }

    /**
     * Repaints grid rows once `stores.countries` finishes loading so country names replace ISO codes cleanly.
     */
    onCountryStoreLoad() {
        this.getReference('grid')?.repaintCells()
    }

    /**
     * @summary Edits the current Grid selection from the compact floating Button.
     * @param {Object} data
     */
    onFloatingEditClick(data) {
        let button   = data.component,
            [record] = this.getReference('grid').view.selectedRecords;

        if (record) {
            return this.openEditor(record, button)
        }

        Neo.toast({
            appName : button.appName,
            msg     : 'Select a row to edit a contact.',
            position: 'bottom-start',
            windowId: button.windowId
        })
    }

    /**
     * Restores all 28 partner records to their initial unmodified state and closes the dialog if open.
     */
    onResetButtonClick() {
        let me        = this,
            mainStore = me.getStore('mainStore'),
            dragBtn   = me.getReference('drag-mode-button'),
            grid      = me.getReference('grid');

        if (me.dialog && !me.dialog.hidden) {
            me.dialog.hide(false)
        }

        if (mainStore) {
            mainStore.data = [];
            mainStore.data = Neo.clone(INITIAL_RECORDS, true)
        }

        if (dragBtn && grid?.headerToolbar?.sortZone) {
            dragBtn.set({iconCls: 'far fa-square'});
            grid.headerToolbar.sortZone.moveColumnContent = true
        }
    }

    /**
     * Toggles whether dragging a column header moves column cell content live or headers only.
     * @param {Object} data
     */
    onSwitchDragModeButtonClick(data) {
        let button     = data.component,
            grid       = this.getReference('grid'),
            {sortZone} = grid.headerToolbar;

        if (button.iconCls === 'fas fa-check') {
            button.set({iconCls: 'far fa-square'});
            sortZone.moveColumnContent = true
        } else {
            button.set({iconCls: 'fas fa-check'});
            sortZone.moveColumnContent = false
        }
    }

    /**
     * @summary Switches the viewport and open dialog to the other scheme of the active pair.
     * @param {Object} data
     */
    onSwitchThemeButtonClick(data) {
        let me     = this,
            button = data.component,
            theme  = me.getAlternateTheme();

        me.component.theme = theme;

        Neo.toast({
            appName       : button.appName,
            msg           : theme.endsWith('-light') ? 'Light Theme' : 'Dark Theme',
            position      : 'top-start',
            slideDirection: 'start',
            title         : 'Switched Theme',
            windowId      : button.windowId
        })
    }

    /**
     * @summary Opens the shared editor in the opener's window and uses that action for focus return.
     * @param {Neo.data.Record} record
     * @param {Neo.button.Base} opener
     * @protected
     */
    async openEditor(record, opener) {
        let me                  = this,
            {appName, windowId} = opener,
            [{default: EditUserDialog}, {innerWidth}] = await me.trap(Promise.all([
                import('./EditUserDialog.mjs'),
                Neo.Main.getWindowData({windowId})
            ])),
            presentation        = EditUserDialog.getPresentation(innerWidth),
            theme               = me.component.theme || opener.theme;

        if (!me.dialog) {
            me.dialog = Neo.create({
                module         : EditUserDialog,
                animateTargetId: opener.id,
                appName,
                presentation,
                record,
                stateProvider  : {parent: me.getStateProvider()},
                theme,
                windowId
            });

            return
        }

        me.dialog.set({animateTargetId: opener.id, presentation, record, theme});
        me.dialog.show()
    }

    /**
     * @summary Aligns the toolbar theme toggle button and any open dialog with the viewport's current theme.
     */
    syncThemeButton() {
        let me      = this,
            button  = me.getReference('theme-button'),
            theme   = me.component.getTheme(),
            isLight = theme?.endsWith('-light');

        button?.set({
            iconCls: isLight ? 'fa fa-moon' : 'fas fa-sun',
            text   : isLight ? 'Dark Theme' : 'Light Theme'
        });

        if (me.dialog) {
            me.dialog.theme = theme
        }
    }
}

export default Neo.setupClass(ViewportController);
