import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {name: 'DocsPreviewRoutingTest'}
});

import {test, expect}          from '@playwright/test';
import Neo                     from '../../../../../../src/Neo.mjs';
import * as core               from '../../../../../../src/core/_export.mjs';
import MainContainerController from '../../../../../../docs/app/view/MainContainerController.mjs';

test('dispatches landing, canonical reference, and legacy viewClass/viewSource routes while preserving startup window query', async () => {
    const
        calls     = [],
        titles    = new Set(),
        windowId  = 'docs-preview-routing-test',
        component = {
            isConstructed: true,
            showMissing  : () => calls.push('missing'),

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
