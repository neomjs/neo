import Grid           from '../../../../src/grid/Container.mjs';
import TimelineColumn from '../../../../src/timeline/Column.mjs';
import TimeAxis       from '../../../../src/timeline/TimeAxis.mjs';
import EventStore     from '../../../../src/timeline/store/Events.mjs';
import Card           from './Base.mjs';

const events = [
    {id: 'ev-1', endDate: '2026-11-30T11:00:00Z', resourceId: 'r-1', startDate: '2026-11-30T08:00:00Z', title: 'Planning'},
    {id: 'ev-2', endDate: '2026-11-30T16:00:00Z', resourceId: 'r-1', startDate: '2026-11-30T13:00:00Z', title: 'Review'},
    {id: 'ev-3', endDate: '2026-11-30T14:00:00Z', resourceId: 'r-2', startDate: '2026-11-30T09:00:00Z', title: 'Build'},
    {id: 'ev-4', endDate: '2026-11-30T17:30:00Z', resourceId: 'r-3', startDate: '2026-11-30T15:00:00Z', title: 'Release notes'}
];

/**
 * @summary A timeline column inside a grid: a time axis header and events per row.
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
                height   : 220,
                rowHeight: 48,
                columns  : [{
                    dataField: 'name',
                    locked   : 'start',
                    text     : 'Team',
                    width    : 140
                }, {
                    module    : TimelineColumn,
                    ntype     : 'timeline-header',
                    dataField : 'timeline',
                    text      : 'Schedule',
                    eventStore: {module: EventStore, data: events},
                    timeAxis  : {
                        module     : TimeAxis,
                        end        : '2026-11-30T19:00:00Z',
                        pxPerMinute: 1,
                        snapMinutes: 30,
                        start      : '2026-11-30T07:00:00Z',
                        tickStep   : 2,
                        tickUnit   : 'hour',
                        timeZone   : 'UTC'
                    }
                }],
                store: {
                    model: {fields: [{name: 'id'}, {name: 'name'}]},
                    data : [{id: 'r-1', name: 'Design'}, {id: 'r-2', name: 'Engine'}, {id: 'r-3', name: 'Docs'}]
                }
            }]}
        },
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
