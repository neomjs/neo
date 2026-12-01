import Component    from '../../../../src/component/Base.mjs';
import TabContainer from '../../../../src/tab/Container.mjs';
import Card         from './Base.mjs';

/**
 * @summary Tabs with an active tab, a badge and a disabled tab.
 * @class Neo.examples.theme.kitchenSink.card.Tab
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class TabCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Tab'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Tab',
        /**
         * @member {String} category='Layout'
         * @reactive
         */
        category: 'Layout',
        /**
         * @member {String} docsClass='Neo.tab.Container'
         * @reactive
         */
        docsClass: 'Neo.tab.Container',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Tab'},
            purpose: {text: 'Switches between views: the strip, the active tab, badges and disabled tabs.'},
            body   : {items: [{
                module      : TabContainer,
                activeIndex : 0,
                height      : 200,
                itemDefaults: {module: Component, cls: ['neo-kitchen-sink-text']},
                items       : [
                    {header: {iconCls: 'fa fa-house', text: 'Home'}, text: 'The active tab.'},
                    {header: {badgeText: '3', iconCls: 'fa fa-inbox', text: 'Inbox'}, text: 'A tab with a badge.'},
                    {header: {disabled: true, iconCls: 'fa fa-box-archive', text: 'Archive'}, text: 'A disabled tab.'}
                ]
            }]}
        },
        /**
         * @member {String} workbenchUrl='../../tab/container/index.html'
         * @reactive
         */
        workbenchUrl: '../../tab/container/index.html'
    }
}

export default Neo.setupClass(TabCard);
