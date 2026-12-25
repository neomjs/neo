import {setup} from '../../setup.mjs';

const appName = 'TreeListAccessibilityTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Accordion      from '../../../../src/tree/Accordion.mjs';
import TreeList       from '../../../../src/tree/List.mjs';
import VDomUtil       from '../../../../src/util/VDom.mjs';

/**
 * @summary WAI-ARIA Tree View semantics of `Neo.tree.List` and the arrow keys of `Neo.selection.TreeModel`.
 *
 * Fixture (`*` marks an open folder, `+` a collapsed one):
 *
 *     a*              root folder
 *       a1              leaf
 *       a2+             collapsed folder
 *         a2x             leaf
 *     b               root leaf
 *     c+              root folder, collapsed
 *       c1              leaf
 *
 * Visible items in tree order: a, a1, a2, b, c
 */
const fields = [
    {name: 'collapsed', type: 'Boolean'},
    {name: 'id',        type: 'String'},
    {name: 'isLeaf',    type: 'Boolean'},
    {name: 'name',      type: 'String'},
    {name: 'parentId',  type: 'String'}
];

const data = [
    {id: 'a',   name: 'A',   parentId: null, isLeaf: false, collapsed: false},
    {id: 'a1',  name: 'A1',  parentId: 'a',  isLeaf: true},
    {id: 'a2',  name: 'A2',  parentId: 'a',  isLeaf: false, collapsed: true},
    {id: 'a2x', name: 'A2X', parentId: 'a2', isLeaf: true},
    {id: 'b',   name: 'B',   parentId: null, isLeaf: true},
    {id: 'c',   name: 'C',   parentId: null, isLeaf: false, collapsed: true},
    {id: 'c1',  name: 'C1',  parentId: 'c',  isLeaf: true}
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
        ...config
    });

    await tree.initVnode();

    return tree
}

const node      = id => tree.getVdomChild(tree.getItemId(id));
const childList = id => {
    const {parentNode, index} = VDomUtil.find(tree.vdom, tree.getItemId(id));
    return parentNode.cn[index + 1]
};
const model      = () => tree.selectionModel;
const select     = id => model().select(tree.getItemId(id));
const selectedId = () => {
    const itemId = model().getSelection()[0];
    return itemId ? tree.getItemRecordId(itemId) : null
};

test.describe('Neo.tree.List WAI-ARIA tree semantics', () => {
    test.afterEach(() => {
        tree?.destroy();
        tree = null
    });

    test('the root list is a tree, nested lists are groups, items are treeitems with a 1-based aria-level', async () => {
        await createTree();

        expect(tree.getListItemsRoot().role).toBe('tree');

        expect(childList('a').role).toBe('group');
        expect(childList('a2').role).toBe('group');
        expect(childList('c').role).toBe('group');

        expect(node('a')  .role).toBe('treeitem');
        expect(node('a1') .role).toBe('treeitem');
        expect(node('a2x').role).toBe('treeitem');
        expect(node('b')  .role).toBe('treeitem');

        expect(node('a')  ['aria-level']).toBe(1);
        expect(node('b')  ['aria-level']).toBe(1);
        expect(node('a1') ['aria-level']).toBe(2);
        expect(node('a2') ['aria-level']).toBe(2);
        expect(node('a2x')['aria-level']).toBe(3)
    });

    test('folders carry aria-expanded, leaves do not', async () => {
        await createTree();

        expect(node('a') ['aria-expanded']).toBe(true);
        expect(node('a2')['aria-expanded']).toBe(false);
        expect(node('c') ['aria-expanded']).toBe(false);

        ['a1', 'a2x', 'b', 'c1'].forEach(id => {
            expect(node(id)).not.toHaveProperty('aria-expanded')
        })
    });

    test('a showCollapseExpandAllIcons tree keeps its tree role on the item list', async () => {
        await createTree({showCollapseExpandAllIcons: true});

        expect(tree.getListItemsRoot().role).toBe('tree');
        expect(tree.vdom.cn[0].role).toBeUndefined()
    });

    test('aria-expanded follows a folder click', async () => {
        await createTree();

        const itemId = tree.getItemId('c');

        await tree.onItemClick(tree.getVdomChild(itemId), {path: [{id: itemId}]});

        expect(node('c')['aria-expanded']).toBe(true);
        expect(node('c').cls).toContain('neo-folder-open');
        expect(tree.store.get('c').collapsed).toBe(false);

        await tree.onItemClick(tree.getVdomChild(itemId), {path: [{id: itemId}]});

        expect(node('c')['aria-expanded']).toBe(false);
        expect(node('c').cls).not.toContain('neo-folder-open');
        expect(tree.store.get('c').collapsed).toBe(true)
    });

    test('aria-expanded follows expandAll() and collapseAll()', async () => {
        await createTree();

        tree.expandAll();

        ['a', 'a2', 'c'].forEach(id => {
            expect(node(id)['aria-expanded']).toBe(true);
            expect(childList(id).removeDom).toBe(false)
        });

        tree.collapseAll();

        ['a', 'a2', 'c'].forEach(id => {
            expect(node(id)['aria-expanded']).toBe(false);
            expect(childList(id).removeDom).toBe(true)
        });

        expect(node('b')).not.toHaveProperty('aria-expanded')
    });

    test('aria-expanded follows expandParents()', async () => {
        await createTree();

        tree.collapseAll();
        tree.expandParents('a2x');

        expect(node('a') ['aria-expanded']).toBe(true);
        expect(node('a2')['aria-expanded']).toBe(true);
        expect(node('c') ['aria-expanded']).toBe(false)
    });

    test('aria-expanded follows filter()', async () => {
        await createTree();

        tree.filter('name', 'C1', null);

        expect(node('c') ['aria-expanded']).toBe(true);
        expect(node('a') ['aria-expanded']).toBe(false);
        expect(node('a2')['aria-expanded']).toBe(false);

        tree.filter('name', '', null);

        ['a', 'a2', 'c'].forEach(id => {
            expect(node(id)['aria-expanded']).toBe(true)
        })
    });

    test('aria-expanded survives a render from the store', async () => {
        await createTree();

        tree.toggleFolder(tree.store.get('c'), true);
        tree.createItems();

        expect(node('c')['aria-expanded']).toBe(true);

        // A record change renders its own item again
        tree.store.get('c').name = 'Renamed';

        expect(node('c')['aria-expanded']).toBe(true);
        expect(node('c').role).toBe('treeitem');
        expect(node('c')['aria-level']).toBe(1)
    });

    test('toggleFolder() opens and closes one folder, and ignores leaves', async () => {
        await createTree();

        expect(tree.toggleFolder(tree.store.get('a2'), true)).toBe(true);
        expect(node('a2')['aria-expanded']).toBe(true);
        expect(childList('a2').removeDom).toBe(false);
        expect(tree.store.get('a2').collapsed).toBe(false);

        expect(tree.toggleFolder(tree.store.get('a2'), true)).toBe(false);

        expect(tree.toggleFolder(tree.store.get('a2'), false)).toBe(true);
        expect(node('a2')['aria-expanded']).toBe(false);
        expect(childList('a2').removeDom).toBe(true);

        expect(tree.toggleFolder(tree.store.get('b'), true)).toBe(false);
        expect(node('b')).not.toHaveProperty('aria-expanded')
    });

    test('toggleFolder() awaits async lazy-loading onFolderItemClick() and opens the refreshed node', async () => {
        await createTree({
            store: {
                model: {fields},
                data : [
                    {id: 'lazy', name: 'Lazy Folder', parentId: null, isLeaf: false, collapsed: true}
                ]
            }
        });

        let hookCalls = 0;

        tree.onFolderItemClick = async record => {
            hookCalls++;
            await Promise.resolve();
            tree.store.add({id: 'lazy1', name: 'Loaded Child', parentId: record.id, isLeaf: true})
        };

        const pending = tree.toggleFolder(tree.store.get('lazy'), true);

        expect(typeof pending?.then).toBe('function');
        expect(await pending).toBe(true);
        expect(hookCalls).toBe(1);
        expect(node('lazy')['aria-expanded']).toBe(true);
        expect(node('lazy').cls).toContain('neo-folder-open');
        expect(childList('lazy').removeDom).toBe(false);
        expect(node('lazy1').role).toBe('treeitem');
        expect(tree.store.get('lazy').collapsed).toBe(false);

        // Already open: no-op synchronously without re-invoking onFolderItemClick
        expect(tree.toggleFolder(tree.store.get('lazy'), true)).toBe(false);
        expect(hookCalls).toBe(1)
    });

    test('toggleFolder() cancels expansion when onFolderItemClick() returns false synchronously or async', async () => {
        await createTree();

        tree.onFolderItemClick = () => false;

        expect(tree.toggleFolder(tree.store.get('c'), true)).toBe(false);
        expect(node('c')['aria-expanded']).toBe(false);
        expect(node('c').cls).not.toContain('neo-folder-open');
        expect(tree.store.get('c').collapsed).toBe(true);

        tree.onFolderItemClick = async () => false;

        expect(await tree.toggleFolder(tree.store.get('c'), true)).toBe(false);
        expect(node('c')['aria-expanded']).toBe(false);
        expect(node('c').cls).not.toContain('neo-folder-open');
        expect(tree.store.get('c').collapsed).toBe(true)
    });

    test('toggleFolder() resolves false cleanly if the tree is destroyed while async onFolderItemClick() is pending', async () => {
        await createTree();

        let release;

        tree.onFolderItemClick = () => new Promise(resolve => {
            release = resolve
        });

        const pending = tree.toggleFolder(tree.store.get('c'), true);

        tree.destroy();
        tree = null;
        release();

        expect(await pending).toBe(false)
    })
});

test.describe('Neo.selection.TreeModel arrow keys', () => {
    test.afterEach(() => {
        tree?.destroy();
        tree = null
    });

    test('native arrows navigate the event target when focus and selection differ', async () => {
        await createTree();

        model().onKeyDownDown({target: {id: tree.getItemId('a')}});
        expect(selectedId()).toBe('a1');

        model().onKeyDownRight({target: {id: tree.getItemId('c')}});
        expect(tree.store.get('c').collapsed).toBe(false);
        expect(tree.store.get('a').collapsed).toBe(false);

        model().onKeyDownRight({target: {id: tree.getItemId('c')}});
        expect(selectedId()).toBe('c1')
    });

    test('an old focus acknowledgement cannot clear a newer request for the same item', async () => {
        await createTree();

        const navigateTo = Neo.main.addon.Navigator.navigateTo,
              pending    = [],
              event      = {target: {id: tree.getItemId('a')}};

        tree.mounted = true;
        Neo.main.addon.Navigator.navigateTo = () => new Promise(resolve => pending.push(resolve));

        try {
            model().onKeyDownDown(event);
            model().onKeyDownUp(event);
            model().onKeyDownDown(event);
            expect(selectedId()).toBe('a1');
            expect(pending).toHaveLength(3);

            pending[0]();
            await Promise.resolve();
            model().onKeyDownDown(event);
            expect(selectedId()).toBe('a2');
            expect(pending).toHaveLength(4);

            pending.forEach(resolve => resolve());
            await Promise.resolve();
            model().onKeyDownDown(event);
            expect(selectedId()).toBe('a1')
        } finally {
            pending.forEach(resolve => resolve());
            await Promise.resolve();
            Neo.main.addon.Navigator.navigateTo = navigateTo;
            tree.mounted = false
        }
    });

    test('ArrowDown and ArrowUp walk the visible items and skip collapsed branches', async () => {
        await createTree();

        select('a');

        const down = [];

        for (let i = 0; i < 4; i++) {
            model().onKeyDownDown({});
            down.push(selectedId())
        }

        // a2 and c are collapsed: a2x and c1 are skipped
        expect(down).toEqual(['a1', 'a2', 'b', 'c']);

        const up = [];

        for (let i = 0; i < 4; i++) {
            model().onKeyDownUp({});
            up.push(selectedId())
        }

        expect(up).toEqual(['b', 'a2', 'a1', 'a'])
    });

    test('ArrowDown on the last item and ArrowUp on the first item keep the selection', async () => {
        await createTree();

        select('c');
        model().onKeyDownDown({});
        expect(selectedId()).toBe('c');

        select('a');
        model().onKeyDownUp({});
        expect(selectedId()).toBe('a')
    });

    test('ArrowDown walks into a branch once it is expanded', async () => {
        await createTree();

        tree.toggleFolder(tree.store.get('a2'), true);
        select('a2');

        model().onKeyDownDown({});
        expect(selectedId()).toBe('a2x');

        model().onKeyDownDown({});
        expect(selectedId()).toBe('b')
    });

    test('an arrow key without a selection selects the first visible item', async () => {
        for (const key of ['onKeyDownDown', 'onKeyDownUp', 'onKeyDownLeft', 'onKeyDownRight']) {
            await createTree();

            model()[key]({});
            expect(selectedId()).toBe('a');

            tree.destroy()
        }

        tree = null
    });

    test('ArrowRight expands a collapsed folder, then moves to its first child, and does nothing on a leaf', async () => {
        await createTree();

        select('a2');

        model().onKeyDownRight({});

        expect(selectedId()).toBe('a2');
        expect(tree.store.get('a2').collapsed).toBe(false);
        expect(node('a2')['aria-expanded']).toBe(true);
        expect(node('a2').cls).toContain('neo-folder-open');
        expect(childList('a2').removeDom).toBe(false);

        model().onKeyDownRight({});
        expect(selectedId()).toBe('a2x');

        model().onKeyDownRight({});
        expect(selectedId()).toBe('a2x');
        expect(node('a2x')).not.toHaveProperty('aria-expanded')
    });

    test('ArrowLeft collapses an open folder, then moves to its parent', async () => {
        await createTree();

        tree.toggleFolder(tree.store.get('a2'), true);
        select('a2');

        model().onKeyDownLeft({});

        expect(selectedId()).toBe('a2');
        expect(tree.store.get('a2').collapsed).toBe(true);
        expect(node('a2')['aria-expanded']).toBe(false);
        expect(childList('a2').removeDom).toBe(true);

        // A collapsed folder moves to its parent
        model().onKeyDownLeft({});
        expect(selectedId()).toBe('a');

        // The open root folder collapses
        model().onKeyDownLeft({});
        expect(selectedId()).toBe('a');
        expect(node('a')['aria-expanded']).toBe(false);

        // A collapsed root folder has no parent to move to
        model().onKeyDownLeft({});
        expect(selectedId()).toBe('a')
    });

    test('ArrowLeft on a leaf moves to its parent folder, a root leaf stays', async () => {
        await createTree();

        select('a1');
        model().onKeyDownLeft({});
        expect(selectedId()).toBe('a');
        expect(node('a')['aria-expanded']).toBe(true);

        select('b');
        model().onKeyDownLeft({});
        expect(selectedId()).toBe('b')
    });

    test('ArrowRight on an open folder skips a first child that a filter hid', async () => {
        await createTree();

        tree.toggleFolder(tree.store.get('a2'), true);

        // A1 is hidden, A2 stays visible for its matching child
        tree.filter('name', 'A2', null);

        expect(node('a1').style.display).toBe('none');

        select('a');
        model().onKeyDownRight({});
        expect(selectedId()).toBe('a2');

        // ArrowUp from A2 skips the hidden A1
        model().onKeyDownUp({});
        expect(selectedId()).toBe('a')
    });

    test('ArrowDown and ArrowUp skip hidden records', async () => {
        await createTree();

        tree.store.get('b').hidden = true;
        tree.createItems();

        select('a2');
        model().onKeyDownDown({});
        expect(selectedId()).toBe('c');

        model().onKeyDownUp({});
        expect(selectedId()).toBe('a2')
    });

    test('a selected item inside a branch that got collapsed moves to its nearest visible ancestor', async () => {
        await createTree();

        tree.toggleFolder(tree.store.get('a2'), true);
        select('a2x');

        tree.toggleFolder(tree.store.get('a'), false);

        model().onKeyDownDown({});
        expect(selectedId()).toBe('a')
    });

    test('Enter stays with the Navigator and leaves the selection and the folders alone', async () => {
        await createTree();

        select('a2');
        model().onKeyDownEnter({});

        expect(selectedId()).toBe('a2');
        expect(tree.store.get('a2').collapsed).toBe(true)
    });

    test('with selectOnFocus, ArrowDown and ArrowUp stay with the Navigator', async () => {
        await createTree({selectOnFocus: true});

        select('a1');

        model().onKeyDownDown({});
        expect(selectedId()).toBe('a1');

        model().onKeyDownUp({});
        expect(selectedId()).toBe('a1')
    });

    test('the arrow keys are registered on the tree keys', async () => {
        await createTree();

        const fns = tree.keys._keys.filter(item => item.scope === model().id).map(item => item.fn);

        ['onKeyDownDown', 'onKeyDownLeft', 'onKeyDownRight', 'onKeyDownUp'].forEach(fn => {
            expect(fns).toContain(fn)
        })
    });

    test('register() declares workerKeys on tree.navigator and unregister() cleans up without clobbering caller keys', async () => {
        await createTree();

        expect(tree.navigator.workerKeys).toEqual(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']);

        model().unregister();
        expect(tree.navigator.workerKeys).toBeUndefined();

        tree.destroy();

        await createTree({
            navigator: {
                workerKeys: ['Home', 'ArrowLeft'],
                wrap      : true
            }
        });

        expect(tree.navigator.wrap).toBe(true);
        expect(tree.navigator.workerKeys).toEqual(['Home', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight']);

        model().unregister();
        expect(tree.navigator.wrap).toBe(true);
        expect(tree.navigator.workerKeys).toEqual(['Home', 'ArrowLeft'])
    });

    test('with selectOnFocus, workerKeys claims only ArrowLeft and ArrowRight', async () => {
        await createTree({selectOnFocus: true});

        expect(tree.navigator.workerKeys).toEqual(['ArrowLeft', 'ArrowRight'])
    })
});

test.describe('Neo.selection.TreeAccordionModel keeps its own keys', () => {
    let accordion;

    test.afterEach(() => {
        accordion?.destroy();
        accordion = null
    });

    test('ArrowDown and ArrowUp leave the accordion selection to the Navigator, toggleCollapsed() syncs aria-expanded', async () => {
        accordion = Neo.create(Accordion, {
            appName,
            rootParentsAreCollapsible : true,
            showCollapseExpandAllIcons: false,
            store                     : {model: {fields}, data: data.map(item => ({...item}))}
        });

        await accordion.initVnode();

        const {selectionModel} = accordion,
              itemId           = accordion.getItemId('a1');

        selectionModel.select(itemId);

        selectionModel.onKeyDownDown({});
        expect(selectionModel.getSelection()).toEqual([itemId]);

        selectionModel.onKeyDownUp({});
        expect(selectionModel.getSelection()).toEqual([itemId]);

        const folderId = accordion.getItemId('c'),
              record   = accordion.store.get('c');

        selectionModel.toggleCollapsed(record, folderId, false);

        expect(accordion.getVdomChild(folderId)['aria-expanded']).toBe(true);
        expect(accordion.getVdomChild(folderId).cls).toContain('neo-folder-open');
        expect(record.collapsed).toBe(false);

        selectionModel.toggleCollapsed(record, folderId, true);

        expect(accordion.getVdomChild(folderId)['aria-expanded']).toBe(false);
        expect(accordion.getVdomChild(folderId).cls).not.toContain('neo-folder-open');
        expect(record.collapsed).toBe(true)
    });

    test('TreeAccordionModel keeps ArrowDown and ArrowUp with the Navigator in workerKeys', async () => {
        accordion = Neo.create(Accordion, {
            appName,
            rootParentsAreCollapsible : true,
            showCollapseExpandAllIcons: false,
            store                     : {model: {fields}, data: data.map(item => ({...item}))}
        });

        await accordion.initVnode();

        expect(accordion.navigator.workerKeys).toEqual(['ArrowLeft', 'ArrowRight'])
    })
});
