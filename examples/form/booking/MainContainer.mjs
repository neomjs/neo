import Button        from '../../../src/button/Base.mjs';
import ChipField     from '../../../src/form/field/Chip.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import DateField     from '../../../src/form/field/Date.mjs';
import DateUtil      from '../../../src/util/Date.mjs';
import FormContainer from '../../../src/form/Container.mjs';
import Panel         from '../../../src/container/Panel.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';
import TimeField     from '../../../src/form/field/Time.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';

/**
 * The day format of the summary line, e.g. "Tue, Dec 2"
 */
const DAY_FORMAT = new Intl.DateTimeFormat(Neo.config.locale, {day: 'numeric', month: 'short', weekday: 'short'});

/**
 * The status line's text while nothing is picked
 */
const HINT_TEXT = 'Your booking shows here as you pick.';

/**
 * @summary A booking form for a phone: a day from a date picker, a time from a time picker, the work as chips, and Book.
 *
 * The form keeps its state in a `state.Provider`. Each field binds its value two-way to the provider's data, and the
 * chip field reads its options from a store the provider owns. A formula composes the status line from the three
 * values as they change. Book validates the form, then reports the booking or the fields still needed; any later
 * change takes the line back to the summary. The pickers float under their fields as `Neo.form.field.Picker`
 * presents them, on a phone as on a desktop.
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
         * @member {String[]} cls=['neo-examples-form-booking']
         */
        cls: ['neo-examples-form-booking'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Panel,
            cls   : ['booking-card'],
            layout: {ntype: 'vbox', align: 'stretch'},
            width : 480,

            items: [{
                module: Container,
                cls   : ['booking-heading'],
                flex  : 'none',
                layout: {ntype: 'vbox', align: 'stretch'},

                items: [{
                    module: Container,
                    cls   : ['booking-header'],
                    flex  : 'none',
                    layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},

                    items: [{
                        module: Component,
                        flex  : 1,
                        html  : '<h1>Book a bike service</h1>'
                    }, {
                        module: ThemeSwitcher,
                        ui    : 'secondary'
                    }]
                }, {
                    module: Component,
                    flex  : 'none',
                    html  : '<p>Pick a day and a time, choose the work as chips, then book.</p>'
                }]
            }, {
                module      : FormContainer,
                cls         : ['booking-form'],
                itemDefaults: {labelPosition: 'top', required: true},
                layout      : {ntype: 'vbox', align: 'stretch'},
                listeners   : {fieldChange: 'up.onFieldChange'},
                reference   : 'booking-form',

                items: [{
                    module   : DateField,
                    labelText: 'Day',
                    maxValue : DateUtil.convertToyyyymmdd(new Date(Date.now() + 60 * 864e5)),
                    minValue : DateUtil.convertToyyyymmdd(new Date()),
                    name     : 'date',
                    reference: 'date-field',

                    bind: {value: {key: 'date', twoWay: true}}
                }, {
                    module   : TimeField,
                    labelText: 'Time',
                    maxValue : '17:30',
                    minValue : '09:00',
                    name     : 'time',
                    reference: 'time-field',
                    stepSize : 30 * 60,

                    bind: {value: {key: 'time', twoWay: true}}
                }, {
                    module      : ChipField,
                    displayField: 'name',
                    labelText   : 'Services',
                    name        : 'services',
                    reference   : 'services-field',
                    valueField  : 'id',

                    bind: {
                        store: 'stores.services',
                        value: {key: 'services', twoWay: true}
                    }
                }]
            }, {
                module: Container,
                cls   : ['booking-actions'],
                layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},

                items: [{
                    module   : Button,
                    handler  : 'up.onBookClick',
                    reference: 'book-button',
                    text     : 'Book'
                }, {
                    module: Component,
                    cls   : ['booking-status'],
                    // Beside the button where the row has room, on a line of its own on a narrow phone
                    flex     : '1 1 220px',
                    reference: 'booking-status',
                    role     : 'status',

                    bind: {
                        cls : data => data.needsFix ? ['booking-status', 'booking-status-fix'] : ['booking-status'],
                        text: data => data.result || data.summary
                    }
                }]
            }]
        }],
        /**
         * @member {Object} layout={ntype:'vbox',align:'center',pack:'start'}
         */
        layout: {ntype: 'vbox', align: 'center', pack: 'start'},
        /**
         * The booking's state: the three field values, the outcome of the last Book, and the services to choose from
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,

            data: {
                date    : null,
                needsFix: false,
                result  : null,
                services: [],
                time    : null
            },
            formulas: {
                summary: data => MainContainer.summarize(data)
            },
            stores: {
                services: {
                    keyProperty: 'id',
                    model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]},

                    data: [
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

    /**
     * @summary Validates the form, then reports the booking, or the fields still needed in the error colour.
     * @returns {Promise<void>}
     */
    async onBookClick() {
        let me       = this,
            form     = me.getReference('booking-form'),
            provider = me.getStateProvider(),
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

    /**
     * @summary Composes the status line from the day, the time and the services picked so far.
     * @param {Object}   data
     * @param {String}   data.date     The day as `YYYY-MM-DD`
     * @param {Object[]} data.services The chosen service records
     * @param {String}   data.time     The time as `HH:MM`
     * @returns {String}
     */
    static summarize({date, services, time}) {
        let parts = [];

        date && parts.push(DAY_FORMAT.format(new Date(`${date}T12:00:00`)));
        time && parts.push(time);
        services?.length && parts.push(services.map(service => service.name).join(', '));

        return parts.length ? parts.join(' · ') : HINT_TEXT
    }
}

export default Neo.setupClass(MainContainer);
