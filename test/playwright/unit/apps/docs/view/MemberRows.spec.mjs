import {setup} from '../../../../setup.mjs';

const appName = 'DocsMemberRowsTest';

setup({
    neoConfig: {allowVdomUpdatesInTests: true, unitTestMode: true, useDomApiRenderer: true, useVdomWorker: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import '../../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import '../../../../../../src/vdom/Helper.mjs';
import MainContainer    from '../../../../../../docs/app/view/MainContainer.mjs';
import ReferenceArticle from '../../../../../../docs/app/view/ReferenceArticle.mjs';

const
    literal = value => ({state: 'literal', value}),
    text    = 'Each one can have a width.\n\nA group holds columns of its own.',
    record  = {
        id     : 'Demo.Grid',
        members: [
            {kind: 'config', name: 'align',     default: literal('start'), reactive: true, summary: 'The side of the text.', type: "'end'|'start'"},
            {kind: 'config', name: 'columns',   default: {state: 'unresolved'}, description: text, summary: text},
            {kind: 'config', name: 'layout',    default: literal({align: 'stretch', 'data-id': [1, null, "it's"]})},
            {kind: 'config', name: 'rowHeight', default: literal(32), summary: 'The height of a row.', type: 'Number'},
            {kind: 'config', name: 'width',     default: literal(null), declaringClass: 'Demo.Base'},
            {kind: 'method', name: 'clone'},
            {kind: 'method', name: 'clone', static: true},
            {kind: 'method', name: 'from',  static: true},
            {kind: 'method', name: 'focus', declaringClass: 'Demo.Focusable', installedOn: 'Demo.Base'}
        ]
    };

let article, reader;

test.beforeEach(async () => {
    article = Neo.create(ReferenceArticle, {appName});
    reader  = Object.assign(Object.create(MainContainer.prototype), {
        article,
        pendingRoute   : 0,
        query          : '',
        routePrefix    : '#/reference/',
        showInherited  : true,
        loadClassRecord: () => record,
        loadJson       : () => ({classes: [record]}),
        set            : values => Object.assign(reader, values),
        renderNavigation() {},
        setBrowserOpen() {}
    });

    Object.defineProperties(reader, {
        id                 : {value: 'docs-reader'},
        mounted            : {value: false},
        referenceOutputBase: {value: new URL('http://localhost/docs/output/')}
    });
    await reader.openMember({classId: record.id})
});

test.afterEach(() => article.destroy());

/**
 * @param {Object[]} nodes
 * @returns {Object[]} The nodes and everything inside them, in document order
 */
function flatten(nodes) {
    return nodes.flatMap(node => [node, ...flatten(node.cn || node.childNodes || [])])
}

/**
 * @returns {Object[]} The rows of the open page
 */
function getRows() {
    return flatten([article.vdom]).filter(node => node.cls?.includes('member-card'))
}

/**
 * @param {Object} node
 * @param {String} cls
 * @returns {String} The text inside the nodes with that class
 */
function getText(node, cls) {
    return flatten(flatten([node]).filter(item => item.cls?.includes(cls))).map(item => item.text || '').join('')
}

test('a row shows the default as the source writes it, and where an inherited member comes from', () => {
    expect(getRows().map(row => ['name', 'default', 'origin'].map(part => getText(row, 'member-card-' + part)))).toEqual([
        ['align',     "Default 'start'",                                             ''],
        ['columns',   '',                                                            ''],
        ['layout',    "Default {align: 'stretch', 'data-id': [1, null, 'it\\'s']}", ''],
        ['rowHeight', 'Default 32',                                                  ''],
        ['width',     'Default null',                                                'from Demo.Base'],
        ['clone',     '',                                                            ''],
        ['clone',     '',                                                            ''],
        ['from',      '',                                                            ''],
        ['focus',     '',                                                            'from Demo.Focusable']
    ])
});

test('a row shows the first paragraph of a text, the page of the member shows them all', async () => {
    expect(getText(getRows()[1], 'member-card-summary')).toBe('Each one can have a width.');

    await reader.openMember({classId: record.id, kind: 'config', memberId: 'columns'});

    const texts = flatten([article.vdom]).map(node => node.text);

    text.split('\n\n').forEach(paragraph => expect(texts).toContain(paragraph))
});

test('the page of a member writes the default as its row does', async () => {
    await reader.openMember({classId: record.id, kind: 'config', memberId: 'layout'});

    expect(flatten([article.vdom]).map(node => node.text)).toContain("{align: 'stretch', 'data-id': [1, null, 'it\\'s']}")
});

test('the id of a row is its route, also for a static method which shares its name', async () => {
    let ids = getRows().map(row => row.id);

    expect(ids).toEqual([
        'Demo.Grid/config/align',
        'Demo.Grid/config/columns',
        'Demo.Grid/config/layout',
        'Demo.Grid/config/rowHeight',
        'Demo.Grid/config/width',
        'Demo.Grid/method/clone',
        'Demo.Grid/static/clone',
        'Demo.Grid/static/from',
        'Demo.Grid/method/focus'
    ]);
    expect(getRows().map(row => flatten([row]).find(node => node.tag === 'a').href)).toEqual(ids.map(id => '#/reference/' + id));

    const getPageId = () => article.vdom.cn.at(-1).id;

    await reader.openMember({classId: record.id, kind: 'static', memberId: 'clone'});
    expect(reader.currentMember.static).toBe(true);
    expect(getPageId()).toBe('docs-reader/member/Demo.Grid/static/clone');

    await reader.openMember({classId: record.id, kind: 'method', memberId: 'clone'});
    expect(reader.currentMember.static).toBeUndefined();
    expect(getPageId()).toBe('docs-reader/member/Demo.Grid/method/clone');

    // A saved address names the kind, which opens a static member as long as no instance member has its name
    await reader.openMember({classId: record.id, kind: 'method', memberId: 'from'});
    expect(reader.currentMember.static).toBe(true)
});

test('the filter puts a member found by its name first, also an inherited one', () => {
    const getConfigs = () => flatten([article.vdom]).find(node => node.id === 'Demo.Grid/configs').cn
        .map(row => row.text || getText(row, 'member-card-name'));

    expect(getConfigs()).toEqual(['align', 'columns', 'layout', 'rowHeight', 'Inherited & Mixin (1)', 'width']);

    // Ordered by the match, own and inherited rows mix: a divider would name the wrong ones
    reader.memberFilter = 'width';
    reader.renderReference();

    expect(getConfigs()).toEqual(['width', 'columns'])
});

test('a keystroke in the filter only adds and removes rows', async () => {
    let deltas     = [],
        filter     = async value => {
            deltas = [];
            reader.memberFilter = value;
            reader.renderReference();
            await article.promiseUpdate();

            return deltas.map(({action = 'updateNode', id, vnode}) => [action, id || vnode.id])
        };

    await article.initVnode();
    article.mounted = true;
    article.on('vnodeSync', data => deltas.push(...data.deltas));

    expect(await filter(''), 'the same page again').toEqual([]);

    for (const [value, action] of [['row', 'removeNode'], ['', 'insertNode']]) {
        const changes = await filter(value);

        expect(changes).toContainEqual([action, 'Demo.Grid/config/align']);
        expect(changes.filter(([name]) => name !== action && name !== 'updateNode')).toEqual([]);
        expect(changes.filter(([, id]) => id.startsWith('Demo.Grid/config/rowHeight'))).toEqual([])
    }
});
