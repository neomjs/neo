import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import DateUtil                  from '../../../src/util/Date.mjs';
import Messages                  from './Messages.mjs';
import RangeSelector             from '../../../src/date/RangeSelector.mjs';
import Segmented                 from '../../../src/button/Segmented.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';
import Viewport                  from '../../../src/container/Viewport.mjs';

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
                        title       : {module: Component, flex: 'none', tag: 'h1', bind: {text: 'bookingTitle'}},
                        instructions: {
                            module: Component,
                            flex  : 'none',
                            tag   : 'p',
                            bind  : {text: 'instructions'}
                        },
                        options: {
                            module: Container,
                            cls   : ['neo-booking-range-options'],
                            flex  : 'none',
                            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                            items : {
                                language: {
                                    module   : Segmented,
                                    bind     : {ariaLabel: 'languageLabel', value: 'bookingLocale'},
                                    choices  : [{value: 'en-US', text: 'English'}, {value: 'ar-EG', text: 'العربية'}],
                                    listeners: {change: 'up.onLanguageChange'}
                                },
                                one: {
                                    module : Button,
                                    bind   : {pressed: data => data.visibleMonths === 1, text: 'oneMonth'},
                                    handler: 'up.showOneMonth'
                                },
                                two: {
                                    module : Button,
                                    bind   : {pressed: data => data.visibleMonths === 2, text: 'twoMonths'},
                                    handler: 'up.showTwoMonths'
                                },
                                rtl: {
                                    module : Button,
                                    bind   : {pressed: data => data.direction === 'rtl', text: 'directionLabel'},
                                    handler: 'up.toggleDirection'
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
                                    bind   : {text: 'clearLabel'},
                                    handler: 'up.clearDates'
                                },
                                confirm: {
                                    module : Button,
                                    bind   : {disabled: data => Boolean(data.anchor) || data.nights < 1, text: 'confirmLabel'},
                                    handler: 'up.confirmStay',
                                    ui     : 'primary'
                                }
                            }
                        }
                    }
                }
            }
        },
        /**
         * The booking view owns its language and writing direction.
         * @member {Object} localeProvider
         * @reactive
         */
        localeProvider: {catalogs: Messages, dir: 'auto', locale: 'en-US'},
        /**
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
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
                anchor        : null,
                bookingLocale : 'en-US',
                bookingTitle  : '',
                clearLabel    : '',
                confirmed     : false,
                confirmLabel  : '',
                direction     : 'ltr',
                directionLabel: '',
                end           : null,
                instructions  : '',
                languageLabel : '',
                nights        : 0,
                oneMonth      : '',
                start         : null,
                summary       : '',
                twoMonths     : '',
                visibleMonths : 1
            }
        }
    }

    /**
     * @member {Intl.DateTimeFormat|null} summaryDates=null
     * @protected
     */
    summaryDates = null

    /**
     * @member {Intl.NumberFormat|null} summaryNumbers=null
     * @protected
     */
    summaryNumbers = null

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
        let me = this;

        if (!me.getState('anchor') && me.getState('nights') > 0) {
            me.setState('confirmed', true);
            me.refreshSummary()
        }
    }

    /**
     * @summary Initializes the state-bound labels before the first booking is rendered.
     */
    onConstructed() {
        super.onConstructed();
        this.refreshLocale()
    }

    /**
     * @summary Selects a language and restores its natural writing direction.
     * @param {Object} event
     */
    onLanguageChange({value}) {
        let provider = this.getLocaleProvider();

        if (value && value !== provider.getLocale()) {
            provider.set({dir: 'auto', locale: value})
        }
    }

    /**
     * @summary Repaints copy from the same booking state on a locale change.
     * @param {Object} payload
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        this.isConstructed && this.refreshLocale()
    }

    /**
     * @summary Uses UTC ordinals for the night count while the selector uses local civil dates.
     * @param {Object}      options
     * @param {String|null} options.anchor
     * @param {Object|null} options.value
     */
    onSelectionChange({anchor, value}) {
        let nights = value ? (Date.parse(value.end) - Date.parse(value.start)) / 86_400_000 : 0;

        this.setState({anchor, confirmed: false, end: value?.end ?? null, nights, start: value?.start ?? null});
        this.refreshSummary()
    }

    /**
     * @summary Formats the booking summary and control captions with the owning locale provider.
     */
    refreshLocale() {
        let me       = this,
            provider = me.getLocaleProvider(),
            locale   = provider.getLocale();

        me.summaryDates   = new Intl.DateTimeFormat(locale, {dateStyle: 'medium'});
        me.summaryNumbers = new Intl.NumberFormat(locale);
        me.setState({
            bookingLocale : locale,
            bookingTitle  : me.t('stay.title'),
            clearLabel    : me.t('stay.clear'),
            confirmLabel  : me.t('stay.confirm'),
            direction     : provider.getEffectiveDir(),
            directionLabel: me.t('stay.rtl'),
            instructions  : me.t('stay.instructions'),
            languageLabel : me.t('stay.language'),
            oneMonth      : me.t('stay.oneMonth'),
            twoMonths     : me.t('stay.twoMonths')
        });
        me.refreshSummary()
    }

    /**
     * @summary Formats the current draft, committed range or confirmation in the active language.
     */
    refreshSummary() {
        let me                                      = this,
            {anchor, confirmed, end, nights, start} = me.getStateProvider().getHierarchyData(),
            date                                    = key => me.summaryDates.format(DateUtil.toLocalNoon(key)),
            summary;

        if (anchor) {
            summary = me.t('stay.draft', {date: date(anchor)})
        } else if (start && nights) {
            let duration = me.t('stay.nights', {count: nights, params: {number: me.summaryNumbers.format(nights)}});

            summary = me.t(confirmed ? 'stay.confirmed' : 'stay.range', {
                end   : date(end),
                nights: duration,
                start : date(start)
            })
        } else {
            summary = me.t(start ? 'stay.chooseLater' : 'stay.empty')
        }
        me.setState('summary', summary)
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
        let provider = this.getLocaleProvider();

        provider.dir = provider.getEffectiveDir() === 'rtl' ? 'ltr' : 'rtl'
    }
}

export default Neo.setupClass(MainContainer);
