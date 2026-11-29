import Container               from '../../../../src/container/Base.mjs';
import HeaderComponent         from './HeaderComponent.mjs';
import HierarchyTreeList       from './HierarchyTreeList.mjs';
import MainContainerController from './MainContainerController.mjs';
import MembersList             from './MembersList.mjs';
import Panel                   from '../../../../src/container/Panel.mjs';
import SearchField             from '../../../../src/form/field/Search.mjs';
import Splitter                from '../../../../src/component/Splitter.mjs';

/**
 * @class Docs.view.classdetails.MainContainer
 * @extends Neo.container.Base
 */
class MainContainer extends Container {
    static config = {
        /**
         * @member {String} className='Docs.view.classdetails.MainContainer'
         * @protected
         */
        className: 'Docs.view.classdetails.MainContainer',
        /**
         * @member {String} ntype='classdetails-maincontainer'
         * @protected
         */
        ntype: 'classdetails-maincontainer',
        /**
         * @member {String[]} baseCls=['neo-docs-classdetails-maincontainer','neo-container']
         */
        baseCls: ['neo-docs-classdetails-maincontainer', 'neo-container'],
        /**
         * @member {Neo.controller.Component} controller=MainContainerController
         * @reactive
         */
        controller: MainContainerController,
        /**
         * @member {Object} layout={ntype: 'vbox', align: 'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * @member {Object|null} structureData=null
         */
        structureData: null,
        /**
         * @member {Array} items=[//...]]
         * @reactive
         */
        items: [{
            ntype    : 'container',
            cls      : ['neo-docs-classdetails-headercontainer'],
            flex     : '1 1 auto',
            layout   : {ntype: 'hbox', align: 'stretch'},
            minHeight: 200,

            items: [{
                module : Panel,
                cls    : ['neo-docs-classdetails-headerpanel', 'neo-panel', 'neo-container'],
                headers: [{
                    dock : 'bottom',
                    cls  : ['neo-docs-member-toolbar'],
                    items: [{
                        ntype       : 'container',
                        cls         : ['neo-docs-member-controls'],
                        itemDefaults: {ntype: 'button'},
                        layout      : {ntype: 'hbox', align: 'center'},
                        items       : [{
                            handler  : 'onScrollIntoView',
                            reference: 'showConfigs',
                            text     : 'Configs'
                        }, {
                            handler  : 'onScrollIntoView',
                            reference: 'showMethods',
                            text     : 'Methods'
                        }, {
                            handler  : 'onScrollIntoView',
                            reference: 'showEvents',
                            text     : 'Events'
                        }, {
                            handler  : 'onScrollIntoView',
                            hidden   : true,
                            reference: 'showCssVariables',
                            text     : 'CSS variables'
                        }]
                    }, {
                        ntype       : 'container',
                        cls         : ['neo-docs-member-controls'],
                        itemDefaults: {ntype: 'button'},
                        layout      : {ntype: 'hbox', align: 'center'},
                        items       : [{
                            module         : SearchField,
                            cls            : ['neo-docs-member-search'],
                            listeners      : {change: 'onSearchFieldChange'},
                            placeholderText: 'Filter Members'
                        }, {
                            checked  : true,
                            handler  : 'onToggleMembers',
                            iconCls  : 'fa fa-check-square',
                            reference: 'showPrivateMembers',
                            text     : 'Private'
                        }, {
                            checked  : true,
                            handler  : 'onToggleMembers',
                            iconCls  : 'fa fa-check-square',
                            reference: 'showProtectedMembers',
                            text     : 'Protected'
                        }, {
                            checked  : true,
                            handler  : 'onToggleMembers',
                            iconCls  : 'fa fa-check-square',
                            reference: 'showStaticMembers',
                            text     : 'Static'
                        }]
                    }]
                }],

                items: [{
                    module: HeaderComponent,
                    flex  : 1,
                    record: '@config:structureData'
                }]
            }, {
                module: Splitter,
                size  : 5
            }, {
                module       : HierarchyTreeList,
                flex         : '0 0 auto',
                minWidth     : 330,
                structureData: '@config:structureData'
            }]
        }, {
            module      : Splitter,
            direction   : 'horizontal',
            resizeTarget: 'previous',
            size        : 5
        }, {
            module   : MembersList,
            flex     : 1,
            listeners: {mutateItems: 'onMutateItems', themeHooksChange: 'onThemeHooksChange'},
            reference: 'classdetails-memberslist'
        }]
    }
}

export default Neo.setupClass(MainContainer);
