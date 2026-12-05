import Component         from '../../../src/component/Base.mjs';
import Container         from '../../../src/container/Base.mjs';
import Grid              from '../../../src/grid/Container.mjs';
import {detail, verdict} from './timetable.mjs';

/**
 * @class Neo.examples.theme.lastConnection.Board
 * @extends Neo.container.Base
 * @summary The same passenger information surface on the desk, on a phone and in its detached window.
 */
class Board extends Container {
    static config = {
        /** @member {String} className='Neo.examples.theme.lastConnection.Board' */
        className: 'Neo.examples.theme.lastConnection.Board',
        /**
         * @member {String[]} cls=['connection-board']
         */
        cls: ['connection-board'],
        /** @member {Object[]} items Transfer clock and chronologically sorted station calls. */
        items: [
            {module: Component, tag: 'h2', text: 'Wrenford → Alder Bay'},
            {module: Container, cls: ['connection-clocks'], layout: 'base',
                items: [
                    {module: Container, layout: 'base', items: [
                        {module: Component, cls: ['connection-label'], bind: {text: data => 'Arrive · ' + data.arrivalDay + ' Dec · P' + data.arrivalPlatform}},
                        {module: Component, cls: ['connection-time'], bind: {text: 'arrival'}}
                    ]},
                    {module: Container, layout: 'base', items: [
                        {module: Component, cls: ['connection-label'], bind: {text: data => 'Depart · ' + data.departureDay + ' Dec · P' + data.departurePlatform}},
                        {module: Component, cls: ['connection-time'], bind: {text: 'departure'}}
                    ]}
                ]},
            {module: Container, cls: ['connection-verdict'], role: 'status', layout: 'base',
                items: [
                    {module: Component, tag: 'strong', bind: {text: data => verdict(data.gap)}},
                    {module: Component, bind: {text: data => detail(data.gap)}}
                ]},
            {module: Component, tag: 'h3', text: 'Station calls'},
            {module: Grid, cls: ['connection-grid'], bind: {store: 'stores.movements'},
                height : 151, rowHeight: 36, sortable: false, view: {animatedRowSorting: true},
                columns: [
                    {dataField: 'time',    text: 'Time',     width: 68},
                    {dataField: 'service', text: 'Service', flex: 1, minWidth: 130},
                    {dataField: 'platform', text: 'Platform', width: 82}
                ]}
        ],
        /** @member {String} layout='base' */
        layout: 'base'
    }
}

export default Neo.setupClass(Board);
