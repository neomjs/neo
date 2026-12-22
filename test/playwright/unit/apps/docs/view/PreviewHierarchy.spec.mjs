import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {name: 'DocsPreviewHierarchyTest'}
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import MainContainer  from '../../../../../../docs/app/view/MainContainer.mjs';

/**
 * @summary Every node of a class page, in document order.
 * @param {Object} record
 * @param {Object[]} entries The other classes of the catalog.
 * @returns {Object[]}
 */
function renderOverview(record, ...entries) {
    let flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.cn || [])]),
        view    = Object.create(MainContainer.prototype, {
            article    : {value: {items: []}},
            id         : {value: 'reader'},
            routePrefix: {value: '/docs-preview/'}
        });

    view.activeMemberKinds = new Set();
    view.catalogClasses    = new Map([record, ...entries].map(entry => [entry.id, entry]));
    view.memberFilter      = '';

    return flatten(view.renderClass(record))
}

test('links every ancestor from the root down to the immediate parent', () => {
    let page = renderOverview({id: 'Child', parent: 'Parent'}, {id: 'Parent', parent: 'Root'}, {id: 'Root'}),
        line = page.find(node => node.cls?.includes('extends-line'));

    expect(line.cn.filter(node => node.tag === 'a')).toMatchObject([
        {href: '/docs-preview/Root', text: 'Root'},
        {href: '/docs-preview/Parent', text: 'Parent'}
    ])
});

test('stops at a cycle without linking the current class as its own ancestor', () => {
    let page = renderOverview({id: 'A', parent: 'B'}, {id: 'B', parent: 'C'}, {id: 'C', parent: 'A'}),
        line = page.find(node => node.cls?.includes('extends-line'));

    expect(line.cn.filter(node => node.tag === 'a').map(node => node.text)).toEqual(['C', 'B'])
});

test('keeps missing parents and external bindings as plain code', () => {
    for (let record of [{id: 'A', parent: 'External'}, {id: 'B', parentBinding: {symbol: 'External'}}]) {
        let line = renderOverview(record).find(node => node.cls?.includes('extends-line'));

        expect(line.cn).toContainEqual({tag: 'code', text: 'External'});
        expect(line.cn.some(node => node.tag === 'a')).toBe(false)
    }
});

test('links only direct subclasses in alphabetical order and targets their heading', () => {
    let page = renderOverview(
            {id: 'Base'},
            {id: 'Zebra', parent: 'Base'},
            {id: 'Foal', parent: 'Zebra'},
            {id: 'Ant', parent: 'Base'}
        ),
        jumps = page.find(node => node.tag === 'nav').cn.filter(node => node.tag === 'button'),
        list  = page.find(node => node.tag === 'ul');

    expect(jumps).toMatchObject([{text: 'Subclasses (2)'}]);
    expect(page.find(node => node.tag === 'h2')).toMatchObject({
        id: jumps[0].data.sectionTarget, text: 'Direct Subclasses (2)'
    });
    expect(list.cn.map(item => item.cn[0])).toMatchObject([
        {tag: 'a', href: '/docs-preview/Ant', text: 'Ant'},
        {tag: 'a', href: '/docs-preview/Zebra', text: 'Zebra'}
    ])
});

test('omits the subclass section and its jump button while retaining member navigation on a leaf', () => {
    let page  = renderOverview({id: 'Leaf', parent: 'Root', methods: [{kind: 'method', name: 'read'}]}, {id: 'Root'}),
        jumps = page.find(node => node.tag === 'nav').cn.filter(node => node.tag === 'button');

    expect(jumps).toMatchObject([{text: 'Methods (1)'}]);
    expect(page.filter(node => node.tag === 'h2')).toMatchObject([{text: 'Methods (1)'}])
});
