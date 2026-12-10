import Button             from '../../../src/button/Base.mjs';
import ThemeSwitcher      from '../../../src/button/ThemeSwitcher.mjs';
import Component          from '../../../src/component/Base.mjs';
import Container          from '../../../src/container/Base.mjs';
import BaseViewport       from '../../../src/container/Viewport.mjs';
import TextField          from '../../../src/form/field/Text.mjs';
import GridContainer      from '../../../src/grid/Container.mjs';
import CellRowModel       from '../../../src/selection/grid/CellRowModel.mjs';
import ViewportController from './ViewportController.mjs';
import {relays}           from './panel.mjs';

/**
 * @summary Stages Moth Light's rules on panel F of the Harvard Mark II: the visitor finds the relay that failed the
 * Multi Adder Test, corrects its reading and logs the repair.
 *
 * Nothing on the desk calls out the fault. The visitor finds it, and the theme holds the find: the catch closes on the
 * active cell, and the breakpoint bar marks its row. A corrected reading keeps its unsaved mark until the repair is
 * logged, and the replacement field holds the danger brackets while it names no spare in stock. The relay field,
 * which the selection fills, and the log button, until the repair is complete, are disabled. Every one of those states
 * is on the desk at once, so a reader can tell them apart in either scheme.
 * @class Neo.examples.theme.firstActualCase.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.firstActualCase.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.firstActualCase.Viewport',
        /**
         * @member {String[]} cls=['fac-desk']
         */
        cls: ['fac-desk'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         */
        controller: ViewportController,
        /**
         * @member {Object[]} items The panel, the repair and the logbook.
         */
        items: [{
            module: Container,
            cls   : ['fac-shell'],
            // Its content's height: held to the desk's, it would clip what a short window cannot show, unscrollably
            flex  : 'none',
            layout: 'base',
            items : [{
                module: Container,
                cls   : ['fac-header'],
                layout: 'base',
                items : [{
                    module: Container,
                    layout: 'base',
                    items : [{
                        module: Component,
                        tag   : 'h1',
                        text  : 'First Actual Case'
                    }, {
                        module: Component,
                        cls   : ['fac-intro'],
                        text  : 'Mark II, panel F, 9 September 1947. The Multi Adder Test stopped at 15:25: one relay in its circuit reads open where the test needs it closed. Find it, correct its reading and log the repair.'
                    }]
                }, {
                    module     : ThemeSwitcher,
                    themeLabels: {
                        'neo-theme-grace-dark' : 'Moth Light Dark',
                        'neo-theme-grace-light': 'Moth Light'
                    }
                }]
            }, {
                module: Container,
                cls   : ['fac-workspace'],
                layout: 'base',
                items : [{
                    module: Container,
                    cls   : ['fac-plate', 'fac-panel'],
                    layout: 'base',
                    items : [{
                        module: Component,
                        tag   : 'h2',
                        text  : 'Panel F'
                    }, {
                        module     : GridContainer,
                        body       : {highlightModifiedCells: true},
                        cellEditing: true,
                        cls        : ['fac-grid'],
                        reference  : 'panel',
                        rowHeight  : 32,
                        sortable   : false,
                        view       : {selectionModel: CellRowModel, stripedRows: false},

                        columns: [{
                            cellAlign: 'right',
                            dataField: 'relay',
                            text     : 'Relay',
                            width    : 80
                        }, {
                            dataField: 'expected',
                            flex     : 1,
                            text     : 'Test needs'
                        }, {
                            dataField: 'measured',
                            editable : true,
                            flex     : 1,
                            text     : 'Panel reads',

                            editor: {
                                inputPattern   : /^(closed|open)$/,
                                placeholderText: 'closed or open'
                            }
                        }],

                        store: {
                            data : relays,
                            model: {trackModifiedFields: true, fields: [
                                {name: 'expected', type: 'String'},
                                {name: 'id',       type: 'Integer'},
                                {name: 'measured', type: 'String'},
                                {name: 'relay',    type: 'Integer'}
                            ]}
                        }
                    }]
                }, {
                    module: Container,
                    cls   : ['fac-plate', 'fac-repair'],
                    layout: 'base',
                    items : [{
                        module: Component,
                        tag   : 'h2',
                        text  : 'Repair'
                    }, {
                        module   : TextField,
                        clearable: false,
                        disabled : true,
                        labelText: 'Relay',
                        reference: 'relay-field'
                    }, {
                        module   : TextField,
                        labelText: 'Replacement',
                        listeners: {change: 'onRepairChange'},
                        reference: 'replacement-field',
                        required : true,
                        validator: 'validateSpare',
                        value    : 'S-12'
                    }, {
                        module   : TextField,
                        labelText: 'Note',
                        reference: 'note-field',
                        value    : 'Moth in relay.'
                    }, {
                        module   : Button,
                        disabled : true,
                        handler  : 'onLogClick',
                        reference: 'log-button',
                        text     : 'Log the repair',
                        ui       : 'primary'
                    }]
                }, {
                    module: Container,
                    cls   : ['fac-plate', 'fac-log'],
                    layout: 'base',
                    items : [{
                        module: Component,
                        tag   : 'h2',
                        text  : 'Logbook, 9 September 1947'
                    }, {
                        module   : Component,
                        cls      : ['fac-entries'],
                        reference: 'entries',
                        tag      : 'ol'
                    }]
                }]
            }]
        }]
    }
}

export default Neo.setupClass(Viewport);
