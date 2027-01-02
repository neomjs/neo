import {setup} from '../../setup.mjs';

const appName = 'TreeAccordionAsyncClickTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Accordion       from '../../../../src/tree/Accordion.mjs';
import VDomUtil        from '../../../../src/util/VDom.mjs';

class AsyncAccordion extends Accordion {
    static config = {
        className: 'Test.tree.AsyncAccordion'
    }

    /**
     * @summary Captures async folder-hook ordering before the base folder toggle completes.
     * @param {Object} record
     * @returns {Promise<void>}
     */
    async onFolderItemClick(record) {
        this.clickOrder.push('hook:start');

        if (this.cancelNextClick) {
            this.clickOrder.push('hook:cancel');
            return false
        }

        await new Promise(resolve => setTimeout(resolve, 0));

        this.clickOrder.push('hook:end')
    }
}

AsyncAccordion = Neo.setupClass(AsyncAccordion);

test.describe('Neo.tree.Accordion async folder clicks', () => {
    test('awaits the tree.List folder hook before firing the accordion folder event', async () => {
        const tree = Neo.create(AsyncAccordion, {
            appName,
            clickOrder                 : [],
            id                         : 'accordion-async-click-test',
            rootParentsAreCollapsible  : true,
            showCollapseExpandAllIcons : false,
            store: {
                model: {
                    fields: [
                        {name: 'collapsed', type: 'Boolean'},
                        {name: 'content',   type: 'String'},
                        {name: 'iconCls',   type: 'String'},
                        {name: 'id',        type: 'String'},
                        {name: 'isLeaf',    type: 'Boolean'},
                        {name: 'name',      type: 'String'},
                        {name: 'parentId',  type: 'String'}
                    ]
                },
                data: [{
                    id       : 'folder1',
                    collapsed: true,
                    content  : 'Folder Content',
                    iconCls  : '',
                    isLeaf   : false,
                    name     : 'Folder 1',
                    parentId : null
                }]
            }
        });

        try {
            await tree.initVnode();

            const itemId = tree.getItemId('folder1');

            tree.on('folderItemClick', ({record}) => {
                tree.clickOrder.push(`event:${record.collapsed}`)
            });

            await tree.onItemClick(tree.getVdomChild(itemId), {
                path: [{id: itemId}]
            });

            const record = tree.store.get('folder1');

            expect(tree.clickOrder).toEqual(['hook:start', 'hook:end', 'event:false']);
            expect(record.collapsed).toBe(false);
            expect(tree.getVdomChild(itemId).cls).toContain('neo-folder-open')
        } finally {
            tree.destroy()
        }
    })

    test('does not fire the accordion folder event when the base hook cancels', async () => {
        const tree = Neo.create(AsyncAccordion, {
            appName,
            cancelNextClick            : true,
            clickOrder                 : [],
            id                         : 'accordion-cancelled-click-test',
            rootParentsAreCollapsible  : true,
            showCollapseExpandAllIcons : false,
            store: {
                model: {
                    fields: [
                        {name: 'collapsed', type: 'Boolean'},
                        {name: 'content',   type: 'String'},
                        {name: 'iconCls',   type: 'String'},
                        {name: 'id',        type: 'String'},
                        {name: 'isLeaf',    type: 'Boolean'},
                        {name: 'name',      type: 'String'},
                        {name: 'parentId',  type: 'String'}
                    ]
                },
                data: [{
                    id       : 'folder1',
                    collapsed: true,
                    content  : 'Folder Content',
                    iconCls  : '',
                    isLeaf   : false,
                    name     : 'Folder 1',
                    parentId : null
                }]
            }
        });

        try {
            await tree.initVnode();

            const itemId = tree.getItemId('folder1');

            tree.on('folderItemClick', ({record}) => {
                tree.clickOrder.push(`event:${record.collapsed}`)
            });

            await expect(tree.onItemClick(tree.getVdomChild(itemId), {
                path: [{id: itemId}]
            })).resolves.toBe(false);

            expect(tree.clickOrder).toEqual(['hook:start', 'hook:cancel']);
            expect(tree.store.get('folder1').collapsed).toBe(true);
            expect(tree.getVdomChild(itemId).cls).not.toContain('neo-folder-open')
        } finally {
            tree.destroy()
        }
    })
});

test.describe('Neo.tree.Accordion showIcon', () => {
    test('a store that holds its records at construction renders, and showIcon hides and shows the leaf icons', async () => {
        const tree = Neo.create(Accordion, {
            appName,
            showCollapseExpandAllIcons: false,
            store                     : {
                model: {
                    fields: [
                        {name: 'collapsed', type: 'Boolean'},
                        {name: 'content',   type: 'String'},
                        {name: 'iconCls',   type: 'String'},
                        {name: 'id',        type: 'String'},
                        {name: 'isLeaf',    type: 'Boolean'},
                        {name: 'name',      type: 'String'},
                        {name: 'parentId',  type: 'String'}
                    ]
                },
                data: [
                    {id: 'section', name: 'Section', isLeaf: false, collapsed: false, parentId: null},
                    {id: 'leaf',    name: 'Leaf',    isLeaf: true,  content: 'A leaf', iconCls: 'fa fa-user', parentId: 'section'},
                    {id: 'nested',  name: 'Nested',  isLeaf: false, collapsed: false, content: 'A folder', iconCls: 'fa fa-database', parentId: 'section'},
                    {id: 'child',   name: 'Child',   isLeaf: true,  content: 'Its child', iconCls: 'fa fa-square', parentId: 'nested'}
                ]
            }
        });

        try {
            await tree.initVnode();

            const icon = id => VDomUtil.getByFlag(tree.getVdomChild(tree.getItemId(id)), 'iconCls');

            expect(icon('leaf').removeDom).toBe(false);
            expect(icon('child').removeDom).toBe(false);

            tree.showIcon = false;
            expect(icon('leaf').removeDom).toBe(true);
            expect(icon('child').removeDom).toBe(true);

            tree.showIcon = true;
            expect(icon('leaf').removeDom).toBe(false)
        } finally {
            tree.destroy()
        }
    })
});

test.describe('Neo.tree.Accordion field mappings', () => {
    for (const custom of [false, true]) {
        test(`renders and updates ${custom ? 'custom' : 'default'} fields`, async () => {
            const fields = custom
                ? {header: 'title', icon: 'glyphCls', text: 'summary'}
                : {header: 'name', icon: 'iconCls', text: 'content'};

            const tree = Neo.create(Accordion, {
                appName,
                ...(custom ? {fields} : {}),
                showCollapseExpandAllIcons: false,
                store                     : {
                    model: {
                        fields: [
                            {name: 'collapsed', type: 'Boolean'},
                            {name: 'content',   type: 'String'},
                            {name: 'glyphCls',  type: 'String'},
                            {name: 'iconCls',   type: 'String'},
                            {name: 'id',        type: 'String'},
                            {name: 'isLeaf',    type: 'Boolean'},
                            {name: 'name',      type: 'String'},
                            {name: 'parentId',  type: 'String'},
                            {name: 'summary',   type: 'String'},
                            {name: 'title',     type: 'String'}
                        ]
                    },
                    data: [
                        {id: 'section', name: 'Section', title: 'Section title', isLeaf: false, collapsed: false, parentId: null},
                        {
                            id      : 'leaf',
                            isLeaf  : true,
                            parentId: 'section',
                            name    : 'Default header',
                            content : 'Default text',
                            iconCls : 'default-icon',
                            title   : 'Custom header',
                            summary : 'Custom text',
                            glyphCls: 'custom-icon extra-icon'
                        }
                    ]
                }
            });

            try {
                await tree.initVnode();

                const record = tree.store.get('leaf'),
                      node   = flag => VDomUtil.getByFlag(tree.getVdomChild(tree.getItemId('leaf')), flag);

                expect(node('name').text).toBe(custom ? 'Custom header' : 'Default header');
                expect(node('content').text).toBe(custom ? 'Custom text' : 'Default text');
                expect(node('iconCls').cls).toEqual(custom
                    ? ['neo-accordion-item-icon', 'custom-icon', 'extra-icon']
                    : ['neo-accordion-item-icon', 'default-icon']);
                expect(node('iconCls').removeDom).toBe(false);

                record.set({
                    [fields.header]: 'Changed header',
                    [fields.text]  : 'Changed text',
                    [fields.icon]  : 'changed-icon second-icon'
                });

                expect(node('name').text).toBe('Changed header');
                expect(node('content').text).toBe('Changed text');
                expect(node('iconCls').cls).toEqual(['neo-accordion-item-icon', 'changed-icon', 'second-icon']);

                // Unmapped record fields must not overwrite the corresponding rendered roles.
                record.set(custom
                    ? {name: 'Ignored header', content: 'Ignored text', iconCls: 'ignored-icon'}
                    : {title: 'Ignored header', summary: 'Ignored text', glyphCls: 'ignored-icon'});

                expect(node('name').text).toBe('Changed header');
                expect(node('content').text).toBe('Changed text');
                expect(node('iconCls').cls).toEqual(['neo-accordion-item-icon', 'changed-icon', 'second-icon']);

                tree.showIcon = false;
                expect(node('iconCls').removeDom).toBe(true);

                for (const value of ['', null]) {
                    record.set({[fields.icon]: 'restored-icon'});
                    expect(node('iconCls').cls).toEqual(['neo-accordion-item-icon', 'restored-icon']);
                    record.set({[fields.icon]: value});
                    expect(node('iconCls').cls).toEqual(['neo-accordion-item-icon'])
                }

                tree.showIcon = true;
                expect(node('iconCls').removeDom).toBe(false)
            } finally {
                tree.destroy()
            }
        })
    }

    test('shallow-merges partial fields overrides and guards pre-render record changes', async () => {
        const tree = Neo.create(Accordion, {
            appName,
            fields                    : {icon: 'glyphCls'},
            showCollapseExpandAllIcons: false,
            store                     : {
                model: {
                    fields: [
                        {name: 'collapsed', type: 'Boolean'},
                        {name: 'content',   type: 'String'},
                        {name: 'glyphCls',  type: 'String'},
                        {name: 'iconCls',   type: 'String'},
                        {name: 'id',        type: 'String'},
                        {name: 'isLeaf',    type: 'Boolean'},
                        {name: 'name',      type: 'String'},
                        {name: 'parentId',  type: 'String'}
                    ]
                },
                data: [
                    {id: 'section', name: 'Section', isLeaf: false, collapsed: false, parentId: null},
                    {
                        id      : 'leaf',
                        isLeaf  : true,
                        parentId: 'section',
                        name    : 'Default header',
                        content : 'Default text',
                        iconCls : 'ignored-icon',
                        glyphCls: 'partial-icon'
                    }
                ]
            }
        });

        try {
            const record = tree.store.get('leaf');

            expect(tree.fields).toEqual({
                header: 'name',
                icon  : 'glyphCls',
                text  : 'content'
            });

            // Mutating before initVnode() creates the item VDOM node must not throw.
            expect(() => record.set({name: 'Updated before render', glyphCls: 'updated-icon'})).not.toThrow();

            await tree.initVnode();

            const node = flag => VDomUtil.getByFlag(tree.getVdomChild(tree.getItemId('leaf')), flag);

            expect(node('name').text).toBe('Updated before render');
            expect(node('content').text).toBe('Default text');
            expect(node('iconCls').cls).toEqual(['neo-accordion-item-icon', 'updated-icon']);

            record.set({name: 'Live header', content: 'Live text', glyphCls: 'live-icon'});

            expect(node('name').text).toBe('Live header');
            expect(node('content').text).toBe('Live text');
            expect(node('iconCls').cls).toEqual(['neo-accordion-item-icon', 'live-icon'])
        } finally {
            tree.destroy()
        }
    })
});

test.describe('Neo.tree.Accordion collapsed sections', () => {
    test('a section the store holds collapsed renders its children out of the DOM, and a click opens it', async () => {
        const tree = Neo.create(Accordion, {
            appName,
            rootParentsAreCollapsible : true,
            showCollapseExpandAllIcons: false,
            store                     : {
                model: {
                    fields: [
                        {name: 'collapsed', type: 'Boolean'},
                        {name: 'id',        type: 'String'},
                        {name: 'isLeaf',    type: 'Boolean'},
                        {name: 'name',      type: 'String'},
                        {name: 'parentId',  type: 'String'}
                    ]
                },
                data: [
                    {id: 'open',   name: 'Open',   isLeaf: false, collapsed: false, parentId: null},
                    {id: 'a',      name: 'A',      isLeaf: true,  parentId: 'open'},
                    {id: 'closed', name: 'Closed', isLeaf: false, collapsed: true,  parentId: null},
                    {id: 'b',      name: 'B',      isLeaf: true,  parentId: 'closed'}
                ]
            }
        });

        try {
            await tree.initVnode();

            const children = id => tree.getVdomChild(`${tree.id}__${id}__ul`);

            expect(children('open').removeDom).toBe(false);
            expect(children('closed').removeDom).toBe(true);

            const closedId = tree.getItemId('closed');

            await tree.onItemClick(tree.getVdomChild(closedId), {path: [{id: closedId}]});

            expect(children('closed').removeDom).toBe(false)
        } finally {
            tree.destroy()
        }
    });

    test('toggling folders at level 0 and level 1 computes valid sticky top offsets and keeps aria-expanded in sync', async () => {
        const tree = Neo.create(Accordion, {
            appName,
            rootParentsAreCollapsible : true,
            showCollapseExpandAllIcons: false,
            store                     : {
                model: {
                    fields: [
                        {name: 'collapsed', type: 'Boolean'},
                        {name: 'id',        type: 'String'},
                        {name: 'isLeaf',    type: 'Boolean'},
                        {name: 'name',      type: 'String'},
                        {name: 'parentId',  type: 'String'}
                    ]
                },
                data: [
                    {id: 'root',   name: 'Root',   isLeaf: false, collapsed: true, parentId: null},
                    {id: 'nested', name: 'Nested', isLeaf: false, collapsed: true, parentId: 'root'},
                    {id: 'leaf',   name: 'Leaf',   isLeaf: true,                   parentId: 'nested'}
                ]
            }
        });

        try {
            await tree.initVnode();

            const rootId    = tree.getItemId('root'),
                  nestedId  = tree.getItemId('nested'),
                  node      = id => tree.getVdomChild(tree.getItemId(id)),
                  childList = id => tree.getVdomChild(`${tree.id}__${id}__ul`);

            expect(tree.getListItemsRoot().role).toBe('tree');
            expect(childList('root').role).toBe('group');
            expect(childList('nested').role).toBe('group');
            expect(node('root')).toMatchObject({'aria-expanded': false, 'aria-level': 1, level: 0, role: 'treeitem'});
            expect(node('nested')).toMatchObject({'aria-expanded': false, 'aria-level': 2, level: 1, role: 'treeitem'});
            expect(node('leaf')).toMatchObject({'aria-level': 3, level: 2, role: 'treeitem'});
            expect(node('leaf')).not.toHaveProperty('aria-expanded');

            await tree.onItemClick(node('root'), {path: [{id: rootId}]});

            expect(node('root').cls).toContain('neo-folder-open');
            expect(node('root')['aria-expanded']).toBe(true);
            expect(node('root').style.top).toBe('0px');
            expect(childList('root').removeDom).toBe(false);

            await tree.onItemClick(node('nested'), {path: [{id: nestedId}]});

            expect(node('nested').cls).toContain('neo-folder-open');
            expect(node('nested')['aria-expanded']).toBe(true);
            expect(node('nested').style.top).toBe('38px');
            expect(childList('nested').removeDom).toBe(false);

            await tree.onItemClick(node('nested'), {path: [{id: nestedId}]});

            expect(node('nested').cls).not.toContain('neo-folder-open');
            expect(node('nested')['aria-expanded']).toBe(false);
            expect(node('nested').style.top).toBeNull();
            expect(childList('nested').removeDom).toBe(true);

            await tree.onItemClick(node('nested'), {path: [{id: nestedId}]});

            expect(node('nested').style.top).toBe('38px');
            expect(node('nested')['aria-expanded']).toBe(true);
            expect(childList('nested').removeDom).toBe(false)
        } finally {
            tree.destroy()
        }
    });

    test('expandItem() mounts folder children, updates aria-expanded and style.top, and guards missing or unrendered records', async () => {
        const tree = Neo.create(Accordion, {
            appName,
            rootParentsAreCollapsible : true,
            showCollapseExpandAllIcons: false,
            store                     : {
                model: {
                    fields: [
                        {name: 'collapsed', type: 'Boolean'},
                        {name: 'id',        type: 'String'},
                        {name: 'isLeaf',    type: 'Boolean'},
                        {name: 'name',      type: 'String'},
                        {name: 'parentId',  type: 'String'}
                    ]
                },
                data: [
                    {id: 'root',   name: 'Root',   isLeaf: false, collapsed: true, parentId: null},
                    {id: 'nested', name: 'Nested', isLeaf: false, collapsed: true, parentId: 'root'},
                    {id: 'leaf',   name: 'Leaf',   isLeaf: true,                   parentId: 'nested'}
                ]
            }
        });

        try {
            // Guard missing and detached records without throwing.
            expect(() => tree.expandItem(null)).not.toThrow();
            expect(() => tree.expandItem(undefined)).not.toThrow();
            expect(() => tree.expandItem({id: 'unrendered', isLeaf: false, collapsed: true})).not.toThrow();

            await tree.initVnode();

            const rootRecord   = tree.store.get('root'),
                  nestedRecord = tree.store.get('nested'),
                  rootNode     = tree.getVdomChild(tree.getItemId('root')),
                  nestedNode   = tree.getVdomChild(tree.getItemId('nested')),
                  rootUl       = tree.getVdomChild(`${tree.id}__root__ul`),
                  nestedUl     = tree.getVdomChild(`${tree.id}__nested__ul`);

            expect(rootUl.removeDom).toBe(true);
            expect(nestedUl.removeDom).toBe(true);

            tree.expandItem(rootRecord);

            expect(rootRecord.collapsed).toBe(false);
            expect(rootNode.cls).toContain('neo-folder-open');
            expect(rootNode['aria-expanded']).toBe(true);
            expect(rootNode.style.top).toBe('0px');
            expect(rootUl.removeDom).toBe(false);

            tree.expandItem(nestedRecord);

            expect(nestedRecord.collapsed).toBe(false);
            expect(nestedNode.cls).toContain('neo-folder-open');
            expect(nestedNode['aria-expanded']).toBe(true);
            expect(nestedNode.style.top).toBe('38px');
            expect(nestedUl.removeDom).toBe(false);

            tree.clear(false);
            expect(() => tree.expandItem(rootRecord)).not.toThrow()
        } finally {
            tree.destroy()
        }
    });

    test('setting rootParentsAreCollapsible to false expands collapsed root folders and mounts their child lists', async () => {
        const tree = Neo.create(Accordion, {
            appName,
            rootParentsAreCollapsible : true,
            showCollapseExpandAllIcons: false,
            store                     : {
                model: {
                    fields: [
                        {name: 'collapsed', type: 'Boolean'},
                        {name: 'id',        type: 'String'},
                        {name: 'isLeaf',    type: 'Boolean'},
                        {name: 'name',      type: 'String'},
                        {name: 'parentId',  type: 'String'}
                    ]
                },
                data: [
                    {id: 'open',   name: 'Open',   isLeaf: false, collapsed: false, parentId: null},
                    {id: 'a',      name: 'A',      isLeaf: true,                    parentId: 'open'},
                    {id: 'closed', name: 'Closed', isLeaf: false, collapsed: true,  parentId: null},
                    {id: 'nested', name: 'Nested', isLeaf: false, collapsed: true,  parentId: 'closed'},
                    {id: 'b',      name: 'B',      isLeaf: true,                    parentId: 'nested'}
                ]
            }
        });

        try {
            await tree.initVnode();

            const closedNode = tree.getVdomChild(tree.getItemId('closed')),
                  nestedNode = tree.getVdomChild(tree.getItemId('nested')),
                  closedUl   = tree.getVdomChild(`${tree.id}__closed__ul`),
                  nestedUl   = tree.getVdomChild(`${tree.id}__nested__ul`);

            expect(closedUl.removeDom).toBe(true);
            expect(nestedUl.removeDom).toBe(true);

            tree.rootParentsAreCollapsible = false;

            expect(tree.store.get('closed').collapsed).toBe(false);
            expect(closedNode.cls).toContain('neo-folder-open');
            expect(closedNode['aria-expanded']).toBe(true);
            expect(closedNode.style.top).toBe('0px');
            expect(closedUl.removeDom).toBe(false);

            // Non-root nested folder stays collapsed.
            expect(nestedNode.cls).not.toContain('neo-folder-open');
            expect(nestedNode['aria-expanded']).toBe(false);
            expect(nestedUl.removeDom).toBe(true)
        } finally {
            tree.destroy()
        }
    });

    test('a store with a custom keyProperty renders, expands, toggles, and enforces rootParentsAreCollapsible cleanly', async () => {
        const tree = Neo.create(Accordion, {
            appName,
            rootParentsAreCollapsible : true,
            showCollapseExpandAllIcons: false,
            store                     : {
                keyProperty: 'nodeId',
                model      : {
                    fields: [
                        {name: 'collapsed', type: 'Boolean'},
                        {name: 'content',   type: 'String'},
                        {name: 'iconCls',   type: 'String'},
                        {name: 'isLeaf',    type: 'Boolean'},
                        {name: 'name',      type: 'String'},
                        {name: 'nodeId',    type: 'String'},
                        {name: 'parentId',  type: 'String'}
                    ]
                },
                data: [
                    {nodeId: 'root1', name: 'Root 1', isLeaf: false, collapsed: true, parentId: null},
                    {nodeId: 'sub1',  name: 'Sub 1',  isLeaf: false, collapsed: true, parentId: 'root1'},
                    {nodeId: 'leaf1', name: 'Leaf 1', isLeaf: true,                   parentId: 'sub1',  content: 'Leaf 1 text'},
                    {nodeId: 'root2', name: 'Root 2', isLeaf: false, collapsed: true, parentId: null},
                    {nodeId: 'leaf2', name: 'Leaf 2', isLeaf: true,                   parentId: 'root2', content: 'Leaf 2 text'}
                ]
            }
        });

        try {
            await tree.initVnode();

            const sub1Id    = tree.getItemId('sub1'),
                  node      = key => tree.getVdomChild(tree.getItemId(key)),
                  childList = key => tree.getVdomChild(`${tree.id}__${key}__ul`);

            expect(node('root1')).toBeTruthy();
            expect(node('sub1')).toBeTruthy();
            expect(node('leaf1')).toBeTruthy();
            expect(childList('root1').removeDom).toBe(true);
            expect(childList('sub1').removeDom).toBe(true);
            expect(childList('root2').removeDom).toBe(true);

            tree.expandItem(tree.store.get('root1'));

            expect(node('root1').cls).toContain('neo-folder-open');
            expect(node('root1')['aria-expanded']).toBe(true);
            expect(node('root1').style.top).toBe('0px');
            expect(childList('root1').removeDom).toBe(false);

            await tree.onItemClick(node('sub1'), {path: [{id: sub1Id}]});

            expect(node('sub1').cls).toContain('neo-folder-open');
            expect(node('sub1')['aria-expanded']).toBe(true);
            expect(node('sub1').style.top).toBe('38px');
            expect(childList('sub1').removeDom).toBe(false);
            expect(tree.store.get('sub1').collapsed).toBe(false);

            await tree.onItemClick(node('sub1'), {path: [{id: sub1Id}]});

            expect(node('sub1').cls).not.toContain('neo-folder-open');
            expect(node('sub1')['aria-expanded']).toBe(false);
            expect(node('sub1').style.top).toBeNull();
            expect(childList('sub1').removeDom).toBe(true);
            expect(tree.store.get('sub1').collapsed).toBe(true);

            tree.rootParentsAreCollapsible = false;

            expect(node('root2').cls).toContain('neo-folder-open');
            expect(node('root2')['aria-expanded']).toBe(true);
            expect(node('root2').style.top).toBe('0px');
            expect(childList('root2').removeDom).toBe(false);
            expect(tree.store.get('root2').collapsed).toBe(false)
        } finally {
            tree.destroy()
        }
    })
});
