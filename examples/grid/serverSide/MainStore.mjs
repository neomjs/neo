import Model               from './MainModel.mjs';
import SimulatedConnection from './SimulatedConnection.mjs';
import Store               from '../../../src/data/Store.mjs';

export const ordersPerPage = 50;

/**
 * @summary Holds one page; filtering and sorting belong to the example's simulated server.
 * @class Neo.examples.grid.serverSide.MainStore
 * @extends Neo.data.Store
 */
class MainStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.grid.serverSide.MainStore'
         * @protected
         */
        className   : 'Neo.examples.grid.serverSide.MainStore',
        /**
         * @member {Neo.data.Model} model=Model
         */
        model       : Model,
        /**
         * Rows requested per page; the toolbar's rows-per-page dropdown starts from the same value.
         * @member {Number} pageSize=ordersPerPage
         */
        pageSize    : ordersPerPage,
        /**
         * Routes reads through the in-memory simulated server, which returns one page and the filtered total.
         * @member {Object} pipeline={connection:{module:SimulatedConnection}}
         */
        pipeline    : {connection: {module: SimulatedConnection}},
        /**
         * Sends the country filter to the simulated server instead of filtering the held page.
         * @member {Boolean} remoteFilter=true
         */
        remoteFilter: true,
        /**
         * Sends the column sort to the simulated server instead of sorting the held page.
         * @member {Boolean} remoteSort=true
         */
        remoteSort  : true,
        /**
         * Initial sort sent with the first request; the server orders the full dataset before slicing.
         * @member {Object[]} sorters=[{property:'id',direction:'ASC'}]
         */
        sorters     : [{property: 'id', direction: 'ASC'}]
    }
}

export default Neo.setupClass(MainStore);
