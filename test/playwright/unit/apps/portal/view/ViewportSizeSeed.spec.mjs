import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'PortalViewportSizeSeedTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Viewport       from '../../../../../../apps/portal/view/Viewport.mjs';

const appName = 'PortalViewportSizeSeedTest';

let originalViewportWidth,
    originalWindowConfigs;

test.beforeEach(() => {
    originalViewportWidth = Neo.config.viewportWidth;
    originalWindowConfigs = Neo.windowConfigs
});

test.afterEach(() => {
    if (originalViewportWidth === undefined) {
        delete Neo.config.viewportWidth
    } else {
        Neo.config.viewportWidth = originalViewportWidth
    }

    Neo.windowConfigs = originalWindowConfigs
});

/**
 * @summary Builds the Portal Viewport unmounted; the seed lives in `construct()`, so mounting adds nothing.
 * @param {Object} [config={}]
 * @returns {Portal.view.Viewport}
 */
function createViewport(config={}) {
    return Neo.create(Viewport, {
        appName,
        applyBodyCls: false,
        autoMount   : false,
        parentId    : 'document.body',
        ...config
    })
}

test.describe('Portal Viewport seeds `size` from the boot-time viewport width (#24265)', () => {
    test('a phone-width boot measure resolves to x-small before any resize report', () => {
        Neo.config.viewportWidth = 390;

        const viewport = createViewport();

        expect(viewport.size).toBe('x-small');
        expect(viewport.stateProvider.getData('size')).toBe('x-small')
    });

    test('a desktop-width boot measure resolves to large', () => {
        Neo.config.viewportWidth = 1440;

        const viewport = createViewport();

        expect(viewport.size).toBe('large')
    });

    test('an explicit size config wins over the seed', () => {
        Neo.config.viewportWidth = 390;

        const viewport = createViewport({size: 'medium'});

        expect(viewport.size).toBe('medium')
    });

    test('a missing measure leaves size unset (pre-seed behavior)', () => {
        delete Neo.config.viewportWidth;

        const viewport = createViewport();

        expect(viewport.size).toBeNull()
    });

    test('a per-window config wins over the shared boot config in multi-window sessions', () => {
        Neo.config.viewportWidth = 1440;
        Neo.windowConfigs = {987: {viewportWidth: 390}};

        const viewport = createViewport({windowId: 987});

        expect(viewport.size).toBe('x-small')
    });

    test('a zero viewportWidth leaves size unset for hidden or detached windows', () => {
        Neo.config.viewportWidth = 0;

        const viewport = createViewport();

        expect(viewport.size).toBeNull()
    });

    test('the 640 / 641 px breakpoint boundary resolves cleanly between x-small and small', () => {
        Neo.config.viewportWidth = 640;
        const phoneViewport = createViewport();

        Neo.config.viewportWidth = 641;
        const smallViewport = createViewport();

        expect(phoneViewport.size).toBe('x-small');
        expect(smallViewport.size).toBe('small')
    });

    test('a subsequent resize event updates a seeded viewport size', () => {
        Neo.config.viewportWidth = 390;

        const viewport = createViewport();

        expect(viewport.size).toBe('x-small');

        viewport.onResize({
            borderBoxSize: {inlineSize: 1200},
            id           : viewport.id
        });

        expect(viewport.size).toBe('medium');
        expect(viewport.stateProvider.getData('size')).toBe('medium')
    })
});
