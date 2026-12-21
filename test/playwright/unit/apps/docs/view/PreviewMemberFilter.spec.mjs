import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'DocsPreviewMemberFilterTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import MainContainer  from '../../../../../../docs/app/preview/MainContainer.mjs';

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
            pendingRoute      : 0,
            query             : 'sidebar',
            routePrefix       : '#/reference/',
            showInherited     : true,
            loadJson          : () => ({classes}),
            loadClassRecord   : id => classes.find(entry => entry.id === id),
            set               : values => Object.assign(reader, values),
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
