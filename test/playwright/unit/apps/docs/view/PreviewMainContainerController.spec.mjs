import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {name: 'DocsPreviewRoutingTest'}
});

import {test, expect}          from '@playwright/test';
import Neo                     from '../../../../../../src/Neo.mjs';
import * as core               from '../../../../../../src/core/_export.mjs';
import HostController          from '../../../../../../docs/app/view/HostController.mjs';
import MainContainerController from '../../../../../../docs/app/preview/MainContainerController.mjs';

test('dispatches landing, class, and member routes while preserving startup window query via zero-RPC windowConfigs', async () => {
    const
        calls     = [],
        windowId  = 'docs-preview-routing-test',
        component = {
            isConstructed: true,
            openMember   : selection => calls.push(selection),
            showMissing  : () => calls.push('missing')
        },
        controller = Neo.create(MainContainerController, {component, defaultHash: null, windowId});

    const previousWindowConfigs = Neo.windowConfigs;

    try {
        await controller.ready();
        Neo.windowConfigs = {...previousWindowConfigs, [windowId]: {url: {search: '?producer=native&protected=1'}}};

        // Standalone, the reader starts on its landing page: without a route, at the root, and at its own route
        for (const hashString of ['', '/', '/reference']) {
            await controller.onHashChange({hashString, windowId}, null)
        }

        await controller.onHashChange({
            hashString: '/reference/Neo.button.Split',
            search    : 'producer=native',
            windowId
        }, null);

        await controller.onHashChange({
            hashString: '/reference/Neo.button.Split/config/iconPosition',
            search    : 'producer=legacy',
            windowId
        }, null);

        await controller.onHashChange({
            hashString: '/reference/Neo.button.Split/config/iconPosition',
            windowId
        }, null);

        expect(calls).toEqual([
            {classId: null, kind: null, memberId: null, search: '?producer=native&protected=1'},
            {classId: null, kind: null, memberId: null, search: '?producer=native&protected=1'},
            {classId: null, kind: null, memberId: null, search: '?producer=native&protected=1'},
            {classId: 'Neo.button.Split', kind: undefined, memberId: undefined, producer: 'native', search: 'producer=native'},
            {classId: 'Neo.button.Split', kind: 'config', memberId: 'iconPosition', producer: 'legacy', search: 'producer=legacy'},
            {classId: 'Neo.button.Split', kind: 'config', memberId: 'iconPosition', producer: 'native', search: '?producer=native&protected=1'}
        ])
    } finally {
        controller.destroy();
        if (previousWindowConfigs === undefined) {
            delete Neo.windowConfigs
        } else {
            Neo.windowConfigs = previousWindowConfigs
        }
    }
});

test('HostController restores legacy Docs on empty hash Back and applies deterministic withdrawal fallback when disabled', async () => {
    const
        selected  = [],
        routed    = [],
        windowId  = 'docs-host-routing-test',
        cards     = {layout: {set activeIndex(value) {selected.push(value)}}},
        component = {
            initialRoute : '',
            isConstructed: true
        },
        controller = Neo.create(HostController, {component, windowId});

    controller.getReference = ref => ref === 'reader-cards' ? cards : null;

    const previousWindowConfigs = Neo.windowConfigs,
          previousSetRoute      = Neo.Main.setRoute;

    Neo.Main.setRoute = payload => {routed.push(payload)};

    try {
        await controller.ready();
        Neo.windowConfigs = {...previousWindowConfigs, [windowId]: {disableDocsPreview: false}};

        // Navigating to preview selects card 1; returning via Back to bare /docs/index.html emits '' -> card 0
        await controller.onHashChange({hashString: '/reference/Neo.button.Base', windowId}, null);
        await controller.onHashChange({hashString: '', windowId}, {hashString: '/reference/Neo.button.Base', windowId});

        expect(selected.slice(-2)).toEqual([1, 0]);

        // Withdrawal fallback redirects #/reference/<ClassName> deterministically to /viewClass/<ClassName> on card 0
        Neo.windowConfigs[windowId] = {disableDocsPreview: true};
        await controller.onHashChange({hashString: '/reference/Neo.button.Split/config/iconPosition', windowId}, null);

        expect(selected.at(-1)).toBe(0);
        expect(routed.at(-1)).toEqual({value: '/viewClass/Neo.button.Split', windowId})
    } finally {
        controller.destroy();
        Neo.Main.setRoute = previousSetRoute;
        if (previousWindowConfigs === undefined) {
            delete Neo.windowConfigs
        } else {
            Neo.windowConfigs = previousWindowConfigs
        }
    }
});
