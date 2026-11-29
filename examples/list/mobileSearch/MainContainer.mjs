import {isDescriptor, mergeFrom}  from '../../../src/core/ConfigSymbols.mjs';
import Button                     from '../../../src/button/Base.mjs';
import ChipComponent              from '../../../src/component/Chip.mjs';
import ChipList                   from '../../../src/list/Chip.mjs';
import Container                  from '../../../src/container/Base.mjs';
import EmptyState                 from '../../../src/component/EmptyState.mjs';
import Label                      from '../../../src/component/Label.mjs';
import MainContainerController    from './MainContainerController.mjs';
import MainContainerStateProvider from './MainContainerStateProvider.mjs';
import ResultList                 from './ResultList.mjs';
import SearchField                from '../../../src/form/field/Search.mjs';
import ThemeSwitcher              from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar                    from '../../../src/toolbar/Base.mjs';
import Viewport                   from '../../../src/container/Viewport.mjs';

/**
 * @summary Phone-sized place directory with live search, toggleable filter chips, results, and empty-state recovery.
 *
 * @class Neo.examples.list.mobileSearch.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.list.mobileSearch.MainContainer'
         * @protected
         */
        className: 'Neo.examples.list.mobileSearch.MainContainer',
        /**
         * Customization descriptor merged into the filter ChipList item.
         * @member {Object} chipListConfig_
         * @reactive
         */
        chipListConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module      : ChipList,
                bind        : {store: 'stores.chips'},
                cls         : ['neo-mobile-search-chips'],
                displayField: 'label',
                itemDefaults: {
                    closable       : false,
                    iconCls        : null,
                    module         : ChipComponent,
                    useDomListeners: false
                },
                navigator     : {workerKeys: [' ']},
                reference     : 'chipList',
                selectionModel: {
                    ntype        : 'selection-listmodel',
                    listeners    : {selectionChange: 'onChipSelectionChange'},
                    singleSelect : false,
                    toggleOnClick: true
                },
                stacked       : false
            }
        },
        /**
         * @member {String[]} cls=['neo-mobile-search-viewport']
         * @reactive
         */
        cls: ['neo-mobile-search-viewport'],
        /**
         * @member {Neo.controller.Component} controller=MainContainerController
         * @reactive
         */
        controller: MainContainerController,
        /**
         * Customization descriptor merged into the no-results EmptyState item.
         * @member {Object} emptyStateConfig_
         * @reactive
         */
        emptyStateConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module       : EmptyState,
                actionHandler: 'onResetFilters',
                actionText   : 'Reset search & filters',
                bind         : {hidden: data => !data.isEmpty},
                cls          : ['neo-mobile-search-empty'],
                contentAlign : 'center',
                description  : 'Try another keyword or clear the active filter chips.',
                flex         : 1,
                iconCls      : 'fa fa-magnifying-glass',
                reference    : 'emptyState',
                text         : 'No matching places',
                ui           : 'plain'
            }
        },
        /**
         * Keyed child descriptor for the top toolbar, search/chip controls, and results body.
         * @member {Object} items
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                toolbar : {[mergeFrom]: 'toolbarConfig'},
                controls: {
                    module: Container,
                    cls   : ['neo-mobile-search-controls'],
                    flex  : 'none',
                    layout: {ntype: 'vbox', align: 'stretch'},
                    items : {
                        searchField: {[mergeFrom]: 'searchFieldConfig'},
                        chipList   : {[mergeFrom]: 'chipListConfig'},
                        statusRow  : {
                            module: Container,
                            cls   : ['neo-mobile-search-status-row'],
                            flex  : 'none',
                            layout: {ntype: 'hbox', align: 'center'},
                            items : {
                                statusLabel: {
                                    module   : Label,
                                    bind     : {text: data => data.statusText},
                                    cls      : ['neo-mobile-search-status'],
                                    flex     : 1,
                                    reference: 'statusLabel',
                                    role     : 'status'
                                },
                                clearButton: {
                                    module   : Button,
                                    bind     : {hidden: data => !data.hasFilters || data.isEmpty},
                                    handler  : 'onResetFilters',
                                    reference: 'clearButton',
                                    text     : 'Reset',
                                    ui       : 'secondary'
                                }
                            }
                        }
                    }
                },
                body: {
                    module: Container,
                    cls   : ['neo-mobile-search-body'],
                    flex  : 1,
                    layout: {ntype: 'vbox', align: 'stretch'},
                    items : {
                        resultList: {[mergeFrom]: 'resultListConfig'},
                        emptyState: {[mergeFrom]: 'emptyStateConfig'}
                    }
                }
            }
        },
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * Customization descriptor merged into the places ResultList item.
         * @member {Object} resultListConfig_
         * @reactive
         */
        resultListConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module   : ResultList,
                bind     : {hidden: data => data.isEmpty, store: 'stores.places'},
                flex     : 1,
                reference: 'resultList'
            }
        },
        /**
         * Customization descriptor merged into the search field item.
         * @member {Object} searchFieldConfig_
         * @reactive
         */
        searchFieldConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module         : SearchField,
                clearable      : true,
                listeners      : {change: 'onSearchChange'},
                placeholderText: 'Search places, areas or tags',
                reference      : 'searchField'
            }
        },
        /**
         * @member {Neo.state.Provider} stateProvider=MainContainerStateProvider
         * @reactive
         */
        stateProvider: MainContainerStateProvider,
        /**
         * Customization descriptor merged into the top app bar item.
         * @member {Object} toolbarConfig_
         * @reactive
         */
        toolbarConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Toolbar,
                cls   : ['neo-mobile-search-toolbar'],
                flex  : 'none',
                items : [{
                    module: Label,
                    cls   : ['neo-mobile-search-title'],
                    text  : 'Nearby places'
                }, '->', {
                    module   : ThemeSwitcher,
                    reference: 'themeSwitcher',
                    showText : false,
                    ui       : 'secondary'
                }]
            }
        }
    }
}

export default Neo.setupClass(MainContainer);
