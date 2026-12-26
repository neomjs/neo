import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'DocsPreviewMemberFilterTest'}});

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../../src/Neo.mjs';
import * as core        from '../../../../../../src/core/_export.mjs';
import MainContainer    from '../../../../../../docs/app/view/MainContainer.mjs';
import ReferenceArticle from '../../../../../../docs/app/view/ReferenceArticle.mjs';

async function openReader() {
    let record = {
            id     : 'Demo.Grid',
            members: [
                {kind: 'config',       name: 'scrollTop'},
                {kind: 'static-field', name: 'defaults', summary: 'Scroll position'},
                {kind: 'getter',       name: 'view',     type: 'Demo.Scroller'},
                {kind: 'method',       name: 'move',     summary: 'Move', description: 'Scroll by one row'},
                {kind: 'method',       name: 'scrollBy', declaringClass: 'Demo.Base'},
                {kind: 'method',       name: 'scrollTo', access: 'protected'},
                {kind: 'method',       name: 'scrollUp', access: 'private'},
                {kind: 'event',        name: 'resize'}
            ],
            themeHooks: [{name: '--thumb', roles: ['scrollbar']}, {name: '--border'}]
        },
        classes = [record, {id: 'Demo.Base', members: [{kind: 'method', name: 'focus'}]}],
        reader  = Object.assign(Object.create(MainContainer.prototype), {
            article        : {items: []},
            pendingRoute   : 0,
            query          : 'sidebar',
            routePrefix    : '#/reference/',
            showInherited  : true,
            loadJson       : () => ({classes}),
            loadClassRecord: id => classes.find(entry => entry.id === id),
            set            : values => Object.assign(reader, values),
            focus() {},
            renderReference() {
                this.nodes = this.renderMember().flatMap(section => section.cn || [section])
            }
        });

    Object.defineProperties(reader, {
        id                 : {value: 'docs-reader'},
        referenceOutputBase: {value: new URL('http://localhost/docs/output/')},
        vnode              : {value: {id: 'docs-reader'}}
    });
    await reader.openMember({classId: record.id});

    return reader
}

function headings(reader) {
    return reader.nodes.filter(node => node.tag === 'h2').map(node => node.text)
}

test('filters member metadata and hook roles while respecting inherited and protected visibility', async () => {
    let reader = await openReader();

    reader.onMemberFilterInput({value: ' ScRoLL '});
    expect(headings(reader)).toEqual(['Configs (1)', 'Fields (1)', 'Accessors (1)', 'Methods (2)', 'Theme Hooks (1)']);
    expect(reader.query).toBe('sidebar');

    reader.onToggleInherited();
    expect(headings(reader)).toContain('Methods (1)');
    reader.onToggleProtected();
    expect(headings(reader)).toContain('Methods (2)');

    reader.onMemberFilterInput({value: '--BORDER'});
    expect(headings(reader)).toEqual(['Theme Hooks (1)'])
});

test('combines selected kinds and restores all matching sections when the last one is released', async () => {
    let reader = await openReader(),
        toggle = kind => reader.onToggleMemberKind({target: {data: {kind}}});

    toggle('events');
    expect(headings(reader)).toEqual(['Events (1)']);
    toggle('configs');
    expect(headings(reader)).toEqual(['Configs (1)', 'Events (1)']);
    toggle('events');
    expect(headings(reader)).toEqual(['Configs (1)']);
    toggle('configs');
    expect(headings(reader)).toHaveLength(6)
});

test('clears both filters from an empty result without changing the sidebar search', async () => {
    let reader = await openReader();

    reader.catalogClasses.set('Demo.Child', {id: 'Demo.Child', parent: 'Demo.Grid'});
    reader.onToggleMemberKind({target: {data: {kind: 'events'}}});
    reader.onMemberFilterInput({value: 'scroll'});
    expect(headings(reader)).toEqual(['Direct Subclasses (1)']);
    expect(reader.nodes).toContainEqual(expect.objectContaining({role: 'status', text: 'No members match "scroll"'}));

    reader.onClearMemberFilter();
    expect(headings(reader)).toHaveLength(7);
    expect(reader.query).toBe('sidebar')
});

test('preserves filters on a member round trip and resets them on a class change', async () => {
    let reader = await openReader();

    reader.onMemberFilterInput({value: 'scroll'});
    reader.onToggleMemberKind({target: {data: {kind: 'configs'}}});
    await reader.openMember({classId: 'Demo.Grid', kind: 'config', memberId: 'scrollTop'});
    await reader.openMember({classId: 'Demo.Grid'});
    expect(headings(reader)).toEqual(['Configs (1)']);

    await reader.openMember({classId: 'Demo.Base'});
    expect(headings(reader)).toEqual(['Methods (1)'])
});

test('article scroll follows the history entry and survives in-place filter renders', () => {
    let article = Neo.create(ReferenceArticle, {appName: 'DocsPreviewMemberFilterTest'}),
        root    = article.getVdomRoot();

    try {
        article.enterPage('Demo.Grid', 'one');
        root.scrollTop = 9100;
        expect(article.enterPage('Demo.Grid')).toBe(false);
        expect(root.scrollTop).toBe(9100);

        article.enterPage('Demo.Base', 'two');
        expect(root.scrollTop).toBe(0);
        root.scrollTop = 540;
        article.enterPage('Demo.Grid', 'three');
        expect(root.scrollTop).toBe(0);
        root.scrollTop = 2200;
        article.enterPage('Demo.Base', 'two');
        expect(root.scrollTop).toBe(540);
        article.enterPage('Demo.Grid', 'one');
        expect(root.scrollTop).toBe(9100);
        article.enterPage('Demo.Grid', 'three');
        expect(root.scrollTop).toBe(2200);

        // A replaced slot cannot transfer its position to a different article.
        article.enterPage('Demo.Other', 'one');
        expect(root.scrollTop).toBe(0);
        root.scrollTop = 300;
        article.enterPage('Demo.Grid', null);
        expect(root.scrollTop).toBe(0)
    } finally {
        article.destroy()
    }
});

test('a position the browser reports while the article grows does not replace the one to restore', async () => {
    let article                         = Neo.create(ReferenceArticle, {appName: 'DocsPreviewMemberFilterTest'}),
        {promise: drawn, resolve: draw} = Promise.withResolvers(),
        previous                        = Neo.main?.DomAccess,
        restored                        = [],
        root                            = article.getVdomRoot(),
        leaveAndReturn                  = () => {
            article.enterPage('Demo.Base', 'two');
            article.enterPage('Demo.Grid', 'one')
        };

    Neo.ns('Neo.main', true).DomAccess = {scrollTo: async ({value}) => {restored.push(value)}};
    article.promiseUpdate = () => drawn;

    try {
        article.enterPage('Demo.Grid', 'one');
        root.scrollTop = 9100;
        leaveAndReturn();

        let updates = [article.updatePage()];
        root.scrollTop = 268;
        leaveAndReturn();
        expect(root.scrollTop).toBe(9100);

        updates.push(article.updatePage());
        root.scrollTop = 268;
        draw();
        await Promise.all(updates);
        expect(restored).toEqual([9100]);
        expect(root.scrollTop).toBe(9100);

        root.scrollTop = 9050;
        leaveAndReturn();
        expect(root.scrollTop).toBe(9050)
    } finally {
        article.destroy();
        Neo.main.DomAccess = previous
    }
});

test('overlapping article vnodeSync preserves newer memberFilter typing and clears on explicit value write or removal', async () => {
    let reader  = await openReader(),
        article = Neo.create(ReferenceArticle, {appName: 'DocsPreviewMemberFilterTest'});

    try {
        // Verify MainContainer wires the article's vnodeSync event declaratively in its config.
        let items       = MainContainer.config.items.value || MainContainer.config.items,
            articleItem = items.workspace.items.find(item => item.reference === 'article');

        expect(articleItem?.listeners).toMatchObject({vnodeSync: 'up.onArticleVnodeSync'});

        reader.article = article;
        article.on('vnodeSync', data => reader.onArticleVnodeSync(data));

        let inputVnode = value => ({
            id        : article.id,
            childNodes: [{
                id        : reader.memberFilterId,
                nodeName  : 'input',
                attributes: {value}
            }]
        });

        article._vnode = inputVnode('');

        // Keystroke 1 ('i') starts an article update, then keystroke 2 ('iC') arrives before render 1 settles.
        reader.onMemberFilterInput({value: 'i'});
        expect(article.vnode.childNodes[0].attributes.value).toBe('i');

        reader.onMemberFilterInput({value: 'iC'});
        expect(article.vnode.childNodes[0].attributes.value).toBe('iC');

        // Render 1 settles with an older vnode ('i') and deltas that did not write or remove the input value.
        article._vnode = inputVnode('i');
        article.afterVnodeSync([{id: 'some-section', action: 'updateNode'}]);

        expect(article.vnode.childNodes[0].attributes.value, 'newer typing stays synced onto article.vnode').toBe('iC');
        expect(reader.memberFilterFromInput).toBe(true);

        // An explicit value delta (or removeNode / null first-render deltas) clears the input-origin guard.
        article._vnode = inputVnode('');
        article.afterVnodeSync([{id: reader.memberFilterId, attributes: {value: ''}}]);
        expect(article.vnode.childNodes[0].attributes.value).toBe('');
        expect(reader.memberFilterFromInput).toBe(false);

        // Explicit clear button resets memberFilter and memberFilterFromInput so VDom diffs '' against the live value.
        reader.onMemberFilterInput({value: 'scroll'});
        article._vnode = inputVnode('scroll');
        reader.onClearMemberFilter();
        expect(reader.memberFilter).toBe('');
        expect(reader.memberFilterFromInput).toBe(false);
        expect(article.vnode.childNodes[0].attributes.value).toBe('scroll')
    } finally {
        article.destroy()
    }
});
