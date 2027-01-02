import {setup} from '../../setup.mjs';

const appName = 'StateProviderObjectLifecycleTest';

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
import Effect         from '../../../../src/core/Effect.mjs';
import EffectManager  from '../../../../src/core/EffectManager.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';

class LifecycleMockComponent extends Component {
    static config = {
        className: 'Test.Unit.State.ProviderObjectLifecycle.MockComponent',
        appName,
        city_    : null,
        user_    : null,
        userName_: null
    }

    beforeSetCity(value, oldValue) {
        if (value === 'Atlantis') {
            throw new Error('unknown city')
        }

        return value
    }
}
LifecycleMockComponent = Neo.setupClass(LifecycleMockComponent);

function proxyToObject(value) {
    if (value === null || value === undefined || typeof value !== 'object') {
        return value
    }

    EffectManager.pauseTracking();

    try {
        return JSON.parse(JSON.stringify(value))
    } finally {
        EffectManager.resumeTracking()
    }
}

test.describe('Neo.state.Provider object lifecycle, null bubbling & empty objects (#24878)', () => {
    test('overwriting a nested plain object with null clears stale descendants, notifies bindings, and recovers on repopulation', () => {
        const component = Neo.create(LifecycleMockComponent, {
            stateProvider: {
                data: {
                    user: {
                        name   : 'Alice',
                        address: {
                            city: 'Berlin'
                        }
                    }
                }
            }
        });

        const provider = component.getStateProvider();

        const userHistory   = [],
              nameHistory   = [],
              cityHistory   = [],
              nestedHistory = [],
              keysHistory   = [];

        const userEffect = new Effect(() => {
            userHistory.push(proxyToObject(provider.getHierarchyData().user))
        });

        const nameEffect = new Effect(() => {
            nameHistory.push(provider.getHierarchyData()['user.name'])
        });

        const cityEffect = new Effect(() => {
            cityHistory.push(provider.getHierarchyData()['user.address.city'])
        });

        const nestedEffect = new Effect(() => {
            nestedHistory.push(provider.hasNestedDataStartingWith('user'))
        });

        const keysEffect = new Effect(() => {
            keysHistory.push(provider.getTopLevelDataKeys('user').sort())
        });

        try {
            expect(userHistory).toEqual([{name: 'Alice', address: {city: 'Berlin'}}]);
            expect(nameHistory).toEqual(['Alice']);
            expect(cityHistory).toEqual(['Berlin']);
            expect(nestedHistory).toEqual([true]);
            expect(keysHistory).toEqual([['address', 'name']]);

            provider.setData('user', null);

            expect(provider.getData('user')).toBeNull();
            expect(provider.getData('user.name')).toBeUndefined();
            expect(provider.getData('user.address')).toBeUndefined();
            expect(provider.getData('user.address.city')).toBeUndefined();
            expect(provider.getDataConfig('user.name')).toBeNull();
            expect(provider.getDataConfig('user.address')).toBeNull();
            expect(provider.getDataConfig('user.address.city')).toBeNull();
            expect(provider.hasNestedDataStartingWith('user')).toBe(false);
            expect(provider.getTopLevelDataKeys('user')).toEqual([]);

            expect(userHistory).toStrictEqual([{name: 'Alice', address: {city: 'Berlin'}}, null]);
            expect(nameHistory).toStrictEqual(['Alice', undefined]);
            expect(cityHistory).toStrictEqual(['Berlin', undefined]);
            expect(nestedHistory).toStrictEqual([true, false]);
            expect(keysHistory).toStrictEqual([['address', 'name'], []]);

            // Repopulating after null must promote user and wake every direct and nested watcher
            provider.setData('user', {name: 'Bob', address: {city: 'Munich'}});

            expect(provider.getData('user')).toEqual({name: 'Bob', address: {city: 'Munich'}});
            expect(provider.getData('user.name')).toBe('Bob');
            expect(provider.getData('user.address.city')).toBe('Munich');
            expect(provider.hasNestedDataStartingWith('user')).toBe(true);
            expect(provider.getTopLevelDataKeys('user').sort()).toEqual(['address', 'name']);

            expect(userHistory).toStrictEqual([
                {name: 'Alice', address: {city: 'Berlin'}},
                null,
                {name: 'Bob', address: {city: 'Munich'}}
            ]);
            expect(nameHistory).toStrictEqual(['Alice', undefined, 'Bob']);
            expect(cityHistory).toStrictEqual(['Berlin', undefined, 'Munich']);
            expect(nestedHistory).toStrictEqual([true, false, true]);
            expect(keysHistory).toStrictEqual([['address', 'name'], [], ['address', 'name']])
        } finally {
            userEffect.destroy();
            nameEffect.destroy();
            cityEffect.destroy();
            nestedEffect.destroy();
            keysEffect.destroy();
            component.destroy()
        }
    });

    test('overwriting a nested object with primitive, Array, Date, or undefined clears stale descendants and bubbles to parents', () => {
        const provider = Neo.create(StateProvider, {
            data: {
                container: {
                    user: {
                        name: 'Alice'
                    }
                }
            }
        });

        const containerHistory = [],
              userNameHistory  = [];

        const containerEffect = new Effect(() => {
            containerHistory.push(proxyToObject(provider.getHierarchyData().container))
        });

        const userNameEffect = new Effect(() => {
            userNameHistory.push(provider.getData('container.user.name'))
        });

        try {
            // Primitive overwrite
            provider.setData('container.user', 'guest');
            expect(provider.getData('container.user')).toBe('guest');
            expect(provider.getData('container.user.name')).toBeUndefined();
            expect(provider.hasNestedDataStartingWith('container.user')).toBe(false);
            expect(provider.getTopLevelDataKeys('container.user')).toEqual([]);
            expect(containerHistory.at(-1)).toEqual({user: 'guest'});
            expect(userNameHistory).toStrictEqual(['Alice', undefined]);

            // Repopulate then overwrite with Array
            provider.setData('container.user', {name: 'Bob'});
            provider.setData('container.user', ['a', 'b']);
            expect(provider.getData('container.user')).toEqual(['a', 'b']);
            expect(provider.getData('container.user.name')).toBeUndefined();
            expect(provider.hasNestedDataStartingWith('container.user')).toBe(false);

            // Repopulate then overwrite with Date
            const date = new Date(1700000000000);
            provider.setData('container.user', {name: 'Carol'});
            provider.setData('container.user', date);
            expect(provider.getData('container.user')).toEqual(date);
            expect(provider.getData('container.user.name')).toBeUndefined();
            expect(provider.hasNestedDataStartingWith('container.user')).toBe(false);

            // Repopulate then overwrite with undefined
            provider.setData('container.user', {name: 'Dave'});
            provider.setData('container.user', undefined);
            expect(provider.getData('container.user')).toBeUndefined();
            expect(provider.getData('container.user.name')).toBeUndefined();
            expect(provider.hasNestedDataStartingWith('container.user')).toBe(false);
            expect(userNameHistory).toStrictEqual(['Alice', undefined, 'Bob', undefined, 'Carol', undefined, 'Dave', undefined])
        } finally {
            containerEffect.destroy();
            userNameEffect.destroy();
            provider.destroy()
        }
    });

    test('overwriting a bound Record with null unsubscribes it, clears mirrored fields, and notifies bindings', () => {
        const model = Neo.create(Model, {
            fields: [
                {name: 'id',        type: 'String'},
                {name: 'firstName', type: 'String'},
                {name: 'role',      type: 'String'}
            ]
        });

        const recordA = RecordFactory.createRecord(model, {
            id       : '1',
            firstName: 'Alice',
            role     : 'admin'
        });

        const recordNested = RecordFactory.createRecord(model, {
            id       : '2',
            firstName: 'Nested',
            role     : 'editor'
        });

        const provider = Neo.create(StateProvider, {
            data: {
                selected: recordA,
                wrapper : {
                    nested: recordNested
                }
            }
        });

        const selectedHistory   = [],
              firstNameHistory  = [],
              nestedNameHistory = [];

        const selectedEffect = new Effect(() => {
            selectedHistory.push(provider.getData('selected'))
        });

        const firstNameEffect = new Effect(() => {
            firstNameHistory.push(provider.getHierarchyData()['selected.firstName'])
        });

        const nestedNameEffect = new Effect(() => {
            nestedNameHistory.push(provider.getHierarchyData()['wrapper.nested.firstName'])
        });

        try {
            expect(selectedHistory).toEqual([recordA]);
            expect(firstNameHistory).toEqual(['Alice']);
            expect(nestedNameHistory).toEqual(['Nested']);

            provider.setData('selected', null);

            expect(provider.getData('selected')).toBeNull();
            expect(provider.getData('selected.firstName')).toBeUndefined();
            expect(provider.getData('selected.role')).toBeUndefined();
            expect(provider.hasNestedDataStartingWith('selected')).toBe(false);
            expect(provider.getTopLevelDataKeys('selected')).toEqual([]);
            expect(selectedHistory).toStrictEqual([recordA, null]);
            expect(firstNameHistory).toStrictEqual(['Alice', undefined]);

            // Old record mutations must not leak or resurrect cleared fields
            recordA.set({firstName: 'Ghost'});
            expect(provider.getData('selected.firstName')).toBeUndefined();
            expect(firstNameHistory).toStrictEqual(['Alice', undefined]);

            // Overwriting a parent object holding a nested bound Record must unbind it and clear its fields
            provider.setData('wrapper', null);

            expect(provider.getData('wrapper')).toBeNull();
            expect(provider.getData('wrapper.nested')).toBeUndefined();
            expect(provider.getData('wrapper.nested.firstName')).toBeUndefined();
            expect(provider.hasNestedDataStartingWith('wrapper')).toBe(false);
            expect(nestedNameHistory).toStrictEqual(['Nested', undefined]);

            recordNested.set({firstName: 'GhostNested'});
            expect(provider.getData('wrapper.nested.firstName')).toBeUndefined();
            expect(nestedNameHistory).toStrictEqual(['Nested', undefined])
        } finally {
            selectedEffect.destroy();
            firstNameEffect.destroy();
            nestedNameEffect.destroy();
            provider.destroy();
            model.destroy()
        }
    });

    test('replacing a bound Record updates shared fields smoothly without flickering and clears fields unique to the previous Record', () => {
        const model = Neo.create(Model, {
            fields: [
                {name: 'id',        type: 'String'},
                {name: 'firstName', type: 'String'},
                {name: 'lastName',  type: 'String'},
                {name: 'role',      type: 'String'},
                {
                    name  : 'address',
                    fields: [
                        {name: 'city', type: 'String'},
                        {name: 'zip',  type: 'String'}
                    ]
                }
            ]
        });

        const recordA = RecordFactory.createRecord(model, {
            id       : '1',
            firstName: 'Alice',
            lastName : 'Smith',
            role     : 'admin',
            address  : {city: 'Berlin', zip: '10115'}
        });

        const recordB = RecordFactory.createRecord(model, {
            id       : '2',
            firstName: 'Bob',
            lastName : 'Smith',
            address  : {city: 'Hamburg'}
        });

        const provider = Neo.create(StateProvider, {
            data: {
                selected: recordA
            }
        });

        const firstNameHistory = [],
              lastNameHistory  = [],
              roleHistory      = [],
              cityHistory      = [],
              zipHistory       = [];

        const firstNameEffect = new Effect(() => {
            firstNameHistory.push(provider.getHierarchyData()['selected.firstName'])
        });

        const lastNameEffect = new Effect(() => {
            lastNameHistory.push(provider.getHierarchyData()['selected.lastName'])
        });

        const roleEffect = new Effect(() => {
            roleHistory.push(provider.getHierarchyData()['selected.role'])
        });

        const cityEffect = new Effect(() => {
            cityHistory.push(provider.getHierarchyData()['selected.address.city'])
        });

        const zipEffect = new Effect(() => {
            zipHistory.push(provider.getHierarchyData()['selected.address.zip'])
        });

        try {
            provider.setData('selected', recordB);

            // Shared fields update directly without flickering through undefined
            expect(firstNameHistory).toStrictEqual(['Alice', 'Bob']);
            expect(lastNameHistory, 'unchanged shared field does not spuriously re-run').toStrictEqual(['Smith']);
            expect(cityHistory).toStrictEqual(['Berlin', 'Hamburg']);

            // Fields unique to recordA are cleared and their watchers notified
            expect(roleHistory).toStrictEqual(['admin', undefined]);
            expect(zipHistory).toStrictEqual(['10115', undefined]);
            expect(provider.getData('selected.role')).toBeUndefined();
            expect(provider.getData('selected.address.zip')).toBeUndefined();
            expect(provider.getTopLevelDataKeys('selected').sort()).toEqual(['address', 'firstName', 'id', 'lastName']);
            expect(provider.getTopLevelDataKeys('selected.address')).toEqual(['city']);

            // recordA is detached; recordB drives updates
            recordA.set({firstName: 'Stale', role: 'resurrected'});
            expect(firstNameHistory).toStrictEqual(['Alice', 'Bob']);
            expect(roleHistory).toStrictEqual(['admin', undefined]);

            recordB.set({firstName: 'Robert'});
            expect(firstNameHistory).toStrictEqual(['Alice', 'Bob', 'Robert'])
        } finally {
            firstNameEffect.destroy();
            lastNameEffect.destroy();
            roleEffect.destroy();
            cityEffect.destroy();
            zipEffect.destroy();
            provider.destroy();
            model.destroy()
        }
    });

    test('bubbling promotes null and primitive parents to objects, notifies effects/formulas, and preserves Record parents', () => {
        const model = Neo.create(Model, {
            fields: [
                {name: 'id',        type: 'String'},
                {name: 'firstName', type: 'String'}
            ]
        });

        const record = RecordFactory.createRecord(model, {
            id       : '1',
            firstName: 'Ada'
        });

        const provider = Neo.create(StateProvider, {
            data: {
                a    : {b: null},
                prim : 'guest',
                rec  : record,
                user1: null,
                user2: null
            },
            formulas: {
                aSummary: data => data.a.b ? `c=${data.a.b.c}` : 'empty',
                greeting: data => data.user1 ? `hi ${data.user1.name}` : 'nobody'
            }
        });

        const user1History = [],
              user2History = [],
              aHistory     = [],
              abHistory    = [],
              primHistory  = [];

        const user1Effect = new Effect(() => {
            user1History.push(proxyToObject(provider.getHierarchyData().user1))
        });

        const user2Effect = new Effect(() => {
            user2History.push(proxyToObject(provider.getHierarchyData().user2))
        });

        const aEffect = new Effect(() => {
            aHistory.push(proxyToObject(provider.getHierarchyData().a))
        });

        const abEffect = new Effect(() => {
            abHistory.push(proxyToObject(provider.getHierarchyData().a.b))
        });

        const primEffect = new Effect(() => {
            primHistory.push(proxyToObject(provider.getHierarchyData().prim))
        });

        try {
            expect(provider.getData('greeting')).toBe('nobody');
            expect(provider.getData('aSummary')).toBe('empty');

            // 1. setData('user1', {name: 'Bob'}) from null
            provider.setData('user1', {name: 'Bob'});
            expect(provider.getData('user1')).toEqual({name: 'Bob'});
            expect(provider.getData('user1.name')).toBe('Bob');
            expect(provider.getData('greeting')).toBe('hi Bob');
            expect(user1History).toEqual([null, {name: 'Bob'}]);

            // 2. setData('user2.name', 'Bob') directly from null
            provider.setData('user2.name', 'Bob');
            expect(provider.getData('user2')).toEqual({name: 'Bob'});
            expect(provider.getData('user2.name')).toBe('Bob');
            expect(user2History).toEqual([null, {name: 'Bob'}]);

            // 3. Nested null promotion: data.a.b === null -> setData('a.b', {c: 1})
            provider.setData('a.b', {c: 1});
            expect(provider.getData('a.b.c')).toBe(1);
            expect(provider.getData('a.b')).toEqual({c: 1});
            expect(provider.getData('a')).toEqual({b: {c: 1}});
            expect(provider.getData('aSummary')).toBe('c=1');
            expect(abHistory).toEqual([null, {c: 1}]);
            expect(aHistory).toEqual([{b: null}, {b: {c: 1}}]);

            // 4. Primitive parent promotion
            provider.setData('prim.name', 'Promoted');
            expect(provider.getData('prim')).toEqual({name: 'Promoted'});
            expect(provider.getData('prim.name')).toBe('Promoted');
            expect(primHistory).toEqual(['guest', {name: 'Promoted'}]);

            // 5. Record parent stays intact; declared fields route to the Record, undeclared fields stay in state beside it
            provider.setData('rec.firstName', 'Grace');
            expect(provider.getData('rec')).toBe(record);
            expect(record.firstName).toBe('Grace');
            expect(provider.getData('rec.firstName')).toBe('Grace');

            provider.setData('rec.customFlag', true);
            expect(provider.getData('rec')).toBe(record);
            expect(provider.getData('rec.customFlag')).toBe(true)
        } finally {
            user1Effect.destroy();
            user2Effect.destroy();
            aEffect.destroy();
            abEffect.destroy();
            primEffect.destroy();
            provider.destroy();
            model.destroy()
        }
    });

    test('setData with {} initializes absent/null keys, resets populated objects with bubbling, and preserves non-empty partial merges', () => {
        const provider = Neo.create(StateProvider, {
            data: {
                filters: {
                    page  : 2,
                    status: 'open'
                },
                nullFilters: null,
                search     : {
                    filters: {
                        status: 'open'
                    }
                },
                user: {
                    firstname: 'John',
                    lastname : 'Doe'
                }
            }
        });

        const absentHistory       = [],
              nullFiltersHistory  = [],
              filtersHistory      = [],
              filterStatusHistory = [],
              searchHistory       = [];

        const absentEffect = new Effect(() => {
            absentHistory.push(proxyToObject(provider.getHierarchyData().absentFilters))
        });

        const nullFiltersEffect = new Effect(() => {
            nullFiltersHistory.push(proxyToObject(provider.getHierarchyData().nullFilters))
        });

        const filtersEffect = new Effect(() => {
            filtersHistory.push(proxyToObject(provider.getHierarchyData().filters))
        });

        const filterStatusEffect = new Effect(() => {
            filterStatusHistory.push(provider.getHierarchyData()['filters.status'])
        });

        const searchEffect = new Effect(() => {
            searchHistory.push(proxyToObject(provider.getHierarchyData().search))
        });

        try {
            expect(absentHistory).toStrictEqual([undefined]);
            expect(nullFiltersHistory).toStrictEqual([null]);
            expect(filtersHistory).toStrictEqual([{page: 2, status: 'open'}]);
            expect(filterStatusHistory).toStrictEqual(['open']);
            expect(searchHistory).toStrictEqual([{filters: {status: 'open'}}]);

            // 1. Absent key -> {}
            provider.setData('absentFilters', {});
            expect(provider.getData('absentFilters')).toEqual({});
            expect(provider.getDataConfig('absentFilters')).not.toBeNull();
            expect(absentHistory).toStrictEqual([undefined, {}]);

            // 2. Null key -> {}
            provider.setData('nullFilters', {});
            expect(provider.getData('nullFilters')).toEqual({});
            expect(nullFiltersHistory).toStrictEqual([null, {}]);

            // 3. Populated object -> {} clears descendants and notifies
            provider.setData('filters', {});
            expect(provider.getData('filters')).toEqual({});
            expect(provider.getData('filters.status')).toBeUndefined();
            expect(provider.getData('filters.page')).toBeUndefined();
            expect(provider.hasNestedDataStartingWith('filters')).toBe(false);
            expect(provider.getTopLevelDataKeys('filters')).toEqual([]);
            expect(filtersHistory).toStrictEqual([{page: 2, status: 'open'}, {}]);
            expect(filterStatusHistory).toStrictEqual(['open', undefined]);

            // Repeating {} on an already empty {} is a no-op
            provider.setData('filters', {});
            expect(filtersHistory).toStrictEqual([{page: 2, status: 'open'}, {}]);

            // Repopulating after {} works cleanly
            provider.setData('filters', {status: 'closed'});
            expect(provider.getData('filters')).toEqual({status: 'closed'});
            expect(provider.getData('filters.status')).toBe('closed');
            expect(filtersHistory).toStrictEqual([{page: 2, status: 'open'}, {}, {status: 'closed'}]);
            expect(filterStatusHistory).toStrictEqual(['open', undefined, 'closed']);

            // 4. Nested {} clears descendants and bubbles to parent
            provider.setData({search: {filters: {}}});
            expect(provider.getData('search.filters')).toEqual({});
            expect(provider.getData('search.filters.status')).toBeUndefined();
            expect(provider.hasNestedDataStartingWith('search.filters')).toBe(false);
            expect(provider.getData('search')).toEqual({filters: {}});
            expect(searchHistory).toEqual([{filters: {status: 'open'}}, {filters: {}}]);

            // 5. Non-empty object still preserves partial-merge behavior
            provider.setData('user', {firstname: 'Jane'});
            expect(provider.getData('user')).toEqual({firstname: 'Jane', lastname: 'Doe'});
            expect(provider.getData('user.firstname')).toBe('Jane');
            expect(provider.getData('user.lastname')).toBe('Doe')
        } finally {
            absentEffect.destroy();
            nullFiltersEffect.destroy();
            filtersEffect.destroy();
            filterStatusEffect.destroy();
            searchEffect.destroy();
            provider.destroy()
        }
    });

    test('new lifecycle writes inside an active Effect add zero false self-dependencies (#24747)', () => {
        const model = Neo.create(Model, {
            fields: [
                {name: 'id',        type: 'String'},
                {name: 'firstName', type: 'String'},
                {name: 'extra',     type: 'String'}
            ]
        });

        const recordA = RecordFactory.createRecord(model, {id: '1', firstName: 'Alice', extra: 'x'}),
              recordB = RecordFactory.createRecord(model, {id: '2', firstName: 'Bob'});

        const provider = Neo.create(StateProvider, {
            data: {
                filters       : {status: 'open'},
                nullableParent: null,
                populated     : {nested: {value: 1}},
                selected      : recordA,
                trigger       : 1
            }
        });

        let runs = 0;

        const effect = new Effect(() => {
            runs++;
            const step = provider.getData('trigger');

            if (step === 1) {
                provider.setData('populated', null);
                provider.setData('filters', {});
                provider.setData('emptyInit', {});
                provider.setData('nullableParent.leaf', step);
                provider.setData('selected', recordB)
            } else {
                provider.setData('nullableParent.leaf', step)
            }
        });

        try {
            expect(runs).toBe(1);
            expect(effect.dependencies.size, 'only trigger is tracked').toBe(1);
            expect(effect.dependencies.has(provider.getDataConfig('trigger'))).toBe(true);

            // External writes to all written/cleared/promoted paths must not re-run the effect
            provider.setData('populated', {nested: {value: 2}});
            provider.setData('filters', {status: 'closed'});
            provider.setData('emptyInit', {a: 1});
            provider.setData('nullableParent.other', 'y');
            provider.setData('selected', null);
            provider.setData('unrelated', 'z');

            expect(runs).toBe(1);

            provider.setData('trigger', 2);
            expect(runs).toBe(2);
            expect(provider.getData('nullableParent.leaf')).toBe(2);
            expect(effect.dependencies.size).toBe(1)
        } finally {
            effect.destroy();
            provider.destroy();
            model.destroy()
        }
    });

    test('what a view below resets and fills again stays with the provider that owns it', () => {
        const parent = Neo.create(StateProvider, {
            data: {
                filters: {city: 'Berlin'},
                user   : {name: 'Alice'}
            }
        });

        const child = Neo.create(StateProvider, {parent});

        try {
            child.setData('filters', {});
            expect(parent.getData('filters')).toEqual({});
            expect(parent.getData('filters.city')).toBeUndefined();
            expect(child.getDataConfig('filters')).toBeNull();

            child.setData('filters', {city: 'Paris'});
            expect(parent.getData('filters')).toEqual({city: 'Paris'});
            expect(parent.getData('filters.city')).toBe('Paris');
            expect(child.getData('filters.city')).toBe('Paris');
            expect(child.getDataConfig('filters')).toBeNull();
            expect(child.getDataConfig('filters.city')).toBeNull();

            child.setData('user', null);
            expect(parent.getData('user')).toBeNull();
            expect(parent.getData('user.name')).toBeUndefined();
            expect(child.getDataConfig('user')).toBeNull();

            child.setData('user', {name: 'Bob'});
            expect(parent.getData('user')).toEqual({name: 'Bob'});
            expect(parent.getData('user.name')).toBe('Bob');
            expect(child.getData('user.name')).toBe('Bob');
            expect(child.getDataConfig('user')).toBeNull();
            expect(child.getDataConfig('user.name')).toBeNull()
        } finally {
            child.destroy();
            parent.destroy()
        }
    });

    test('writing a new nested leaf below a parent-owned object updates the owning provider without shadowing', () => {
        const parent = Neo.create(StateProvider, {
            data: {
                nullableUser: null,
                user        : {name: 'Alice'}
            }
        });

        const child = Neo.create(StateProvider, {parent});

        try {
            child.setData('user.age', 3);
            expect(parent.getData('user.age')).toBe(3);
            expect(parent.getData('user')).toEqual({name: 'Alice', age: 3});
            expect(child.getData('user.age')).toBe(3);
            expect(child.getDataConfig('user')).toBeNull();
            expect(child.getDataConfig('user.age')).toBeNull();

            child.setData('nullableUser.name', 'Ada');
            expect(parent.getData('nullableUser')).toEqual({name: 'Ada'});
            expect(parent.getData('nullableUser.name')).toBe('Ada');
            expect(child.getDataConfig('nullableUser')).toBeNull();
            expect(child.getDataConfig('nullableUser.name')).toBeNull();

            // A completely unowned root path still creates locally on the child provider
            child.setData('localOnly.flag', true);
            expect(child.getData('localOnly.flag')).toBe(true);
            expect(child.getDataConfig('localOnly')).not.toBeNull();
            expect(parent.getDataConfig('localOnly')).toBeNull()
        } finally {
            child.destroy();
            parent.destroy()
        }
    });

    test('a binding clears its config once the value has left the state, and leaves the component alone before it arrives (#24917)', () => {
        const component = Neo.create(LifecycleMockComponent, {
            bind: {
                city    : data => data.user?.address?.city,
                user    : 'later',
                userName: {key: 'user.name', twoWay: true}
            },
            city         : 'no city yet',
            user         : 'not loaded',
            stateProvider: {data: {user: null}},
            userName     : 'nobody yet'
        });

        const
            provider = component.getStateProvider(),
            shown    = () => [component.userName, component.city, component.user];

        try {
            expect(shown(), 'before the first value the component keeps its own').toEqual(['nobody yet', 'no city yet', 'not loaded']);

            for (const [gone, name] of [[null, 'Alice'], [{}, 'Bob']]) {
                provider.setData('user', {address: {city: 'Berlin'}, name});
                expect(shown()).toEqual([name, 'Berlin', 'not loaded']);

                provider.setData('user', gone);
                expect(shown(), `after ${JSON.stringify(gone)}`).toEqual([null, null, 'not loaded']);
                expect(proxyToObject(provider.getData('user')), 'the two-way binding writes nothing back').toEqual(gone)
            }

            component.userName = 'Carol';
            expect(provider.getData('user.name'), 'the two-way binding still writes what a user enters').toBe('Carol')
        } finally {
            component.destroy()
        }
    });

    test('a first value that the component refuses does not cost it its own (#24917)', () => {
        const component = Neo.create(LifecycleMockComponent, {
            bind         : {city: 'user.city'},
            city         : 'no city yet',
            stateProvider: {data: {user: null}}
        });

        const provider = component.getStateProvider();

        try {
            expect(() => provider.setData('user', {city: 'Atlantis'})).toThrow('unknown city');
            provider.setData('user', null);
            expect(component.city, 'nothing was ever shown, so there is nothing to clear').toBe('no city yet');

            provider.setData('user', {city: 'Berlin'});
            provider.setData('user', null);
            expect(component.city).toBeNull()
        } finally {
            component.destroy()
        }
    });

    test('a list, date, and instance stay what they are when something is written below them', () => {
        const instance   = Neo.create(StateProvider),
              list       = ['a', 'b'],
              nestedList = ['c', 'd'],
              createdAt  = new Date(0),
              map        = new Map([['k', 'v']]),
              set        = new Set(['s']);

        const provider = Neo.create(StateProvider, {
            data: {
                createdAt,
                instance,
                list,
                map,
                nested: {list: nestedList},
                set
            }
        });

        try {
            const storedDate       = provider.getData('createdAt'),
                  storedList       = provider.getData('list'),
                  storedMap        = provider.getData('map'),
                  storedNestedList = provider.getData('nested.list'),
                  storedSet        = provider.getData('set');

            provider.setData('list.0', 'x');
            provider.setData('createdAt.foo', 1);
            provider.setData('instance.flag', true);
            provider.setData('map.extra', 2);
            provider.setData('set.extra', 3);
            provider.setData('nested.list.0', 'y');

            expect(provider.getData('list')).toBe(storedList);
            expect(provider.getData('list')).toEqual(['a', 'b']);
            expect(provider.getData('createdAt')).toBe(storedDate);
            expect(provider.getData('createdAt')).toBeInstanceOf(Date);
            expect(provider.getData('createdAt').getTime()).toBe(0);
            expect(provider.getData('instance')).toBe(instance);
            expect(provider.getData('map')).toBe(storedMap);
            expect(provider.getData('map')).toBeInstanceOf(Map);
            expect(provider.getData('set')).toBe(storedSet);
            expect(provider.getData('set')).toBeInstanceOf(Set);
            expect(provider.getData('nested.list')).toBe(storedNestedList);
            expect(provider.getData('nested').list).toBe(storedNestedList)
        } finally {
            provider.destroy();
            instance.destroy()
        }
    })
});
