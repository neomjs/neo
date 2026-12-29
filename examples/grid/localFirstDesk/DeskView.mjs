import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Button                    from '../../../src/button/Base.mjs';
import CellModel                 from '../../../src/selection/grid/CellModel.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import GridContainer             from '../../../src/grid/Container.mjs';
import Label                     from '../../../src/component/Label.mjs';
import NumberField               from '../../../src/form/field/Number.mjs';
import OrderData                 from './OrderData.mjs';
import TextField                 from '../../../src/form/field/Text.mjs';

const dateFormatter = new Intl.DateTimeFormat('en-US', {
    day  : '2-digit',
    month: 'short',
    year : 'numeric'
});

const STATUS_LABELS = Object.freeze({
    'allocated'     : 'Allocated',
    'dispatch-ready': 'Dispatch ready',
    'hold-review'   : 'Hold review',
    'staged'        : 'Staged'
});

const integerFormatter = new Intl.NumberFormat('en-US');

/**
 * @summary Composite desk layout shared by the Owner and Borrower windows of `examples/grid/localFirstDesk`.
 *
 * Exposes keyed `items` merged via `[mergeFrom]` child descriptors (`headerConfig_`, `toolbarConfig_`,
 * `telemetryConfig_`, `receiptConfig_`, `gridConfig_`, `disconnectedConfig_`, `footerConfig_`) so consumers or
 * subclasses can specialize any child declaratively without copying methods. All reactive UI state and the
 * `stores.orders` Grid binding resolve through the enclosing `Neo.state.Provider` hierarchy.
 *
 * @class Neo.examples.grid.localFirstDesk.DeskView
 * @extends Neo.container.Base
 */
class DeskView extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.grid.localFirstDesk.DeskView'
         * @protected
         */
        className: 'Neo.examples.grid.localFirstDesk.DeskView',
        /**
         * @member {String[]} cls=['local-desk-view']
         */
        cls: ['local-desk-view'],
        /**
         * Optional config overrides merged into the disconnected placeholder panel via `[mergeFrom]`.
         * @member {Object|null} disconnectedConfig_=null
         * @reactive
         */
        disconnectedConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Optional config overrides merged into the scope footer label via `[mergeFrom]`.
         * @member {Object} footerConfig_
         * @reactive
         */
        footerConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                text: 'SharedWorker single-owner store · Data-worker IndexedDB · Offline journal, Undo/Redo history & Outbox · Main-thread frame telemetry.'
            }
        },
        /**
         * Optional config overrides merged into the Turbo Mode Grid container via `[mergeFrom]`.
         * Defaults to unlocking `lineTotal` on narrower viewports so columns never clip.
         * @member {Object} gridConfig_
         * @reactive
         */
        gridConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                responsiveLockPolicy: {
                    breakpoints: [
                        {columns: {lineTotal: null,  orderId: 'start'}, maxWidth: 1360},
                        {columns: {lineTotal: 'end', orderId: 'start'}, maxWidth: 4000}
                    ]
                }
            }
        },
        /**
         * Optional config overrides merged into the header bar via `[mergeFrom]`.
         * @member {Object|null} headerConfig_=null
         * @reactive
         */
        headerConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * True when mounted inside a linked borrower window sharing Window 1's StateProvider and Store.
         * @member {Boolean} isBorrower_=false
         * @reactive
         */
        isBorrower_: false,
        /**
         * Keyed child item descriptors supporting declarative `[mergeFrom]` customization.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                headerBar: {
                    [mergeFrom]: 'headerConfig',
                    cls        : ['local-desk-header'],
                    flex       : 'none',
                    layout     : {align: 'center', ntype: 'hbox'},
                    module     : Container,
                    weight     : 10,
                    items      : [{
                        cls     : ['local-desk-heading-copy'],
                        flex    : 1,
                        layout  : {ntype: 'vbox'},
                        minWidth: 0,
                        module  : Container,
                        items   : [{
                            cls   : ['local-desk-title'],
                            module: Label,
                            tag   : 'h1',
                            text  : 'Local-first order desk'
                        }, {
                            bind: {
                                text: data => `Edit ${integerFormatter.format(data.totalOrders || OrderData.DEFAULT_ORDER_COUNT)} local orders offline across shared windows, undo or redo, close every window, and cold-restart intact.`
                            },
                            cls      : ['local-desk-subtitle'],
                            module   : Label,
                            reference: 'subtitleLabel',
                            tag      : 'p'
                        }]
                    }, {
                        bind: {
                            cls : data => data.isBorrower
                                ? ['local-desk-role-badge', 'is-borrower']
                                : ['local-desk-role-badge'],
                            text: data => data.isBorrower
                                ? (data.isDisconnected ? 'Linked window · Disconnected' : 'Linked window · Shared store')
                                : 'Owner window'
                        },
                        cls      : ['local-desk-role-badge'],
                        flex     : 'none',
                        module   : Label,
                        reference: 'roleBadge'
                    }, {
                        bind: {
                            cls : data => data.hasConflict
                                ? ['local-desk-sync-pill', 'is-conflict']
                                : data.syncState === 'syncing'
                                    ? ['local-desk-sync-pill', 'is-syncing']
                                    : data.pendingCount > 0
                                        ? ['local-desk-sync-pill', 'is-pending']
                                        : ['local-desk-sync-pill', 'is-synced'],
                            text: data => data.hasConflict
                                ? 'Conflict'
                                : data.syncState === 'syncing'
                                    ? 'Syncing'
                                    : data.pendingCount > 0
                                        ? `${integerFormatter.format(data.pendingCount)} Pending Offline`
                                        : 'Synced'
                        },
                        cls      : ['local-desk-sync-pill', 'is-synced'],
                        flex     : 'none',
                        module   : Label,
                        reference: 'syncStatusPill'
                    }, {
                        cls            : ['local-desk-theme-btn'],
                        flex           : 'none',
                        handler        : 'onThemeButtonClick',
                        iconCls        : 'fa-solid fa-sun',
                        module         : Button,
                        reference      : 'themeButton',
                        text           : 'Light theme',
                        tooltip        : 'Switch between dark and light theme',
                        ui             : 'secondary',
                        useRippleEffect: false
                    }]
                },
                toolbar: {
                    [mergeFrom]: 'toolbarConfig',
                    bind       : {hidden: data => data.isDisconnected},
                    cls        : ['local-desk-toolbar'],
                    flex       : 'none',
                    layout     : {align: 'center', ntype: 'hbox', wrap: 'wrap'},
                    module     : Container,
                    weight     : 20,
                    items      : [{
                        bind           : {disabled: data => !data.canUndo},
                        cls            : ['local-desk-action-btn'],
                        flex           : 'none',
                        handler        : 'onUndoClick',
                        iconCls        : 'fa-solid fa-rotate-left',
                        module         : Button,
                        reference      : 'undoButton',
                        text           : 'Undo',
                        ui             : 'secondary',
                        useRippleEffect: false
                    }, {
                        bind           : {disabled: data => !data.canRedo},
                        cls            : ['local-desk-action-btn'],
                        flex           : 'none',
                        handler        : 'onRedoClick',
                        iconCls        : 'fa-solid fa-rotate-right',
                        module         : Button,
                        reference      : 'redoButton',
                        text           : 'Redo',
                        ui             : 'secondary',
                        useRippleEffect: false
                    }, {
                        bind           : {hidden: data => data.isBorrower},
                        cls            : ['local-desk-primary-btn'],
                        flex           : 'none',
                        handler        : 'onOpenSecondWindowClick',
                        iconCls        : 'fa-solid fa-up-right-from-square',
                        module         : Button,
                        reference      : 'openWindowButton',
                        text           : 'Open second window',
                        useRippleEffect: false
                    }, {
                        bind: {
                            text: data => `Policy: ${data.conflictPolicy}`
                        },
                        cls            : ['local-desk-action-btn'],
                        flex           : 'none',
                        handler        : 'onCycleConflictPolicyClick',
                        iconCls        : 'fa-solid fa-code-branch',
                        module         : Button,
                        reference      : 'conflictPolicyButton',
                        tooltip        : 'Cycle Outbox 409 Conflict policy (reject-conflict, server-wins, client-wins)',
                        ui             : 'secondary',
                        useRippleEffect: false
                    }, {
                        bind           : {value: data => data.syncUrl},
                        clearable      : true,
                        cls            : ['local-desk-sync-url'],
                        flex           : 'none',
                        hideLabel      : true,
                        labelText      : 'Sync URL',
                        listeners      : {change: 'onSyncUrlChange'},
                        module         : TextField,
                        placeholderText: 'Sync URL (http://127.0.0.1:4100/records/)',
                        reference      : 'syncUrlField'
                    }, {
                        bind           : {disabled: data => data.syncState === 'syncing'},
                        cls            : ['local-desk-action-btn'],
                        flex           : 'none',
                        handler        : 'onSyncNowClick',
                        iconCls        : 'fa-solid fa-arrows-rotate',
                        module         : Button,
                        reference      : 'syncNowButton',
                        text           : 'Sync now',
                        ui             : 'secondary',
                        useRippleEffect: false
                    }, {
                        cls            : ['local-desk-action-btn'],
                        flex           : 'none',
                        handler        : 'onJumpTailClick',
                        iconCls        : 'fa-solid fa-arrow-down-short-wide',
                        module         : Button,
                        reference      : 'jumpTailButton',
                        text           : 'Jump to tail',
                        ui             : 'secondary',
                        useRippleEffect: false
                    }, {
                        bind           : {hidden: data => data.isBorrower},
                        cls            : ['local-desk-danger-btn'],
                        flex           : 'none',
                        handler        : 'onResetLocalDbClick',
                        iconCls        : 'fa-solid fa-database',
                        module         : Button,
                        reference      : 'resetDbButton',
                        text           : 'Reset local DB',
                        ui             : 'secondary',
                        useRippleEffect: false
                    }]
                },
                telemetryBar: {
                    [mergeFrom]: 'telemetryConfig',
                    bind       : {hidden: data => data.isDisconnected},
                    cls        : ['local-desk-telemetry'],
                    flex       : 'none',
                    layout     : {align: 'center', ntype: 'hbox', wrap: 'wrap'},
                    module     : Container,
                    weight     : 30,
                    items      : [{
                        cls   : ['local-desk-metric'],
                        flex  : 1,
                        layout: {ntype: 'vbox'},
                        module: Container,
                        items : [{
                            cls   : ['local-desk-metric-label'],
                            module: Label,
                            text  : 'Time to usable (store load)'
                        }, {
                            bind: {
                                text: data => data.timeToUsableMs !== null
                                    ? `${Number(data.timeToUsableMs).toFixed(1)} ms · ${integerFormatter.format(data.totalOrders)} rows`
                                    : 'Loading…'
                            },
                            cls      : ['local-desk-metric-value'],
                            module   : Label,
                            reference: 'hydrateMetricValue'
                        }]
                    }, {
                        cls   : ['local-desk-metric'],
                        flex  : 1,
                        layout: {ntype: 'vbox'},
                        module: Container,
                        items : [{
                            cls   : ['local-desk-metric-label'],
                            module: Label,
                            text  : 'Journal / Undo recovery'
                        }, {
                            bind: {
                                text: data => `${integerFormatter.format(data.replayedOps)} replayed · ${integerFormatter.format(data.historyDepth)} ${data.historyDepth === 1 ? 'history step' : 'history steps'}`
                            },
                            cls      : ['local-desk-metric-value'],
                            module   : Label,
                            reference: 'recoveryMetricValue'
                        }]
                    }, {
                        cls   : ['local-desk-metric'],
                        flex  : 1,
                        layout: {ntype: 'vbox'},
                        module: Container,
                        items : [{
                            cls   : ['local-desk-metric-label'],
                            module: Label,
                            text  : 'Main-thread RAF (p50 / p95 / max)'
                        }, {
                            bind     : {text: data => data.rafSummary},
                            cls      : ['local-desk-metric-value'],
                            module   : Label,
                            reference: 'rafMetricValue'
                        }]
                    }, {
                        cls   : ['local-desk-metric'],
                        flex  : 1,
                        layout: {ntype: 'vbox'},
                        module: Container,
                        items : [{
                            cls   : ['local-desk-metric-label'],
                            module: Label,
                            text  : 'Long tasks (>50 ms)'
                        }, {
                            bind     : {text: data => data.longTaskSummary},
                            cls      : ['local-desk-metric-value'],
                            module   : Label,
                            reference: 'longTaskMetricValue'
                        }]
                    }]
                },
                receiptBanner: {
                    [mergeFrom]: 'receiptConfig',
                    bind       : {
                        cls : data => data.hasConflict
                            ? ['local-desk-receipt', 'has-conflict']
                            : ['local-desk-receipt'],
                        text: data => data.lastReceipt
                    },
                    cls   : ['local-desk-receipt'],
                    flex  : 'none',
                    module: Label,
                    vdom  : {'aria-live': 'polite', role: 'status'},
                    weight: 40
                },
                grid: {
                    [mergeFrom]: 'gridConfig',
                    bind       : {
                        hidden: data => data.isDisconnected,
                        store : 'stores.orders'
                    },
                    cellEditing: true,
                    weight     : 50,
                    columns    : [{
                        dataField: 'orderId',
                        editable : false,
                        locked   : 'start',
                        text     : 'Order',
                        width    : 120
                    }, {
                        dataField: 'account',
                        editable : false,
                        text     : 'Account',
                        width    : 204
                    }, {
                        dataField: 'region',
                        editable : false,
                        text     : 'Region',
                        width    : 84
                    }, {
                        dataField: 'sku',
                        editable : false,
                        text     : 'SKU',
                        width    : 102
                    }, {
                        dataField: 'item',
                        editable : false,
                        text     : 'Component',
                        width    : 246
                    }, {
                        cellAlign  : 'right',
                        dataField  : 'quantity',
                        editable   : true,
                        headerAlign: 'right',
                        renderer   : ({gridContainer, record, value}) => {
                            let isPending = Boolean(gridContainer?.store?.pendingOrderIds?.has(record.orderId));

                            return [{
                                cls : isPending
                                    ? ['local-desk-qty-cell', 'is-pending']
                                    : ['local-desk-qty-cell'],
                                tag : 'span',
                                text: isPending ? `● ${value}` : String(value)
                            }]
                        },
                        editor   : {
                            clearable        : false,
                            errorTextMaxValue: ({maxValue}) => `Max ${maxValue} units`,
                            errorTextMinValue: ({minValue}) => `Min ${minValue} unit`,
                            maxValue         : OrderData.MAX_ORDER_QTY,
                            minValue         : 1,
                            module           : NumberField,
                            required         : true
                        },
                        text : 'Quantity ✎',
                        width: 112
                    }, {
                        cellAlign  : 'right',
                        dataField  : 'unitPrice',
                        editable   : false,
                        headerAlign: 'right',
                        text       : 'Unit price',
                        type       : 'currency',
                        width      : 118
                    }, {
                        dataField: 'status',
                        editable : false,
                        renderer : ({value}) => [{
                            cls : ['local-desk-status-badge', `is-${value || 'allocated'}`],
                            tag : 'span',
                            text: STATUS_LABELS[value] || value || ''
                        }],
                        text : 'Dispatch status',
                        width: 146
                    }, {
                        dataField: 'shipDate',
                        editable : false,
                        renderer : ({value}) => value instanceof Date
                            ? dateFormatter.format(value)
                            : (typeof value === 'string' && value ? value.slice(0, 10) : ''),
                        text : 'Ship date',
                        width: 136
                    }, {
                        cellAlign  : 'right',
                        dataField  : 'lineTotal',
                        editable   : false,
                        headerAlign: 'right',
                        locked     : 'end',
                        text       : 'Line total',
                        type       : 'currency',
                        width      : 132
                    }],
                    flex     : 1,
                    module   : GridContainer,
                    reference: 'grid',
                    view     : {
                        selectionModel: CellModel
                    }
                },
                disconnectedPanel: {
                    [mergeFrom]: 'disconnectedConfig',
                    bind       : {hidden: data => !data.isDisconnected},
                    cls        : ['local-desk-disconnected'],
                    flex       : 1,
                    layout     : {align: 'center', ntype: 'vbox', pack: 'center'},
                    module     : Container,
                    vdom       : {'aria-live': 'polite', cn: [], role: 'status'},
                    weight     : 60,
                    items      : [{
                        module: Component,
                        vdom  : {cn: [
                            {cls: ['local-desk-disconnected-title'], tag: 'h2', text: 'Owner window disconnected'},
                            {cls: ['local-desk-disconnected-body'],  tag: 'p',  text: 'Window 1 closed its SharedWorker session. Open a new second window from an active Local-First Order Desk to attach to its shared store.'}
                        ]}
                    }]
                },
                scopeFooter: {
                    [mergeFrom]: 'footerConfig',
                    cls        : ['local-desk-footer'],
                    flex       : 'none',
                    module     : Label,
                    weight     : 70
                }
            }
        },
        /**
         * @member {Object} layout={align:'stretch',ntype:'vbox'}
         */
        layout: {
            align: 'stretch',
            ntype: 'vbox'
        },
        /**
         * Optional config overrides merged into the receipt banner via `[mergeFrom]`.
         * @member {Object|null} receiptConfig_=null
         * @reactive
         */
        receiptConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Optional config overrides merged into the telemetry bar via `[mergeFrom]`.
         * @member {Object|null} telemetryConfig_=null
         * @reactive
         */
        telemetryConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Optional config overrides merged into the action toolbar via `[mergeFrom]`.
         * @member {Object|null} toolbarConfig_=null
         * @reactive
         */
        toolbarConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        }
    }
}

export default Neo.setupClass(DeskView);
