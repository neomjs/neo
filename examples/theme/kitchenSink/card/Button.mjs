import Button      from '../../../../src/button/Base.mjs';
import Segmented   from '../../../../src/button/Segmented.mjs';
import SplitButton from '../../../../src/button/Split.mjs';
import Card        from './Base.mjs';
import Row         from './Row.mjs';

/**
 * @summary Buttons in every variant and size, disabled and pressed, with an icon, a badge and a menu, beside a split
 * button and a segmented choice.
 * @class Neo.examples.theme.kitchenSink.card.Button
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class ButtonCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Button'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Button',
        /**
         * @member {String} category='Actions'
         * @reactive
         */
        category: 'Actions',
        /**
         * @member {String} docsClass='Neo.button.Base'
         * @reactive
         */
        docsClass: 'Neo.button.Base',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Button'},
            purpose: {text: 'Starts an action: variants, sizes, icons, badges, menus and their states.'},
            body   : {items: [{
                module: Row,
                items : [
                    {module: Button, text: 'Default'},
                    {module: Button, text: 'Primary', ui: 'primary'},
                    {module: Button, text: 'Secondary', ui: 'secondary'},
                    {module: Button, text: 'Ghost', ui: 'ghost'},
                    {module: Button, text: 'Tertiary', ui: 'tertiary'}
                ]
            }, {
                module: Row,
                items : [
                    {module: Button, size: 'small', text: 'Small', ui: 'primary'},
                    {module: Button, size: 'medium', text: 'Medium', ui: 'primary'},
                    {module: Button, size: 'large', text: 'Large', ui: 'primary'}
                ]
            }, {
                module: Row,
                items : [
                    {module: Button, disabled: true, text: 'Disabled'},
                    {module: Button, disabled: true, text: 'Disabled primary', ui: 'primary'},
                    {module: Button, pressed: true, text: 'Pressed', ui: 'secondary'},
                    {module: Button, badgeText: '3', iconCls: 'fa fa-inbox', text: 'Inbox'},
                    {module: Button, ariaLabel: 'Settings', iconCls: 'fa fa-gear', ui: 'ghost'}
                ]
            }, {
                module: Row,
                items : [{
                    module : Button,
                    iconCls: 'fa fa-ellipsis',
                    text   : 'Menu',
                    menu   : [
                        {iconCls: 'fa fa-copy', text: 'Duplicate'},
                        {iconCls: 'fa fa-box-archive', text: 'Archive'}
                    ]
                }, {
                    module: SplitButton,
                    text  : 'Save',
                    ui    : 'primary',
                    menu  : [
                        {iconCls: 'fa fa-floppy-disk', text: 'Save as'},
                        {iconCls: 'fa fa-file-export', text: 'Export'}
                    ]
                }, {
                    module   : Segmented,
                    ariaLabel: 'Range',
                    value    : 'week',
                    choices  : [
                        {text: 'Day', value: 'day'},
                        {text: 'Week', value: 'week'},
                        {disabled: true, text: 'Month', value: 'month'}
                    ]
                }]
            }]}
        },
        /**
         * @member {String} workbenchUrl='../../button/base/index.html'
         * @reactive
         */
        workbenchUrl: '../../button/base/index.html'
    }
}

export default Neo.setupClass(ButtonCard);
