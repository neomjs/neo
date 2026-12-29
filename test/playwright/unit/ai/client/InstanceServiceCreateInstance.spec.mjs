import {setup} from '../../../setup.mjs';

const appName = 'ClientInstanceServiceCreateInstanceTest';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import Component          from '../../../../../src/component/Base.mjs';
import Container          from '../../../../../src/container/Base.mjs';
import Panel              from '../../../../../src/container/Panel.mjs';
import Dialog             from '../../../../../src/dialog/Base.mjs';
import GridContainer      from '../../../../../src/grid/Container.mjs';
import Store              from '../../../../../src/data/Store.mjs';
import TabContainer       from '../../../../../src/tab/Container.mjs';
import ComponentManager   from '../../../../../src/manager/Component.mjs';
import InstanceManager    from '../../../../../src/manager/Instance.mjs';
import StoreManager       from '../../../../../src/manager/Store.mjs';
import InstanceService    from '../../../../../src/ai/client/InstanceService.mjs';
import TransactionService from '../../../../../src/ai/TransactionService.mjs';
import WriteGuard         from '../../../../../src/ai/WriteGuard.mjs';

const ID  = {agentId: 'agent-a', sessionId: 'sess-a'};
const ID2 = {agentId: 'agent-b', sessionId: 'sess-b'};

/**
 * @summary A component with a mixin config, a public field and its own accessor.
 * @class Neo.test.ai.client.CreateDeviationProbe
 * @extends Neo.component.Base
 */
class CreateDeviationProbe extends Component {
    static config = {
        className: 'Neo.test.ai.client.CreateDeviationProbe',
        ntype    : 'create-deviation-probe',
        /**
         * @member {String} ownConfig_='default'
         * @reactive
         */
        ownConfig_: 'default',
        mixins    : ['Neo.mixin.DomEvents']
    }

    publicField = 1

    get computed()      {return this._computed ?? 0}
    set computed(value) {this._computed = value}
}

CreateDeviationProbe = Neo.setupClass(CreateDeviationProbe);

/**
 * @summary App-worker coverage for `create_instance`: standalone creation, parent attach, undo, and write guard.
 *
 * This exercises the actual heap mutation path behind the MCP tool. Standalone data instances do not have a
 * component subtree, while parent-attached components must still compose with the existing `WriteGuard`.
 */
test.describe('Neo.ai.client.InstanceService - create_instance', () => {
    let container, service, transactionService;

    test.beforeEach(() => {
        transactionService = Neo.create(TransactionService);

        const client = {
            transactionService,
            writeGuard   : Neo.create(WriteGuard),
            handleRequest: (method, params, ctx) => service[Neo.snakeToCamel(method)](params, ctx)
        };

        service   = Neo.create(InstanceService, {client});
        container = Neo.create(Container, {appName, id: 'create-instance-container', items: []});
        container.promiseUpdate = async () => ({})
    });

    test.afterEach(() => {
        if (container && !container.isDestroyed) {
            container.destroy()
        }

        const store = Neo.get('created-store');
        if (store && !store.isDestroyed) {
            store.destroy()
        }
    });

    test('creates a standalone Store and undo destroys it', async () => {
        const result = service.createInstance({
            className: 'Neo.data.Store',
            config   : {
                id   : 'created-store',
                data : [{id: 'row-1', label: 'Alpha'}],
                model: {fields: [{name: 'id'}, {name: 'label'}]}
            }
        }, ID);

        expect(result).toEqual({id: 'created-store', className: 'Neo.data.Store'});
        expect(Neo.get('created-store')).toBeInstanceOf(Store);
        expect(StoreManager.items.map(store => store.id)).toContain('created-store');
        expect(transactionService.stackOf({id: ID}).committed).toHaveLength(1);

        const undo = await service.undo({}, ID);

        expect(undo.undone).toBe(true);
        expect(Neo.get('created-store')).toBeNull()
    });

    test('creates and attaches a component under a write-guarded parent', async () => {
        const result = service.createInstance({
            ntype   : 'component',
            parentId: 'create-instance-container',
            config  : {id: 'created-button', text: 'Created'}
        }, ID);

        expect(result).toEqual({
            id       : 'created-button',
            className: 'Neo.component.Base',
            parentId : 'create-instance-container'
        });
        expect(Neo.getComponent('created-button')).toBeInstanceOf(Component);
        expect(Neo.getComponent('created-button').parentId).toBe('create-instance-container');
        expect(container.items.map(item => item.id)).toContain('created-button');

        const undo = await service.undo({}, ID);

        expect(undo.undone).toBe(true);
        expect(Neo.getComponent('created-button')?.isDestroyed ?? true).toBe(true)
    });

    test('rejects `module` class references at top level and nested (recursive boundary)', () => {
        expect(() => service.createInstance({
            config: {module: 'Neo.button.Base'}
        }, ID)).toThrow(/module.*cannot cross/);

        expect(() => service.createInstance({
            config: {items: [{module: 'Neo.button.Base'}]}
        }, ID)).toThrow(/module.*cannot cross/);

        expect(() => service.createInstance({
            className: 'Neo.container.Base',
            config   : {items: [{ntype: 'button', config: {module: 'Neo.button.Base'}}]}
        }, ID)).toThrow(/module.*cannot cross/);
    });

    test('denies a conflicting parent-attached create through WriteGuard', () => {
        service.createInstance({
            ntype   : 'component',
            parentId: 'create-instance-container',
            config  : {id: 'created-button'}
        }, ID);

        expect(() => service.createInstance({
            ntype   : 'component',
            parentId: 'create-instance-container',
            config  : {id: 'conflict-button'}
        }, ID2)).toThrow(/Write denied/);

        expect(Neo.getComponent('conflict-button')).toBeNull()
    });

    test('internal destroy_instance is replay-only', () => {
        service.createInstance({
            className: 'Neo.data.Store',
            config   : {id: 'created-store'}
        }, ID);

        expect(() => service.destroyInstance({id: 'created-store'}, ID)).toThrow(/internal undo\/redo replay/);
        expect(Neo.get('created-store')).toBeInstanceOf(Store)
    });

    test('the captured create forward-op retains a top-level ntype despite instantiation (regression lock, #13412)', () => {
        service.createInstance({
            ntype   : 'component',
            parentId: 'create-instance-container',
            config  : {id: 'capture-button', text: 'Captured'}
        }, ID);

        const op = transactionService.stackOf({id: ID}).committed[0].ops[0];

        expect(op.forward.tool).toBe('create_instance');
        // Neo.ntype / Neo.create consume the meta keys off the live createConfig during instantiation,
        // so the redo forward-op must carry a pre-instantiation snapshot — else a redo re-dispatch has
        // no class to instantiate and fails closed.
        expect(op.forward.args.config.ntype).toBe('component')
    });

    test('create -> undo -> redo re-applies the create (the undo/redo cycle, #13412)', async () => {
        service.createInstance({
            ntype   : 'component',
            parentId: 'create-instance-container',
            config  : {id: 'redo-button', text: 'Redo me'}
        }, ID);
        expect(Neo.getComponent('redo-button')).toBeInstanceOf(Component);

        const undo = await service.undo({}, ID);
        expect(undo.undone).toBe(true);
        expect(Neo.getComponent('redo-button')?.isDestroyed ?? true).toBe(true);

        // Pre-fix this returned {redone:false, reason:'redo-denied: provide className or ntype'} — the
        // captured forward-op had lost its ntype. redone:true + reapplied:1 locks the re-dispatch.
        const redo = await service.redo({}, ID);
        expect(redo.redone).toBe(true);
        expect(redo.reapplied).toBe(1)
    });

    test('a mistyped config and a refused value come back with their path and nearest name', () => {
        const typo = service.createInstance({
            ntype : 'button',
            config: {id: 'typo-button', titel: 'Save'}
        }, ID);

        expect(typo).toEqual({id: 'typo-button', className: 'Neo.button.Base', unknown: ['titel']});
        expect(Neo.getComponent('typo-button').titel).toBe('Save');

        const refused = service.createInstance({
            ntype : 'button',
            config: {id: 'refused-button', badgePosition: 'somewhere'}
        }, ID);

        expect(refused).toEqual({
            id       : 'refused-button',
            className: 'Neo.button.Base',
            actual   : {badgePosition: 'top-end'}
        });
        expect(Neo.getComponent('refused-button').badgePosition).toBe('top-end');

        const nested = service.createInstance({
            ntype : 'container',
            config: {
                id   : 'nested-container',
                items: [{ntype: 'button', id: 'nested-button', tekst: 'Save'}]
            }
        }, ID);

        expect(nested).toEqual({
            id       : 'nested-container',
            className: 'Neo.container.Base',
            unknown  : [{path: 'items[0].tekst', nearest: 'text'}]
        });
        expect(Neo.getComponent('nested-button').tekst).toBe('Save');

        const layout = service.createInstance({
            ntype : 'container',
            config: {
                id    : 'layout-container',
                layout: {ntype: 'vbox', align: 'stretch', aliggn: 'stretch'}
            }
        }, ID);

        expect(layout).toEqual({
            id       : 'layout-container',
            className: 'Neo.container.Base',
            unknown  : [{path: 'layout.aliggn', nearest: 'align'}]
        });
        expect(Neo.getComponent('layout-container').layout.align).toBe('stretch')
    });

    test('a correct tree of 20 components answers only id and className', () => {
        const items = Array.from({length: 20}, (_, index) => ({
            ntype: 'button',
            id   : `clean-button-${index}`,
            text : `Button ${index}`,
            width: 100
        }));

        const result = service.createInstance({
            ntype : 'container',
            config: {id: 'clean-container', layout: {ntype: 'vbox', align: 'stretch'}, items}
        }, ID);

        expect(result).toEqual({id: 'clean-container', className: 'Neo.container.Base'})
    });

    test('a panel and a dialog with a header each answer only id and className for a correct button', () => {
        const panel = service.createInstance({
            ntype : 'panel',
            config: {
                id     : 'header-panel',
                headers: [{dock: 'top', text: 'Header'}],
                items  : [{ntype: 'button', id: 'panel-button', text: 'Click'}]
            }
        }, ID);

        expect(panel).toEqual({id: 'header-panel', className: 'Neo.container.Panel'});

        const dialog = service.createInstance({
            ntype : 'dialog',
            config: {
                id   : 'header-dialog',
                items: [{ntype: 'button', id: 'dialog-button', text: 'Click'}]
            }
        }, ID);

        expect(dialog).toEqual({id: 'header-dialog', className: 'Neo.dialog.Base'})
    });

    test('a typo inside a panel or dialog button is reported against the button, not the header', () => {
        const panel = service.createInstance({
            ntype : 'panel',
            config: {
                id     : 'typo-panel',
                headers: [{dock: 'top', text: 'Header'}],
                items  : [{ntype: 'button', id: 'typo-panel-button', tekst: 'Click'}]
            }
        }, ID);

        expect(panel).toEqual({
            id       : 'typo-panel',
            className: 'Neo.container.Panel',
            unknown  : [{path: 'items[0].tekst', nearest: 'text'}]
        });

        const dialog = service.createInstance({
            ntype : 'dialog',
            config: {
                id   : 'typo-dialog',
                items: [{ntype: 'button', id: 'typo-dialog-button', tekst: 'Click'}]
            }
        }, ID);

        expect(dialog).toEqual({
            id       : 'typo-dialog',
            className: 'Neo.dialog.Base',
            unknown  : [{path: 'items[0].tekst', nearest: 'text'}]
        })
    });

    test('a panel with a header and matching toolbar/container items answers only id and className', () => {
        const result = service.createInstance({
            ntype : 'panel',
            config: {
                id     : 'orders-panel',
                headers: [{dock: 'top', text: 'Orders'}],
                items  : [
                    {ntype: 'toolbar', id: 'filters', items: [{ntype: 'button', id: 'new-order', text: 'New'}]},
                    {ntype: 'container', id: 'content', items: []}
                ]
            }
        }, ID);

        expect(result).toEqual({id: 'orders-panel', className: 'Neo.container.Panel'})
    });

    test('a typo inside the toolbar of a panel with a header keeps its nested path', () => {
        const result = service.createInstance({
            ntype : 'panel',
            config: {
                id     : 'orders-panel-typo',
                headers: [{dock: 'top', text: 'Orders'}],
                items  : [
                    {ntype: 'toolbar', id: 'typo-filters', items: [{ntype: 'button', id: 'typo-new-order', tekst: 'New'}]},
                    {ntype: 'container', id: 'typo-content', items: []}
                ]
            }
        }, ID);

        expect(result).toEqual({
            id       : 'orders-panel-typo',
            className: 'Neo.container.Panel',
            unknown  : [{path: 'items[0].items[0].tekst', nearest: 'text'}]
        })
    });

    test('a plain container holding a panel with a header still pairs its own items', () => {
        const result = service.createInstance({
            ntype : 'container',
            config: {
                id   : 'outer-panel-container',
                items: [{
                    ntype  : 'panel',
                    id     : 'outer-inner-panel',
                    headers: [{dock: 'top', text: 'Orders'}],
                    items  : [{ntype: 'button', id: 'outer-inner-button', tekst: 'New'}]
                }]
            }
        }, ID);

        expect(result).toEqual({
            id       : 'outer-panel-container',
            className: 'Neo.container.Base',
            unknown  : [{path: 'items[0].items[0].tekst', nearest: 'text'}]
        })
    });

    test('a plain container with a user-authored bodyContainer child still pairs its own items', () => {
        const result = service.createInstance({
            ntype : 'container',
            config: {
                id   : 'user-body-container',
                items: [{
                    ntype    : 'container',
                    id       : 'user-body-child',
                    reference: 'bodyContainer',
                    items    : [{ntype: 'button', id: 'user-body-button', tekst: 'Save'}]
                }]
            }
        }, ID);

        expect(result).toEqual({
            id       : 'user-body-container',
            className: 'Neo.container.Base',
            unknown  : [{path: 'items[0].items[0].tekst', nearest: 'text'}]
        })
    });

    test('short names get no nearest guess, while tekst, widht and hiden keep theirs', () => {
        const short = service.createInstance({
            ntype : 'button',
            config: {id: 'short-button', gap: 1, src: 'x', rows: 2, max: 3}
        }, ID);

        expect(short).toEqual({
            id       : 'short-button',
            className: 'Neo.button.Base',
            unknown  : ['gap', 'src', 'rows', 'max']
        });

        const typos = service.createInstance({
            ntype : 'button',
            config: {id: 'typo-button-2', tekst: 'x', widht: 1, hiden: true}
        }, ID);

        expect(typos).toEqual({
            id       : 'typo-button-2',
            className: 'Neo.button.Base',
            unknown  : [
                {path: 'tekst', nearest: 'text'},
                {path: 'widht', nearest: 'width'},
                {path: 'hiden', nearest: 'hidden'}
            ]
        })
    });

    test('a name the parent reads is not unknown: flex on an hbox child and header on a tab child', () => {
        const hbox = service.createInstance({
            ntype : 'container',
            config: {
                id    : 'flex-container',
                layout: {ntype: 'hbox'},
                items : [{ntype: 'button', id: 'flex-button', flex: 1, text: 'Grow'}]
            }
        }, ID);

        expect(hbox).toEqual({id: 'flex-container', className: 'Neo.container.Base'});
        expect(Neo.getComponent('flex-button').flex).toBe(1);

        const tab = service.createInstance({
            ntype : 'tab-container',
            config: {
                id   : 'tab-container',
                items: [{ntype: 'button', id: 'tab-card', header: {text: 'Tab'}, text: 'Body'}]
            }
        }, ID);

        expect(tab).toEqual({id: 'tab-container', className: 'Neo.tab.Container'});
        expect(Neo.getComponent('tab-card').header).toEqual({text: 'Tab'})
    });

    test('a mixin config, a public field, an accessor and listeners/bind/reference are never unknown', () => {
        const result = service.createInstance({
            className: 'Neo.test.ai.client.CreateDeviationProbe',
            config   : {
                id          : 'probe-component',
                ownConfig   : 'changed',
                publicField : 2,
                computed    : 3,
                domListeners: {click: 'onClick'},
                listeners   : {custom: 'onCustom'},
                bind        : {text: 'label'},
                reference   : 'probe-ref'
            }
        }, ID);

        expect(result).toEqual({id: 'probe-component', className: 'Neo.test.ai.client.CreateDeviationProbe'})
    });

    test('a value a hook turned into an instance is not reported', () => {
        const result = service.createInstance({
            ntype : 'container',
            config: {
                id    : 'instance-container',
                layout: {ntype: 'vbox', align: 'stretch'}
            }
        }, ID);

        expect(result).toEqual({id: 'instance-container', className: 'Neo.container.Base'});
        expect(Neo.getComponent('instance-container').layout.className).toBe('Neo.layout.VBox')
    });

    test('with 50 mistakes the answer lists 20 and carries the total', () => {
        const items = Array.from({length: 50}, (_, index) => ({
            ntype: 'button',
            id   : `mistake-button-${index}`,
            tekst: `Button ${index}`
        }));

        const result = service.createInstance({
            ntype : 'container',
            config: {id: 'mistake-container', items}
        }, ID);

        expect(result.id).toBe('mistake-container');
        expect(result.className).toBe('Neo.container.Base');
        expect(result.total).toBe(50);
        expect(result.unknown).toHaveLength(20);
        expect(result.unknown[0]).toEqual({path: 'items[0].tekst', nearest: 'text'});
        expect(result.unknown[19]).toEqual({path: 'items[19].tekst', nearest: 'text'})
    });

    test('a grid column config is checked against the column and its header button', () => {
        const result = service.createInstance({
            ntype : 'grid-container',
            config: {
                id   : 'deviation-grid',
                store: {
                    ntype: 'store',
                    data : [{id: 1, label: 'Alpha'}],
                    model: {fields: [{name: 'id'}, {name: 'label'}]}
                },
                columns: [
                    {dataField: 'id', text: 'ID', width: 80},
                    {dataField: 'label', text: 'Label', widht: 100}
                ]
            }
        }, ID);

        expect(result).toEqual({
            id       : 'deviation-grid',
            className: 'Neo.grid.Container',
            unknown  : [{path: 'columns[1].widht', nearest: 'width'}]
        });
        expect(Neo.getComponent('deviation-grid')).toBeInstanceOf(GridContainer)
    });

    test('undo of a creation with findings still destroys the instance', async () => {
        service.createInstance({
            ntype : 'button',
            config: {id: 'undo-typo-button', titel: 'Save'}
        }, ID);

        expect(Neo.getComponent('undo-typo-button')).toBeInstanceOf(Component);

        const undo = await service.undo({}, ID);

        expect(undo.undone).toBe(true);
        expect(Neo.getComponent('undo-typo-button')?.isDestroyed ?? true).toBe(true)
    })
});
