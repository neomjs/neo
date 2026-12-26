import Color from '../model/Color.mjs';
import Store from '../../../src/data/Store.mjs';

/**
 * @summary Holds the six colors a calendar can take: red, pink, orange, yellow, green and blue.
 *
 * The color picker of the calendar edit form lists them. `data` in
 * {@link Neo.calendar.view.MainContainer#colorStoreConfig} replaces them, and a new name needs its own theme styles.
 * @class Neo.calendar.store.Colors
 * @extends Neo.data.Store
 */
class Colors extends Store {
    static config = {
        /**
         * @member {String} className='Neo.calendar.store.Colors'
         * @protected
         */
        className: 'Neo.calendar.store.Colors',
        /**
         * @member {Object[]} data
         */
        data: [
            {id: 1, name: 'red'},
            {id: 2, name: 'pink'},
            {id: 3, name: 'orange'},
            {id: 4, name: 'yellow'},
            {id: 5, name: 'green'},
            {id: 6, name: 'blue'}
        ],
        /**
         * @member {String} keyProperty='id'
         */
        keyProperty: 'id',
        /**
         * @member {Neo.data.Model} model=Color
         * @reactive
         */
        model: Color
    }
}

export default Neo.setupClass(Colors);
