import Deposit    from './Deposit.mjs';
import Store      from '../../../src/data/Store.mjs';
import {deposits} from './shelves.mjs';

/**
 * @summary The Seed Library's ledger: the slips that came back, then the deposits on the shelves.
 *
 * A slip lands in place: depositing it changes its record's `status`, so the ledger keeps its order and the grid's
 * change mark shows where it landed. A new slip lands at the top.
 * @class Neo.examples.theme.seedLibrary.Deposits
 * @extends Neo.data.Store
 */
class Deposits extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.seedLibrary.Deposits'
         * @protected
         */
        className: 'Neo.examples.theme.seedLibrary.Deposits',
        /**
         * Copied from the fixture, so a landed slip never writes into it
         * @member {Object[]} data
         */
        data: deposits.map(deposit => ({...deposit})),
        /**
         * @member {Neo.data.Model} model=Deposit
         */
        model: Deposit
    }

    /**
     * @summary Counts the ledger for the tally: the packets' lines on the shelves and the slips still out.
     * @returns {{deposited: Number, returned: Number}}
     */
    getCounts() {
        let returned = this.getReturned().length;

        return {deposited: this.getCount() - returned, returned}
    }

    /**
     * @summary The slips still waiting for a mend, in ledger order.
     * @returns {Neo.examples.theme.seedLibrary.Deposit[]}
     */
    getReturned() {
        return this.items.filter(record => record.status === 'Returned')
    }
}

export default Neo.setupClass(Deposits);
