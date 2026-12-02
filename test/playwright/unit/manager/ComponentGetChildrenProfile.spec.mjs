import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name             : 'GetChildrenProfileTest',
        isMounted        : () => true,
        vnodeInitialising: false
    },
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import ComponentManager   from '../../../../src/manager/Component.mjs';
import Component          from '../../../../src/component/Base.mjs';
import Container          from '../../../../src/container/Base.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs'; // <--- RENDERER
import VdomHelper         from '../../../../src/vdom/Helper.mjs'; // <--- ENGINE

test.describe('ComponentManager getChildren Profile', () => {
    test('getChildComponents matches getChildren without traversing the VNode tree', async () => {
        const parent   = Neo.create(Component, {id: 'parent-1', appName: 'GetChildrenProfileTest'});
        const children = [];

        try {
            for (let i = 0; i < 50; i++) {
                children.push(Neo.create(Component, {id: `child-${i}`, parentId: 'parent-1', appName: 'GetChildrenProfileTest'}));
            }

            const deepVnodes = [];

            for (let i = 0; i < 10000; i++) {
                deepVnodes.push({nodeName: 'div', id: `div-${i}`});
            }

            for (let i = 0; i < 50; i++) {
                deepVnodes.push({nodeName: 'span', id: `child-${i}`});
            }

            let childNodesReads = 0;
            let vnodeVisits     = 0;

            const trackedChildNodes = new Proxy(deepVnodes, {
                get(target, prop, receiver) {
                    if (typeof prop === 'string' && /^\d+$/.test(prop)) {
                        vnodeVisits++;
                    }
                    return Reflect.get(target, prop, receiver);
                }
            });

            parent._vnode = new Proxy({
                nodeName  : 'div',
                id        : 'parent-1',
                childNodes: trackedChildNodes
            }, {
                get(target, prop, receiver) {
                    if (prop === 'childNodes') {
                        childNodesReads++;
                    }
                    return Reflect.get(target, prop, receiver);
                }
            });

            const childrenFromDom = ComponentManager.getChildren(parent);

            expect(childNodesReads).toBe(1);
            expect(vnodeVisits).toBe(10050);

            childNodesReads = 0;
            vnodeVisits     = 0;

            const childrenFromMap = ComponentManager.getChildComponents(parent);

            expect(childNodesReads).toBe(0);
            expect(vnodeVisits).toBe(0);

            const expectedIds = children.map(c => c.id).sort();

            expect(childrenFromDom.map(c => c.id).sort()).toEqual(expectedIds);
            expect(childrenFromMap.map(c => c.id).sort()).toEqual(expectedIds);
        } finally {
            children.forEach(c => c.destroy());
            parent.destroy();
        }
    });
});
