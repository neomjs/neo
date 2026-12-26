import {setup} from '../../setup.mjs';

const appName = 'StateProviderTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Component       from '../../../../src/component/Base.mjs';
import Effect          from '../../../../src/core/Effect.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Plugin          from '../../../../src/plugin/Base.mjs';
import StateProvider   from '../../../../src/state/Provider.mjs';
import Store           from '../../../../src/data/Store.mjs';
import StoreManager    from '../../../../src/manager/Store.mjs';

// Mock Component for testing purposes
class MockComponent extends Component {
    static config = {
        className  : 'Mock.Component',
        appName,
        testConfig_: null,
        userObject_: null
    }
}
MockComponent = Neo.setupClass(MockComponent);

// Its bound config's afterSet builds an Effect, as creating a bound child does, then reads another of its configs
class NestedEffectComponent extends Component {
    static config = {
        className: 'Test.Unit.State.Provider.NestedEffectComponent',
        appName,
        label_   : null,
        other_   : 0
    }

    afterSetLabel(value, oldValue) {
        new Effect(() => {}).destroy();
        this.other
    }
}
NestedEffectComponent = Neo.setupClass(NestedEffectComponent);

// Helper function to convert a proxy to a plain object for deep comparison
function proxyToObject(proxy) {
    return JSON.parse(JSON.stringify(proxy));
}

test.describe('Neo.state.Provider (Node.js)', () => {

    test('Provider should initialize with data and create configs', () => {
        const component = Neo.create(MockComponent, {
            stateProvider: {
                data: {name: 'Test', value: 123, user: {firstName: 'John'}}
            }
        });
        const provider = component.getStateProvider();

        expect(provider.getDataConfig('name').get()).toBe('Test');
        expect(provider.getDataConfig('value').get()).toBe(123);
        expect(provider.getDataConfig('user.firstName').get()).toBe('John');

        component.destroy();
    });

    test('Provider should update data and trigger config changes', () => {
        const component = Neo.create(MockComponent, {stateProvider: {data: {counter: 0}}});
        const provider  = component.getStateProvider();

        let effectRunCount = 0;
        provider.createBinding(component.id, 'testConfig', data => {
            effectRunCount++;
            return data.counter;
        });

        expect(effectRunCount).toBe(1);
        expect(component.testConfig).toBe(0);

        component.setState('counter', 1);
        expect(effectRunCount).toBe(2);
        expect(component.testConfig).toBe(1);

        component.setState({counter: 2});
        expect(effectRunCount).toBe(3);
        expect(component.testConfig).toBe(2);

        component.destroy();
    });

    test('Provider should handle hierarchical data access', () => {
        const parentComponent = Neo.create(MockComponent, {
            stateProvider: {data: {appTitle: 'My App', user: {firstName: 'Parent'}}}
        });
        const childComponent = Neo.create(MockComponent, {
            stateProvider  : {data: {user: {lastName: 'Child'}}},
            parentComponent: parentComponent
        });

        let effectRunCount = 0;
        childComponent.getStateProvider().createBinding(childComponent.id, 'testConfig', data => {
            effectRunCount++;
            return `${data.appTitle} - ${data.user.firstName} ${data.user.lastName}`;
        });

        expect(effectRunCount).toBe(1);
        expect(childComponent.testConfig).toBe('My App - Parent Child');

        parentComponent.setState('appTitle', 'New App Title');
        expect(effectRunCount).toBe(2);
        expect(childComponent.testConfig).toBe('New App Title - Parent Child');

        childComponent.setState('user.lastName', 'New Child');
        expect(effectRunCount).toBe(3);
        expect(childComponent.testConfig).toBe('New App Title - Parent New Child');

        parentComponent.setState('user.firstName', 'New Parent');
        expect(effectRunCount).toBe(4);
        expect(childComponent.testConfig).toBe('New App Title - New Parent New Child');

        parentComponent.destroy();
        childComponent.destroy();
    });

    test('setDataAtSameLevel shadows ancestor scalar and nested keys while setData updates the nearest owner', () => {
        const parent      = Neo.create(StateProvider, {data: {title: 'Parent', user: {name: 'Parent', shared: 1}}}),
              child       = Neo.create(StateProvider, {parent}),
              grandchild  = Neo.create(StateProvider, {parent: child}),
              parentTitle = parent.getDataConfig('title'),
              parentName  = parent.getDataConfig('user.name');

        try {
            child.setDataAtSameLevel('title', 'Child');
            child.setDataAtSameLevel({user: {name: 'Child'}});

            expect(parent.getData('title')).toBe('Parent');
            expect(parent.getData('user.name')).toBe('Parent');
            expect(parent.getDataConfig('title')).toBe(parentTitle);
            expect(parent.getDataConfig('user.name')).toBe(parentName);
            expect(parent.getOwnerOfDataProperty('title').owner).toBe(parent);
            expect(parent.getOwnerOfDataProperty('user.name').owner).toBe(parent);
            expect(child.getData('title')).toBe('Child');
            expect(child.getData('user.name')).toBe('Child');
            expect(child.getOwnerOfDataProperty('title').owner).toBe(child);
            expect(child.getOwnerOfDataProperty('user.name').owner).toBe(child);
            expect(child.getData('user.shared'), 'other leaves still inherit').toBe(1);

            grandchild.setData({title: 'Nearest', user: {name: 'Nearest', shared: 2}});

            expect(child.getData('title')).toBe('Nearest');
            expect(child.getData('user.name')).toBe('Nearest');
            expect(parent.getData('title')).toBe('Parent');
            expect(parent.getData('user.name')).toBe('Parent');
            expect(parent.getData('user.shared')).toBe(2);
            expect(grandchild.getOwnerOfDataProperty('user.name').owner).toBe(child);
            expect(grandchild.getOwnerOfDataProperty('user.shared').owner).toBe(parent)
        } finally {
            grandchild.destroy();
            child.destroy();
            parent.destroy()
        }
    });

    test('Provider should remove bindings on component destroy', () => {
        const component = Neo.create(MockComponent, {stateProvider: {data: {test: 1}}});
        const provider  = component.getStateProvider();

        let   effectRunCount = 0;
        const bindingEffect  = provider.createBinding(component.id, 'testConfig', data => {
            effectRunCount++;
            return data.test;
        });

        expect(effectRunCount).toBe(1);
        expect(bindingEffect.isDestroyed).toBe(false);

        component.destroy();
        expect(bindingEffect.isDestroyed).toBe(true);

        provider.setData('test', 2);
        expect(effectRunCount).toBe(1);
    });

    test('Provider should remove bindings on provider destroy', () => {
        const component = Neo.create(MockComponent, {stateProvider: {data: {test: 1}}});
        const provider  = component.getStateProvider();

        let   effectRunCount = 0;
        const bindingEffect  = provider.createBinding(component.id, 'testConfig', data => {
            effectRunCount++;
            return data.test;
        });

        expect(effectRunCount).toBe(1);
        expect(bindingEffect.isDestroyed).toBe(false);

        provider.destroy();
        expect(bindingEffect.isDestroyed).toBe(true);

        component.setState('test', 2);
        expect(effectRunCount).toBe(1);

        component.destroy();
    });

    test('setData should create new data properties if they do not exist', () => {
        const component = Neo.create(MockComponent, {stateProvider: {data: {}}});
        const provider  = component.getStateProvider();

        let effectRunCount = 0;
        provider.createBinding(component.id, 'testConfig', data => {
            effectRunCount++;
            return data.newProp;
        });

        expect(effectRunCount).toBe(1);
        expect(component.testConfig).toBe(null);

        component.setState('newProp', 'hello');
        expect(effectRunCount).toBe(2);
        expect(component.testConfig).toBe('hello');
        expect(provider.getDataConfig('newProp').get()).toBe('hello');

        component.setState('nested.newProp', 'world');
        expect(provider.getDataConfig('nested.newProp').get()).toBe('world');

        component.destroy();
    });

    test('Two-way binding should update state provider from component config changes', () => {
        const component = Neo.create(MockComponent, {
            stateProvider: {
                data: {inputValue: 'initial'}
            },
            bind: {
                testConfig: {key: 'inputValue', twoWay: true}
            }
        });
        const provider = component.getStateProvider();

        expect(component.testConfig).toBe('initial');
        expect(provider.getDataConfig('inputValue').get()).toBe('initial');

        component.testConfig = 'updated from component';
        expect(provider.getDataConfig('inputValue').get()).toBe('updated from component');

        provider.setData('inputValue', 'updated from provider');
        expect(component.testConfig).toBe('updated from provider');

        component.destroy();
    });

    test('A bound write whose afterSet runs an Effect leaves the formatter independent of its later reads', () => {
        let formatterRuns = 0;

        const component = Neo.create(NestedEffectComponent, {
            stateProvider: {
                data: {name: 'first'}
            },
            bind: {
                label: data => {formatterRuns++; return data.name}
            }
        });
        const provider = component.getStateProvider();

        // A bound write after construction: its afterSet builds an Effect, then reads `other`
        provider.setData('name', 'second');
        expect(component.label).toBe('second');

        const runs = formatterRuns;

        component.other = 1;
        expect(formatterRuns, 'an afterSet read is not a formatter dependency').toBe(runs);

        provider.setData('name', 'third');
        expect(component.label).toBe('third');
        expect(formatterRuns).toBe(runs + 1);

        component.destroy();
    });

    test('Two-way binding should handle nested data properties', () => {
        let userEffectRuns = 0;

        const component = Neo.create(MockComponent, {
            stateProvider: {
                data: {
                    user: {
                        name: 'initial'
                    }
                }
            },
            bind: {
                testConfig: { key: 'user.name', twoWay: true },
                userObject: 'user'
            }
        });
        const provider = component.getStateProvider();

        const userEffect = new Neo.core.Effect(() => {
            userEffectRuns++;
            return provider.getData('user');
        });

        expect(userEffectRuns).toBe(1);
        expect(component.testConfig).toBe('initial');
        expect(provider.getData('user.name')).toBe('initial');

        component.testConfig = 'updated from component';
        expect(provider.getData('user.name')).toBe('updated from component');
        expect(userEffectRuns).toBe(2);

        provider.setData('user.name', 'updated from provider');
        expect(component.testConfig).toBe('updated from provider');
        expect(userEffectRuns).toBe(3);

        const initialUserObject = component.userObject;
        provider.setData('user.name', 'another update');
        const newUserObject = component.userObject;

        expect(component.testConfig).toBe('another update');
        expect(provider.getData('user.name')).toBe('another update');
        expect(userEffectRuns).toBe(4);
        expect(newUserObject).not.toBe(initialUserObject);
        expect(newUserObject.name).toBe('another update');

        userEffect.destroy();
        component.destroy();
    });

    test('createBinding should handle multiple bindings per component without overwriting, and destroy old effects on re-bind', () => {
        const component = Neo.create(MockComponent, {
            stateProvider: {
                data: {
                    value1: 'A',
                    value2: 'B',
                    value3: 'C'
                }
            }
        });
        const provider = component.getStateProvider();

        // 1. Create two separate bindings for the same component
        const effect1 = provider.createBinding(component.id, 'testConfig', data => data.value1);
        const effect2 = provider.createBinding(component.id, 'userObject', data => data.value2);

        expect(component.testConfig).toBe('A');
        expect(component.userObject).toBe('B');

        // Ensure both effects exist and haven't overwritten each other
        expect(effect1.isDestroyed).toBe(false);
        expect(effect2.isDestroyed).toBe(false);

        // 2. Dynamically re-bind the first config
        const effect3 = provider.createBinding(component.id, 'testConfig', data => data.value3);

        // The old effect for 'testConfig' MUST be destroyed to prevent leaks/conflicts
        expect(effect1.isDestroyed).toBe(true);

        // The new effect should be active
        expect(effect3.isDestroyed).toBe(false);
        expect(component.testConfig).toBe('C');

        // The effect for the *other* config should remain completely unaffected
        expect(effect2.isDestroyed).toBe(false);

        // 3. Verify reactivity
        provider.setData('value3', 'C-Updated');
        expect(component.testConfig).toBe('C-Updated');

        provider.setData('value2', 'B-Updated');
        expect(component.userObject).toBe('B-Updated');

        component.destroy();
    });

    test('Formulas should calculate correctly and react to dependencies', () => {
        const component = Neo.create(MockComponent, {
            stateProvider: {
                data: {
                    price   : 10,
                    quantity: 2
                },
                formulas: {
                    total(data) {return data.price * data.quantity},
                    discountedTotal: (data) => data.total * 0.9
                }
            }
        });
        const provider = component.getStateProvider();

        expect(provider.getDataConfig('total').get()).toBe(20);
        expect(provider.getDataConfig('discountedTotal').get()).toBe(18);

        component.setState('price', 15);
        expect(provider.getDataConfig('total').get()).toBe(30);
        expect(provider.getDataConfig('discountedTotal').get()).toBe(27);

        component.setState('quantity', 5);
        expect(provider.getDataConfig('total').get()).toBe(75);
        expect(provider.getDataConfig('discountedTotal').get()).toBe(67.5);

        component.destroy();
    });

    test('Store management should correctly bind components to stores and react to store changes', () => {
        const store = Neo.create(Store, {
            data : [{id: 1, name: 'Item 1'}, {id: 2, name: 'Item 2'}],
            model: {fields: [{name: 'id', type: 'Int'}, {name: 'name', type: 'String'}]}
        });

        const component = Neo.create(MockComponent, {
            stateProvider: {
                stores: {
                    myStore: store
                }
            },
            bind: {
                testConfig: 'stores.myStore'
            }
        });

        expect(component.testConfig).toBe(store);
        expect(component.testConfig.count).toBe(2);

        store.add({id: 3, name: 'Item 3'});
        expect(component.testConfig.count).toBe(3);

        store.remove(store.get(1));
        expect(component.testConfig.count).toBe(2);

        component.destroy();
        store.destroy();
    });

    test('Store management with an inline store', () => {
        const component = Neo.create(MockComponent, {
            stateProvider: {
                stores: {
                    myStore: {
                        module: Store,
                        data  : [{id: 1, name: 'Item 1'}, {id: 2, name: 'Item 2'}],
                        model : {fields: [{name: 'id'}, {name: 'name'}]}
                    }
                }
            },
            bind: {
                testConfig: 'stores.myStore'
            }
        });

        const store = component.getStateProvider().getStore('myStore');

        expect(component.testConfig).toBe(store);
        expect(component.testConfig.count).toBe(2);

        store.add({id: 3, name: 'Item 3'});
        expect(component.testConfig.count).toBe(3);

        store.remove(store.get(1));
        expect(component.testConfig.count).toBe(2);

        component.destroy();
        store.destroy();
    });

    test('Inline provider stores should get predictable ids and resolve sibling sourceId keys', () => {
        const component = Neo.create(MockComponent, {
            stateProvider: {
                id    : 'state-provider-sourceid-test',
                stores: {
                    users: {
                        module: Store,
                        data  : [{id: 1, name: 'Item 1'}],
                        model : {fields: [{name: 'id'}, {name: 'name'}]}
                    },
                    activeUsers: {
                        module  : Store,
                        sourceId: 'users',
                        model   : {fields: [{name: 'id'}, {name: 'name'}]}
                    }
                }
            },
            bind: {
                testConfig: 'stores.activeUsers'
            }
        });

        const
            provider    = component.getStateProvider(),
            users       = provider.getStore('users'),
            activeUsers = provider.getStore('activeUsers');

        expect(users.id).toBe('state-provider-sourceid-test__users');
        expect(activeUsers.id).toBe('state-provider-sourceid-test__activeUsers');
        expect(activeUsers.sourceId).toBe(users.id);
        expect(activeUsers.getSource()).toBe(users);
        expect(component.testConfig).toBe(activeUsers);
        expect(activeUsers.count).toBe(1);

        users.add({id: 2, name: 'Item 2'});
        expect(activeUsers.count).toBe(2);

        component.destroy();
        activeUsers.destroy();
        users.destroy();
    });

    test('Provider store sourceId resolution should preserve explicit and external ids', () => {
        const externalStore = Neo.create(Store, {
            id   : 'provider-sourceid-external-store',
            data : [{id: 1, name: 'External 1'}],
            model: {fields: [{name: 'id'}, {name: 'name'}]}
        });

        const component = Neo.create(MockComponent, {
            stateProvider: {
                id    : 'state-provider-explicit-sourceid-test',
                stores: {
                    explicitUsers: {
                        id    : 'provider-sourceid-explicit-users',
                        module: Store,
                        data  : [{id: 1, name: 'Item 1'}],
                        model : {fields: [{name: 'id'}, {name: 'name'}]}
                    },
                    explicitUsersCopy: {
                        module  : Store,
                        sourceId: 'explicitUsers',
                        model   : {fields: [{name: 'id'}, {name: 'name'}]}
                    },
                    externalUsersCopy: {
                        module  : Store,
                        sourceId: 'provider-sourceid-external-store',
                        model   : {fields: [{name: 'id'}, {name: 'name'}]}
                    }
                }
            }
        });

        const
            provider          = component.getStateProvider(),
            explicitUsers     = provider.getStore('explicitUsers'),
            explicitUsersCopy = provider.getStore('explicitUsersCopy'),
            externalUsersCopy = provider.getStore('externalUsersCopy');

        expect(explicitUsers.id).toBe('provider-sourceid-explicit-users');
        expect(explicitUsersCopy.sourceId).toBe('provider-sourceid-explicit-users');
        expect(explicitUsersCopy.getSource()).toBe(explicitUsers);

        expect(externalUsersCopy.sourceId).toBe('provider-sourceid-external-store');
        expect(externalUsersCopy.getSource()).toBe(externalStore);
        expect(externalUsersCopy.id).toBe('state-provider-explicit-sourceid-test__externalUsersCopy');

        component.destroy();
        explicitUsersCopy.destroy();
        externalUsersCopy.destroy();
        explicitUsers.destroy();
        externalStore.destroy();
    });

    test('Provider data_ config should deep merge class and instance level data', () => {
        class ClassLevelProvider extends StateProvider {
            static config = {
                className: 'ClassLevelProvider',
                data     : {
                    a  : 1,
                    b  : { c: 2, d: 3 },
                    arr: [1, 2]
                }
            }
        }
        ClassLevelProvider = Neo.setupClass(ClassLevelProvider);

        const provider1 = Neo.create(ClassLevelProvider);
        expect(proxyToObject(provider1.data)).toEqual({ a: 1, b: { c: 2, d: 3 }, arr: [1, 2] });
        provider1.destroy();

        const provider2 = Neo.create(ClassLevelProvider, { data: { x: 10, y: 20 } });
        expect(proxyToObject(provider2.data)).toEqual({ a: 1, b: { c: 2, d: 3 }, arr: [1, 2], x: 10, y: 20 });
        provider2.destroy();

        const provider3 = Neo.create(ClassLevelProvider, { data: { b: { e: 4 }, arr: [3, 4], newProp: 'test' } });
        expect(proxyToObject(provider3.data)).toEqual({ a: 1, b: { c: 2, d: 3, e: 4 }, arr: [3, 4], newProp: 'test' });
        provider3.destroy();

        const provider4 = Neo.create(ClassLevelProvider, { data: { b: { c: 99 } } });
        expect(proxyToObject(provider4.data)).toEqual({ a: 1, b: { c: 99, d: 3 }, arr: [1, 2] });
        provider4.destroy();
    });

    test('Provider data_ config should deep merge across multi-level class inheritance', () => {
        class GrandparentProvider extends StateProvider {
            static config = {
                className: 'GrandparentProvider',
                data     : { app: { name: 'My App', version: '1.0.0' }, user: { role: 'guest', settings: { theme: 'dark' } } }
            }
        }
        GrandparentProvider = Neo.setupClass(GrandparentProvider);

        class ParentProvider extends GrandparentProvider {
            static config = {
                className: 'ParentProvider',
                data     : { app: { version: '1.1.0', author: 'Neo' }, user: { id: 123, settings: { notifications: true } }, newParentProp: 'parentValue' }
            }
        }
        ParentProvider = Neo.setupClass(ParentProvider);

        class ChildProvider extends ParentProvider {
            static config = {
                className: 'ChildProvider',
                data     : { user: { role: 'admin', preferences: { language: 'en' } }, newChildProp: 'childValue' }
            }
        }
        ChildProvider = Neo.setupClass(ChildProvider);

        const provider1 = Neo.create(ChildProvider);
        expect(proxyToObject(provider1.data)).toEqual({
            app          : { name: 'My App', version: '1.1.0', author: 'Neo' },
            user         : { role: 'admin', id: 123, settings: { theme: 'dark', notifications: true }, preferences: { language: 'en' } },
            newParentProp: 'parentValue',
            newChildProp : 'childValue'
        });
        provider1.destroy();

        const provider2 = Neo.create(ChildProvider, {
            data: {
                app             : { version: '2.0.0', status: 'beta' },
                user            : { id: 456, settings: { theme: 'light', notifications: false } },
                newChildProp    : 'overriddenChildValue',
                instanceOnlyProp: 'instanceValue'
            }
        });
        expect(proxyToObject(provider2.data)).toEqual({
            app             : { name: 'My App', version: '2.0.0', author: 'Neo', status: 'beta' },
            user            : { role: 'admin', id: 456, settings: { theme: 'light', notifications: false }, preferences: { language: 'en' } },
            newParentProp   : 'parentValue',
            newChildProp    : 'overriddenChildValue',
            instanceOnlyProp: 'instanceValue'
        });
        provider2.destroy();
    });

    test('Formulas in nested providers should combine own and parent data', () => {
        const parentComponent = Neo.create(MockComponent, {
            stateProvider: {
                data: { basePrice: 100, taxRate: 0.05 }
            }
        });
        const childComponent = Neo.create(MockComponent, {
            parentComponent,

            stateProvider: {
                data    : { itemQuantity: 2 },
                formulas: {
                    totalCost: (data) => (data.basePrice * data.itemQuantity) * (1 + data.taxRate)
                }
            }
        });

        const parentProvider = parentComponent.getStateProvider();
        const childProvider  = childComponent.getStateProvider();

        expect(childProvider.getData('totalCost')).toBe((100 * 2) * (1 + 0.05));

        parentProvider.setData('basePrice', 120);
        expect(childProvider.getData('totalCost')).toBe((120 * 2) * (1 + 0.05));

        childProvider.setData('itemQuantity', 3);
        expect(childProvider.getData('totalCost')).toBe((120 * 3) * (1 + 0.05));

        parentProvider.setData('taxRate', 0.10);
        expect(childProvider.getData('totalCost')).toBe((120 * 3) * (1 + 0.10));

        parentComponent.destroy();
        childComponent.destroy();
    });

    test('Component bind_ config should deep merge class and instance level bindings', () => {
        class BoundComponent extends Component {
            static config = {
                className   : 'BoundComponent',
                appName,
                testConfig1_: null,
                testConfig2_: null,
                bind        : {
                    testConfig1: data => data.val1
                }
            }
        }
        BoundComponent = Neo.setupClass(BoundComponent);

        const component = Neo.create(BoundComponent, {
            stateProvider: {
                data: { val1: 'A', val2: 'B' }
            },
            bind: {
                testConfig2: data => data.val2
            }
        });

        // Effect execution is asynchronous in some test contexts or deferred,
        // but here they are evaluated synchronously on creation if state exists.
        expect(component.testConfig1).toBe('A');
        expect(component.testConfig2).toBe('B');

        component.destroy();
    });
});

// Provider-owned lifetime: a store the provider CREATES from a `stores` descriptor dies with the
// provider (and with the owning component); an externally created instance passed into `stores`
// is shared, not owned — it must survive.
test.describe('Neo.state.Provider hosted-store lifecycle', () => {

    test('a descriptor-created store is destroyed with its provider and deregistered', () => {
        const provider = Neo.create(StateProvider, {
            stores: {roster: {module: Store, keyProperty: 'id'}}
        });

        const store = provider.getStore('roster');

        expect(store.isDestroyed).toBeFalsy();
        expect(StoreManager.get(store.id)).toBe(store);

        const storeId = store.id;

        provider.destroy();

        expect(store.isDestroyed).toBe(true);
        expect(StoreManager.get(storeId)).toBeFalsy();
    });

    test('a passed-in store instance survives provider destroy (shared, not owned)', () => {
        const external = Neo.create(Store, {keyProperty: 'id'});
        const provider = Neo.create(StateProvider, {
            stores: {shared: external}
        });

        expect(provider.getStore('shared')).toBe(external);

        provider.destroy();

        expect(external.isDestroyed).toBeFalsy();
        expect(StoreManager.get(external.id)).toBe(external);

        external.destroy();
    });

    test('component destroy tears down its provider AND the provider-owned stores (the full chain)', () => {
        const component = Neo.create(MockComponent, {
            stateProvider: {
                module: StateProvider,
                stores: {roster: {module: Store, keyProperty: 'id'}}
            }
        });

        const provider = component.getStateProvider();
        const store    = provider.getStore('roster');
        const storeId  = store.id;

        expect(store.isDestroyed).toBeFalsy();

        component.destroy();

        expect(provider.isDestroyed).toBe(true);
        expect(store.isDestroyed).toBe(true);
        expect(StoreManager.get(storeId)).toBeFalsy();
    });

    test('reactive stores replacement destroys the removed OWNED store immediately; a passed-in one survives', () => {
        const external = Neo.create(Store, {keyProperty: 'id'});
        const provider = Neo.create(StateProvider, {
            stores: {
                owned : {module: Store, keyProperty: 'id'},
                shared: external
            }
        });

        const owned   = provider.getStore('owned');
        const ownedId = owned.id;

        expect(StoreManager.get(ownedId)).toBe(owned);

        // reactive replacement: neither previous entry is hosted anymore
        provider.stores = {second: {module: Store, keyProperty: 'id'}};

        // the removed provider-created instance is destroyed + deregistered NOW, not at provider death
        expect(owned.isDestroyed).toBe(true);
        expect(StoreManager.get(ownedId)).toBeFalsy();
        expect(provider.stores.owned).toBeFalsy();

        // the removed passed-in instance stays alive — shared, not owned
        expect(external.isDestroyed).toBeFalsy();

        const second = provider.getStore('second');

        provider.destroy();

        expect(second.isDestroyed).toBe(true);

        external.destroy();
    });

    test('setting stores to null destroys every provider-owned instance', () => {
        const provider = Neo.create(StateProvider, {
            stores: {roster: {module: Store, keyProperty: 'id'}}
        });

        const store = provider.getStore('roster');

        provider.stores = null;

        expect(store.isDestroyed).toBe(true);

        provider.destroy();
    });

    test('plugin teardown still observes a LIVE provider (release stays at the inherited post-plugin point)', () => {
        const observed = {providerAtPluginDestroy: undefined};

        class ProbePlugin extends Plugin {
            static config = {
                className: 'Probe.Plugin'
            }

            destroy(...args) {
                observed.providerAtPluginDestroy = this.owner?.stateProvider ?? null;
                super.destroy(...args)
            }
        }
        const ProbePluginClass = Neo.setupClass(ProbePlugin);

        const component = Neo.create(MockComponent, {
            plugins      : [{module: ProbePluginClass}],
            stateProvider: {module: StateProvider, data: {x: 1}}
        });

        const provider = component.getStateProvider();

        component.destroy();

        // the provider must be released AFTER plugin teardown (component.Abstract's established
        // point) — a plugin's destroy() sees it alive; afterwards it is destroyed
        expect(observed.providerAtPluginDestroy).toBe(provider);
        expect(provider.isDestroyed).toBe(true);
    });

    test('SAME-key descriptor replacement yields a live, registered fresh store (no id-collision no-op)', () => {
        const provider = Neo.create(StateProvider, {
            stores: {roster: {module: Store, keyProperty: 'id'}}
        });

        const first   = provider.getStore('roster');
        const firstId = first.id;

        provider.stores = {roster: {module: Store, keyProperty: 'id'}};

        const second = provider.getStore('roster');

        // the old owned instance died; the replacement is a LIVE, distinct instance the provider
        // actually resolves — reusing the exact old id would make the whole replacement look like
        // a no-op to the config system's equality check (instances compare by serialized id), so
        // replacement generations get fresh predictable ids. The key-based contract is what
        // consumers bind (`stores.roster`); the id is internal.
        expect(first.isDestroyed).toBe(true);
        expect(second.isDestroyed).toBeFalsy();
        expect(second).not.toBe(first);
        expect(second.id).not.toBe(firstId);
        expect(StoreManager.get(second.id)).toBe(second);
        expect(StoreManager.get(firstId)).toBeFalsy();

        provider.destroy();

        expect(second.isDestroyed).toBe(true);
        expect(StoreManager.get(second.id)).toBeFalsy();
    });

    test('SAME-key explicit-id replacement preserves identity and ownership across generations', () => {
        const storeId  = 'provider-explicit-id-replacement-store';
        const provider = Neo.create(StateProvider, {
            stores: {roster: {module: Store, id: storeId, keyProperty: 'id'}}
        });

        const first = provider.getStore('roster');

        provider.stores = {roster: {module: Store, id: storeId, keyProperty: 'id'}};

        const second = provider.getStore('roster');

        expect(first.isDestroyed).toBe(true);
        expect(second.isDestroyed).toBeFalsy();
        expect(second).not.toBe(first);
        expect(second.id).toBe(storeId);
        expect(StoreManager.get(storeId)).toBe(second);

        provider.stores = {roster: {module: Store, id: storeId, keyProperty: 'id'}};

        const third = provider.getStore('roster');

        expect(second.isDestroyed).toBe(true);
        expect(third.isDestroyed).toBeFalsy();
        expect(third).not.toBe(second);
        expect(third.id).toBe(storeId);
        expect(StoreManager.get(storeId)).toBe(third);

        provider.destroy();

        expect(third.isDestroyed).toBe(true);
        expect(StoreManager.get(storeId)).toBeFalsy();
    });

    test('Store entries without module, className, or ntype default to Neo.data.Store', () => {
        class CustomClassNameStore extends Store {
            static config = {
                className: 'Test.Unit.State.Provider.CustomClassNameStore'
            }
        }
        CustomClassNameStore = Neo.setupClass(CustomClassNameStore);

        const component = Neo.create(MockComponent, {
            stateProvider: {
                stores: {
                    defaultTypedStore: {
                        data : [{id: 1, name: 'Item 1'}, {id: 2, name: 'Item 2'}],
                        model: {fields: [{name: 'id'}, {name: 'name'}]}
                    },
                    explicitClassNameStore: {
                        className: 'Test.Unit.State.Provider.CustomClassNameStore',
                        data     : [{id: 10, name: 'Explicit'}],
                        model    : {fields: [{name: 'id'}, {name: 'name'}]}
                    }
                }
            },
            bind: {
                testConfig: 'stores.defaultTypedStore'
            }
        });

        const
            provider               = component.getStateProvider(),
            defaultTypedStore      = provider.getStore('defaultTypedStore'),
            explicitClassNameStore = provider.getStore('explicitClassNameStore');

        expect(defaultTypedStore).toBeInstanceOf(Store);
        expect(component.testConfig).toBe(defaultTypedStore);
        expect(defaultTypedStore.count).toBe(2);

        expect(explicitClassNameStore).toBeInstanceOf(CustomClassNameStore);
        expect(explicitClassNameStore.module).toBeNull();
        expect(explicitClassNameStore.count).toBe(1);

        defaultTypedStore.add({id: 3, name: 'Item 3'});
        expect(component.testConfig.count).toBe(3);

        component.destroy();

        expect(defaultTypedStore.isDestroyed).toBe(true);
        expect(explicitClassNameStore.isDestroyed).toBe(true);
    });

    test('hasStore checks own and ancestor stores silently and getStore returns null with string id on miss', () => {
        const
            parentProvider = Neo.create(StateProvider, {
                stores: {
                    parentStore: {
                        data : [{id: 1}],
                        model: {fields: [{name: 'id'}]}
                    }
                }
            }),
            childProvider = Neo.create(StateProvider, {
                parent: parentProvider,
                stores: {
                    childStore: {
                        data : [{id: 2}],
                        model: {fields: [{name: 'id'}]}
                    }
                }
            }),
            originalError = console.error,
            errorCalls    = [];

        console.error = (...args) => errorCalls.push(args);

        try {
            expect(childProvider.hasStore('childStore')).toBe(true);
            expect(childProvider.hasStore('parentStore')).toBe(true);
            expect(childProvider.hasStore('missingStore')).toBe(false);
            expect(parentProvider.hasStore('childStore')).toBe(false);
            expect(errorCalls).toEqual([]);

            expect(childProvider.getStore('missingStore')).toBeNull();
            expect(errorCalls).toHaveLength(1);
            expect(errorCalls[0][0]).toBe("store 'missingStore' not found inside this stateProvider or parents.");
            expect(errorCalls[0][1]).toBe(childProvider.id);
        } finally {
            console.error = originalError;
            childProvider.destroy();
            parentProvider.destroy()
        }
    });
});
