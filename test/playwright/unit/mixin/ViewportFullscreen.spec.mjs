/**
 * @file test/playwright/unit/mixin/ViewportFullscreen.spec.mjs
 * @summary Unit tests for `Neo.mixin.ViewportFullscreen` covering instant `keepFixed: false` expansion
 * under reduced motion and missing/zero origin rects, lossless restoration of all seven transition-managed
 * inline style keys, early reversal before `getDomRect()` resolves, and safe transition cleanup.
 */
import {setup} from '../../setup.mjs';

const appName = 'ViewportFullscreenUnitTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: false,
        unitTestMode           : true,
        useDomApiRenderer      : false
    },
    appConfig: {
        name: appName
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Component          from '../../../../src/component/Base.mjs';
import ViewportFullscreen from '../../../../src/mixin/ViewportFullscreen.mjs';

const ORIGINAL_STYLES = {
    height       : '420px',
    left         : '16px',
    outlineOffset: '4px',
    overflow     : 'clip',
    position     : 'relative',
    top          : '12px',
    width        : '760px',
    zIndex       : '5'
};

const CLEARED_STYLES = {
    height       : null,
    left         : null,
    outlineOffset: '4px',
    overflow     : null,
    position     : null,
    top          : null,
    width        : null,
    zIndex       : null
};

class FullscreenHost extends Component {
    static config = {
        className: 'Test.Unit.Mixin.ViewportFullscreenHost',
        mixins   : [ViewportFullscreen]
    }
}

FullscreenHost = Neo.setupClass(FullscreenHost);

test.describe('Neo.mixin.ViewportFullscreen', () => {
    let host;

    function createHost(overrides={}) {
        host = Neo.create(FullscreenHost, {
            appName,
            style   : {...ORIGINAL_STYLES},
            windowId: 1,
            ...overrides
        });
        host.mounted = true;
        return host
    }

    function readStyles(instance) {
        let style = instance.getVdomRoot().style || {};

        return {
            height       : style.height ?? null,
            left         : style.left ?? null,
            outlineOffset: style.outlineOffset ?? null,
            overflow     : style.overflow ?? null,
            position     : style.position ?? null,
            top          : style.top ?? null,
            width        : style.width ?? null,
            zIndex       : style.zIndex ?? null
        }
    }

    test.afterEach(() => {
        Neo.config.prefersReducedMotion = false;
        host?.destroy();
        host = null
    });

    test('snapshots and restores all seven inline keys on keepFixed: false under prefersReducedMotion', async () => {
        Neo.config.prefersReducedMotion = true;
        createHost();

        await host.transitionViewportFullscreen({fullscreen: true, keepFixed: false});

        expect(host.isViewportFullscreenActive()).toBe(true);
        expect(readStyles(host)).toEqual(CLEARED_STYLES);

        await host.transitionViewportFullscreen({fullscreen: false, keepFixed: false});

        expect(host.isViewportFullscreenActive()).toBe(false);
        expect(readStyles(host)).toEqual(ORIGINAL_STYLES)
    });

    test('snapshots and restores all seven inline keys on keepFixed: false when getDomRect() returns null or zero rect', async () => {
        createHost();

        for (let missingRect of [null, {height: 0, width: 0, x: 0, y: 0}]) {
            host.getDomRect = async () => missingRect;

            await host.transitionViewportFullscreen({fullscreen: true, keepFixed: false});

            expect(host.isViewportFullscreenActive()).toBe(true);
            expect(readStyles(host)).toEqual(CLEARED_STYLES);

            await host.transitionViewportFullscreen({fullscreen: false, keepFixed: false});

            expect(host.isViewportFullscreenActive()).toBe(false);
            expect(readStyles(host)).toEqual(ORIGINAL_STYLES)
        }
    });

    test('preserves all seven pre-existing inline keys when collapse cancels expand before getDomRect() resolves', async () => {
        createHost();

        let resolveRect;
        host.getDomRect = () => new Promise(resolve => {
            resolveRect = resolve
        });

        let expandPromise = host.transitionViewportFullscreen({fullscreen: true, keepFixed: false});

        await host.transitionViewportFullscreen({fullscreen: false, keepFixed: false});

        expect(host.isViewportFullscreenActive()).toBe(false);
        expect(readStyles(host)).toEqual(ORIGINAL_STYLES);

        // Resolving the superseded rect measurement must be ignored without mutating styles.
        resolveRect({height: 420, width: 760, x: 16, y: 12});
        await expandPromise;

        expect(host.isViewportFullscreenActive()).toBe(false);
        expect(readStyles(host)).toEqual(ORIGINAL_STYLES)
    });

    test('clearViewportFullscreenTransition leaves untouched inline keys intact when inactive and restores them when active', async () => {
        Neo.config.prefersReducedMotion = true;
        createHost();

        host.clearViewportFullscreenTransition();
        expect(readStyles(host)).toEqual(ORIGINAL_STYLES);

        await host.transitionViewportFullscreen({fullscreen: true, keepFixed: false});
        expect(readStyles(host)).toEqual(CLEARED_STYLES);

        host.clearViewportFullscreenTransition();
        expect(host.isViewportFullscreenActive()).toBe(false);
        expect(readStyles(host)).toEqual(ORIGINAL_STYLES)
    })
});
