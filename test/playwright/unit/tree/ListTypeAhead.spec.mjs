import {setup} from '../../setup.mjs';

const appName = 'TreeListTypeAheadTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import TreeList       from '../../../../src/tree/List.mjs';

const fields = [
    {name: 'cls',       type: 'Array'},
    {name: 'collapsed', type: 'Boolean'},
    {name: 'disabled',  type: 'Boolean'},
    {name: 'hidden',    type: 'Boolean'},
    {name: 'id',        type: 'String'},
    {name: 'isLeaf',    type: 'Boolean'},
    {name: 'name',      type: 'String'},
    {name: 'parentId',  type: 'String'}
];

const data = [
    {id: 'root',     name: 'Root',      parentId: null,   isLeaf: false, collapsed: false},
    {id: 'martha',   name: 'Martha',    parentId: 'root', isLeaf: true},
    {id: 'marc',     name: 'Marc',      parentId: 'root', isLeaf: true},
    {id: 'maria',    name: 'Maria',     parentId: 'root', isLeaf: true},
    {id: 'header',   name: 'Mheader',   parentId: 'root', isLeaf: true, cls: ['neo-list-header']},
    {id: 'bracket',  name: '[Bracket]', parentId: 'root', isLeaf: true},
    {id: 'hidden',   name: 'Mhidden',   parentId: 'root', isLeaf: true, hidden: true},
    {id: 'disabled', name: 'Mdisabled', parentId: 'root', isLeaf: true, disabled: true},
    {id: 'folder',   name: 'Mfolder',   parentId: null,   isLeaf: false, collapsed: true},
    {id: 'child',    name: 'Mchild',    parentId: 'folder', isLeaf: true}
];

let tree;

/**
 * @param {Object} [config]
 * @returns {Promise<Neo.tree.List>}
 */
async function createTree(config={}) {
    tree = Neo.create(TreeList, {
        appName,
        showCollapseExpandAllIcons: false,
        store                     : {model: {fields}, data: data.map(item => ({...item}))},
        typeAhead                 : true,
        typeAheadTimeout          : 10000,
        ...config
    });

    await tree.initVnode();

    return tree
}

const model      = () => tree.selectionModel;
const select     = id => model().select(tree.getItemId(id));
const selectedId = () => {
    const itemId = model().getSelection()[0];
    return itemId ? tree.getItemRecordId(itemId) : null
};
const typeAheadListeners = () => tree.domListeners.filter(listener =>
    listener.scope === model() && (listener.keydown || listener.focusout)
);

/**
 * @param {String} id
 * @param {String} key
 * @param {Object} [extra]
 */
function press(id, key, extra={}) {
    model().onTypeAheadKeyDown({
        key,
        target: {id: tree.getItemId(id)},
        ...extra
    })
}

test.describe('Neo.selection.TreeModel type-ahead', () => {
    test.afterEach(() => {
        tree?.destroy();
        tree = null
    });

    test('is default-off and runtime toggles own exactly one keydown and focusout listener', async () => {
        await createTree({typeAhead: false});

        expect(tree.typeAhead).toBe(false);
        expect(typeAheadListeners()).toHaveLength(0);

        select('root');
        press('root', 'm');
        expect(selectedId()).toBe('root');

        tree.typeAhead = true;
        expect(typeAheadListeners()).toHaveLength(2);

        press('root', 'm');
        expect(selectedId()).toBe('martha');

        tree.typeAhead = false;
        expect(typeAheadListeners()).toHaveLength(0);

        press('martha', 'm');
        expect(selectedId()).toBe('martha');

        tree.typeAhead = true;
        expect(typeAheadListeners()).toHaveLength(2);

        press('martha', 'm');
        expect(selectedId()).toBe('marc')
    });

    test('unregister and re-register restore one listener set and one jump per key', async () => {
        await createTree();

        expect(typeAheadListeners()).toHaveLength(2);

        model().unregister();
        expect(typeAheadListeners()).toHaveLength(0);

        model().register(tree);
        expect(typeAheadListeners()).toHaveLength(2);

        select('root');
        press('root', 'm');
        expect(selectedId()).toBe('martha');

        press('martha', 'm');
        expect(selectedId()).toBe('marc')
    });

    test('two trees keep independent prefixes', async () => {
        await createTree();

        const other = Neo.create(TreeList, {
            appName,
            showCollapseExpandAllIcons: false,
            store                     : {
                model: {fields},
                data : [
                    {id: 'otherRoot', name: 'OtherRoot', parentId: null, isLeaf: false, collapsed: false},
                    {id: 'alpha',     name: 'Alpha',     parentId: 'otherRoot', isLeaf: true},
                    {id: 'alpine',    name: 'Alpine',    parentId: 'otherRoot', isLeaf: true},
                    {id: 'beta',      name: 'Beta',      parentId: 'otherRoot', isLeaf: true}
                ]
            },
            typeAhead       : true,
            typeAheadTimeout: 10000
        });

        await other.initVnode();

        const selectedOther = () => {
            const itemId = other.selectionModel.getSelection()[0];
            return itemId ? other.getItemRecordId(itemId) : null
        };
        const pressOther = (id, key) => other.selectionModel.onTypeAheadKeyDown({
            key,
            target: {id: other.getItemId(id)}
        });

        try {
            select('root');
            other.selectionModel.select(other.getItemId('otherRoot'));

            press('root', 'm');
            pressOther('otherRoot', 'a');
            expect(selectedId()).toBe('martha');
            expect(selectedOther()).toBe('alpha');

            press('martha', 'a');
            pressOther('alpha', 'l');
            expect(selectedId()).toBe('marc');
            expect(selectedOther()).toBe('alpine')
        } finally {
            other.destroy()
        }
    });

    test('repeated initials cycle and skip hidden, disabled, header and collapsed records', async () => {
        await createTree();

        select('root');

        const matches = [];

        for (let i = 0; i < 5; i++) {
            press(i === 0 ? 'root' : matches[i - 1], 'm');
            matches.push(selectedId())
        }

        expect(matches).toEqual(['martha', 'marc', 'maria', 'folder', 'martha']);
        expect(tree.store.get('folder').collapsed).toBe(true)
    });

    test('a longer literal prefix accumulates and wraps once', async () => {
        await createTree();

        select('root');
        press('root', 'm');
        press('martha', 'a');
        press('marc', 'r');
        press('maria', 't');

        expect(selectedId()).toBe('martha')
    });

    test('starts after the focused record rather than an earlier selection', async () => {
        await createTree();

        select('martha');
        press('marc', 'm');

        expect(selectedId()).toBe('maria')
    });

    test('punctuation is literal and a no-hit preserves position', async () => {
        await createTree();

        select('root');
        press('root', '[');
        expect(selectedId()).toBe('bracket');

        press('bracket', '[');
        expect(selectedId()).toBe('bracket');

        press('bracket', 'z');
        expect(selectedId()).toBe('bracket')
    });

    test('ignores modifiers, composition and editable targets without consuming the prefix', async () => {
        await createTree();

        select('root');

        for (const extra of [{altKey: true}, {ctrlKey: true}, {metaKey: true}, {isComposing: true}, {keyCode: 229}]) {
            press('root', 'm', extra)
        }

        model().onTypeAheadKeyDown({key: 'm', target: {id: tree.getItemId('root'), tagName: 'input'}});
        model().onTypeAheadKeyDown({key: 'm', target: {id: tree.getItemId('root'), isContentEditable: true}});

        expect(selectedId()).toBe('root');

        press('root', 'm');
        expect(selectedId()).toBe('martha')
    });

    test('internal focus movement keeps the prefix and an outside blur clears it', async () => {
        await createTree();

        select('root');
        press('root', 'm');

        model().onTypeAheadFocusOut({relatedTarget: {id: tree.getItemId('marc')}});
        press('martha', 'a');
        expect(selectedId()).toBe('marc');

        model().onTypeAheadFocusOut({relatedTarget: {id: 'outside'}});
        press('marc', 'm');
        expect(selectedId()).toBe('maria')
    });

    test('store replacement clears the pending prefix', async () => {
        await createTree();

        select('root');
        press('root', 'm');
        expect(selectedId()).toBe('martha');

        tree.store = {
            model: {fields},
            data : [
                {id: 'newRoot', name: 'NewRoot', parentId: null, isLeaf: false, collapsed: false},
                {id: 'beta',    name: 'Beta',    parentId: 'newRoot', isLeaf: true},
                {id: 'alpha',   name: 'Alpha',   parentId: 'newRoot', isLeaf: true}
            ]
        };

        select('newRoot');
        press('newRoot', 'b');

        expect(selectedId()).toBe('beta')
    });

    test('the documented timeout resets the prefix and supersedes older timers', async () => {
        await createTree({typeAheadTimeout: 500});

        select('root');

        const originalSet   = globalThis.setTimeout,
              originalClear = globalThis.clearTimeout,
              scheduled     = [],
              cleared       = [];

        globalThis.setTimeout = (callback, delay) => {
            const timer = {callback, delay};
            scheduled.push(timer);
            return timer
        };
        globalThis.clearTimeout = timer => cleared.push(timer);

        try {
            press('root', 'm');
            expect(scheduled).toHaveLength(1);
            expect(scheduled[0].delay).toBe(500);

            press('martha', 'a');
            expect(scheduled).toHaveLength(2);
            expect(cleared).toContain(scheduled[0]);

            scheduled[1].callback();
            await Promise.resolve();
            await Promise.resolve();

            press('marc', 'm');
            expect(selectedId()).toBe('maria')
        } finally {
            model().clearTypeAhead?.();
            globalThis.setTimeout   = originalSet;
            globalThis.clearTimeout = originalClear
        }
    });

    test('destroy cancels a pending reset and a late callback cannot revive it', async () => {
        await createTree();

        select('root');

        const originalSet   = globalThis.setTimeout,
              originalClear = globalThis.clearTimeout,
              scheduled     = [],
              cleared       = [];

        globalThis.setTimeout = (callback, delay) => {
            const timer = {callback, delay};
            scheduled.push(timer);
            return timer
        };
        globalThis.clearTimeout = timer => cleared.push(timer);

        try {
            press('root', 'm');
            expect(scheduled).toHaveLength(1);

            tree.destroy();
            tree = null;

            expect(cleared).toContain(scheduled[0]);
            expect(() => scheduled[0].callback()).not.toThrow()
        } finally {
            globalThis.setTimeout   = originalSet;
            globalThis.clearTimeout = originalClear
        }
    });

    test('focus navigation never auto-clicks a folder in either selection mode', async () => {
        for (const selectOnFocus of [false, true]) {
            await createTree({selectOnFocus});

            select('maria');
            tree.mounted = true;

            const original = Neo.main.addon.Navigator.navigateTo,
                  calls    = [];

            Neo.main.addon.Navigator.navigateTo = request => {
                calls.push(request);
                return Promise.resolve()
            };

            try {
                press('maria', 'm');

                expect(selectedId()).toBe('folder');
                expect(tree.store.get('folder').collapsed).toBe(true);
                expect(calls).toHaveLength(1);
                expect(calls[0].data.autoClick).toBe(false);
                expect(calls[0].target).toBe(tree.getItemId('folder'))
            } finally {
                Neo.main.addon.Navigator.navigateTo = original;
                tree.mounted = false;
                tree.destroy();
                tree = null
            }
        }
    })
});
