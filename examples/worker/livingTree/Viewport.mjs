import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import DeskCoordinator           from './DeskCoordinator.mjs';
import Slider                    from '../../../src/component/Slider.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import TicketCard                from './TicketCard.mjs';
import TreeCanvas                from './TreeCanvas.mjs';
import ViewportController        from './ViewportController.mjs';
import ViewportStateProvider     from './ViewportStateProvider.mjs';

/**
 * @summary The Living Tree: seven years of this repository, with a light for every ticket and every pull request.
 *
 * The tree stands on the desktop and not in the page, so a second window shows more of the same tree. The first window tells what one
 * sees and has the slider. Another one only looks.
 * @class Neo.examples.worker.livingTree.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.Viewport'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.Viewport',
        /**
         * @member {String[]} cls=['living-tree']
         * @reactive
         */
        cls: ['living-tree'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * Optional overrides for the controls under the tree.
         * @member {Object} controlsConfig_
         * @reactive
         */
        controlsConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {cls: ['living-tree-controls']}
        },
        /**
         * Whether this is the window with the words and the slider.
         * @member {Boolean} isMain_=true
         * @reactive
         */
        isMain_: true,
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                tree: {
                    module     : TreeCanvas,
                    [mergeFrom]: 'treeConfig',
                    bind       : {graphFocus: ({chosen}) => chosen === null ? null : {nodes: [chosen]}, isMain: 'isMain', time: 'time'},
                    listeners  : {groundClick: 'onCloseClick', join: 'onJoin', nodeClick: 'onNodeClick'},
                    reference  : 'tree',
                    stage      : 'stage',
                    weight     : 10
                },
                stage: {
                    module   : Component,
                    bind     : {hidden: ({isMain}) => !isMain},
                    cls      : ['living-tree-stage'],
                    reference: 'stage',
                    weight   : 20
                },
                story: {
                    module     : Container,
                    [mergeFrom]: 'storyConfig',
                    bind       : {hidden: ({isMain}) => !isMain},
                    layout     : 'base',
                    tag        : 'header',
                    weight     : 30,

                    items: [{
                        module: Component,
                        tag   : 'h1',
                        text  : 'The Living Tree'
                    }, {
                        module: Component,
                        tag   : 'p',
                        text  : 'Every ticket and every pull request of Neo.mjs, the software that runs this page, is one light in this tree. Height is time.'
                    }, {
                        module: Component,
                        cls   : ['living-tree-more'],
                        tag   : 'p',
                        text  : 'The trunk is the work of six years, most of it by one person. In April 2026 a team of AI maintainers joined. Each of them has a bough, and so has the community. The roots are the source code, with a light per file.'
                    }, {
                        module: Component,
                        bind  : {text: 'dateText'},
                        cls   : ['living-tree-date']
                    }, {
                        module: Container,
                        bind  : {hidden: ({count}) => !count},
                        cls   : ['living-tree-count'],
                        layout: 'base',
                        tag   : 'p',

                        items: [{
                            module: Component,
                            bind  : {text: ({countText}) => `${countText} lights`},
                            cls   : ['living-tree-sum'],
                            tag   : 'span'
                        }, {
                            module: Component,
                            bind  : {text: ({ticketText}) => `${ticketText} tickets`},
                            cls   : ['living-tree-ticket'],
                            tag   : 'span'
                        }, {
                            module: Component,
                            bind  : {text: ({pullText}) => `${pullText} pull requests`},
                            cls   : ['living-tree-pull'],
                            tag   : 'span'
                        }, {
                            module: Component,
                            bind  : {text: ({openText}) => `${openText} still open`},
                            cls   : ['living-tree-open'],
                            tag   : 'span'
                        }]
                    }, {
                        module: Component,
                        bind  : {
                            text: ({asOf, isBlocked}) => isBlocked ? 'The browser kept the second window closed. Allow pop-ups for this page, and try again.' :
                                `Turn the tree, come closer, and pick a light to see what it was.${asOf && ` The history ends on ${asOf}.`}`
                        },
                        cls: ['living-tree-hint'],
                        tag: 'p'
                    }]
                },
                caption: {
                    module: Component,
                    bind  : {hidden: 'isMain'},
                    cls   : ['living-tree-caption'],
                    tag   : 'p',
                    text  : 'It\'s the same tree. Move this window around, and the tree stays where it is.',
                    weight: 35
                },
                card: {
                    module: TicketCard,
                    weight: 40
                },
                themes: {
                    module     : ThemeSwitcher,
                    bind       : {hidden: ({isMain}) => !isMain},
                    cls        : ['living-tree-themes'],
                    showText   : false,
                    themeLabels: {
                        'neo-theme-vega-dark' : 'Night',
                        'neo-theme-vega-light': 'Day'
                    },
                    weight     : 50
                },
                controls: {
                    module     : Container,
                    [mergeFrom]: 'controlsConfig',
                    bind       : {hidden: ({isMain}) => !isMain},
                    layout     : 'base',
                    tag        : 'footer',
                    weight     : 60,

                    items: [{
                        module : Button,
                        handler: 'onGrowClick',

                        bind: {
                            iconCls: ({isGrowing}) => isGrowing ? 'fa fa-pause' : 'fa fa-seedling',
                            text   : ({isGrowing}) => isGrowing ? 'Pause' : 'Let it grow'
                        }
                    }, {
                        module   : Slider,
                        ariaLabel: 'The day that is shown',
                        largeStep: .05,
                        maxValue : 1,
                        minValue : 0,
                        snapMode : 'continuous',
                        step     : .005,

                        bind: {
                            marks: 'marks',
                            value: {key: 'time', twoWay: true}
                        },

                        valueTextFormatter: ({component, value}) => component.getStateProvider().getParent().dateText(value)
                    }, {
                        module : Button,
                        cls    : ['living-tree-window-button'],
                        handler: 'onOpenWindowClick',
                        iconCls: 'fa fa-window-restore',
                        text   : 'Open a second window'
                    }]
                }
            }
        },
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * @member {Neo.state.Provider} stateProvider=ViewportStateProvider
         * @reactive
         */
        stateProvider: ViewportStateProvider,
        /**
         * Optional overrides for the words beside the tree.
         * @member {Object} storyConfig_
         * @reactive
         */
        storyConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {cls: ['living-tree-story']}
        },
        /**
         * Optional overrides for the tree.
         * @member {Object|null} treeConfig_=null
         * @reactive
         */
        treeConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        }
    }

    /**
     * Triggered after the isMain config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsMain(value, oldValue) {
        this.setState('isMain', value)
    }

    /**
     * @summary A window that only looks has the day or the night of the one it came from.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me    = this,
            owner = !me.isMain && DeskCoordinator.getOwnerViewport();

        me.isMain ? DeskCoordinator.setOwnerViewport(me) : owner && me.observeConfig(owner, 'theme', theme => {me.theme = theme})
    }
}

export default Neo.setupClass(Viewport);
