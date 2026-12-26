import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {name: 'DocsNavigationListTest'}
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import NavigationList from '../../../../../../docs/app/view/NavigationList.mjs';

const classes = [
    {id: 'Neo',            name: 'Neo',  namespace: '',           root: 'src'},
    {id: 'Neo.core.Base',  name: 'Base', namespace: 'Neo.core',   root: 'src'},
    {id: 'Neo.button.Base', name: 'Base', namespace: 'Neo.button', root: 'src'},
    {id: 'Apps.Demo',      name: 'Demo', namespace: 'Apps.Demo',  root: 'apps'}
];

const reader = {
    catalog  : {classes},
    classHref: id => '#/reference/' + encodeURIComponent(id)
};

function createTree() {
    const tree = Neo.create(NavigationList, {
        appName: 'DocsNavigationListTest',
        id     : 'test-docs-navigation-list'
    });

    tree.loadCatalog(reader);

    return tree
}

test('places a namespace-less class as the first leaf of its own-named folder and keeps source roots out of the tree', async () => {
    const tree = createTree();

    try {
        const rootNames = tree.store.find('parentId', null).map(record => record.name),
              neoFolder = tree.store.get('ns-Neo'),
              neoLeaf   = tree.store.get('Neo'),
              children  = tree.store.find('parentId', 'ns-Neo');

        expect(rootNames).not.toContain('src');
        expect(rootNames).not.toContain('apps');
        expect(rootNames).not.toContain('docs');
        expect(rootNames).toContain('Neo');
        expect(neoFolder.name).toBe('Neo');
        expect(neoFolder.isLeaf).toBe(false);
        expect(neoLeaf.parentId).toBe('ns-Neo');
        expect(neoLeaf.isLeaf).toBe(true);
        expect(neoLeaf.route).toBe('#/reference/Neo');
        expect(children[0].id).toBe('Neo');
        expect(neoFolder.count).toBe(classes.filter(entry => entry.root === 'src').length);

        await tree.initVnode();
        tree.expandParents('Neo');

        expect(tree.getVdomChild(tree.getItemId('Neo'))).toMatchObject({
            'aria-label': 'Neo',
            tag         : 'li'
        })
    } finally {
        tree.destroy()
    }
});

test('lists the Engine and the classes of a workspace, not the apps that come with the Engine', () => {
    const tree = Neo.create(NavigationList, {
        appName: 'DocsNavigationListTest',
        id     : 'test-docs-navigation-list-scope'
    });

    try {
        tree.loadCatalog({
            ...reader,
            catalog: {classes: [
                {id: 'Docs.view.Viewport',   isEngineSource: true,  name: 'Viewport',  namespace: 'Docs.view',   root: 'docs'},
                {id: 'Neo.grid.Container',   isEngineSource: true,  name: 'Container', namespace: 'Neo.grid',    root: 'src'},
                {id: 'Portal.view.Viewport', isEngineSource: true,  name: 'Viewport',  namespace: 'Portal.view', root: 'apps'},
                {id: 'Shop.view.Cart',       isEngineSource: false, name: 'Cart',      namespace: 'Shop.view',   root: 'apps'}
            ]}
        });

        expect(tree.store.find('parentId', null).map(record => [record.name, record.count])).toEqual([['Neo', 1], ['Shop', 1]]);
        expect(tree.store.get('Portal.view.Viewport')).toBeFalsy()
    } finally {
        tree.destroy()
    }
});

test('uses the class name instead of entry.root for any namespace-less class', () => {
    const tree = Neo.create(NavigationList, {
        appName: 'DocsNavigationListTest',
        id     : 'test-docs-navigation-list-orphan'
    });

    try {
        tree.loadCatalog({
            catalog  : {classes: [{id: 'Standalone', name: 'Standalone', namespace: '', root: 'docs'}]},
            classHref: id => '#/reference/' + encodeURIComponent(id)
        });

        const rootNames = tree.store.find('parentId', null).map(record => record.name);

        expect(rootNames).toEqual(['Standalone']);
        expect(tree.store.get('Standalone').parentId).toBe('ns-Standalone')
    } finally {
        tree.destroy()
    }
});
