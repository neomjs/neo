import BaseViewport          from '../../../src/container/Viewport.mjs';
import Button                from '../../../src/button/Base.mjs';
import Component             from '../../../src/component/Base.mjs';
import Container             from '../../../src/container/Base.mjs';
import Slider                from '../../../src/component/Slider.mjs';
import ThemeSwitcher         from '../../../src/button/ThemeSwitcher.mjs';
import ViewportController    from './ViewportController.mjs';
import ViewportStateProvider from './ViewportStateProvider.mjs';
import Workspace             from './Workspace.mjs';

/**
 * @summary The earthquakes of a month on one globe and a grid beside it.
 *
 * The globe draws the coastlines and each quake of the USGS month feed as a light inside it, sized by strength and
 * coloured by depth, with the depth exaggerated by {@link Neo.examples.worker.earthquakes.Globe#depthExaggeration}.
 * A slider winds the month, a button winds it in twenty seconds, and a filter for strength narrows both views at
 * once because both read the store's filters. A quake chosen in the grid is flown to on the globe, and a light
 * clicked on the globe is chosen in the grid. New quakes arrive on a timer, glow once and are announced politely.
 * Without a network the page shows the saved sample and names the day it is from.
 *
 * The two views live in a {@link Neo.examples.worker.earthquakes.Workspace} dock, so either can be popped out into a
 * window of its own and follows the same provider there. A window opened for a popped-out pane (the page's URL
 * carries `?tearout=`) mounts nothing: the workspace moves the live pane into it.
 *
 * @class Neo.examples.worker.earthquakes.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.Viewport'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.Viewport',
        /**
         * @member {String[]} cls=['earthquakes']
         * @reactive
         */
        cls: ['earthquakes'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * @member {Neo.state.Provider} stateProvider=ViewportStateProvider
         * @reactive
         */
        stateProvider: ViewportStateProvider
    }

    /**
     * @summary The title, the strength filter, the wind button and the moment it rests at.
     * @returns {Object}
     */
    createBar() {
        return {
            module: Container,
            cls   : ['earthquakes-bar'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},

            items: [{
                module  : Container,
                cls     : ['earthquakes-brand'],
                flex    : 1,
                minWidth: 180,
                layout  : {ntype: 'vbox', align: 'stretch'},
                items   : [{
                    module: Component,
                    tag   : 'h1',
                    text  : 'The earthquakes of a month'
                }, {
                    module: Component,
                    bind  : {text: 'sourceText'},
                    cls   : ['earthquakes-source'],
                    tag   : 'p'
                }]
            }, {
                module            : Slider,
                ariaLabel         : 'Strength: magnitude and above',
                cls               : ['earthquakes-strength'],
                largeStep         : 1,
                minValue          : 2.5,
                maxValue          : 7,
                step              : 0.5,
                snapMode          : 'step',
                valueTextFormatter: ({value}) => `Magnitude ${value} and above`,
                listeners         : {change: 'onMagnitudeChange'},
                bind              : {value: 'minMagnitude'}
            }, {
                module: Container,
                cls   : ['earthquakes-wind'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center'},
                items : [{
                    module   : Button,
                    handler  : 'onWindClick',
                    reference: 'wind',
                    bind     : {
                        iconCls: ({playing}) => playing ? 'fa-solid fa-pause' : 'fa-solid fa-play',
                        text   : ({playing}) => playing ? 'Hold the month' : 'Wind the month'
                    }
                }]
            }, {
                module: Container,
                cls   : ['earthquakes-moment-row'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center'},

                items: [{
                    module: Component,
                    cls   : ['earthquakes-label'],
                    tag   : 'span',
                    text  : 'Moment'
                }, {
                    module            : Slider,
                    ariaLabel         : 'Moment of the month',
                    cls               : ['earthquakes-moment-slider'],
                    largeStep         : 0.1,
                    maxValue          : 1,
                    minValue          : 0,
                    snapMode          : 'continuous',
                    step              : 0.001,
                    listeners         : {change: 'onMomentChange'},
                    valueTextFormatter: ({component, value}) => {
                        let provider = component.getStateProvider();

                        return ViewportStateProvider.formatMoment(
                            provider.getData('from') + value * (provider.getData('end') - provider.getData('from')),
                            provider.getData('from')
                        )
                    },
                    bind     : {value: 'momentFraction'}
                }, {
                    module: Component,
                    cls   : ['earthquakes-moment'],
                    tag   : 'p',
                    bind  : {text: 'momentText'}
                }]
            }, {
                module  : ThemeSwitcher,
                showText: false
            }]
        }
    }

    /**
     * @summary How many quakes the filter keeps, the chosen quake and the polite line for new arrivals.
     * @returns {Object}
     */
    createFoot() {
        return {
            module: Container,
            cls   : ['earthquakes-foot'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [{
                module: Component,
                cls   : ['earthquakes-foot-count'],
                bind  : {text: 'countText'}
            }, {
                module: Component,
                role  : 'status',
                cls   : ['earthquakes-announce'],
                vdom  : {'aria-live': 'polite', 'aria-atomic': 'true'},
                bind  : {text: 'announcement'}
            }, {
                module: Component,
                cls   : ['earthquakes-chosen'],
                flex  : 1,
                bind  : {text: 'chosenText'}
            }]
        }
    }

    /**
     * @summary Wears the theme of the page whose pane this torn-out window shows, now and whenever it changes.
     * @param {Neo.examples.worker.earthquakes.Viewport} owner
     */
    followTheme(owner) {
        let me = this;

        me.theme = owner.getTheme();
        me.observeConfig(owner, 'theme', theme => { if (theme) me.theme = theme })
    }

    /**
     * @summary Builds the header, the dock workspace and the footer in the page's own window, or leaves a tear-out
     * window empty and follows the owner's theme; starts reading the data once the page stands.
     * @returns {Promise<void>}
     * @protected
     */
    async onConstructed() {
        let me = this;

        super.onConstructed();

        let {windowId} = me, [url, dimensions] = await Promise.all([
            Neo.Main.getByPath({path: 'document.URL', windowId}),
            Neo.Main.getWindowData({windowId})
        ]);

        if (me.isDestroyed) return;

        if (new URL(url).searchParams.has('tearout')) {
            me.addCls('earthquakes-target');

            let route = dimensions?.nativeRoute,
                owner = route?.targetWindowId === windowId && Neo.apps[route.ownerWindowId]?.mainView;

            owner instanceof Viewport && me.followTheme(owner);

            return
        }

        let compact   = (dimensions?.innerWidth ?? 1440) < 760,
            workspace = Workspace.takeRetained(windowId);

        workspace?.nativeWindows.ownerEntries(workspace.id).forEach(([, {windowId: other}]) =>
            Neo.apps[other]?.mainView?.followTheme(me));

        me.add([me.createBar(), workspace ?? {
            module: Workspace, flex: 1, reference: 'workspace', compact,
            ...(compact && {enableDockTearOutLifecycle: false})
        }, me.createFoot()]);

        let provider = me.getStateProvider();

        provider.load().then(() => {
            if (!me.isDestroyed && provider.getData('live')) {
                provider.watch()
            }
        })
    }
}

export default Neo.setupClass(Viewport);
