import Button        from '../../../src/button/Base.mjs';
import DealButton    from './DealButton.mjs';
import DealStore     from '../../board/salesPipeline/DealStore.mjs';
import Form          from '../../../src/form/Container.mjs';
import Grid          from '../../../src/grid/Container.mjs';
import Label         from '../../../src/component/Label.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import StoreHistory  from '../../../src/data/StoreHistory.mjs';
import TextField     from '../../../src/form/field/Text.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';
import handler       from './handler.json' with {type: 'json'};

/**
 * @summary The grid and form show one deal through edits, undo and redo.
 *
 * Each grid cell supplies its button's current record. The desk's provider observes that same
 * record for both form fields, including when the store replays the edit.
 * @class Neo.examples.grid.dealActions.DealDesk
 * @extends Neo.container.Viewport
 */
class DealDesk extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.grid.dealActions.DealDesk'
         * @protected
         */
        className: 'Neo.examples.grid.dealActions.DealDesk',
        /** @member {Object[]} items */
        items: [{
            module : Grid,
            bind   : {store: 'stores.deals'},
            columns: [
                {dataField: 'title', text: 'Deal', flex: 1, minWidth: 96},
                {dataField: 'status', text: 'Status', width: 96},
                {type: 'component', dataField: 'action', text: 'Action', width: 116, sortable: false,
                    defaults : {module: DealButton, handler, text: 'Mark won'},
                    component: ({record}) => ({disabled: record.status === 'won'})}
            ],
            flex     : 1,
            reference: 'deals',
            rowHeight: 44
        }, {
            module       : Form,
            fieldDefaults: {clearable: false, labelPosition: 'top', readOnly: true},
            height       : 120,
            layout       : {ntype: 'hbox', align: 'center'},
            items        : [
                {module: TextField, labelText: 'Deal', name: 'deal', width: 150,
                    bind: {value: data => data['deal.title'] ?? ''}},
                {module: TextField, labelText: 'Status', name: 'status', width: 118,
                    bind: {value: data => data['deal.status'] ?? ''}},
                {module: Button, text: 'Undo', handler: 'up.onUndo', bind: {disabled: data => !data.stores.deals.history.canUndo}},
                {module: Button, text: 'Redo', handler: 'up.onRedo', bind: {disabled: data => !data.stores.deals.history.canRedo}}
            ]
        }, {
            module: Label,
            bind  : {text: data => data.notice || (data.stores.deals.history.canUndo ? 'Saved in this copy only. Try Undo.' : '')},
            height: 36,
            role  : 'status'
        }],
        /** @member {Object} layout */
        layout: {ntype: 'vbox', align: 'stretch'},
        /** @member {Object} stateProvider */
        stateProvider: {
            module: StateProvider,
            data  : {deal: null, notice: ''},
            stores: {deals: {module: DealStore, history: {module: StoreHistory}}}
        }
    }

    /**
     * @summary Start on an open proposal.
     */
    onConstructed() {
        super.onConstructed();
        let me       = this,
            provider = me.getStateProvider(),
            deals    = provider.getStore('deals');

        provider.setData('deal', deals.get('harbor-museum'));
        deals.on({recordChange: me.onDealChange, scope: me})
    }

    /**
     * @summary Switch the form when a different deal changes.
     * @param {Object} data
     * @param {Neo.data.Record} data.record
     */
    onDealChange({record}) {
        let provider = this.getStateProvider();

        if (provider.getData('deal') !== record) {
            provider.setData('deal', record)
        }
    }

    /**
     * @summary Replay the last edit that was undone.
     */
    onRedo() {
        this.getStateProvider().getStore('deals').history.redo()
    }

    /**
     * @summary Undo one edit in this desk.
     */
    onUndo() {
        this.getStateProvider().getStore('deals').history.undo()
    }
}

export default Neo.setupClass(DealDesk);
