import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {name: 'DocsPreviewRoutingTest'}
});

import {test, expect}          from '@playwright/test';
import Neo                     from '../../../../../../src/Neo.mjs';
import * as core               from '../../../../../../src/core/_export.mjs';
import HashHistory             from '../../../../../../src/util/HashHistory.mjs';
import MainContainer           from '../../../../../../docs/app/view/MainContainer.mjs';
import MainContainerController from '../../../../../../docs/app/view/MainContainerController.mjs';

const classes = ['Demo.Grid', 'Demo.List'].map(id => ({id, members: [], name: id.slice(5), namespace: 'Demo'}));

/**
 * @summary Runs the real reader in a new window whose first address is unknown.
 * @param {Object}                     data
 * @param {Function}                   data.check    Gets the reader and the addresses which the app set by itself.
 * @param {Response|Promise<Response>} data.index    Answers the request for the list of all classes.
 * @param {String}                     data.windowId
 */
async function startAtUnknownAddress({check, index, windowId}) {
    let {Main}    = Neo,
        {fetch}   = globalThis,
        setRoutes = [],
        reader;

    globalThis.fetch = async url => {
        let record = classes.find(({id}) => url.endsWith(`/classes/${id}.json`));

        return url.endsWith('/index.json') ? index : record
            ? Response.json({...record, schemaVersion: 2})
            : new Response(null, {status: 404})
    };
    Neo.Main = {...Main, setRoute: data => setRoutes.push(data)};

    try {
        HashHistory.push({hashString: '/nope', windowId});

        reader = Neo.create(MainContainer, {appName: 'DocsPreviewRoutingTest', windowId});
        Object.defineProperty(reader, 'referenceOutputBase', {value: new URL('http://localhost/docs/output/')});
        await reader.controller.ready();

        await check(reader, setRoutes)
    } finally {
        reader?.isDestroyed || reader?.destroy();
        globalThis.fetch = fetch;
        Neo.Main         = Main
    }
}

/**
 * @param {Docs.view.MainContainer} reader
 * @returns {Object} The number above the list, the classes in the list, and the message beside it
 */
function getPage(reader) {
    let explorer  = reader.getReference('explorer'),
        [, title] = explorer.getReference('index').vdom.cn || [];

    return {
        classes: explorer.getReference('tree').store.items.filter(item => item.isLeaf).map(item => item.id),
        count  : title?.cn[1].text,
        message: reader.article.vdom.cn?.[1]?.cn[0].text
    }
}

test('dispatches landing, canonical reference, and legacy viewClass/viewSource routes while preserving startup window query', async () => {
    const
        calls     = [],
        titles    = new Set(),
        windowId  = 'docs-preview-routing-test',
        component = {
            isConstructed: true,
            pendingRoute : 0,
            showMissing  : () => calls.push('missing'),

            async ensureCatalog() {},

            openMember(selection) {
                calls.push(selection);
                this.pageTitle = selection.classId || ''
            }
        },
        controller = Neo.create(MainContainerController, {component, defaultHash: null, windowId});

    const {currentWorker} = Neo, previousWindowConfigs = Neo.windowConfigs;

    try {
        Neo.currentWorker = {getAddon: async () => ({setTitle: data => titles.add(data.value)})};
        await controller.ready();
        Neo.windowConfigs = {...previousWindowConfigs, [windowId]: {url: {search: '?protected=1'}}};

        // Standalone, the reader starts on its landing page: without a route, at the root, and at /reference
        for (const hashString of ['', '/', '/reference']) {
            await controller.onHashChange({hashString, windowId}, null)
        }

        await controller.onHashChange({
            hashString: '/reference/Neo.button.Split',
            search    : 'inherited=0',
            windowId
        }, null);

        await controller.onHashChange({
            hashString: '/reference/Neo.button.Split/config/iconPosition',
            windowId
        }, null);

        // Legacy /viewClass and /viewSource aliases resolve cleanly onto the promoted reader
        await controller.onHashChange({hashString: '/viewClass/Neo.button.Base', windowId}, null);
        await controller.onHashChange({hashString: '/viewSource/Neo.button.Base', windowId}, null);
        await controller.onHashChange({hashString: '/viewSource/Neo.button.Base/line/42', windowId}, null);

        await controller.onHashChange({hashString: '/reference/Neo.button.Base/experiment/%5B1%5D', windowId}, null);
        await controller.onHashChange({hashString: '/reference/Neo.button.Base', windowId}, null);
        await controller.onHashChange({hashString: '/unknown/route', windowId}, null);

        expect(calls).toEqual([
            {classId: null, kind: null, memberId: null, search: '?protected=1', recipe: null},
            {classId: null, kind: null, memberId: null, search: '?protected=1', recipe: null},
            {classId: null, kind: null, memberId: null, search: '?protected=1', recipe: null},
            {classId: 'Neo.button.Split', kind: null, memberId: null, search: 'inherited=0', recipe: null},
            {classId: 'Neo.button.Split', kind: 'config', memberId: 'iconPosition', search: '?protected=1', recipe: null},
            {classId: 'Neo.button.Base', kind: null, memberId: null, search: '?protected=1', recipe: null},
            {classId: 'Neo.button.Base', kind: null, memberId: null, search: '?protected=1', recipe: null},
            {classId: 'Neo.button.Base', kind: null, memberId: null, search: '?protected=1', recipe: null},
            {classId: 'Neo.button.Base', kind: null, memberId: null, search: '?protected=1', recipe: '[1]'},
            {classId: 'Neo.button.Base', kind: null, memberId: null, search: '?protected=1', recipe: null},
            'missing'
        ]);
        expect([...titles]).toEqual(['Neo Docs', 'Neo.button.Split - Neo Docs', 'Neo.button.Base - Neo Docs'])
    } finally {
        controller.destroy();
        Neo.currentWorker = currentWorker;
        if (previousWindowConfigs === undefined) {
            delete Neo.windowConfigs
        } else {
            Neo.windowConfigs = previousWindowConfigs
        }
    }
});

test('an unknown first address lists all classes beside the message and stays in place', () => startAtUnknownAddress({
    index   : Response.json({classes, schemaVersion: 2}),
    windowId: 'docs-unknown-address',

    async check(reader, setRoutes) {
        await expect.poll(() => getPage(reader)).toEqual({
            classes: ['Demo.Grid', 'Demo.List'],
            count  : '2',
            message: 'This reference was not found in the API reference.'
        });
        expect(setRoutes).toEqual([])
    }
}));

test('a class picked while the list loads wins over the unknown address', () => {
    let {promise, resolve} = Promise.withResolvers();

    return startAtUnknownAddress({
        index   : promise,
        windowId: 'docs-unknown-address-then-class',

        async check(reader) {
            let opened = reader.openMember({classId: 'Demo.List'});

            resolve(Response.json({classes, schemaVersion: 2}));
            await opened;

            expect(reader.currentClass?.id).toBe('Demo.List');
            expect(reader.error).toBe('')
        }
    })
});

test('an unknown address gets its message even if the list does not load', () => startAtUnknownAddress({
    index   : new Response(null, {status: 500}),
    windowId: 'docs-unknown-address-no-list',

    async check(reader) {
        await expect.poll(() => getPage(reader).message).toBe('This reference was not found in the API reference.')
    }
}));

test('a reader which closes while the list loads does not show the message any more', () => {
    let {promise, resolve} = Promise.withResolvers();

    return startAtUnknownAddress({
        index   : promise,
        windowId: 'docs-unknown-address-then-closed',

        async check(reader) {
            // The base controller does not await its handler, so only the promise of the handler shows a failure
            let handled = reader.controller.onNoRouteFound();

            reader.destroy();
            resolve(Response.json({classes, schemaVersion: 2}));

            await expect(handled).resolves.toBeUndefined()
        }
    })
});
