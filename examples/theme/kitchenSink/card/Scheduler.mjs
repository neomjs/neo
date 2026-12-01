import Scheduler  from '../../../../src/scheduler/Container.mjs';
import EventStore from '../../../../src/timeline/store/Events.mjs';
import Card       from './Base.mjs';

const events = [
    {id: 'ev-1', endDate: '2026-11-30T12:00:00Z', resourceId: 'r-1', startDate: '2026-11-30T08:00:00Z', title: 'Mix'},
    {id: 'ev-2', endDate: '2026-11-30T16:00:00Z', resourceId: 'r-2', startDate: '2026-11-30T10:00:00Z', title: 'Record'},
    {id: 'ev-3', endDate: '2026-11-30T18:00:00Z', resourceId: 'r-3', startDate: '2026-11-30T14:00:00Z', title: 'Master'}
];

/**
 * @summary A scheduler with resources down the side and their bookings along a time axis.
 * @class Neo.examples.theme.kitchenSink.card.Scheduler
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class SchedulerCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Scheduler'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Scheduler',
        /**
         * @member {String} category='Scheduling'
         * @reactive
         */
        category: 'Scheduling',
        /**
         * @member {String} docsClass='Neo.scheduler.Container'
         * @reactive
         */
        docsClass: 'Neo.scheduler.Container',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Scheduler'},
            purpose: {text: 'Books resources in time: rows, a time axis, events and selection.'},
            body   : {items: [{
                module         : Scheduler,
                height         : 260,
                resourceColumns: [{dataField: 'name', locked: 'start', text: 'Studio', width: 140}],
                rowHeight      : 56,
                eventStore     : {module: EventStore, data: events},
                store          : {
                    model: {fields: [{name: 'id'}, {name: 'name'}]},
                    data : [{id: 'r-1', name: 'Studio A'}, {id: 'r-2', name: 'Studio B'}, {id: 'r-3', name: 'Studio C'}]
                },
                timeAxis: {
                    end        : '2026-11-30T20:00:00Z',
                    pxPerMinute: 1,
                    snapMinutes: 30,
                    start      : '2026-11-30T06:00:00Z',
                    tickStep   : 2,
                    tickUnit   : 'hour',
                    timeZone   : 'UTC'
                }
            }]}
        },
        /**
         * @member {String} span='2x2'
         * @reactive
         */
        span: '2x2',
        /**
         * @member {String} workbenchUrl='../../scheduler/basic/index.html'
         * @reactive
         */
        workbenchUrl: '../../scheduler/basic/index.html'
    }
}

export default Neo.setupClass(SchedulerCard);
