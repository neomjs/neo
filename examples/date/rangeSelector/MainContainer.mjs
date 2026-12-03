import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import DateUtil                  from '../../../src/util/Date.mjs';
import RangeSelector             from '../../../src/date/RangeSelector.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';
import Viewport                  from '../../../src/container/Viewport.mjs';

const dateLabel = new Intl.DateTimeFormat('en-US', {dateStyle: 'medium'});

/**
 * @summary Lets a visitor choose dates and confirm a sample stay with checkout-exclusive nights.
 * @class Neo.examples.date.rangeSelector.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.date.rangeSelector.MainContainer'
         * @protected
         */
        className: 'Neo.examples.date.rangeSelector.MainContainer',
        /**
         * @member {String[]} cls=['neo-booking-range']
         */
        cls: ['neo-booking-range'],
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                card: {
                    module: Container,
                    cls   : ['neo-booking-range-card'],
                    flex  : 'none',
                    tag   : 'main',
                    items : {
                        title       : {module: Component, flex: 'none', tag: 'h1', text: 'Choose your stay'},
                        instructions: {
                            module: Component,
                            flex  : 'none',
                            tag   : 'p',
                            text  : 'Pick a check-in and checkout date. Use the arrow keys to move and Enter to select.'
                        },
                        options: {
                            module: Container,
                            cls   : ['neo-booking-range-options'],
                            flex  : 'none',
                            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                            items : {
                                one: {
                                    module : Button,
                                    bind   : {pressed: data => data.visibleMonths === 1},
                                    handler: 'up.showOneMonth',
                                    text   : 'One month'
                                },
                                two: {
                                    module : Button,
                                    bind   : {pressed: data => data.visibleMonths === 2},
                                    handler: 'up.showTwoMonths',
                                    text   : 'Two months'
                                },
                                rtl: {
                                    module : Button,
                                    bind   : {pressed: data => data.direction === 'rtl'},
                                    handler: 'up.toggleDirection',
                                    text   : 'Right to left'
                                }
                            }
                        },
                        range: {
                            module              : RangeSelector,
                            [mergeFrom]         : 'rangeConfig',
                            allowEqualEndpoints : false,
                            bind                : {direction: 'direction', visibleMonths: 'visibleMonths'},
                            earlierSelectionMode: 'reanchor',
                            flex                : 'none',
                            initialDate         : '2026-12-07',
                            listeners           : {selectionChange: 'up.onSelectionChange'},
                            reference           : 'range'
                        },
                        actions: {
                            module: Container,
                            cls   : ['neo-booking-range-actions'],
                            flex  : 'none',
                            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                            items : {
                                summary: {
                                    module: Component,
                                    bind  : {text: 'summary'},
                                    cls   : ['neo-booking-range-summary'],
                                    role  : 'status'
                                },
                                clear: {
                                    module : Button,
                                    handler: 'up.clearDates',
                                    text   : 'Clear dates'
                                },
                                confirm: {
                                    module : Button,
                                    bind   : {disabled: data => Boolean(data.anchor) || data.nights < 1},
                                    handler: 'up.confirmStay',
                                    text   : 'Confirm sample stay',
                                    ui     : 'primary'
                                }
                            }
                        }
                    }
                }
            }
        },
        /**
         * Overrides for the booking app's range grid.
         * @member {Object|null} rangeConfig_=null
         * @reactive
         */
        rangeConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {Object} stateProvider
         * @reactive
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                anchor       : null,
                direction    : 'ltr',
                end          : null,
                nights       : 0,
                result       : '',
                start        : null,
                visibleMonths: 1
            },
            formulas: {
                summary: data => {
                    const {anchor, end, nights, result, start} = data;

                    if (result) {
                        return result
                    }

                    if (anchor) {
                        return `Check-in ${dateLabel.format(DateUtil.toLocalNoon(anchor))}. Choose checkout.`
                    }

                    if (start) {
                        return nights
                            ? `${dateLabel.format(DateUtil.toLocalNoon(start))} to ${dateLabel.format(DateUtil.toLocalNoon(end))} · ${nights} ${nights === 1 ? 'night' : 'nights'}`
                            : 'Choose a checkout date after check-in.'
                    }

                    return 'Choose a check-in date.'
                }
            }
        }
    }

    /**
     * @summary Clears the range and its summary.
     */
    clearDates() {
        this.getReference('range').clear()
    }

    /**
     * @summary Confirms the currently selected sample stay.
     */
    confirmStay() {
        const nights = this.getState('nights');

        if (!this.getState('anchor') && nights > 0) {
            this.setState('result', `Sample stay confirmed for ${nights} ${nights === 1 ? 'night' : 'nights'}.`)
        }
    }

    /**
     * @summary Uses UTC ordinals for the night count while the selector uses local civil dates.
     * @param {Object} options
     * @param {String|null} options.anchor
     * @param {Object|null} options.value
     */
    onSelectionChange({anchor, value}) {
        const nights = value ? (Date.parse(value.end) - Date.parse(value.start)) / 86_400_000 : 0;

        this.setState({anchor, end: value?.end ?? null, nights, result: '', start: value?.start ?? null})
    }

    /**
     * Opens one month without clearing the selected dates.
     */
    showOneMonth() {
        this.setState('visibleMonths', 1)
    }

    /**
     * Opens two adjacent months without clearing the selected dates.
     */
    showTwoMonths() {
        this.setState('visibleMonths', 2)
    }

    /**
     * @summary Demonstrates the same calendar interaction in either direction.
     */
    toggleDirection() {
        this.setState('direction', this.getState('direction') === 'rtl' ? 'ltr' : 'rtl')
    }
}

export default Neo.setupClass(MainContainer);
