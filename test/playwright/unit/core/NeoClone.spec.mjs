import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import {isDescriptor} from '../../../../src/core/ConfigSymbols.mjs';
import Store          from '../../../../src/data/Store.mjs';
import Provider       from '../../../../src/state/Provider.mjs';

class SampleWidget extends core.Base {
    static config = {
        className: 'Test.Unit.Core.NeoClone.SampleWidget',
        label_   : 'origin'
    }
}
SampleWidget = Neo.setupClass(SampleWidget);

class ShallowInstanceHolder extends core.Base {
    static config = {
        className: 'Test.Unit.Core.NeoClone.ShallowInstanceHolder',
        target_  : {
            [isDescriptor]: true,
            clone         : 'shallow',
            value         : null
        }
    }
}
ShallowInstanceHolder = Neo.setupClass(ShallowInstanceHolder);

test.describe('Neo.clone — NeoInstance combinations, cycle preservation, and built-in types (#22386)', () => {
    const created = [];

    const track = instance => {
        created.push(instance);
        return instance
    };

    test.afterEach(() => {
        while (created.length) {
            const instance = created.pop();
            !instance.isDestroyed && instance.destroy()
        }
    });

    test('clones a NeoInstance only on a shallow call with ignoreNeoInstances=false, and keeps it across the other three combinations', () => {
        const inst = track(Neo.create(SampleWidget, {label: 'configured'}));

        const shallowClone = track(Neo.clone(inst, false, false));
        expect(shallowClone).not.toBe(inst);
        expect(shallowClone.className).toBe(inst.className);
        expect(shallowClone.label).toBe('configured');
        expect(shallowClone.id).not.toBe(inst.id);

        const defaultClone = track(Neo.clone(inst));
        expect(defaultClone).not.toBe(inst);
        expect(defaultClone.label).toBe('configured');

        expect(Neo.clone(inst, false, true), 'shallow + ignoreNeoInstances=true keeps the instance').toBe(inst);
        expect(Neo.clone(inst, true, false), 'deep + ignoreNeoInstances=false never clones Neo instances').toBe(inst);
        expect(Neo.clone(inst, true, true),  'deep + ignoreNeoInstances=true keeps the instance').toBe(inst);

        const holder = track(Neo.create(ShallowInstanceHolder, {target: inst}));
        expect(holder.target, 'clone: shallow config setter preserves an assigned NeoInstance').toBe(inst)
    });

    test('nested NeoInstances inside objects and arrays are preserved without cloning under both deep=false and deep=true', () => {
        const
            inst   = track(Neo.create(SampleWidget, {label: 'shared'})),
            nested = {child: {inst}, inst, list: [inst]};

        for (const [deep, ignore] of [[false, false], [false, true], [true, false], [true, true]]) {
            const copy = Neo.clone(nested, deep, ignore);

            expect(copy).not.toBe(nested);
            expect(copy.inst, `top-level property (${deep}, ${ignore})`).toBe(inst);
            expect(copy.list[0], `array element (${deep}, ${ignore})`).toBe(inst);

            if (deep) {
                expect(copy.child).not.toBe(nested.child);
                expect(copy.list).not.toBe(nested.list);
                expect(copy.child.inst).toBe(inst)
            } else {
                expect(copy.child).toBe(nested.child);
                expect(copy.list).toBe(nested.list)
            }
        }
    });

    test('deep clone preserves self-referential and mutually cyclic objects and arrays without overflowing the stack', () => {
        const cyclicObj = {name: 'root', nested: {count: 3}};
        cyclicObj.self        = cyclicObj;
        cyclicObj.nested.root = cyclicObj;

        const clonedObj = Neo.clone(cyclicObj, true);

        expect(clonedObj).not.toBe(cyclicObj);
        expect(clonedObj.name).toBe('root');
        expect(clonedObj.self).toBe(clonedObj);
        expect(clonedObj.nested).not.toBe(cyclicObj.nested);
        expect(clonedObj.nested.count).toBe(3);
        expect(clonedObj.nested.root).toBe(clonedObj);

        const cyclicArr = ['head', {tag: 'leaf'}];
        cyclicArr.push(cyclicArr);

        const clonedArr = Neo.clone(cyclicArr, true);

        expect(clonedArr).not.toBe(cyclicArr);
        expect(clonedArr[0]).toBe('head');
        expect(clonedArr[1]).not.toBe(cyclicArr[1]);
        expect(clonedArr[1].tag).toBe('leaf');
        expect(clonedArr[2]).toBe(clonedArr);

        const
            inst   = track(Neo.create(SampleWidget, {label: 'anchor'})),
            mutual = {inst, items: []};

        mutual.items.push(mutual);

        const clonedMutual = Neo.clone(mutual, true);

        expect(clonedMutual).not.toBe(mutual);
        expect(clonedMutual.items).not.toBe(mutual.items);
        expect(clonedMutual.items[0]).toBe(clonedMutual);
        expect(clonedMutual.inst).toBe(inst)
    });

    test('deep clone keeps non-cyclic shared references as independent copies', () => {
        const
            sharedArr = ['neo-item'],
            clonedDag = Neo.clone({a: sharedArr, b: sharedArr}, true);

        expect(clonedDag.a).not.toBe(sharedArr);
        expect(clonedDag.b).not.toBe(sharedArr);
        expect(clonedDag.a, 'shared array reached via two keys yields two independent copies').not.toBe(clonedDag.b);
        expect(clonedDag.a).toEqual(['neo-item']);
        expect(clonedDag.b).toEqual(['neo-item']);

        const
            sharedCls    = ['neo-item'],
            vdomTemplate = {
                tag: 'div',
                cn : [
                    {tag: 'span', cls: sharedCls},
                    {tag: 'span', cls: sharedCls}
                ]
            },
            clonedVdom = Neo.clone(vdomTemplate, true);

        clonedVdom.cn[0].cls.push('neo-selected');
        expect(clonedVdom.cn[0].cls).toEqual(['neo-item', 'neo-selected']);
        expect(clonedVdom.cn[1].cls, 'mutating one cloned VDOM node cls leaves the sibling untouched').toEqual(['neo-item']);
        expect(sharedCls).toEqual(['neo-item']);

        const
            sharedObj  = {role: 'cell'},
            clonedList = Neo.clone([sharedObj, {meta: sharedObj}], true);

        expect(clonedList[0]).not.toBe(sharedObj);
        expect(clonedList[1].meta).not.toBe(sharedObj);
        expect(clonedList[0]).not.toBe(clonedList[1].meta);

        const cyclicLeaf = {label: 'loop'};
        cyclicLeaf.self = cyclicLeaf;

        const twoCycles = Neo.clone({first: cyclicLeaf, second: cyclicLeaf}, true);
        expect(twoCycles.first).not.toBe(cyclicLeaf);
        expect(twoCycles.second).not.toBe(cyclicLeaf);
        expect(twoCycles.first, 'sibling references to a cyclic subgraph yield independent cyclic copies').not.toBe(twoCycles.second);
        expect(twoCycles.first.self).toBe(twoCycles.first);
        expect(twoCycles.second.self).toBe(twoCycles.second)
    });

    test('preserves own __proto__ key without replacing the clone prototype', () => {
        const
            source = JSON.parse('{"__proto__":{"polluted":true},"safe":3}'),
            sym    = Symbol('working-control');

        source[sym] = 'symbol-value';

        const
            shallow = Neo.clone(source, false),
            deep    = Neo.clone(source, true);

        expect(Object.hasOwn(source, '__proto__')).toBe(true);
        expect(Object.getPrototypeOf(source)).toBe(Object.prototype);

        for (const copy of [shallow, deep]) {
            expect(Object.hasOwn(copy, '__proto__')).toBe(true);
            expect(Object.hasOwn(copy, 'safe')).toBe(true);
            expect(Object.hasOwn(copy, sym)).toBe(true);
            expect(copy.safe).toBe(3);
            expect(copy[sym]).toBe('symbol-value');
            expect(Object.keys(copy)).toContain('__proto__');

            expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
            expect(copy.polluted).toBeUndefined();
            expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
            expect(Object.getOwnPropertyDescriptor(copy, '__proto__')).toEqual({
                value       : copy['__proto__'],
                enumerable  : true,
                configurable: true,
                writable    : true
            })
        }

        expect(shallow['__proto__']).toBe(source['__proto__']);
        expect(deep['__proto__']).not.toBe(source['__proto__']);
        expect(deep['__proto__']).toEqual(source['__proto__']);
        expect(Object.keys(source)).toContain('__proto__')
    });

    test('preserves own constructor and prototype keys on cloned plain objects', () => {
        const
            source  = JSON.parse('{"constructor":"own-constructor","prototype":"own-prototype","safe":3}'),
            shallow = Neo.clone(source, false),
            deep    = Neo.clone(source, true);

        for (const copy of [shallow, deep]) {
            expect(copy).not.toBe(source);
            expect(Object.hasOwn(copy, 'constructor')).toBe(true);
            expect(Object.hasOwn(copy, 'prototype')).toBe(true);
            expect(Object.hasOwn(copy, 'safe')).toBe(true);
            expect(copy.constructor).toBe('own-constructor');
            expect(copy.prototype).toBe('own-prototype');
            expect(copy.safe).toBe(3);
            expect(Object.getPrototypeOf(copy)).toBe(Object.prototype)
        }
    });

    test('preserves live Provider store views when constructor lookup is shadowed', () => {
        const
            store    = Neo.create(Store, {storeId: 'TestUnitCoreNeoCloneOrders', data: []}),
            provider = Neo.create(Provider, {data: {}, stores: {orders: store}});

        try {
            const source = provider.getHierarchyData().stores;

            expect(source.orders).toBe(store);

            for (const copy of [Neo.clone(source, false), Neo.clone(source, true)]) {
                expect(copy).toBe(source);
                expect(copy.orders).toBe(store)
            }
        } finally {
            provider.destroy();
            !store.isDestroyed && store.destroy()
        }
    });

    test('does not copy inherited keys into cloned plain objects', () => {
        const
            inheritedPrototype = {inheritedKey: 'inherited-value'},
            source             = Object.create(inheritedPrototype);

        source.ownKey = 'own-value';

        for (const copy of [Neo.clone(source, false), Neo.clone(source, true)]) {
            expect(Object.hasOwn(copy, 'ownKey')).toBe(true);
            expect(copy.ownKey).toBe('own-value');
            expect(Object.hasOwn(copy, 'inheritedKey')).toBe(false);
            expect(copy.inheritedKey).toBeUndefined();
            expect(Object.keys(copy)).toEqual(['ownKey'])
        }
    });

    test('copies Date, shallow-copies Map and Set, preserves Symbol keys, and returns primitives unchanged', () => {
        const
            sym    = Symbol('probe'),
            inner  = {flag: true},
            date   = new Date(1700000000000),
            map    = new Map([['k', inner]]),
            set    = new Set([inner]),
            source = {
                [isDescriptor]: true,
                [sym]         : {depth: 2},
                date,
                map,
                set
            };

        const shallow = Neo.clone(source, false);
        expect(shallow).not.toBe(source);
        expect(shallow[isDescriptor]).toBe(true);
        expect(shallow[sym]).toBe(source[sym]);
        expect(shallow.date).toBe(date);
        expect(shallow.map).toBe(map);
        expect(shallow.set).toBe(set);

        const deep = Neo.clone(source, true);
        expect(deep).not.toBe(source);
        expect(deep[isDescriptor]).toBe(true);
        expect(deep[sym]).not.toBe(source[sym]);
        expect(deep[sym]).toEqual({depth: 2});
        expect(deep.date).not.toBe(date);
        expect(deep.date.valueOf()).toBe(date.valueOf());
        expect(deep.map).not.toBe(map);
        expect(deep.map.get('k')).toBe(inner);
        expect(deep.set).not.toBe(set);
        expect(deep.set.has(inner)).toBe(true);

        const fn = () => 'ok';
        expect(Neo.clone(null, true)).toBeNull();
        expect(Neo.clone(undefined, true)).toBeUndefined();
        expect(Neo.clone(0, true)).toBe(0);
        expect(Neo.clone('', true)).toBe('');
        expect(Neo.clone(false, true)).toBe(false);
        expect(Neo.clone(fn, true)).toBe(fn)
    });
});
