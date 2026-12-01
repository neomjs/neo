import Grid           from '../../../../src/grid/Container.mjs';
import TimelineColumn from '../../../../src/timeline/Column.mjs';
import TimeAxis       from '../../../../src/timeline/TimeAxis.mjs';
import EventStore     from '../../../../src/timeline/store/Events.mjs';
import Card           from './Base.mjs';

const events = [
    {id: 'ev-1',  endDate: '2026-11-30T10:30:00Z', resourceId: 'r-1', startDate: '2026-11-30T07:30:00Z', title: 'Token Audit'},
    {id: 'ev-2',  endDate: '2026-11-30T16:00:00Z', resourceId: 'r-1', startDate: '2026-11-30T12:30:00Z', title: 'Frame Review'},
    {id: 'ev-3',  endDate: '2026-11-30T13:30:00Z', resourceId: 'r-2', startDate: '2026-11-30T08:30:00Z', title: 'VDOM Batching'},
    {id: 'ev-4',  endDate: '2026-11-30T18:00:00Z', resourceId: 'r-2', startDate: '2026-11-30T14:30:00Z', title: 'Worker Sync'},
    {id: 'ev-5',  endDate: '2026-11-30T12:00:00Z', resourceId: 'r-3', startDate: '2026-11-30T08:00:00Z', title: 'Grid Columns'},
    {id: 'ev-6',  endDate: '2026-11-30T17:30:00Z', resourceId: 'r-3', startDate: '2026-11-30T13:30:00Z', title: 'Density Tests'},
    {id: 'ev-7',  endDate: '2026-11-30T11:30:00Z', resourceId: 'r-4', startDate: '2026-11-30T09:00:00Z', title: 'Guide Draft'},
    {id: 'ev-8',  endDate: '2026-11-30T18:30:00Z', resourceId: 'r-4', startDate: '2026-11-30T14:00:00Z', title: 'Release Notes'},
    {id: 'ev-9',  endDate: '2026-11-30T15:00:00Z', resourceId: 'r-5', startDate: '2026-11-30T10:00:00Z', title: 'E2E Shards'}
];

/**
 * @summary A timeline column inside a grid: five engineering streams with scheduled intervals across the day.
 * @class Neo.examples.theme.kitchenSink.card.Timeline
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class TimelineCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Timeline'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Timeline',
        /**
         * @member {String} category='Scheduling'
         * @reactive
         */
        category: 'Scheduling',
        /**
         * @member {String} docsClass='Neo.timeline.Column'
         * @reactive
         */
        docsClass: 'Neo.timeline.Column',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Timeline'},
            purpose: {text: 'Lays events along a time axis inside a grid: ticks, bars and their labels.'},
            body   : {items: [{
                module   : Grid,
                height   : 280,
                rowHeight: 46,
                columns  : [{
                    dataField: 'name',
                    locked   : 'start',
                    text     : 'Team',
                    width    : 136
                }, {
                    module    : TimelineColumn,
                    ntype     : 'timeline-header',
                    dataField : 'timeline',
                    text      : 'Schedule',
                    eventStore: {module: EventStore, data: events},
                    timeAxis  : {
                        module     : TimeAxis,
                        end        : '2026-11-30T19:00:00Z',
                        pxPerMinute: 1.15,
                        snapMinutes: 30,
                        start      : '2026-11-30T07:00:00Z',
                        tickStep   : 2,
                        tickUnit   : 'hour',
                        timeZone   : 'UTC'
                    }
                }],
                store: {
                    model: {fields: [{name: 'id'}, {name: 'name'}]},
                    data : [
                        {id: 'r-1', name: 'Design'},
                        {id: 'r-2', name: 'Engine'},
                        {id: 'r-3', name: 'Components'},
                        {id: 'r-4', name: 'Docs'},
                        {id: 'r-5', name: 'QA & CI'}
                    ]
                }
            }]}
        },
        /**
         * @member {Boolean} lazy=true
         * @reactive
         */
        lazy: true,
        /**
         * @member {Number} lazyHeight=280
         * @reactive
         */
        lazyHeight: 280,
        /**
         * @member {String} span='2x1'
         * @reactive
         */
        span: '2x1',
        /**
         * @member {String} workbenchUrl='../../timeline/basic/index.html'
         * @reactive
         */
        workbenchUrl: '../../timeline/basic/index.html'
    }
}

export default Neo.setupClass(TimelineCard);
