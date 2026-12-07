import {setup} from '../../setup.mjs';

const appName = 'DomAccessWaitForNextFrameTest';

setup({
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import DomUtils       from '../../../../src/main/DomUtils.mjs';

const importDocument = globalThis.document,
      importAccess   = Neo.main.DomAccess;

globalThis.document = {addEventListener() {}, getElementById() { return null }};
if (importAccess?.className !== 'Neo.main.DomAccess') delete Neo.main.DomAccess;
const {default: DomAccess} = await import('../../../../src/main/DomAccess.mjs');
globalThis.document = importDocument;
Neo.main.DomAccess  = importAccess;

test.describe('Neo.main.DomAccess#waitForNextFrame', () => {
    test('resolves true when requestAnimationFrame fires before the timer dam', async () => {
        const originalRaf    = globalThis.requestAnimationFrame,
              originalCancel = globalThis.cancelAnimationFrame;

        let rafCallback = null,
            cancelledId = null;

        globalThis.requestAnimationFrame = cb => {
            rafCallback = cb;
            return 42
        };
        globalThis.cancelAnimationFrame = id => {
            cancelledId = id
        };

        try {
            const pending = DomAccess.waitForNextFrame({budgetMs: 100});

            expect(typeof rafCallback).toBe('function');
            rafCallback(16.67);

            expect(await pending).toBe(true);
            expect(cancelledId).toBeNull()
        } finally {
            originalRaf    === undefined ? delete globalThis.requestAnimationFrame : globalThis.requestAnimationFrame = originalRaf;
            originalCancel === undefined ? delete globalThis.cancelAnimationFrame  : globalThis.cancelAnimationFrame  = originalCancel
        }
    });

    test('resolves false and cancels the pending rAF when the timer dam fires in a starved document', async () => {
        const originalRaf    = globalThis.requestAnimationFrame,
              originalCancel = globalThis.cancelAnimationFrame;

        let cancelledId = null;

        globalThis.requestAnimationFrame = () => 99;
        globalThis.cancelAnimationFrame  = id => {
            cancelledId = id
        };

        try {
            expect(await DomAccess.waitForNextFrame({budgetMs: 15})).toBe(false);
            expect(cancelledId).toBe(99)
        } finally {
            originalRaf    === undefined ? delete globalThis.requestAnimationFrame : globalThis.requestAnimationFrame = originalRaf;
            originalCancel === undefined ? delete globalThis.cancelAnimationFrame  : globalThis.cancelAnimationFrame  = originalCancel
        }
    });

    test('resolves false immediately when requestAnimationFrame is unavailable', async () => {
        const originalRaf = globalThis.requestAnimationFrame;

        delete globalThis.requestAnimationFrame;

        try {
            expect(await DomAccess.waitForNextFrame({budgetMs: 50})).toBe(false)
        } finally {
            originalRaf !== undefined && (globalThis.requestAnimationFrame = originalRaf)
        }
    })
});
