import Buffered  from '../../../../../src/list/Buffered.mjs';
import Component from '../../../../../src/component/Base.mjs';
import Store     from '../../../../../src/data/Store.mjs';
import Viewport  from '../../../../../src/container/Viewport.mjs';

/**
 * @summary One pooled row for the buffered-list selection fixture.
 * @class Neo.BufferedListSelectionTestApp.PooledRow
 * @extends Neo.component.Base
 */
class PooledRow extends Component {
    static config = {
        className: 'Neo.BufferedListSelectionTestApp.PooledRow',
        record_  : null
    }

    afterSetRecord(value, oldValue) {
        this.text = value ? `Record ${value.id}` : ''
    }
}

PooledRow = Neo.setupClass(PooledRow);

const recordCount = 500;

/**
 * @summary A `Neo.list.Buffered` with its default `useInternalId` and an `Integer` key, plus a
 * selection model so clicks, Enter and arrow navigation can be witnessed in a real browser.
 */
export const onStart = () => Neo.app({
    mainView: {
        module: Viewport,
        id    : 'buffered-list-selection-test-viewport',
        items : [{
            module        : Buffered,
            bufferRowRange: 3,
            height        : 400,
            id            : 'buffered-list-selection-under-test',
            itemConfig    : ({record}) => ({module: PooledRow, record}),
            itemHeight    : 40,
            selectionModel: {},
            store         : {
                module     : Store,
                keyProperty: 'id',
                data       : Array.from({length: recordCount}, (_, id) => ({id, name: `Record ${id}`})),
                model      : {
                    fields: [
                        {name: 'id',   type: 'Integer'},
                        {name: 'name', type: 'String'}
                    ]
                }
            },
            width: 300
        }]
    },
    name: 'BufferedListSelectionTestApp'
});
