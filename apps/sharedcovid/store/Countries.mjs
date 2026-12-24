import Country from '../model/Country.mjs';
import Store   from '../../../src/data/Store.mjs';

/**
 * @summary Store of SharedCovid.model.Country records loading the per-country case figures for the SharedCovid app.
 *
 * @class SharedCovid.store.Countries
 * @extends Neo.data.Store
 */
class Countries extends Store {
    static config = {
        className: 'SharedCovid.store.Countries',

        keyProperty: 'country',
        model      : Country,

        sorters: [{
            property : 'active',
            direction: 'DESC'
        }]
    }
}

export default Neo.setupClass(Countries);
