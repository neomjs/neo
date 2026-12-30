import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import DeskCoordinator           from './DeskCoordinator.mjs';
import Segmented                 from '../../../src/button/Segmented.mjs';
import Slider                    from '../../../src/component/Slider.mjs';
import SolarCanvas               from './SolarCanvas.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import ViewportController        from './ViewportController.mjs';
import Orbit                     from './Orbit.mjs';
import ViewportStateProvider     from './ViewportStateProvider.mjs';

/**
 * @summary The solar system laid across every open window: planets on one shared desk, one day for all of them.
 *
 * The canvas in each window shows its own part of the desk; dragging windows apart reveals the outer planets and
 * "Open a window" puts the next one to the right. The slider, the keyboard and the run button move the day, and
 * switching to true distances shows how far the real solar system reaches. A click on a planet tells its distance
 * from Earth and the Sun today, and how long its light takes to reach us.
 *
 * The day lives once in the shared `ViewportStateProvider`, and the windows share one `DeskCoordinator`.
 *
 * @class Neo.examples.worker.solarSystem.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.solarSystem.Viewport'
         * @protected
         */
        className: 'Neo.examples.worker.solarSystem.Viewport',
        /**
         * Optional overrides for the controls bar.
         * @member {Object} controlsConfig_
         * @reactive
         */
        controlsConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {cls: ['solar-controls']}
        },
        /**
         * @member {String[]} cls=['solar-system']
         * @reactive
         */
        cls: ['solar-system'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * True for the window that opened the desk and owns the shared provider.
         * @member {Boolean} isOwner=true
         */
        isOwner: true,
        /**
         * Optional overrides for the stage holding the canvas and its overlay words.
         * @member {Object} stageConfig_
         * @reactive
         */
        stageConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {cls: ['solar-stage']}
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
                stage: {
                    module     : Container,
                    [mergeFrom]: 'stageConfig',
                    layout     : 'base',
                    weight     : 10,

                    items: {
                        canvas: {
                            module   : SolarCanvas,
                            flex     : 1,
                            listeners: {
                                solarCanvasReady: 'onCanvasReady',
                                solarPick       : 'onCanvasPick',
                                solarRectChange : 'onCanvasRectChange'
                            },
                            reference: 'canvas'
                        },
                        header: {
                            module: Container,
                            cls   : ['solar-header'],
                            layout: 'base',
                            tag   : 'header',

                            items: [{
                                module: Component,
                                tag   : 'h1',
                                text  : 'The Solar System'
                            }, {
                                module: Component,
                                bind  : {text: 'introText'},
                                tag   : 'p'
                            }, {
                                module: Component,
                                bind  : {text: 'scaleNote'},
                                cls   : ['solar-scale-note'],
                                tag   : 'p'
                            }]
                        }
                    }
                },
                controls: {
                    module     : Container,
                    [mergeFrom]: 'controlsConfig',
                    layout     : 'base',
                    tag        : 'footer',
                    weight     : 20,

                    items: [{
                        module: Container,
                        cls   : ['solar-day-row'],
                        layout: 'base',

                        items: [{
                            module : Button,
                            handler: 'onPlayClick',

                            bind: {
                                iconCls: ({playing}) => playing ? 'fa fa-pause' : 'fa fa-play',
                                text   : ({playing}) => playing ? 'Pause' : 'Run'
                            }
                        }, {
                            module   : Slider,
                            ariaLabel: 'Day',
                            largeStep: 30,
                            maxValue : Orbit.range.to,
                            minValue : Orbit.range.from,
                            showFill : false,
                            snapMode : 'continuous',
                            step     : 1,
                            value    : Orbit.julianDay(new Date()),

                            bind: {
                                value: {key: 'day', twoWay: true}
                            },

                            valueTextFormatter: ({value}) => Orbit.formatJulianDay(value)
                        }, {
                            module   : Component,
                            bind     : {text: 'dayText'},
                            cls      : ['solar-day'],
                            reference: 'day',
                            tag      : 'p',
                            vdom     : {'aria-live': 'polite'}
                        }]
                    }, {
                        module: Container,
                        cls   : ['solar-actions'],
                        layout: 'base',

                        items: [{
                            module : Button,
                            handler: 'onTodayClick',
                            text   : 'Today'
                        }, {
                            module   : Segmented,
                            ariaLabel: 'Distances',
                            bind     : {value: 'scaleMode'},
                            choices  : [
                                {text: 'Visible distances', value: 'visible'},
                                {text: 'True distances',    value: 'true'}
                            ],
                            listeners: {change: 'onScaleChange'}
                        }, {
                            module   : Button,
                            handler  : 'onOpenWindowClick',
                            iconCls  : 'fa fa-window-restore',
                            reference: 'open-window',
                            text     : 'Open a window'
                        }, {
                            module: Component,
                            bind  : {text: 'selectedText'},
                            cls   : ['solar-selection'],
                            tag   : 'p',
                            vdom  : {'aria-live': 'polite'}
                        }, {
                            module  : ThemeSwitcher,
                            showText: false
                        }]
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
        stateProvider: ViewportStateProvider
    }

    /**
     * Removes this window's visibility listener before tearing down.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me  = this,
            app = me.app;

        app?.un('visibilitychange', me.onWindowVisibility, me);
        super.destroy(...args)
    }

    /**
     * @summary Subscribes the page-wide keydown listener before construction finishes.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{keydown: me.onDocumentKeyDown, scope: me, vnodeId: 'document.body'}])
    }

    /**
     * @summary Attaches the shared provider to the desk coordinator, watches visibility and records the starting state.
     * @protected
     */
    onConstructed() {
        let me       = this,
            app      = me.app,
            provider = me.getStateProvider().getRootProvider();

        // An owner always opens on today, before its children read the bound day.
        if (me.isOwner) {
            provider.today()
        }

        super.onConstructed();

        DeskCoordinator.attachProvider(provider);
        app?.on('visibilitychange', me.onWindowVisibility, me);

        me.syncVisibility(Neo.currentWorker?.hiddenTick?.isHidden?.(me.windowId))
    }

    /**
     * @summary Tells the shared provider when this window is hidden or shown.
     * @param {Object} data
     * @param {Boolean} data.hidden
     */
    onWindowVisibility({hidden}) {
        this.syncVisibility(Boolean(hidden))
    }

    /**
     * @summary Moves the day with the keyboard: arrows by one day (Shift by a year), PageUp/PageDown by a month.
     * @param {Object} data
     * @param {String} data.key
     * @param {Boolean} data.shiftKey
     * @returns {Boolean} True when this page handled the key
     */
    handleKeyDown(data) {
        return Boolean(this.getController()?.onViewportKeyDown?.(data))
    }

    /**
     * @summary Page-wide keydown listener: delegates to the controller unless a slider, field or editable owns the key.
     * @param {Object} data
     * @param {String} data.key
     * @param {Boolean} data.shiftKey
     * @param {Object[]} [data.path] Serialized DOM path from the event target
     */
    onDocumentKeyDown(data) {
        let owns = data.path?.some(node =>
                node.role === 'slider' ||
                node.cls?.includes('neo-slider-thumb') ||
                node.tagName === 'input' || node.tagName === 'textarea' || node.tagName === 'select' ||
                node.isContentEditable);

        if (owns || !this.handleKeyDown(data)) {
            return
        }

        data.cancelBubble = true
    }

    /**
     * @summary Records this window's visibility on the root provider.
     * @param {Boolean} hidden
     * @protected
     */
    syncVisibility(hidden) {
        this.getStateProvider().getRootProvider().setVisibility({hidden, windowId: this.windowId})
    }
}

export default Neo.setupClass(Viewport);
