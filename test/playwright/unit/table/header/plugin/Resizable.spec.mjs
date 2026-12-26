import {setup} from '../../../../setup.mjs';

const appName = 'TableHeaderPluginResizableTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../../src/Neo.mjs';
import * as core       from '../../../../../../src/core/_export.mjs';
import InstanceManager from '../../../../../../src/manager/Instance.mjs';
import TableSortZone   from '../../../../../../src/draggable/table/header/toolbar/SortZone.mjs';
import HeaderButton    from '../../../../../../src/table/header/Button.mjs';
import HeaderToolbar   from '../../../../../../src/table/header/Toolbar.mjs';
import ResizablePlugin from '../../../../../../src/table/header/plugin/Resizable.mjs';

/**
 * @summary Guards `neo-is-resizing`, `SortZone#isResortable()`, and Escape geometry rollback
 * in `Neo.table.header.plugin.Resizable` without mutating `toolbar.dragResortable`.
 */

/**
 * Creates a real table header toolbar + SortZone + header buttons with `Neo.table.header.plugin.Resizable`.
 * @param {Object}  [options]
 * @param {Boolean} [options.dragResortable=true]
 * @param {Object}  [options.firstColumn]
 * @returns {Promise<Object>}
 */
async function createHarness({dragResortable=true, firstColumn={dataField: 'col1', dock: 'left', text: 'Col 1', width: 160}} = {}) {
    let bodyRefreshes = 0;

    const parentContainer = {
        id  : 'mock-table-container',
        body: {
            store: {getCount: () => 2},
            createViewData() {
                bodyRefreshes++
            }
        }
    };

    const toolbar = Neo.create({
        module: HeaderToolbar,
        appName,
        dragResortable,
        items : [
            firstColumn,
            {dataField: 'col2', dock: 'left', text: 'Col 2', width: 200}
        ]
    });

    toolbar.parentComponent = parentContainer;

    const sortZone = Neo.create(TableSortZone, {appName, owner: toolbar});

    toolbar.sortZone = sortZone;

    await toolbar.timeout(20);

    const [button, secondButton] = toolbar.items,
          plugin                 = button.getPlugin('plugin-table-header-resizable'),
          vdom                   = button.getVdomRoot(),
          rect                   = {bottom: 32, height: 32, left: 0, right: 160, top: 0, width: 160},
          bodyRect               = {bottom: 600, height: 600, left: 0, right: 1000, top: 0, width: 1000};

    plugin.addBodyCursorCls    = Neo.emptyFn;
    plugin.removeBodyCursorCls = Neo.emptyFn;
    plugin.currentNodeName     = 'right';

    plugin.dragZone = {
        id       : 'mock-table-resize-drag-zone',
        dragProxy: {
            style       : {width: '160px'},
            wrapperStyle: {height: '32px', left: '0px', position: 'absolute', top: '0px', transform: 'none', width: '160px'}
        },
        destroy() {},
        dragEnd() {},
        dragStart() {},
        onDragCancel() {
            plugin.onDragCancel();
            this.dragProxy = null
        }
    };

    const dragStartData = {
        path: [{
            cls    : vdom.cls,
            id     : vdom.id,
            rect,
            tagName: 'button'
        }, {
            cls    : [],
            id     : 'document.body',
            rect   : bodyRect,
            tagName: 'body'
        }]
    };

    return {
        button,
        dragStartData,
        getBodyRefreshes: () => bodyRefreshes,
        plugin,
        secondButton,
        sortZone,
        toolbar
    }
}

test.describe('Neo.table.header.plugin.Resizable lifecycle and Escape rollback', () => {
    let toolbar;

    test.afterEach(() => {
        toolbar?.destroy();
        toolbar = null
    });

    test('refused start (suspended) adds no neo-is-resizing, keeps SortZone resortable, and never mutates dragResortable', async () => {
        const harness = await createHarness({dragResortable: true});
        toolbar       = harness.toolbar;

        harness.plugin.suspended = true;
        harness.plugin.onDragStart(harness.dragStartData);

        expect(toolbar.cls).not.toContain('neo-is-resizing');
        expect(toolbar.dragResortable).toBe(true);
        expect(harness.sortZone.isResortable()).toBe(true);
        expect(harness.plugin.resizeAbortController).toBeNull();
        expect(harness.plugin.initialGeometry).toBeNull()
    });

    for (const initialResortable of [true, false]) {
        test(`onDragCancel clears neo-is-resizing, restores SortZone#isResortable(), and never mutates dragResortable (${initialResortable})`, async () => {
            const harness = await createHarness({dragResortable: initialResortable});
            toolbar       = harness.toolbar;

            harness.plugin.onDragStart(harness.dragStartData);

            expect(toolbar.cls).toContain('neo-is-resizing');
            expect(toolbar.dragResortable).toBe(initialResortable);
            expect(harness.sortZone.isResortable()).toBe(false);

            harness.plugin.onDragCancel();

            expect(harness.plugin.resizeAbortController).toBeNull();
            expect(toolbar.dragResortable).toBe(initialResortable);

            await toolbar.timeout(25);

            expect(toolbar.cls).not.toContain('neo-is-resizing');
            expect(toolbar.dragResortable).toBe(initialResortable);
            expect(harness.sortZone.isResortable()).toBe(initialResortable)
        });

        test(`suspending during an active resize cancels, clears neo-is-resizing, and never mutates dragResortable (${initialResortable})`, async () => {
            const harness = await createHarness({dragResortable: initialResortable});
            toolbar       = harness.toolbar;

            harness.plugin.onDragStart(harness.dragStartData);
            expect(harness.sortZone.isResortable()).toBe(false);

            harness.plugin.suspended = true;

            expect(harness.plugin.resizeAbortController).toBeNull();
            expect(toolbar.dragResortable).toBe(initialResortable);

            await toolbar.timeout(25);

            expect(toolbar.cls).not.toContain('neo-is-resizing');
            expect(toolbar.dragResortable).toBe(initialResortable);
            expect(harness.sortZone.isResortable()).toBe(initialResortable)
        });

        test(`onDragEnd holds neo-is-resizing through drag:end settle, then releases it without touching dragResortable (${initialResortable})`, async () => {
            const harness = await createHarness({dragResortable: initialResortable});
            toolbar       = harness.toolbar;

            harness.plugin.onDragStart(harness.dragStartData);
            harness.plugin.onDragMove({clientX: 220, clientY: 16});
            harness.plugin.onDragEnd({});

            // Still marked immediately so SortZone hearing the same drag:end sees isResortable() === false
            expect(toolbar.cls).toContain('neo-is-resizing');
            expect(harness.sortZone.isResortable()).toBe(false);
            expect(toolbar.dragResortable).toBe(initialResortable);

            await toolbar.timeout(25);

            expect(toolbar.cls).not.toContain('neo-is-resizing');
            expect(toolbar.dragResortable).toBe(initialResortable);
            expect(harness.sortZone.isResortable()).toBe(initialResortable);
            expect(harness.button.width).toBe(220)
        })
    }

    test('Escape (onDragCancel) restores an explicitly sized docked column width, wrapperStyle, and sibling dock offset', async () => {
        const harness = await createHarness();
        toolbar       = harness.toolbar;

        expect(harness.secondButton.wrapperStyle.left).toBe('161px');

        harness.plugin.onDragStart(harness.dragStartData);
        harness.plugin.onDragMove({clientX: 240, clientY: 16});

        expect(harness.button.width).toBe(240);
        expect(harness.button.wrapperStyle.width).toBe('240px');
        expect(harness.button.wrapperStyle.minWidth).toBe('240px');
        expect(harness.button.wrapperStyle.maxWidth).toBe('240px');
        expect(harness.secondButton.wrapperStyle.left).toBe('241px');
        expect(harness.getBodyRefreshes()).toBe(1);

        harness.plugin.onDragCancel();

        expect(harness.button.width).toBe(160);
        expect(harness.button.wrapperStyle.width).toBe('160px');
        expect(harness.button.wrapperStyle.minWidth).toBeNull();
        expect(harness.button.wrapperStyle.maxWidth).toBeNull();
        expect(harness.button.wrapperStyle.left).toBe('0px');
        expect(harness.secondButton.wrapperStyle.left).toBe('161px');
        expect(harness.getBodyRefreshes()).toBe(2)
    });

    test('Escape (onDragCancel) restores a content-sized column back to unset width and wrapperStyle constraints', async () => {
        const harness = await createHarness({
            firstColumn: {dataField: 'col1', text: 'Col 1'}
        });
        toolbar = harness.toolbar;

        expect(harness.button.width).toBeNull();

        harness.plugin.onDragStart(harness.dragStartData);
        harness.plugin.onDragMove({clientX: 240, clientY: 16});

        expect(harness.button.width).toBe(240);
        expect(harness.button.wrapperStyle.width).toBe('240px');
        expect(harness.button.wrapperStyle.minWidth).toBe('240px');
        expect(harness.button.wrapperStyle.maxWidth).toBe('240px');

        harness.plugin.onDragCancel();

        expect(harness.button.width).toBeNull();
        expect(harness.button.wrapperStyle.width).toBeNull();
        expect(harness.button.wrapperStyle.minWidth).toBeNull();
        expect(harness.button.wrapperStyle.maxWidth).toBeNull()
    });

    test('re-entrant onDragStart mid-drag preserves the original geometry snapshot for Escape rollback', async () => {
        const harness = await createHarness();
        toolbar       = harness.toolbar;

        harness.plugin.onDragStart(harness.dragStartData);
        const firstController = harness.plugin.resizeAbortController;

        harness.plugin.onDragMove({clientX: 240, clientY: 16});
        expect(harness.button.width).toBe(240);

        harness.plugin.onDragStart(harness.dragStartData);
        expect(harness.plugin.resizeAbortController).toBe(firstController);

        harness.plugin.onDragCancel();

        expect(harness.button.width).toBe(160);
        expect(harness.button.wrapperStyle.width).toBe('160px');
        expect(harness.secondButton.wrapperStyle.left).toBe('161px')
    });

    test('early onDragEnd before proxy creation cancels, restores geometry, and clears neo-is-resizing', async () => {
        const harness = await createHarness();
        toolbar       = harness.toolbar;

        harness.plugin.onDragStart(harness.dragStartData);
        harness.plugin.onDragMove({clientX: 220, clientY: 16});
        harness.plugin.dragZone.dragProxy = null;
        harness.plugin.onDragEnd({});

        expect(harness.button.width).toBe(160);
        expect(harness.secondButton.wrapperStyle.left).toBe('161px');
        expect(harness.plugin.resizeAbortController).toBeNull();

        await toolbar.timeout(25);

        expect(toolbar.cls).not.toContain('neo-is-resizing');
        expect(harness.sortZone.isResortable()).toBe(true)
    });

    test('spurious onDragEnd without an active gesture leaves toolbar and column state untouched', async () => {
        const harness = await createHarness({dragResortable: false});
        toolbar       = harness.toolbar;

        harness.plugin.onDragEnd({});
        await toolbar.timeout(25);

        expect(toolbar.dragResortable).toBe(false);
        expect(toolbar.cls).not.toContain('neo-is-resizing');
        expect(harness.button.width).toBe(160)
    });

    test('destroying toolbar before the 10ms settle resolves does not throw or reject', async () => {
        const harness    = await createHarness(),
              rejections = [],
              onReject   = err => rejections.push(err);

        toolbar = harness.toolbar;
        process.on('unhandledRejection', onReject);

        try {
            harness.plugin.onDragStart(harness.dragStartData);
            harness.plugin.onDragEnd({});

            toolbar.destroy();
            toolbar = null;

            await new Promise(resolve => setTimeout(resolve, 30));

            expect(rejections).toEqual([])
        } finally {
            process.off('unhandledRejection', onReject)
        }
    });

    test('destroying detached toolbar before 10ms settle does not call removeCls on destroyed toolbar', async () => {
        const harness         = await createHarness(),
              detachedToolbar = Neo.create({
                  module        : HeaderToolbar,
                  appName,
                  dragResortable: true,
                  sortZone      : {id: 'mock-table-detached-sort-zone', adjustItemCls() {}, destroy() {}}
              });

        let removeClsCalls = 0;

        detachedToolbar.removeCls = () => {
            removeClsCalls++
        };

        toolbar                        = harness.toolbar;
        harness.button.parentComponent = detachedToolbar;

        harness.plugin.onDragStart(harness.dragStartData);
        harness.plugin.onDragEnd({});

        detachedToolbar.destroy();

        await new Promise(resolve => setTimeout(resolve, 30));

        expect(removeClsCalls).toBe(0)
    });

    test('back-to-back resize within 10ms keeps neo-is-resizing active throughout the second gesture', async () => {
        const harness = await createHarness();
        toolbar       = harness.toolbar;

        harness.plugin.onDragStart(harness.dragStartData);
        harness.plugin.onDragEnd({});

        // Start a second gesture before the 10ms settle timer from gesture 1 fires
        harness.plugin.onDragStart(harness.dragStartData);
        await toolbar.timeout(25);

        expect(toolbar.cls).toContain('neo-is-resizing');
        expect(harness.sortZone.isResortable()).toBe(false);
        expect(toolbar.dragResortable).toBe(true);

        harness.plugin.onDragEnd({});
        await toolbar.timeout(25);

        expect(toolbar.cls).not.toContain('neo-is-resizing');
        expect(harness.sortZone.isResortable()).toBe(true)
    })
});
