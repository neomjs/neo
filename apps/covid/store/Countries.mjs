import Country from '../model/Country.mjs';
import Store   from '../../../src/data/Store.mjs';

/**
 * @summary Store of Covid.model.Country records loading the per-country case figures for the covid demo app.
 *
 * @class Covid.store.Countries
 * @extends Neo.data.Store
 */
class Countries extends Store {
    static config = {
        className: 'Covid.store.Countries',

        keyProperty: 'country',
        model      : Country,

        sorters: [{
            property : 'active',
            direction: 'DESC'
        }]
    }
}

export default Neo.setupClass(Countries);
