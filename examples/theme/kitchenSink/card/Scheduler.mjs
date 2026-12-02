import Scheduler  from '../../../../src/scheduler/Container.mjs';
import EventStore from '../../../../src/timeline/store/Events.mjs';
import Card       from './Base.mjs';

const events = [
    {id: 'ev-1',  endDate: '2026-11-30T10:30:00Z', resourceId: 'r-1', startDate: '2026-11-30T07:00:00Z', title: 'Vocal Tracking'},
    {id: 'ev-2',  endDate: '2026-11-30T15:30:00Z', resourceId: 'r-1', startDate: '2026-11-30T12:00:00Z', title: 'Mixdown Pass'},
    {id: 'ev-3',  endDate: '2026-11-30T11:30:00Z', resourceId: 'r-2', startDate: '2026-11-30T08:00:00Z', title: 'Live Session'},
    {id: 'ev-4',  endDate: '2026-11-30T17:30:00Z', resourceId: 'r-2', startDate: '2026-11-30T13:30:00Z', title: 'Spatial Atmos'},
    {id: 'ev-5',  endDate: '2026-11-30T13:00:00Z', resourceId: 'r-3', startDate: '2026-11-30T09:00:00Z', title: 'Stem Review'},
    {id: 'ev-6',  endDate: '2026-11-30T18:30:00Z', resourceId: 'r-3', startDate: '2026-11-30T14:30:00Z', title: 'Final Master'},
    {id: 'ev-7',  endDate: '2026-11-30T12:00:00Z', resourceId: 'r-4', startDate: '2026-11-30T07:30:00Z', title: 'Foley Capture'},
    {id: 'ev-8',  endDate: '2026-11-30T16:30:00Z', resourceId: 'r-4', startDate: '2026-11-30T13:00:00Z', title: 'ADR Overdub'},
    {id: 'ev-9',  endDate: '2026-11-30T10:00:00Z', resourceId: 'r-5', startDate: '2026-11-30T06:30:00Z', title: 'Rig Calibration'},
    {id: 'ev-10', endDate: '2026-11-30T15:00:00Z', resourceId: 'r-5', startDate: '2026-11-30T11:00:00Z', title: 'Podcast Tape'},
    {id: 'ev-11', endDate: '2026-11-30T19:00:00Z', resourceId: 'r-5', startDate: '2026-11-30T16:00:00Z', title: 'QC Delivery'}
];

/**
 * @summary A resource scheduler with five studio lanes and multi-slot bookings filling its time axis.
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
                height         : 330,
                resourceColumns: [{dataField: 'name', locked: 'start', text: 'Studio', width: 144}],
                rowHeight      : 54,
                eventStore     : {module: EventStore, data: events},
                store          : {
                    model: {fields: [{name: 'id'}, {name: 'name'}]},
                    data : [
                        {id: 'r-1', name: 'Studio A · Mix'},
                        {id: 'r-2', name: 'Studio B · Live'},
                        {id: 'r-3', name: 'Suite C · Master'},
                        {id: 'r-4', name: 'Booth D · Foley'},
                        {id: 'r-5', name: 'Stage E · Broadcast'}
                    ]
                },
                timeAxis: {
                    end        : '2026-11-30T20:00:00Z',
                    pxPerMinute: 1.25,
                    snapMinutes: 30,
                    start      : '2026-11-30T06:00:00Z',
                    tickStep   : 2,
                    tickUnit   : 'hour',
                    timeZone   : 'UTC'
                }
            }]}
        },
        /**
         * @member {Boolean} lazy=true
         * @reactive
         */
        lazy: true,
        /**
         * @member {Number} lazyHeight=330
         * @reactive
         */
        lazyHeight: 330,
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
