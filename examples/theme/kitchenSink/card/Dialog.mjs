import Button from '../../../../src/button/Base.mjs';
import Card   from './Base.mjs';
import Row    from './Row.mjs';

/**
 * @summary Opens a dialog with a field and footer buttons; it floats over the page in the page's theme.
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
            purpose: {text: 'Asks for a decision over the page: header, body, footer and its lift.'},
            body   : {items: [{
                module: Row,
                items : [
                    {module: Button, handler: 'onOpenDialog', iconCls: 'fa fa-pen', text: 'Open dialog', ui: 'primary'},
                    {module: Button, disabled: true, text: 'Disabled'}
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
