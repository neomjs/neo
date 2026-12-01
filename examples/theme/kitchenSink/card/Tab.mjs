import Component    from '../../../../src/component/Base.mjs';
import Container    from '../../../../src/container/Base.mjs';
import TabContainer from '../../../../src/tab/Container.mjs';
import Card         from './Base.mjs';

/**
 * @summary Tabs with structured overview metrics, an inbox badge count, and a disabled tab.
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
            purpose: {text: 'Switches between structured panels: icons, counters, metric summaries and disabled tabs.'},
            body   : {items: [{
                module     : TabContainer,
                activeIndex: 0,
                height     : 210,
                items      : [{
                    module: Container,
                    cls   : ['neo-kitchen-sink-tab-panel'],
                    header: {iconCls: 'fa fa-house', text: 'Overview'},
                    layout: 'base',
                    items : [{
                        module: Component,
                        cls   : ['neo-kitchen-sink-tab-metrics'],
                        vdom  : {
                            cn: [{
                                cls: ['neo-kitchen-sink-tab-stat'],
                                cn : [
                                    {tag: 'span', cls: ['neo-kitchen-sink-tab-label'], text: 'Themes'},
                                    {tag: 'strong', cls: ['neo-kitchen-sink-tab-value'], text: '17'}
                                ]
                            }, {
                                cls: ['neo-kitchen-sink-tab-stat'],
                                cn : [
                                    {tag: 'span', cls: ['neo-kitchen-sink-tab-label'], text: 'Roles'},
                                    {tag: 'strong', cls: ['neo-kitchen-sink-tab-value'], text: '211'}
                                ]
                            }, {
                                cls: ['neo-kitchen-sink-tab-stat'],
                                cn : [
                                    {tag: 'span', cls: ['neo-kitchen-sink-tab-label'], text: 'Checks'},
                                    {tag: 'strong', cls: ['neo-kitchen-sink-tab-value'], text: '100%'}
                                ]
                            }]
                        }
                    }, {
                        module: Component,
                        cls   : ['neo-kitchen-sink-tab-note'],
                        tag   : 'p',
                        text  : 'All light and dark contrast pairs pass AA floors across registered palettes.'
                    }]
                }, {
                    module: Component,
                    cls   : ['neo-kitchen-sink-text'],
                    header: {badgeText: '3', iconCls: 'fa fa-inbox', text: 'Inbox'},
                    text  : '3 unread design updates: density roles merged, TreeGrid card added, and contrast guards verified.'
                }, {
                    module: Component,
                    cls   : ['neo-kitchen-sink-text'],
                    header: {disabled: true, iconCls: 'fa fa-box-archive', text: 'Archive'},
                    text  : 'Archived snapshots remain read-only.'
                }]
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
