import {setup} from '../../setup.mjs';

const appName = 'StateProviderAncestorsTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';
import Store          from '../../../../src/data/Store.mjs';

class AncestorsMockComponent extends Component {
    static config = {
        className: 'Test.Unit.State.ProviderAncestors.MockComponent',
        appName,
        shown_   : null,
        store_   : null
    }

    /**
     * Every value which `shown` had, in order.
     * @member {Array} seen=[]
     */
    seen = []

    /**
     * @param {*} value
     * @param {*} oldValue
     */
    afterSetShown(value, oldValue) {
        oldValue !== undefined && this.seen.push(value)
    }
}
AncestorsMockComponent = Neo.setupClass(AncestorsMockComponent);

/**
 * @summary A container with a state provider of its own changes its page, as a dock workspace does whose page reloads.
 */
test.describe('Neo.state.Provider below a page that goes', () => {
    const pages = [];

    test.afterEach(() => {
        pages.splice(0).forEach(page => page.isDestroyed || page.destroy())
    });

    /**
     * @param {Object}  data
     * @param {Object} [stores]
     * @returns {Neo.container.Base}
     */
    function createPage(data, stores = {}) {
        let page = Neo.create(Container, {appName, stateProvider: {module: StateProvider, data, stores}});

        pages.push(page);
        return page
    }

    /**
     * @param {Neo.container.Base} page
     * @param {Object}             provider Configs of the workspace's own provider.
     * @param {Object}             bindings By the name of the item, its bind config.
     * @returns {Object} The workspace, its provider, and each item by its name.
     */
    function addWorkspace(page, provider, bindings = {}) {
        let workspace = page.add({
            module       : Container,
            stateProvider: {module: StateProvider, ...provider},
            items        : Object.values(bindings).map(bind => ({module: AncestorsMockComponent, bind}))
        });

        return {
            workspace,
            provider: workspace.stateProvider,
            ...Object.fromEntries(Object.keys(bindings).map((name, index) => [name, workspace.items[index]]))
        }
    }

    /**
     * @summary The page goes, and the workspace stays.
     * @param {Neo.container.Base} page
     * @param {Neo.container.Base} workspace
     */
    function leave(page, workspace) {
        page.remove(workspace, false, true);
        page.destroy()
    }

    test('the last state of the page stands in for it, and the next page changes it once', () => {
        let page                                         = createPage({shared: 1, user: {name: 'Ada'}}),
            {doubled, name, provider, shared, workspace} = addWorkspace(page, {formulas: {twice: data => data.shared * 2}}, {
                doubled: {shown: data => data.twice},
                name   : {shown: data => data.user.name},
                shared : {shown: data => data.shared}
            }),
            standIn;

        leave(page, workspace);
        standIn = provider.getParent();

        expect([shared.shown, doubled.shown, name.shown]).toEqual([1, 2, 'Ada']);

        page = createPage({shared: 5, user: {name: 'Vega'}});
        page.add(workspace);

        expect(shared.seen).toEqual([1, 5]);
        expect(doubled.seen).toEqual([2, 10]);
        expect(name.seen).toEqual(['Ada', 'Vega']);
        expect(provider.getParent()).toBe(page.stateProvider);
        expect(standIn.isDestroyed).toBe(true);

        leave(page, workspace);
        standIn = provider.getParent();
        workspace.destroy();
        expect(standIn.isDestroyed, 'a workspace that no page takes back takes its stand-in along').toBe(true)
    });

    test('a formula writes to the key of the next page, whatever it reads', () => {
        let page                  = createPage({fromBoth: null, fromOwn: null, shared: 1}),
            {provider, workspace} = addWorkspace(page, {
                data    : {own: 'a'},
                formulas: {
                    fromBoth: data => `${data.own}${data.shared}`,
                    fromOwn : data => `${data.own}!`
                }
            });

        expect(page.stateProvider.getData('fromBoth')).toBe('a1');

        leave(page, workspace);
        page = createPage({fromBoth: null, fromOwn: null, shared: 5});
        page.add(workspace);

        expect(page.stateProvider.getData('fromBoth')).toBe('a5');
        expect(page.stateProvider.getData('fromOwn')).toBe('a!');

        provider.setData('own', 'b');
        expect(page.stateProvider.getData('fromBoth')).toBe('b5');
        expect(page.stateProvider.getData('fromOwn')).toBe('b!')
    });

    test('a value set while there is no page is shown meanwhile, goes to the next page, and hides nothing of it', () => {
        let page                                = createPage({shared: 1, user: {name: 'Ada'}}),
            {name, provider, shared, workspace} = addWorkspace(page, {data: {own: 1}}, {
                name  : {shown: data => data.user.name},
                shared: {shown: data => data.shared}
            });

        leave(page, workspace);
        provider.setData({fresh: 'mine', shared: 3, 'user.name': 'Eos'});
        expect(shared.shown).toBe(3);
        expect(name.shown).toBe('Eos');

        page = createPage({shared: 5, user: {name: 'Vega'}});
        page.add(workspace);

        expect(page.stateProvider.getData('shared')).toBe(3);
        expect(page.stateProvider.getData('user.name')).toBe('Eos');
        expect(page.stateProvider.getDataConfig('fresh'), 'a key that no page had stays with the workspace').toBeNull();
        expect(provider.getData('fresh')).toBe('mine');

        page.stateProvider.setData({shared: 7, 'user.name': 'Clio'});
        expect(shared.shown).toBe(7);
        expect(name.shown).toBe('Clio')
    });

    test('a store binding gets the store of the next page, and keeps its own where there is none', () => {
        let page              = createPage({}, {roster: {module: Store}}),
            {list, workspace} = addWorkspace(page, {stores: {own: {module: Store}}}, {list: {store: 'stores.roster'}, mine: {store: 'stores.own'}}),
            first             = list.store;

        expect(first).toBe(page.stateProvider.getStore('roster'));

        leave(page, workspace);
        expect(list.store).toBe(first);

        page = createPage({});
        page.add(workspace);
        expect(list.store).toBe(first);

        leave(page, workspace);
        page = createPage({}, {roster: {module: Store}});
        page.add(workspace);
        expect(list.store).toBe(page.stateProvider.getStore('roster'))
    });

    test('a store binding gets the new store when its provider replaces them, and leaves a store set by hand alone', () => {
        let page              = createPage({}, {roster: {module: Store}}),
            {list, workspace} = addWorkspace(page, {}, {list: {store: 'stores.roster'}}),
            byHand            = Neo.create(Store);

        page.stateProvider.stores = {roster: {module: Store}};
        expect(list.store).toBe(page.stateProvider.getStore('roster'));

        list.store = byHand;
        createPage({}).add(workspace);
        page.add(workspace);
        expect(list.store).toBe(byHand);

        byHand.destroy()
    });

    test('providers within the workspace come along', () => {
        let page        = createPage({projected: null, shared: 1}, {roster: {module: Store}}),
            {workspace} = addWorkspace(page, {data: {own: 1}}),
            inner       = workspace.add({
                module       : Container,
                items        : [{module: AncestorsMockComponent, bind: {shown: data => data.shared, store: 'stores.roster'}}],
                stateProvider: {module: StateProvider, data: {deep: 'x'}, formulas: {projected: data => `${data.deep}!`}}
            });

        leave(page, workspace);
        inner.stateProvider.setData({shared: 3});

        page = createPage({projected: null, shared: 5}, {roster: {module: Store}});
        page.add(workspace);

        expect(page.stateProvider.getData('projected')).toBe('x!');
        expect(page.stateProvider.getData('shared')).toBe(3);
        expect(inner.items[0].store).toBe(page.stateProvider.getStore('roster'));

        page.stateProvider.setData({shared: 7});
        expect(inner.items[0].shown).toBe(7)
    });

    test('a provider passed in as an instance belongs to no component, and stays as it is when one moves', () => {
        let provider = Neo.create(StateProvider, {data: {shared: 1}}),
            page     = createPage({shared: 5}),
            view     = page.add({module: AncestorsMockComponent, bind: {shown: data => data.shared}, stateProvider: provider});

        leave(page, view);
        expect(provider.getParent()).toBeNull();

        createPage({shared: 7}).add(view);
        expect(view.shown).toBe(1);

        provider.setData({shared: 2});
        expect(view.shown).toBe(2)
    });

    test('a provider that never had one above keeps what it is given', () => {
        let {workspace} = addWorkspace(createPage({}), {data: {own: 1}}),
            alone       = Neo.create(Container, {appName, stateProvider: {module: StateProvider, data: {shared: 1}}}),
            page        = createPage({shared: 5});

        pages.push(alone);
        alone.stateProvider.setData({late: 2, shared: 3});
        page.add(alone);

        expect(alone.stateProvider.getData('shared')).toBe(3);
        expect(alone.stateProvider.getData('late')).toBe(2);
        expect(page.stateProvider.getData('shared')).toBe(5);
        expect(workspace.stateProvider.getData('own')).toBe(1)
    })
});
