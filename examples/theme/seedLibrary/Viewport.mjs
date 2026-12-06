import BaseViewport       from '../../../src/container/Viewport.mjs';
import Component          from '../../../src/component/Base.mjs';
import Container          from '../../../src/container/Base.mjs';
import Deposits           from './Deposits.mjs';
import GridContainer      from '../../../src/grid/Container.mjs';
import Slip               from './Slip.mjs';
import StateProvider      from '../../../src/state/Provider.mjs';
import ThemeSwitcher      from '../../../src/button/ThemeSwitcher.mjs';
import ViewportController from './ViewportController.mjs';

/**
 * @summary The Seed Library: a ledger of deposits, the slips that came back, and one rule, colour is kept for what
 * happens.
 *
 * At rest the page is ink on paper by day and paper on ink at night; a returned slip is found by its weight, and each
 * value it carries broken shows a crack in the danger role. Opening one shows the same values as failing fields. A
 * deposit lands under the grid's change mark: its Status reads Deposited in the success role until the visitor's
 * next act, and a toast confirms it. Each crack it mended becomes a seam in the repaired role, for good: the ledger is
 * the record of what was mended. Every colour is a theme role, read by the Engine's form fields, grid and toast and
 * by the cracked, landed and mended classes. Below 760px the slip stacks above the ledger.
 * @class Neo.examples.theme.seedLibrary.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.seedLibrary.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.seedLibrary.Viewport',
        /**
         * @member {String[]} cls=['seed-library']
         */
        cls: ['seed-library'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         */
        controller: ViewportController,
        /**
         * The head, the ledger beside the slip, and the tally
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['seed-library-head'],
            layout: 'base',

            items: [{
                module: Container,
                layout: 'base',

                items: [{
                    module: Component,
                    tag   : 'h1',
                    text  : 'Seed Library'
                }, {
                    module: Component,
                    // The instruction leaves once no slip waits for a mend, as the button that opens one does
                    bind  : {cls: data => data.returned ? ['seed-library-rule'] : ['seed-library-rule', 'seed-library-rule-done']},
                    // The key, then the instruction, which a short window drops to keep the slip's actions in view
                    vdom  : {cn: [
                        {tag: 'span', text: 'Colour is kept for what happens: a crack is red, its mend stays gold, and a deposit lands in green.'},
                        {tag: 'span', cls: ['seed-library-rule-act'], text: ' Mend the slips that came back, then deposit them.'}
                    ]}
                }]
            }, {
                module     : ThemeSwitcher,
                themeLabels: {
                    'neo-theme-vega-dark' : 'Seam and Sprig Dark',
                    'neo-theme-vega-light': 'Seam and Sprig Light'
                }
            }]
        }, {
            module: Container,
            cls   : ['seed-library-desk'],
            layout: 'base',

            items: [{
                module        : GridContainer,
                cls           : ['seed-library-ledger'],
                // A returned slip's broken value shows its crack, a mended one its seam: the deposit turns the one into
                // the other
                columnDefaults: {cellCls: ({dataField, record}) =>
                    record.status === 'Returned' && Object.hasOwn(record.cracks ?? {}, dataField) ? ['seed-library-cracked'] :
                    Object.hasOwn(record.mended ?? {}, dataField) ? ['seed-library-mended'] : null
                },
                reference     : 'ledger',
                store         : Deposits,

                columns: [
                    {                    dataField: 'drawer',      text: 'Drawer',      width: 84},
                    {                    dataField: 'variety',     locked: 'start', text: 'Variety', width: 180},
                    {                    dataField: 'kind',        text: 'Kind',        width: 96},
                    {cellAlign: 'right', dataField: 'harvested',   headerAlign: 'auto', text: 'Harvested',   width: 104},
                    {cellAlign: 'right', dataField: 'germination', headerAlign: 'auto', text: 'Germination', width: 116},
                    {cellAlign: 'right', dataField: 'packets',     headerAlign: 'auto', text: 'Packets',     width: 92},
                    {                    dataField: 'source',      flex: 1, minWidth: 164, text: 'From'},
                    {
                        cellCls  : ({record}) => record.landed ? ['seed-library-landed'] : record.status === 'Returned' ? ['seed-library-returned'] : null,
                        dataField: 'status',
                        locked   : 'end',
                        text     : 'Status',
                        type     : 'animatedChange',
                        width    : 112
                    }
                ]
            }, {
                module   : Slip,
                reference: 'slip'
            }]
        }, {
            module: Component,
            bind  : {
                cls : data => data.tallyLanded ? ['seed-library-tally', 'seed-library-landed'] : ['seed-library-tally'],
                text: data => data.tally
            },
            tag: 'p'
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base',
        /**
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                note       : '',
                returned   : 0,
                slipTitle  : 'A new slip',
                tally      : '',
                tallyLanded: false
            }
        }
    }
}

export default Neo.setupClass(Viewport);
