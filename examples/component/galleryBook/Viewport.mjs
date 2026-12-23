import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Segmented                 from '../../../src/button/Segmented.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import Component                 from '../../../src/component/Base.mjs';
import GalleryBook               from '../../../src/component/GalleryBook.mjs';
import Container                 from '../../../src/container/Base.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';
import ViewportController        from './ViewportController.mjs';

/**
 * @summary Standalone showcase host for `Neo.component.GalleryBook`, loading versioned illustrated editions,
 * synchronizing page URLs with browser history, and resolving themed launch targets for the active build.
 *
 * @class Neo.examples.component.galleryBook.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.galleryBook.Viewport'
         * @protected
         */
        className: 'Neo.examples.component.galleryBook.Viewport',
        /**
         * Optional overrides merged into the hosted `Neo.component.GalleryBook` child.
         * @member {Object|null} bookConfig_=null
         * @reactive
         */
        bookConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {String[]} cls=['neo-gallery-book-example']
         * @reactive
         */
        cls: ['neo-gallery-book-example'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * Optional overrides merged into the example header container.
         * @member {Object} headerConfig_
         * @reactive
         */
        headerConfig_: {
            [isDescriptor]: true,
            merge         : 'deepArrays',
            value         : {
                cls: ['neo-gallery-book-example-header']
            }
        },
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                header: {
                    module     : Container,
                    [mergeFrom]: 'headerConfig',
                    layout     : 'base',
                    reference  : 'header',
                    tag        : 'header',
                    weight     : 10,

                    items: [{
                        module: Container,
                        cls   : ['neo-gallery-book-example-heading'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            bind  : {text: 'editionTitle'},
                            cls   : ['neo-gallery-book-example-title'],
                            tag   : 'h1'
                        }, {
                            module: Component,
                            bind  : {text: 'editionSummary'},
                            cls   : ['neo-gallery-book-example-subtitle'],
                            tag   : 'p'
                        }]
                    }, {
                        module: Container,
                        layout: 'hbox',
                        tag   : 'nav',
                        vdom  : {'aria-label': 'Editions'},
                        items : [
                            ['preview-01', 'Preview 01'],
                            ['working-light', 'Working Light'],
                            ['engine-14-2', 'Neo.mjs 14.2'],
                            ['engine-14-3', 'Neo.mjs 14.3']
                        ].map(([slug, text]) => ({
                            module: Button,
                            bind  : {
                                ariaCurrent: data => data.editionSlug === slug ? 'page' : null,
                                url        : data => '?edition=' + slug + (data.routeTheme ? '&theme=' + encodeURIComponent(data.routeTheme) : '')
                            },
                            text,
                            ui       : 'ghost',
                            urlTarget: null
                        }))
                    }, {
                        module: Container,
                        cls   : ['neo-gallery-book-example-actions'],
                        layout: 'base',

                        items: [{
                            module   : Segmented,
                            ariaLabel: 'Cover binding',
                            bind     : {value: 'coverStyle'},
                            choices  : [
                                {value: 'cloth',   text: 'Cloth'},
                                {value: 'leather', text: 'Leather'},
                                {value: 'quarter', text: 'Quarter'},
                                {value: 'swiss',   text: 'Swiss'},
                                {value: 'jacket',  text: 'Jacket'}
                            ],
                            cls      : ['neo-gallery-book-cover-switcher'],
                            listeners: {change: 'onCoverStyleChange'},
                            reference: 'cover-switcher'
                        }, {
                            module  : ThemeSwitcher,
                            showText: false
                        }]
                    }]
                },
                main: {
                    module   : Container,
                    cls      : ['neo-gallery-book-example-main'],
                    layout   : 'base',
                    reference: 'main',
                    tag      : 'main',
                    weight   : 20,

                    items: {
                        book: {
                            module     : GalleryBook,
                            [mergeFrom]: 'bookConfig',
                            bind       : {hidden: data => !data.ready},
                            listeners  : {changePage: 'onBookChangePage'},
                            reference  : 'book',
                            weight     : 10
                        },
                        statusPanel: {
                            module   : Container,
                            bind     : {hidden: data => !data.status},
                            cls      : ['neo-gallery-book-example-status'],
                            layout   : 'base',
                            reference: 'status-panel',
                            weight   : 20,

                            items: [{
                                module: Component,
                                bind  : {text: 'status'},
                                cls   : ['neo-gallery-book-example-status-text'],
                                role  : 'status',
                                tag   : 'p'
                            }, {
                                module: Container,
                                bind  : {hidden: data => !data.failed},
                                cls   : ['neo-gallery-book-example-status-actions'],
                                layout: 'base',

                                items: [{
                                    module : Button,
                                    handler: 'onRetryEdition',
                                    text   : 'Retry edition'
                                }, {
                                    module : Button,
                                    bind   : {hidden: data => data.isDefaultEdition},
                                    handler: 'onOpenDefaultEdition',
                                    text   : 'Open Preview 01'
                                }]
                            }]
                        }
                    }
                }
            }
        },
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * @member {Object} stateProvider
         * @reactive
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                coverStyle      : 'cloth',
                editionLabel    : 'Preview 01',
                editionSlug     : null,
                editionSummary  : 'Loading illustrated edition…',
                editionTitle    : 'Gallery Book',
                failed          : false,
                isDefaultEdition: true,
                ready           : false,
                routeTheme      : null,
                status          : 'Loading illustrated edition…'
            }
        }
    }
}

export default Neo.setupClass(Viewport);
