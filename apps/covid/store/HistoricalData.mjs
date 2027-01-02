import HistoricalDataModel from '../model/HistoricalData.mjs';
import Store               from '../../../src/data/Store.mjs';

/**
 * @summary Store of Covid.model.HistoricalData records holding the loaded time series of the selected country.
 *
 * @class Covid.store.HistoricalData
 * @extends Neo.data.Store
 */
class HistoricalData extends Store {
    static config = {
        className: 'Covid.store.HistoricalData',

        keyProperty: 'date',
        model      : HistoricalDataModel,

        sorters: [{
            property : 'date',
            direction: 'DESC'
        }]
    }
}

export default Neo.setupClass(HistoricalData);
