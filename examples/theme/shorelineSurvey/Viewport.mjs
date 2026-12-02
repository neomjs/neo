import Button                                  from '../../../src/button/Base.mjs';
import ThemeSwitcher                           from '../../../src/button/ThemeSwitcher.mjs';
import Component                               from '../../../src/component/Base.mjs';
import Container                               from '../../../src/container/Base.mjs';
import BaseViewport                            from '../../../src/container/Viewport.mjs';
import StateProvider                           from '../../../src/state/Provider.mjs';
import {chartMarkup, profileMarkup, TRANSECTS} from './chart.mjs';

/**
 * @summary Links the shoreline chart, transect log and depth profile through one local survey selection.
 * @class Neo.examples.theme.shorelineSurvey.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /** @member {String} className='Neo.examples.theme.shorelineSurvey.Viewport' */
        className: 'Neo.examples.theme.shorelineSurvey.Viewport',
        /**
         * @member {String[]} cls=['shore-desk']
         */
        cls: ['shore-desk'],
        /** @member {Object[]} items Chart, transect log and depth profile. */
        items: [{
            module: Container,
            cls   : ['shore-shell'],
            layout: 'base',
            items : [{
                module: Container,
                cls   : ['shore-header'],
                layout: 'base',
                items : [{
                    module: Container,
                    layout: 'base',
                    items : [{
                        module: Component,
                        tag   : 'h1',
                        text  : 'Shoreline Survey'
                    }, {
                        module: Component,
                        cls   : ['shore-intro'],
                        text  : 'Choose a transect to compare the coast and the seafloor at North Reach.'
                    }]
                }, {
                    module     : ThemeSwitcher,
                    themeLabels: {
                        'neo-theme-euclid-light': 'Margin Rule Light',
                        'neo-theme-euclid-dark' : 'Margin Rule Dark'
                    }
                }]
            }, {
                module: Container,
                cls   : ['shore-workspace'],
                layout: 'base',
                items : [{
                    module: Container,
                    cls   : ['shore-panel', 'shore-map-panel'],
                    layout: 'base',
                    items : [{
                        module: Container,
                        cls   : ['shore-panel-header'],
                        layout: 'base',
                        items : [{
                            module: Component,
                            tag   : 'h2',
                            text  : 'Survey chart'
                        }, {
                            module : Button,
                            cls    : ['shore-soundings-button'],
                            text   : 'Soundings',
                            bind   : {pressed: 'showSoundings'},
                            handler: ({component}) => component.up('viewport').toggleSoundings()
                        }]
                    }, {
                        module: Container,
                        cls   : ['shore-map-frame'],
                        layout: 'base',
                        items : [{
                            module: Component,
                            cls   : ['shore-chart-holder'],
                            bind  : {html: data => chartMarkup(data.activeIndex, data.showSoundings)}
                        }, ...TRANSECTS.map(({id, name, to}, index) => ({
                            module   : Button,
                            cls      : ['shore-map-button'],
                            text     : id,
                            ariaLabel: 'Select ' + name + ' on the chart',
                            style    : {left: to[0] / 960 * 100 + '%', top: to[1] / 560 * 100 + '%'},
                            bind     : {pressed: data => data.activeIndex === index},
                            handler  : ({component}) => component.up('viewport').selectTransect(index)
                        }))]
                    }, {
                        module: Component,
                        cls   : ['shore-map-note'],
                        text  : 'Illustrative survey · Soundings in metres'
                    }]
                }, {
                    module: Container,
                    cls   : ['shore-panel', 'shore-log'],
                    layout: 'base',
                    items : [{
                        module: Component,
                        tag   : 'h2',
                        text  : 'Transect log'
                    }, ...TRANSECTS.map((transect, index) => ({
                        module   : Button,
                        cls      : ['shore-log-button'],
                        text     : transect.id + '   ' + transect.name,
                        ariaLabel: transect.name,
                        bind     : {pressed: data => data.activeIndex === index},
                        handler  : ({component}) => component.up('viewport').selectTransect(index)
                    })), {
                        module: Component,
                        tag   : 'h3',
                        cls   : ['shore-active-name'],
                        bind  : {text: data => TRANSECTS[data.activeIndex].name}
                    }, {
                        module: Container,
                        cls   : ['shore-metrics'],
                        layout: 'base',
                        items : [{
                            module: Container,
                            layout: 'base',
                            items : [{
                                module: Component,
                                cls   : ['shore-metric'],
                                bind  : {
                                    text: data => {
                                        const {from, to} = TRANSECTS[data.activeIndex];

                                        return (Math.hypot(to[0] - from[0], to[1] - from[1]) / 60).toFixed(2) + ' km'
                                    }
                                }
                            }, {module: Component, cls: ['shore-metric-caption'], text: 'Distance'}]
                        }, {
                            module: Container,
                            layout: 'base',
                            items : [{
                                module: Component,
                                cls   : ['shore-metric'],
                                bind  : {text: data => Math.max(...TRANSECTS[data.activeIndex].depths) + ' m'}
                            }, {module: Component, cls: ['shore-metric-caption'], text: 'Maximum depth'}]
                        }]
                    }]
                }, {
                    module: Container,
                    cls   : ['shore-panel', 'shore-profile-panel'],
                    layout: 'base',
                    items : [{
                        module: Container,
                        cls   : ['shore-panel-header'],
                        layout: 'base',
                        items : [{
                            module: Component, tag: 'h2', text: 'Depth profile'
                        }, {
                            module: Component,
                            cls   : ['shore-profile-name'],
                            bind  : {text: data => TRANSECTS[data.activeIndex].name}
                        }]
                    }, {
                        module: Component,
                        cls   : ['shore-profile-holder'],
                        bind  : {html: data => profileMarkup(data.activeIndex)}
                    }]
                }]
            }]
        }],
        /** @member {String} layout='base' */
        layout: 'base',
        /** @member {Object} stateProvider */
        stateProvider: {
            module: StateProvider,
            data  : {activeIndex: 1, showSoundings: true}
        }
    }

    /**
     * @summary Shares the active transect between the map, log and profile.
     * @param {Number} index Index into the fixed survey transects.
     */
    selectTransect(index) {
        this.getStateProvider().setData('activeIndex', index)
    }

    /**
     * @summary Toggles numeric depth soundings on the chart.
     */
    toggleSoundings() {
        const provider = this.getStateProvider();

        provider.setData('showSoundings', !provider.getData('showSoundings'))
    }
}

export default Neo.setupClass(Viewport);
