import '../../../src/component/Toast.mjs';
import ComponentController from '../../../src/controller/Component.mjs';
import Dialog              from '../../../src/dialog/Base.mjs';
import TextField           from '../../../src/form/field/Text.mjs';

/**
 * @summary Filters the kitchen sink's cards and opens its floating families in the page's current theme.
 *
 * A dialog or a toast mounts on the document body, outside the viewport's theme scope, so it is created with the
 * viewport's theme, and an open dialog follows each switch.
 *
 * @class Neo.examples.theme.kitchenSink.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.ViewportController'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.ViewportController'
    }

    /**
     * The dialog card's open dialog.
     * @member {Neo.dialog.Base|null} dialog=null
     */
    dialog = null

    /**
     * @summary Keeps an open dialog in the page's theme across a switch.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me = this;

        me.observeConfig(me.component, 'theme', value => {
            if (me.dialog) {
                me.dialog.theme = value
            }
        })
    }

    /**
     * @summary Closes the open dialog from its footer.
     */
    onCloseDialog() {
        this.dialog?.close(false)
    }

    /**
     * @summary Forgets the dialog once it has closed.
     */
    onDialogClose() {
        this.dialog = null
    }

    /**
     * @summary Hides every card whose heading and purpose miss the filter text.
     * @param {Object} data
     * @param {String|null} data.value
     */
    onFilterChange({value}) {
        let query = value?.trim().toLowerCase();

        this.getReference('cards').items.forEach(card => {
            card.hidden = Boolean(query) && !card.matches(query)
        })
    }

    /**
     * @summary Opens the dialog card's dialog in the page's theme.
     */
    onOpenDialog() {
        let me                  = this,
            {appName, windowId} = me.component;

        me.dialog ??= Neo.create({
            module         : Dialog,
            appName,
            containerConfig: {cls: ['neo-kitchen-sink-dialog-body']},
            listeners      : {close: me.onDialogClose, scope: me},
            modal          : false,
            theme          : me.component.getTheme(),
            title          : 'Rename project',
            windowId,
            wrapperStyle   : {height: '240px', width: '380px'},
            headers        : [{
                cls  : ['neo-footer-toolbar', 'neo-toolbar'],
                dock : 'bottom',
                items: ['->', {
                    handler     : 'onCloseDialog',
                    handlerScope: me,
                    text        : 'Cancel'
                }, {
                    handler     : 'onCloseDialog',
                    handlerScope: me,
                    text        : 'Save',
                    ui          : 'primary'
                }]
            }],
            items: [{module: TextField, flex: 'none', labelPosition: 'top', labelText: 'Name', value: 'Atlas'}]
        })
    }

    /**
     * @summary Shows a closable toast in the page's theme.
     */
    onShowToast() {
        let {appName, windowId} = this.component;

        Neo.toast({appName, closable: true, msg: 'Changes saved', theme: this.component.getTheme(), title: 'Toast', windowId})
    }

    /**
     * @summary Shows or hides the sheet card's bottom sheet.
     */
    onToggleSheet() {
        let sheet = this.getReference('sheet');

        sheet.hidden = !sheet.hidden
    }
}

export default Neo.setupClass(ViewportController);
