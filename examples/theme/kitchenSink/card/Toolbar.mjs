import Button  from '../../../../src/button/Base.mjs';
import Label   from '../../../../src/component/Label.mjs';
import Toolbar from '../../../../src/toolbar/Base.mjs';
import Card    from './Base.mjs';

/**
 * @summary A toolbar with a label, a spacer and its compact buttons, one of them disabled.
 * @class Neo.examples.theme.kitchenSink.card.Toolbar
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class ToolbarCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Toolbar'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Toolbar',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Toolbar'},
            purpose: {text: 'Groups commands in a bar: labels, spacers and compact buttons.'},
            body   : {items: [{
                module: Toolbar,
                items : [
                    {module: Label, text: 'Draft'},
                    '->',
                    {module: Button, iconCls: 'fa fa-pen', text: 'Edit'},
                    {module: Button, disabled: true, iconCls: 'fa fa-trash', text: 'Delete'},
                    {module: Button, text: 'Publish', ui: 'primary'}
                ]
            }]}
        }
    }
}

export default Neo.setupClass(ToolbarCard);
