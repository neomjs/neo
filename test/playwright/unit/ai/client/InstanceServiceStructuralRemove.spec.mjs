import {setup} from '../../../setup.mjs';

const appName = 'InstanceServiceStructuralRemoveTest';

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
import TabContainer       from '../../../../../src/tab/Container.mjs';
import ComponentManager   from '../../../../../src/manager/Component.mjs'; // binds Neo.getComponent + registers components
import InstanceManager    from '../../../../../src/manager/Instance.mjs';  // binds Neo.get + registers instances
import InstanceService    from '../../../../../src/ai/client/InstanceService.mjs';
import TransactionService from '../../../../../src/ai/TransactionService.mjs';
import WriteGuard         from '../../../../../src/ai/WriteGuard.mjs';

// `remove_component` and an undo replay of `create_component` dispatch a server-stamped `destroy(true)`. On real
// containers the structural removal must go through the owning container's `remove()`, so a destroyed child never
// stays inside `parent.items` and a `Neo.tab.Container` card also drops its paired tab header button and refreshes
// `activeIndex`. These specs use real `Container` and `TabContainer` instances — no stubbed `indexOf` or `destroy`.

const ID = {agentId: 'agent-a', sessionId: 'sess-a'};

test.describe('Neo.ai.client.InstanceService — structural remove on real containers', () => {
    let service, transactionService, dispatched;

    test.beforeEach(() => {
        transactionService = Neo.create(TransactionService);
        dispatched         = [];

        const client = {
            transactionService,
            writeGuard   : Neo.create(WriteGuard),
            // mirrors Neo.ai.Client#handleRequest: snake_case tool -> camelCase service method, threading the context
            handleRequest: (method, params, ctx) => {
                dispatched.push({method, params});
                return service[Neo.snakeToCamel(method)](params, ctx)
            }
        };

        service = Neo.create(InstanceService, {client})
    });

    const createTabs = () => Neo.create(TabContainer, {
        items: [
            {header: {text: 'Tab 0'}, html: 'Card 0', module: Component, id: 'tab-card-0'},
            {header: {text: 'Tab 1'}, html: 'Card 1', module: Component, id: 'tab-card-1'},
            {
                header: {text: 'Village witness', iconCls: 'fa fa-star', closable: true, badgeText: '3', flag: 'witness'},
                html  : 'Card 2',
                module: Component,
                id    : 'tab-card-2'
            }
        ],
        activeIndex: 2
    });

    test('remove_component on a selected TabContainer card drops card + header, then undo restores both at the index', async () => {
        const tabs = createTabs();

        await Promise.resolve();

        const cardContainer = tabs.getCardContainer();

        try {
            await service.removeComponent({componentId: 'tab-card-2'}, ID);

            expect(tabs.getTabButtons().map(button => button.text)).toEqual(['Tab 0', 'Tab 1']);
            expect(cardContainer.items.map(card => card.id)).toEqual(['tab-card-0', 'tab-card-1']);
            expect(cardContainer.items.some(card => card.isDestroyed)).toBe(false);
            expect(tabs.activeIndex).toBe(1);
            expect(tabs.getActiveCard().id).toBe('tab-card-1');

            const op = transactionService.stackOf({id: ID}).committed[0].ops[0];
            expect(op.reverse.args.id).toBe(tabs.id);
            expect(op.reverse.args.method).toBe('insert');
            expect(op.reverse.args.args[0]).toBe(2);
            expect(op.reverse.args.args[1].header).toMatchObject({
                text    : 'Village witness',
                iconCls : 'fa fa-star',
                closable: true,
                badgeText: '3',
                flag    : 'witness'
            });

            const undo = await service.undo({}, ID);
            expect(undo.undone).toBe(true);

            await expect.poll(() => tabs.getTabButtons().map(button => button.text))
                .toEqual(['Tab 0', 'Tab 1', 'Village witness']);
            expect(cardContainer.items.map(card => card.id)).toEqual(['tab-card-0', 'tab-card-1', 'tab-card-2']);
            expect(cardContainer.items.every(card => !card.isDestroyed)).toBe(true);

            const restoredButton = tabs.getTabButtons()[2];
            expect(restoredButton.iconCls).toBe('fa fa-star');
            expect(restoredButton.closable).toBe(true);
            expect(restoredButton.badgeText).toBe('3');
            expect(restoredButton.flag).toBe('witness');

            const redo = await service.redo({}, ID);
            expect(redo.redone).toBe(true);
            expect(tabs.getTabButtons().map(button => button.text)).toEqual(['Tab 0', 'Tab 1']);
            expect(cardContainer.items.map(card => card.id)).toEqual(['tab-card-0', 'tab-card-1']);
            expect(tabs.activeIndex).toBe(1)
        } finally {
            tabs.destroy()
        }
    });

    test('undo of create_component on a TabContainer removes both the created card and its paired header', async () => {
        const tabs = Neo.create(TabContainer, {
            items: [
                {header: {text: 'Base Tab'}, html: 'Card 0', module: Component, id: 'base-card'}
            ],
            activeIndex: 0
        });

        await Promise.resolve();

        try {
            const result = await service.createComponent({
                parentId: tabs.id,
                config  : {ntype: 'component', html: 'Added', id: 'added-card', header: {text: 'Added Tab'}}
            }, ID);

            expect(result.result.id).toBe('added-card');
            expect(tabs.getTabButtons().map(button => button.text)).toEqual(['Base Tab', 'Added Tab']);
            expect(tabs.getCardContainer().items).toHaveLength(2);

            const undo = await service.undo({}, ID);
            expect(undo.undone).toBe(true);

            expect(tabs.getTabButtons().map(button => button.text)).toEqual(['Base Tab']);
            expect(tabs.getCardContainer().items.map(card => card.id)).toEqual(['base-card']);
            expect(tabs.activeIndex).toBe(0)
        } finally {
            tabs.destroy()
        }
    });

    test('remove_component on a plain Container child splices parent.items and fires remove; undo/redo round-trip', async () => {
        const box = Neo.create(Container, {
            appName,
            items  : [
                {ntype: 'component', id: 'box-0'},
                {ntype: 'component', id: 'box-1'}
            ]
        });

        await Promise.resolve();

        try {
            const removed = [];
            box.on('remove', data => removed.push(data));

            await service.removeComponent({componentId: 'box-1'}, ID);

            expect(box.items.map(item => item.id)).toEqual(['box-0']);
            expect(box.items.some(item => item.isDestroyed)).toBe(false);
            expect(removed.map(event => event.index)).toEqual([1]);

            const undo = await service.undo({}, ID);
            expect(undo.undone).toBe(true);
            expect(box.items.map(item => item.id)).toEqual(['box-0', 'box-1']);
            expect(box.items.every(item => !item.isDestroyed)).toBe(true);

            const redo = await service.redo({}, ID);
            expect(redo.redone).toBe(true);
            expect(box.items.map(item => item.id)).toEqual(['box-0'])
        } finally {
            box.destroy()
        }
    })
});
