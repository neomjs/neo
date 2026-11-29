import Button                    from '../../../src/button/Base.mjs';
import ChipField                 from '../../../src/form/field/Chip.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import DateField                 from '../../../src/form/field/Date.mjs';
import DateUtil                  from '../../../src/util/Date.mjs';
import FormContainer             from '../../../src/form/Container.mjs';
import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Panel                     from '../../../src/container/Panel.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import TimeField                 from '../../../src/form/field/Time.mjs';
import Viewport                  from '../../../src/container/Viewport.mjs';

/**
 * The day format of the summary line, e.g. "Tue, Dec 2".
 * @type {Intl.DateTimeFormat}
 */
const DAY_FORMAT = new Intl.DateTimeFormat(Neo.config.locale, {day: 'numeric', month: 'short', weekday: 'short'});

/**
 * @summary A booking form for a phone: a day from a date picker, a time from a time picker, the work as chips, and Book.
 *
 * The form keeps its state in a `state.Provider`. Each field binds its value two-way to the provider's data, and the
 * chip field reads its options from a store the provider owns. A formula composes the status line from the three
 * values as they change. Book validates the form, then reports the booking or the fields still needed; any later
 * change takes the line back to the summary. The pickers float under their fields as `Neo.form.field.Picker`
 * presents them, on a phone as on a desktop.
 *
 * The heading, the form and the actions row are reactive configs merged into `items` by `[mergeFrom]`, so a subclass
 * or a consumer changes one of them, or the provider's data, formula and services, by config alone.
 * @class Neo.examples.form.booking.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.form.booking.MainContainer'
         * @protected
         */
        className: 'Neo.examples.form.booking.MainContainer',
        /**
         * Configures the row with the Book button and the status line beside it.
         * @member {Object} actionsConfig_
         * @reactive
         */
        actionsConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Container,
                cls   : ['booking-actions'],
                layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                items : {
                    'book-button': {
                        module : Button,
                        handler: 'up.onBookClick',
                        text   : 'Book'
                    },
                    'booking-status': {
                        module: Component,
                        bind  : {
                            cls : data => data.needsFix ? ['booking-status', 'booking-status-fix'] : ['booking-status'],
                            text: data => data.result || data.summary
                        },
                        cls   : ['booking-status'],
                        // Beside the button where the row has room, on a line of its own on a narrow phone
                        flex  : '1 1 220px',
                        role  : 'status'
                    }
                }
            }
        },
        /**
         * The class the example's stylesheet scopes its rules to.
         * @member {String[]} cls=['neo-examples-form-booking']
         */
        cls: ['neo-examples-form-booking'],
        /**
         * Configures the form with its three required fields, each bound two-way to the provider's data.
         * @member {Object} formConfig_
         * @reactive
         */
        formConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module      : FormContainer,
                cls         : ['booking-form'],
                itemDefaults: {labelPosition: 'top', required: true},
                layout      : {ntype: 'vbox', align: 'stretch'},
                listeners   : {fieldChange: 'up.onFieldChange'},
                items       : {
                    'date-field': {
                        module   : DateField,
                        bind     : {value: {key: 'date', twoWay: true}},
                        labelText: 'Day',
                        maxValue : DateUtil.convertToyyyymmdd(new Date(Date.now() + 60 * 864e5)),
                        minValue : DateUtil.convertToyyyymmdd(new Date()),
                        name     : 'date'
                    },
                    'time-field': {
                        module   : TimeField,
                        bind     : {value: {key: 'time', twoWay: true}},
                        labelText: 'Time',
                        maxValue : '17:30',
                        minValue : '09:00',
                        name     : 'time',
                        stepSize : 30 * 60
                    },
                    'services-field': {
                        module      : ChipField,
                        bind        : {store: 'stores.services', value: {key: 'services', twoWay: true}},
                        displayField: 'name',
                        labelText   : 'Services',
                        name        : 'services',
                        valueField  : 'id'
                    }
                }
            }
        },
        /**
         * Configures the heading: the title with the theme switcher, and one line on how to book.
         * @member {Object} headingConfig_
         * @reactive
         */
        headingConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Container,
                cls   : ['booking-heading'],
                flex  : 'none',
                layout: {ntype: 'vbox', align: 'stretch'},
                items : {
                    header: {
                        module: Container,
                        cls   : ['booking-header'],
                        flex  : 'none',
                        layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                        items : {
                            title        : {module: Component, flex: 1, html: '<h1>Book a bike service</h1>'},
                            themeSwitcher: {module: ThemeSwitcher, ui: 'secondary'}
                        }
                    },
                    intro: {module: Component, flex: 'none', html: '<p>Pick a day and a time, choose the work as chips, then book.</p>'}
                }
            }
        },
        /**
         * The card, with the heading, the form and the actions row merged in from their configs. Each key is the
         * child's `reference`.
         * @member {Object} items
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                card: {
                    module: Panel,
                    cls   : ['booking-card'],
                    layout: {ntype: 'vbox', align: 'stretch'},
                    width : 480,
                    items : {
                        heading       : {[mergeFrom]: 'headingConfig'},
                        'booking-form': {[mergeFrom]: 'formConfig'},
                        actions       : {[mergeFrom]: 'actionsConfig'}
                    }
                }
            }
        },
        /**
         * Centres the card horizontally and keeps it at the top.
         * @member {Object} layout={ntype:'vbox',align:'center',pack:'start'}
         */
        layout: {ntype: 'vbox', align: 'center', pack: 'start'},
        /**
         * The booking's state: the three field values, the outcome of the last Book, the services to choose from, and
         * the formula that writes the status line. `hint` is the line while nothing is picked.
         * @member {Object} stateProvider
         */
        stateProvider: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                module: StateProvider,
                data  : {
                    date    : null,
                    hint    : 'Your booking shows here as you pick.',
                    needsFix: false,
                    result  : null,
                    services: [],
                    time    : null
                },
                formulas: {
                    // The day, the time and the services picked so far, or the hint while there are none
                    summary: data => {
                        let parts = [];

                        data.date && parts.push(DAY_FORMAT.format(DateUtil.toLocalNoon(data.date)));
                        data.time && parts.push(data.time);
                        data.services?.length && parts.push(data.services.map(service => service.name).join(', '));

                        return parts.length ? parts.join(' · ') : data.hint
                    }
                },
                stores: {
                    services: {
                        keyProperty: 'id',
                        model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]},
                        data       : [
                            {id: 'safety', name: 'Safety check'},
                            {id: 'brakes', name: 'Brake tune'},
                            {id: 'gears',  name: 'Gear tune'},
                            {id: 'tyres',  name: 'Tyre swap'},
                            {id: 'chain',  name: 'Chain clean'}
                        ]
                    }
                }
            }
        }
    }

    /**
     * @summary Validates the form, then reports the booking, or the fields still needed in the error colour.
     * @returns {Promise<void>}
     */
    async onBookClick() {
        let form     = this.getReference('booking-form'),
            provider = this.getStateProvider(),
            valid    = await form.validate(),
            fields;

        if (valid) {
            provider.setData({needsFix: false, result: `Booked: ${provider.getData('summary')}.`})
        } else {
            fields = await form.getFields();

            provider.setData({
                needsFix: true,
                result  : 'Still needed: ' + fields.filter(field => field.error).map(field => field.labelText).join(', ') + '.'
            })
        }
    }

    /**
     * @summary Takes the status line back to the live summary once any field changes, so a report never describes an
     * older form.
     */
    onFieldChange() {
        this.getStateProvider().setData({needsFix: false, result: null})
    }
}

export default Neo.setupClass(MainContainer);
