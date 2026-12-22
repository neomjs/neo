import Button                     from '../../../src/button/Base.mjs';
import Component                  from '../../../src/component/Base.mjs';
import Container                  from '../../../src/container/Base.mjs';
import Scheduler                  from '../../../src/scheduler/Container.mjs';
import StateProvider              from '../../../src/state/Provider.mjs';
import Store                      from '../../../src/data/Store.mjs';
import ThemeSwitcher              from '../../../src/button/ThemeSwitcher.mjs';
import BaseViewport               from '../../../src/container/Viewport.mjs';
import Board                      from './Board.mjs';
import {at, calls, clock, events} from './timetable.mjs';

/**
 * @summary The Scheduler owns platform occupancy. Both boards project its committed events using
 * absolute instants, so a change of calendar day preserves order and connection arithmetic.
 * @class Neo.examples.theme.lastConnection.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /** @member {String} className='Neo.examples.theme.lastConnection.Viewport' */
        className: 'Neo.examples.theme.lastConnection.Viewport',
        /**
         * @member {String[]} cls=['connection-desk']
         */
        cls: ['connection-desk'],
        /** @member {Object[]} items Passenger information and train movements. */
        items: [{
            module: Container, cls: ['connection-mast'], layout: 'base', items: [
                {module: Component, tag: 'h1', text: 'Last Connection'},
                {module: ThemeSwitcher, showText: false}
            ]
        }, {
            module: Component, cls: ['connection-station'], text: 'North Quay Junction · 2–3 December · UTC · Simulated timetable'
        }, {
            module: Container, cls: ['connection-desk-body'], layout: 'base', items: [
                {module: Board},
                {module: Container, cls: ['connection-plan'], layout: 'base', items: [
                    {module: Component, tag: 'h2', text: 'Platform timetable'},
                    {module: Component, text: 'Bars show time at the platform. Move a bar with the arrow keys to shift it by one minute.'},
                    {module: Component, cls: ['connection-scroll-hint'], text: 'Swipe the timetable sideways to see both sides of midnight.'},
                    {module: Scheduler, reference: 'schedule', height: 226, rowHeight: 46, minimumDuration: 1,
                        editable       : false, keyboardEditable: true, resizableBars: false, sortable: false,
                        resourceColumns: [{dataField: 'name', text: 'Track', width: 70, locked: 'start'}],
                        store          : {model: {fields: [{name: 'id'}, {name: 'name'}]}, data: ['1','2','4'].map(id => ({id, name: id}))},
                        eventStore     : {}, timeAxis: {start: at(40), end: at(80), timeZone: 'UTC', tickUnit: 'minute', tickStep: 5, snapMinutes: 1, pxPerMinute: 12},
                        minorFormatter : tick => clock(tick.date), listeners: {eventChange: 'up.onServiceChange'}},
                    {module: Container, cls: ['connection-actions'], layout: 'base', items: [
                        {module: Button, ui: 'primary', text: 'Delay arrival 6 min', handler: 'up.delayArrival', bind: {disabled: data => !data.canDelay}},
                        {module: Button, text: 'Undo', handler: 'up.undoChange', bind: {disabled: data => !data.canUndo}},
                        {module: Button, text: 'Detach board', handler: 'up.openBoard'}
                    ]},
                    {module: Component, role: 'status', bind: {text: 'message'}}
                ]}
            ]
        }],
        /** @member {String} layout='base' */
        layout: 'base',
        /** @member {Object} stateProvider Owns this desk's passenger readings and sorted grid records. */
        stateProvider: {
            module: StateProvider,
            data  : {arrival: '', departure: '', arrivalDay: '', departureDay: '', arrivalPlatform: '', departurePlatform: '', gap: 8, canDelay: false, canUndo: false, message: ''},
            stores: {movements: {
                module : Store, model: {fields: [{name: 'id'}, {name: 'time'}, {name: 'instant', type: 'Integer'}, {name: 'service'}, {name: 'platform'}]},
                sorters: [{property: 'instant', direction: 'ASC', reapplyOnRecordChange: true}]
            }}
        }
    }

    /** @member {Object[]} history Previous committed Scheduler field values in change order. */
    history = []

    /**
     * @summary Moves the incoming train using the Scheduler's ordinary commit path.
     */
    delayArrival() {
        let scheduler = this.getReference('schedule'),
            train     = scheduler.eventStore.get('22');

        if (this.getStateProvider().getData('canDelay')) {
            scheduler.moveEvent(train, {startDate: +train.startDate + 360000, endDate: +train.endDate + 360000})
        }
    }

    /**
     * @summary Initializes independent event records and projects the opening station board.
     */
    onConstructed() {
        super.onConstructed();
        this.getReference('schedule').eventStore.data = events();
        this.publishBoard()
    }

    /**
     * @summary Records native and button edits after a real commit, then updates the two passenger views.
     * @param {Object} data Committed event and previous values.
     */
    onServiceChange({record, previous, changeSource}) {
        if (changeSource !== 'undo') this.history.push({id: record.id, previous});
        this.publishBoard()
    }

    /**
     * @summary Opens the read-only board for this desk's window in the active scheme.
     * @returns {Promise<void>}
     */
    async openBoard() {
        let me         = this,
            {windowId} = me,
            theme      = me.getTheme(),
            opened     = await Neo.Main.windowOpen({
                windowId,
                windowName       : 'LastConnection-' + windowId,
                url              : './index.html?board=' + encodeURIComponent(windowId) + '&theme=' + encodeURIComponent(theme),
                stagedColorScheme: theme.endsWith('dark') ? 'dark' : 'light',
                windowFeatures   : 'width=520,height=640'
            });

        if (!me.isDestroyed) me.getStateProvider().setData('message', opened ? '' : 'Allow pop-ups to open the passenger board.')
    }

    /**
     * @summary Projects the passenger-facing time of each call and the interval between the two connecting trains.
     */
    publishBoard() {
        let me        = this,
            provider  = me.getStateProvider(),
            board     = provider.getStore('movements'),
            scheduler = me.getReference('schedule'),
            store     = scheduler.eventStore,
            inbound   = store.get('22'),
            outbound  = store.get('41'),
            arrival   = inbound.startDate,
            departure = outbound.endDate,
            rows      = calls.map(({id, direction, place}) => {
                let train   = store.get(id),
                    instant = direction === 'From' ? train.startDate : train.endDate;

                return {id, instant: +instant, time: clock(instant), service: direction + ' ' + place, platform: train.resourceId}
            });

        if (board.getCount()) {
            board.updateRows(rows.map(({id, ...values}) => ({key: id, values})))
        } else {
            board.data = rows
        }

        provider.setData({
            arrival          : clock(arrival),
            departure        : clock(departure),
            arrivalDay       : arrival.getUTCDate(),
            departureDay     : departure.getUTCDate(),
            arrivalPlatform  : inbound.resourceId,
            departurePlatform: outbound.resourceId,
            gap              : Math.round((departure - arrival) / 60000),
            canUndo          : me.history.length > 0,
            canDelay         : +inbound.endDate + 360000 <= +scheduler.timeAxis.end
        })
    }

    /**
     * @summary Replays the prior event times or platform through the same Scheduler writer.
     */
    undoChange() {
        let item = this.history.pop();
        if (item) this.getReference('schedule').moveEvent(item.id, item.previous, {source: 'undo'})
    }
}

export default Neo.setupClass(Viewport);
