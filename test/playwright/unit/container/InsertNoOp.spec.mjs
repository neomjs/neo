
import { setup } from '../../setup.mjs';

const appName = 'ContainerInsertTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name: appName
    }
});

import { test, expect }   from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Container          from '../../../../src/container/Base.mjs';
import Button             from '../../../../src/button/Base.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

/**
 * @summary Creates a button box whose items are ordered A, B, C, with unique ids per suffix.
 * @param {String} suffix
 * @returns {Neo.container.Base}
 */
function createBox(suffix) {
    return Neo.create(Container, {
        appName,
        id   : `move-box-${suffix}`,
        items: ['A', 'B', 'C'].map(text => ({
            module: Button,
            id    : `move-button-${suffix}-${text}`,
            text
        }))
    })
}

test.describe('Neo.container.Base (Insert No-Op)', () => {

    test('Moving an item to the same index multiple times should be a no-op', () => {
        // 1. Create Container
        const container = Neo.create(Container, {
            appName,
            items: [
                { module: Button, id: 'btn-1', text: 'Button 1' },
                { module: Button, id: 'btn-2', text: 'Button 2' }
            ]
        });

        const btn1 = container.items[0];
        const btn2 = container.items[1];

        expect(container.items.length).toBe(2);
        expect(container.items[0].id).toBe('btn-1');

        // 2. Insert at same index (No-Op expected)
        const ret1 = container.insert(0, btn1);

        expect(ret1).toBe(btn1);
        expect(container.items.length).toBe(2);
        expect(container.items[0].id).toBe('btn-1');

        // Check VDOM for duplicates
        expect(container.vdom.cn.length).toBe(2);

        const node0 = container.vdom.cn[0];
        expect(node0.id || node0.componentId).toBe('btn-1');

        // 3. Repeat (Simulate "fragment empty" bug condition)
        container.insert(0, btn1);
        container.insert(0, btn1);

        expect(container.items.length).toBe(2);
        expect(container.items[0].id).toBe('btn-1');
        expect(container.items[1].id).toBe('btn-2');
        expect(container.vdom.cn.length).toBe(2);
    });

    test('Moving an item to the same index (via forward shift) should be a no-op', () => {
        // [A, B, C] -> move A to 0 -> [A, B, C] (No-op)
        // [A, B, C] -> move B to 1 -> [A, B, C] (No-op)

        const container = Neo.create(Container, {
            appName,
            items: [
                { module: Button, id: 'btn-a' },
                { module: Button, id: 'btn-b' },
                { module: Button, id: 'btn-c' }
            ]
        });

        const btnB = container.items[1];

        // Insert B at index 1
        container.insert(1, btnB);

        expect(container.items.length).toBe(3);
        expect(container.items[1].id).toBe('btn-b');
        expect(container.vdom.cn.length).toBe(3);
    });

    test('Moving C to the front and A to the end reorders the same instances and VDOM references once', async () => {
        const frontBox                 = createBox('front'),
              [frontA, frontB, frontC] = frontBox.items,
              frontResult              = frontBox.insert(0, frontC),
              frontOrder               = [frontC, frontA, frontB];

        try {
            expect(frontResult).toBe(frontC);
            expect(frontBox.items).toEqual(frontOrder);
            expect(frontBox.getVdomItemsRoot().cn).toEqual(frontOrder.map(item => item.createVdomReference()));
            expect(new Set(frontBox.getVdomItemsRoot().cn.map(reference => reference.componentId)).size).toBe(3);
            expect(frontOrder.every(item => !item.isDestroyed)).toBe(true)
        } finally {
            frontBox.destroy()
        }

        const endBox             = createBox('end'),
              [endA, endB, endC] = endBox.items,
              endResult          = endBox.insert(2, endA),
              endOrder           = [endB, endC, endA];

        try {
            expect(endResult).toBe(endA);
            expect(endBox.items).toEqual(endOrder);
            expect(endBox.getVdomItemsRoot().cn).toEqual(endOrder.map(item => item.createVdomReference()));
            expect(new Set(endBox.getVdomItemsRoot().cn.map(reference => reference.componentId)).size).toBe(3);
            expect(endOrder.every(item => !item.isDestroyed)).toBe(true)
        } finally {
            endBox.destroy()
        }
    });

    test('Appending an existing first child moves it to the end once and the current slot stays a no-op', () => {
        const box                    = createBox('append'),
              [first, second, third] = box.items;

        try {
            const added = box.add(first),
                  order = [second, third, first];

            expect(added).toBe(first);
            expect(box.items).toEqual(order);
            expect(box.getVdomItemsRoot().cn).toEqual(order.map(item => item.createVdomReference()));

            const repeated = box.insert(2, first);

            expect(repeated).toBe(first);
            expect(box.items).toEqual(order);
            expect(box.getVdomItemsRoot().cn).toEqual(order.map(item => item.createVdomReference()))
        } finally {
            box.destroy()
        }
    });

    test('Appending owned children keeps the input order and counts each child once', () => {
        const box = Neo.create(Container, {
            appName,
            id   : 'move-box-array',
            items: ['A', 'B', 'C', 'D'].map(text => ({
                module: Button,
                id    : `move-button-array-${text}`,
                text
            }))
        });

        try {
            const [first, second, third, fourth] = box.items,
                  result                         = box.add([first, second]),
                  order                          = [third, fourth, first, second];

            expect(result[0]).toBe(first);
            expect(result[1]).toBe(second);
            expect(box.items).toEqual(order);
            expect(box.getVdomItemsRoot().cn).toEqual(order.map(item => item.createVdomReference()));
            expect(new Set(box.getVdomItemsRoot().cn.map(reference => reference.componentId)).size).toBe(4);
            expect(order.every(item => !item.isDestroyed)).toBe(true);
            expect(box.items.filter(item => item === first).length).toBe(1);
            expect(box.items.filter(item => item === second).length).toBe(1);
            expect(order.map(item => item.parentIndex)).toEqual([0, 1, 2, 3])
        } finally {
            box.destroy()
        }
    });

    test('Appending a mixed owned and new array inserts both in input order', () => {
        const box = Neo.create(Container, {
            appName,
            id   : 'move-box-mixed',
            items: ['A', 'C', 'D'].map(text => ({
                module: Button,
                id    : `move-button-mixed-${text}`,
                text
            }))
        });

        try {
            const [first, third, fourth] = box.items,
                  result                 = box.add([first, {
                      module: Button,
                      id    : 'move-button-mixed-B',
                      text  : 'B'
                  }]),
                  added = result[1],
                  order = [third, fourth, first, added];

            expect(result[0]).toBe(first);
            expect(added.id).toBe('move-button-mixed-B');
            expect(added.text).toBe('B');
            expect(box.items).toEqual(order);
            expect(box.getVdomItemsRoot().cn).toEqual(order.map(item => item.createVdomReference()));
            expect(new Set(box.getVdomItemsRoot().cn.map(reference => reference.componentId)).size).toBe(4);
            expect(order.every(item => !item.isDestroyed)).toBe(true);
            expect(order.map(item => item.parentIndex)).toEqual([0, 1, 2, 3])
        } finally {
            box.destroy()
        }
    });

    test('Inserting a sibling live items array keeps input order and empties the source', () => {
        const root = Neo.create(Container, {
            appName,
            id   : 'move-box-live-root',
            items: [
                {
                    module: Container,
                    id    : 'move-box-live-source',
                    items : ['A', 'B', 'C', 'D'].map(text => ({
                        module: Button,
                        id    : `move-button-live-${text}`,
                        text
                    }))
                },
                {
                    module: Container,
                    id    : 'move-box-live-target',
                    items : ['X', 'Y'].map(text => ({
                        module: Button,
                        id    : `move-button-live-${text}`,
                        text
                    }))
                }
            ]
        });

        try {
            const [source, target] = root.items,
                  originals        = [...source.items],
                  [first, second]  = target.items;

            expect(originals.map(item => item.text)).toEqual(['A', 'B', 'C', 'D']);

            const result = target.insert(1, source.items),
                  order  = [first, ...originals, second];

            expect(result.length).toBe(4);
            originals.forEach((item, index) => {
                expect(result[index]).toBe(item);
                expect(item.parent).toBe(target);
                expect(target.items.filter(entry => entry === item).length).toBe(1)
            });
            expect(source.items).toEqual([]);
            expect(source.getVdomItemsRoot().cn).toEqual([]);
            expect(target.items).toEqual(order);
            expect(target.getVdomItemsRoot().cn).toEqual(order.map(item => item.createVdomReference()));
            expect(new Set(target.getVdomItemsRoot().cn.map(reference => reference.componentId)).size).toBe(6);
            expect(order.every(item => !item.isDestroyed)).toBe(true);
            expect(order.map(item => item.parentIndex)).toEqual([0, 1, 2, 3, 4, 5])
        } finally {
            root.destroy()
        }
    });

    test('Moving an owned array to a nonzero index keeps the batch together in input order', () => {
        const box                    = createBox('indexed'),
              [first, second, third] = box.items;

        try {
            const result = box.insert(1, [third, first]),
                  order  = [second, third, first];

            expect(result[0]).toBe(third);
            expect(result[1]).toBe(first);
            expect(box.items).toEqual(order);
            expect(box.getVdomItemsRoot().cn).toEqual(order.map(item => item.createVdomReference()));
            expect(new Set(box.getVdomItemsRoot().cn.map(reference => reference.componentId)).size).toBe(3);
            expect(order.every(item => !item.isDestroyed)).toBe(true);
            expect(order.map(item => item.parentIndex)).toEqual([0, 1, 2])
        } finally {
            box.destroy()
        }
    });

    test('Inserting owned and sibling children in one batch keeps both containers aligned', () => {
        const root = Neo.create(Container, {
            appName,
            id   : 'move-box-alternating-root',
            items: [
                {
                    module: Container,
                    id    : 'move-box-alternating-box',
                    items : ['A', 'B', 'C', 'D'].map(text => ({
                        module: Button,
                        id    : `move-button-alternating-box-${text}`,
                        text
                    }))
                },
                {
                    module: Container,
                    id    : 'move-box-alternating-sibling',
                    items : ['X', 'Y'].map(text => ({
                        module: Button,
                        id    : `move-button-alternating-sibling-${text}`,
                        text
                    }))
                }
            ]
        });

        try {
            const [box, sibling]                 = root.items,
                  [first, second, third, fourth] = box.items,
                  siblingFirst                   = sibling.items[0],
                  siblingSecond                  = sibling.items[1],
                  result                         = box.insert(0, [first, siblingFirst, second]),
                  order                          = [first, siblingFirst, second, third, fourth];

            expect(result).toEqual([first, siblingFirst, second]);
            expect(box.items).toEqual(order);
            expect(box.getVdomItemsRoot().cn).toEqual(order.map(item => item.createVdomReference()));
            expect(new Set(box.getVdomItemsRoot().cn.map(reference => reference.componentId)).size).toBe(5);
            expect(sibling.items).toEqual([siblingSecond]);
            expect(sibling.getVdomItemsRoot().cn).toEqual([siblingSecond.createVdomReference()]);
            expect(order.every(item => !item.isDestroyed)).toBe(true);
            expect(order.map(item => item.parentIndex)).toEqual([0, 1, 2, 3, 4]);
            expect(siblingFirst.parent).toBe(box)
        } finally {
            root.destroy()
        }
    });

    test('A silent move updates both orders and the caller update draws one copy of each', async () => {
        const box                    = createBox('silent'),
              [first, second, third] = box.items,
              order                  = [third, first, second];

        await box.initVnode();
        box.mounted = true;

        let   updateCalls = 0;
        const update      = box.update;

        box.update = function(...args) {
            updateCalls++;
            return update.apply(this, args)
        };

        try {
            const result = box.insert(0, third, true);

            expect(result).toBe(third);
            expect(box.items).toEqual(order);
            expect(box.getVdomItemsRoot().cn).toEqual(order.map(item => item.createVdomReference()));
            expect(updateCalls, 'a silent insert leaves the flush to the caller').toBe(0);

            box.update();

            const {deltas} = await box.promiseUpdate(),
                  actions  = deltas.filter(delta => delta.action),
                  childIds = box.vnode.childNodes.map(node => node.id);

            expect(actions.some(delta => delta.action === 'moveNode' && delta.id === third.id)).toBe(true);
            expect(actions.filter(delta => delta.action === 'insertNode')).toEqual([]);
            expect(actions.filter(delta => delta.action === 'removeNode')).toEqual([]);
            expect(childIds).toEqual(order.map(item => item.vdom.id));
            expect(new Set(childIds).size).toBe(3)
        } finally {
            box.destroy()
        }
    });
});
