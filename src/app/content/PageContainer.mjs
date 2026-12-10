import {isDescriptor, mergeFrom} from '../../core/ConfigSymbols.mjs';
import Component                 from './Component.mjs';
import Container                 from '../../container/Base.mjs';
import Toolbar                   from '../../toolbar/Base.mjs';

/**
 * @summary Main landmark containing an article and its page navigation.
 *
 * @class Neo.app.content.PageContainer
 * @extends Neo.container.Base
 */
class PageContainer extends Container {
    static config = {
        /**
         * @member {String} className='Neo.app.content.PageContainer'
         * @protected
         */
        className: 'Neo.app.content.PageContainer',
        /**
         * @member {String[]} baseCls=['neo-app-content-page-container','neo-container']
         * @protected
         */
        baseCls: ['neo-app-content-page-container', 'neo-container'],
        /**
         * @member {Object} bind
         */
        bind: {
            nextPageRecord    : data => data.nextPageRecord,
            previousPageRecord: data => data.previousPageRecord
        },
        /**
         * @member {String} buttonTextField='name'
         */
        buttonTextField: 'name',
        /**
         * @member {Object} contentConfig_
         * @reactive
         */
        contentConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Component
            }
        },
        /**
         * @member {Object} items
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                content: {
                    [mergeFrom]: 'contentConfig',
                    reference  : 'content',
                    weight     : 10
                },
                toolbar: {
                    module: Toolbar,
                    flex  : 'none',
                    cls   : ['content-bottom-toolbar'],
                    layout: 'grid',
                    tag   : 'nav',
                    weight: 20,
                    items : {
                        'prev-page-button': {
                            cls      : ['content-bottom-toolbar-previous'],
                            handler  : 'onPreviousPageButtonClick',
                            hidden   : true,
                            iconCls  : 'fa fa-chevron-left',
                            reference: 'prev-page-button',
                            ui       : 'secondary'
                        },
                        'next-page-button': {
                            cls         : ['content-bottom-toolbar-next'],
                            handler     : 'onNextPageButtonClick',
                            hidden      : true,
                            iconCls     : 'fa fa-chevron-right',
                            iconPosition: 'end',
                            reference   : 'next-page-button',
                            ui          : 'secondary'
                        }
                    }
                }
            }
        },
        /**
         * @member {Object} nextPageRecord_=null
         * @reactive
         */
        nextPageRecord_: null,
        /**
         * @member {Object} previousPageRecord_=null
         * @reactive
         */
        previousPageRecord_: null,
        /**
         * The primary content landmark shared by Learn and News pages.
         * @member {String} tag='main'
         */
        tag: 'main'
    }

    /**
     * Convenience shortcut
     * @member {Neo.button.Base} nextPageButton
     */
    get nextPageButton() {
        return this.getReference('next-page-button')
    }

    /**
     * Convenience shortcut
     * @member {Neo.button.Base} prevPageButton
     */
    get prevPageButton() {
        return this.getReference('prev-page-button')
    }

    /**
     * Triggered after the nextPageRecord config got changed
     * @param {Object} value
     * @param {Object} [oldValue]
     */
    afterSetNextPageRecord(value, oldValue) {
        let me = this;

        if (me.nextPageButton) {
            if (value) {
                me.nextPageButton.set({hidden: false, text: value[me.buttonTextField]})
            } else {
                me.nextPageButton.hidden = true
            }
        }
    }

    /**
     * Triggered after the previousPageRecord config got changed
     * @param {Object} value
     * @param {Object} [oldValue]
     */
    afterSetPreviousPageRecord(value, oldValue) {
        let me = this;

        if (me.prevPageButton) {
            if (value) {
                me.prevPageButton.set({hidden: false, text: value[me.buttonTextField]})
            } else {
                me.prevPageButton.hidden = true
            }
        }
    }

    /**
     * @summary Syncs previous and next page button labels from initial bound records.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        if (me.nextPageRecord) {
            me.afterSetNextPageRecord(me.nextPageRecord)
        }

        if (me.previousPageRecord) {
            me.afterSetPreviousPageRecord(me.previousPageRecord)
        }
    }
}

export default Neo.setupClass(PageContainer);
