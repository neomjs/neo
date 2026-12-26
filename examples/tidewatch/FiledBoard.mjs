import Board     from '../../src/board/Container.mjs';
import FiledCard from './FiledCard.mjs';
import Ledger    from './Ledger.mjs';

/**
 * @summary Displays committed arrival times while the detached Scheduler holds a draft.
 * @class Neo.examples.tidewatch.FiledBoard
 * @extends Neo.board.Container
 */
class FiledBoard extends Board {
    static config = {
        /** @member {String} className='Neo.examples.tidewatch.FiledBoard' */
        className: 'Neo.examples.tidewatch.FiledBoard',
        /** @member {String} ariaLabel Identifies the read-only board. */
        ariaLabel: 'Filed visits',
        /** @member {Object[]} cardItems Shows the filed arrival alongside the visit title. */
        cardItems: [{type: 'title'}, {type: 'text', field: 'booking'}],
        /** @member {Neo.board.Card} cardModule Supplies cards without editing controls. */
        cardModule: FiledCard,
        /** @member {String[]} cls Scopes the example styling and browser assertions. */
        cls: ['tidewatch-board'],
        /** @member {Object[]} columns Keeps committed visits in a single filed lane. */
        columns: [{status: 'filed', title: 'Filed'}],
        /** @member {Boolean} columnsResortable Keeps the lane placement fixed. */
        columnsResortable: false,
        /** @member {Boolean} dragResortable Prevents board gestures from changing projected records. */
        dragResortable: false,
        /** @member {Object} store Collects the rows consumed by this view. */
        store: {
            model: {fields: [{name: 'id'}, {name: 'title'}, {name: 'status'}, {name: 'booking'}]},
            data : []
        }
    }

    /**
     * @summary Updates only the Board projection on a committed revision.
     */
    onAfterConstructed() {
        super.onAfterConstructed();
        let me = this;
        me.store.data = Ledger.rows();
        me.observeConfig(Ledger, 'snapshot', () => {me.store.data = Ledger.rows()})
    }
}

export default Neo.setupClass(FiledBoard);
