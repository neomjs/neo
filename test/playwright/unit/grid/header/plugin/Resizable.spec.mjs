import {setup} from '../../../../setup.mjs';

const appName = 'GridHeaderPluginResizableTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../../src/Neo.mjs';
import * as core       from '../../../../../../src/core/_export.mjs';
import Collection      from '../../../../../../src/collection/Base.mjs';
import InstanceManager from '../../../../../../src/manager/Instance.mjs';
import GridSortZone    from '../../../../../../src/draggable/grid/header/toolbar/SortZone.mjs';
import HeaderButton    from '../../../../../../src/grid/header/Button.mjs';
import HeaderToolbar   from '../../../../../../src/grid/header/Toolbar.mjs';
import ResizablePlugin from '../../../../../../src/grid/header/plugin/Resizable.mjs';

/**
 * @summary Guards `neo-is-resizing`, `SortZone#isResortable()`, and Escape geometry rollback
 * in `Neo.grid.header.plugin.Resizable` without mutating `toolbar.dragResortable`.
 */

/**
 * Creates a real grid header toolbar + SortZone + header button with `Neo.grid.header.plugin.Resizable`.
 * @param {Object}  [options]
 * @param {Boolean} [options.dragResortable=true]
 * @param {Object}  [options.firstColumn]
 * @returns {Promise<Object>}
 */
async function createHarness({dragResortable=true, firstColumn={dataField: 'col1', text: 'Col 1', width: 160}} = {}) {
    const columnPositions = Neo.create(Collection, {
        keyProperty: 'dataField',
        items      : [
            {dataField: 'col1', width: 160, x: 0},
            {dataField: 'col2', width: 140, x: 160}
        ]
    });

    let groupProjects = 0,
        refreshes     = 0;

    const body = {
        availableWidth: 300,
        columnPositions,
        items         : [{}],
        refreshColumns() {
            refreshes++
        },
        set(values) {
            Object.assign(this, values)
        },
        setSilent(values) {
            Object.assign(this, values)
        },
        updateCellPositions(dataField, newWidth) {
            const col   = columnPositions.get(dataField),
                  delta = newWidth - col.width;

            col.width = newWidth;
            columnPositions.get('col2').x += delta;
            this.availableWidth += delta
        }
    };

    const gridContainer = {
        body,
        getAriaColumnOffset: () => 0,
        headerWrapper      : {
            getToolbars: () => [toolbar],
            groupRow   : {
                project() {
                    groupProjects++
                }
            }
        }
    };

    const toolbar = Neo.create({
        module  : HeaderToolbar,
        appName,
        dragResortable,
        gridContainer,
        sortZone: {id: 'placeholder-grid-sort-zone', adjustItemCls() {}, destroy() {}},
        items   : [
            firstColumn,
            {dataField: 'col2', text: 'Col 2', width: 140}
        ]
    });

    const sortZone = Neo.create(GridSortZone, {appName, owner: toolbar});

    toolbar.sortZone = sortZone;

    await toolbar.timeout(20);

    const [button] = toolbar.items,
          plugin   = button.getPlugin('plugin-grid-header-resizable'),
          vdom     = button.getVdomRoot(),
          rect     = {bottom: 32, height: 32, left: 0, right: 160, top: 0, width: 160},
          bodyRect = {bottom: 600, height: 600, left: 0, right: 1000, top: 0, width: 1000};

    plugin.addBodyCursorCls    = Neo.emptyFn;
    plugin.removeBodyCursorCls = Neo.emptyFn;
    plugin.currentNodeName     = 'right';

    plugin.dragZone = {
        id       : 'mock-grid-resize-drag-zone',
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
            cls    : button.cls,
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
        body,
        button,
        columnPositions,
        dragStartData,
        getStats: () => ({groupProjects, refreshes}),
        plugin,
        sortZone,
        toolbar
    }
}

test.describe('Neo.grid.header.plugin.Resizable lifecycle and Escape rollback', () => {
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

    test('Escape (onDragCancel) restores a fixed column width and syncs body columnPositions back', async () => {
        const harness = await createHarness();
        toolbar       = harness.toolbar;

        harness.plugin.onDragStart(harness.dragStartData);
        harness.plugin.onDragMove({clientX: 240, clientY: 16});

        expect(harness.button.width).toBe(240);
        expect(harness.button.wrapperStyle.width).toBe('240px');
        expect(harness.columnPositions.get('col1').width).toBe(240);
        expect(harness.columnPositions.get('col2').x).toBe(240);
        expect(harness.body.availableWidth).toBe(380);

        harness.plugin.onDragCancel();

        expect(harness.button.width).toBe(160);
        expect(harness.button.flex).toBe('none');
        expect(harness.button.wrapperStyle.width).toBe('160px');
        expect(harness.button.wrapperStyle.flex).toBe('none');

        await toolbar.timeout(20);

        expect(harness.columnPositions.get('col1').width).toBe(160);
        expect(harness.columnPositions.get('col2').x).toBe(160);
        expect(harness.body.availableWidth).toBe(300);
        expect(harness.getStats().refreshes).toBeGreaterThan(0);
        expect(harness.getStats().groupProjects).toBeGreaterThan(1)
    });

    test('Escape (onDragCancel) restores a flex column back to flex with no pinned inline width', async () => {
        const harness = await createHarness({
            firstColumn: {dataField: 'col1', flex: 1, text: 'Col 1', width: null}
        });
        toolbar = harness.toolbar;

        harness.button.wrapperStyle = {flex: '1 1 0%'};

        harness.plugin.onDragStart(harness.dragStartData);
        harness.plugin.onDragMove({clientX: 240, clientY: 16});

        expect(harness.button.flex).toBe('none');
        expect(harness.button.width).toBe(240);
        expect(harness.button.wrapperStyle.flex).toBe('none');
        expect(harness.button.wrapperStyle.width).toBe('240px');

        harness.plugin.onDragCancel();

        expect(harness.button.flex).toBe(1);
        expect(harness.button.width).toBeNull();
        expect(harness.button.wrapperStyle.flex).toBe('1 1 0%');
        expect(harness.button.wrapperStyle.width).toBeNull()
    });

    test('re-entrant onDragStart mid-drag preserves the original geometry snapshot for Escape rollback', async () => {
        const harness = await createHarness();
        toolbar       = harness.toolbar;

        harness.plugin.onDragStart(harness.dragStartData);
        const firstController = harness.plugin.resizeAbortController;

        harness.plugin.onDragMove({clientX: 240, clientY: 16});
        expect(harness.button.width).toBe(240);

        // Re-entrant start while already active must be ignored and keep original width 160
        harness.plugin.onDragStart(harness.dragStartData);
        expect(harness.plugin.resizeAbortController).toBe(firstController);

        harness.plugin.onDragCancel();

        expect(harness.button.width).toBe(160);
        expect(harness.button.wrapperStyle.width).toBe('160px');

        await toolbar.timeout(20);

        expect(harness.columnPositions.get('col1').width).toBe(160)
    });

    test('early onDragEnd before proxy creation cancels, restores geometry, and clears neo-is-resizing', async () => {
        const harness = await createHarness();
        toolbar       = harness.toolbar;

        harness.plugin.onDragStart(harness.dragStartData);
        harness.plugin.onDragMove({clientX: 220, clientY: 16});
        harness.plugin.dragZone.dragProxy = null;
        harness.plugin.onDragEnd({});

        expect(harness.button.width).toBe(160);
        expect(harness.plugin.resizeAbortController).toBeNull();

        await toolbar.timeout(25);

        expect(harness.columnPositions.get('col1').width).toBe(160);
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
                  sortZone      : {id: 'mock-grid-detached-sort-zone', adjustItemCls() {}, destroy() {}}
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
