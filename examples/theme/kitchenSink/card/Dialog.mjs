import Button from '../../../../src/button/Base.mjs';
import Card   from './Base.mjs';
import Row    from './Row.mjs';

/**
 * @summary Launches floating form, modal confirmation, and sheet-presentation dialogs synced to theme, density, and RTL.
 * @class Neo.examples.theme.kitchenSink.card.Dialog
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class DialogCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Dialog'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Dialog',
        /**
         * @member {String} category='Overlays'
         * @reactive
         */
        category: 'Overlays',
        /**
         * @member {String} docsClass='Neo.dialog.Base'
         * @reactive
         */
        docsClass: 'Neo.dialog.Base',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Dialog'},
            purpose: {text: 'Presents floating, modal and sheet-style dialogs synced to theme, density and direction.'},
            body   : {items: [{
                module: Row,
                items : [
                    {module: Button, handler: 'onOpenDialog',        iconCls: 'fa-solid fa-pen',         text: 'Form dialog',  ui: 'primary'},
                    {module: Button, handler: 'onOpenConfirmDialog', iconCls: 'fa-solid fa-circle-info', text: 'Modal dialog', ui: 'secondary'},
                    {module: Button, handler: 'onOpenSheetDialog',   iconCls: 'fa-solid fa-window-maximize', text: 'Sheet dialog'}
                ]
            }]}
        },
        /**
         * @member {String} workbenchUrl='../../dialog/index.html'
         * @reactive
         */
        workbenchUrl: '../../dialog/index.html'
    }
}

export default Neo.setupClass(DialogCard);
