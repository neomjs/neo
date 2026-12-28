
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
            expect(frontOrder.every(item => !item.isDestroyed)).toBe(true);
            expect(frontBox.toConfig().items.map(item => item.text)).toEqual(['C', 'A', 'B'])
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
            expect(endOrder.every(item => !item.isDestroyed)).toBe(true);
            expect(endBox.toConfig().items.map(item => item.text)).toEqual(['B', 'C', 'A'])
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
            expect(box.toConfig().items.map(item => item.text)).toEqual(['B', 'C', 'A']);

            const repeated = box.insert(2, first);

            expect(repeated).toBe(first);
            expect(box.items).toEqual(order);
            expect(box.getVdomItemsRoot().cn).toEqual(order.map(item => item.createVdomReference()))
        } finally {
            box.destroy()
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
