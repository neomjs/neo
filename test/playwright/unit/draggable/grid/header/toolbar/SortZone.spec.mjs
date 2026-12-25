import {setup} from '../../../../../setup.mjs';

const appName = 'GridHeaderSortZoneTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../../src/core/_export.mjs';
import Component      from '../../../../../../../src/component/Base.mjs';
import SortZone       from '../../../../../../../src/draggable/grid/header/toolbar/SortZone.mjs';
import GridContainer  from '../../../../../../../src/grid/Container.mjs';

/**
 * @summary Regression coverage for Neo.draggable.grid.header.toolbar.SortZone multi-body resolution.
 *
 * Once the grid split into separate locked-start / center / locked-end bodies, the SortZone could
 * no longer assume a single `grid.body`: locked-column cells live in the start / end body. The
 * `gridBody` getter resolves the body paired with the dragged toolbar via its `layoutLock` region,
 * read off the durable `gridContainer` back-reference.
 */
test.describe('Neo.draggable.grid.header.toolbar.SortZone', () => {
    test('the extent sentinel reaches the DOM before inherited drag start can lift items', async () => {
        const
            parent     = Object.getPrototypeOf(SortZone.prototype),
            descriptor = Object.getOwnPropertyDescriptor(parent, 'dragStart'),
            rendered   = Promise.withResolvers(),
            // Owner-content space: the base converts the rects before it publishes them
            itemRects  = [{x: 312, y: 0, width: 110}, {x: 422, y: 0, width: 110}],
            before     = itemRects.map(rect => ({...rect})),
            owner      = {vdom: {cn: []}, promiseUpdate: () => rendered.promise},
            zone       = {clampProxyToGroup: async () => {}, dragStartScrollLeft: 412, itemRects, owner, ownerRect: {x: 150}};

        let inheritedStarted = false, starting;

        Object.defineProperty(parent, 'dragStart', {
            configurable: true,
            value       : async () => {inheritedStarted = true}
        });

        try {
            starting = SortZone.prototype.dragStart.call(zone, {});
            await Promise.resolve();

            expect(inheritedStarted, 'the proxy and item lift wait for the overflow-preserving node').toBe(false);
            expect(owner.vdom.cn).toEqual([{
                cls  : ['neo-sortzone-extent-sentinel'],
                style: {height: '1px', left: '531px', position: 'absolute', top: 0, width: '1px'}
            }]);
            expect(itemRects, 'the sentinel reads the converted rects and leaves them alone').toEqual(before);

            rendered.resolve();
            await starting;
            expect(inheritedStarted).toBe(true)
        } finally {
            rendered.resolve();
            try {
                await starting
            } finally {
                descriptor ? Object.defineProperty(parent, 'dragStart', descriptor) : delete parent.dragStart
            }
        }
    });

    test('an unscrolled drag start delegates without a sentinel render', async () => {
        const parent     = Object.getPrototypeOf(SortZone.prototype),
              descriptor = Object.getOwnPropertyDescriptor(parent, 'dragStart'),
              owner      = {vdom: {cn: []}, promiseUpdate: () => {throw new Error('unexpected sentinel render')}};
        let starts = 0;

        Object.defineProperty(parent, 'dragStart', {configurable: true, value: async () => {starts++}});

        try {
            await SortZone.prototype.dragStart.call({clampProxyToGroup: async () => {}, dragStartScrollLeft: 0, owner}, {});
            expect(starts).toBe(1);
            expect(owner.vdom.cn).toEqual([])
        } finally {
            descriptor ? Object.defineProperty(parent, 'dragStart', descriptor) : delete parent.dragStart
        }
    });

    test('gridBody resolves the region body via owner.layoutLock off owner.gridContainer', () => {
        const getGridBody   = Object.getOwnPropertyDescriptor(SortZone.prototype, 'gridBody').get,
              gridContainer = {bodyStart: 'startBody', body: 'centerBody', bodyEnd: 'endBody'},
              resolve       = layoutLock => getGridBody.call({owner: {gridContainer, layoutLock}});

        expect(resolve('start')).toBe('startBody');     // locked-start toolbar → bodyStart
        expect(resolve('end')).toBe('endBody');         // locked-end toolbar   → bodyEnd
        expect(resolve(null)).toBe('centerBody');       // center toolbar (no layoutLock) → body
        expect(resolve(undefined)).toBe('centerBody')   // center toolbar (unset) → body
    })

    test('getDropRegion maps the release x-coordinate to the target lock region (#9491 cross-toolbar)', () => {
        const getDropRegion = SortZone.prototype.getDropRegion,
              resolve        = (dropX, regionRects) => getDropRegion.call({}, dropX, regionRects),
              // locked-start body [0,100], center gap (100,300), locked-end body [300,400]
              regions        = {start: {left: 0, right: 100}, end: {left: 300, right: 400}};

        expect(resolve(50,  regions)).toBe('start');     // inside locked-start body → start region
        expect(resolve(200, regions)).toBe(null);        // center gap → unlocked
        expect(resolve(350, regions)).toBe('end');       // inside locked-end body → end region
        expect(resolve(0,   regions)).toBe('start');     // left boundary inclusive
        expect(resolve(400, regions)).toBe('end');       // right boundary inclusive

        // center-only grid (no locked start/end bodies present) → always center/unlocked
        const centerOnly = {start: null, end: null};
        expect(resolve(50,  centerOnly)).toBe(null);
        expect(resolve(350, centerOnly)).toBe(null)
    })

    test('a grouped header\'s pointer is past its group\'s first or last header, measured in content space', () => {
        // Q1 spans [0, 200) in content space, an ungrouped header follows at [200, 300)
        const zone = {
                  currentIndex    : 0,
                  getHeaderGroupId: index => ['q1', 'q1', null][index] ?? null,
                  itemRects       : [{x: 0, width: 100}, {x: 100, width: 100}, {x: 200, width: 100}],
                  ownerRect       : {x: 50},
                  scrollLeft      : 0
              },
              side = clientX => SortZone.prototype.groupOverflow.call(zone, clientX);

        expect(side(150)).toBe(0);  // over the second Q1 header
        expect(side(300)).toBe(1);  // over the ungrouped header
        expect(side(20)).toBe(-1);  // left of the toolbar, over another region

        // Scrolled by 100, the same pointer is over Q1 content the over-drag scrolls back into view
        zone.scrollLeft = 100;
        expect(side(20)).toBe(0);

        // An ungrouped header has no group to leave, and a move without a pointer x has no verdict
        zone.currentIndex = 2;
        expect(side(-500)).toBe(0);
        zone.currentIndex = 0;
        expect(side(undefined)).toBe(0)
    });

    test('a move before the gesture\'s own boundary arrives never walks a header to its group\'s edge (#20626)', async () => {
        const walks = [],
              zone  = {
                  boundaryContainerRect: null,
                  groupOverflow        : () => 1,
                  isResortable         : SortZone.prototype.isResortable,
                  isScrolling          : false,
                  itemRects            : null,
                  moveToGroupEdge      : side => walks.push(side),
                  owner                : {dragResortable: true}
              },
              move  = () => SortZone.prototype.onDragMove.call(zone, {clientX: 900, clientY: 10});

        // The start still waits on the main thread: the pointer past the edge switches nothing yet
        await move();
        expect(walks).toEqual([]);

        // The gesture's boundary has arrived: the next move walks
        zone.boundaryContainerRect = {bottom: 40, left: 0, right: 800, top: 0};
        await move();
        expect(walks).toEqual([1])
    });

    test('past its group\'s edge, a grouped header walks to that edge\'s slot and stops there (#20626)', () => {
        // Q1 holds slots 0 to 2, Q2 slots 3 to 5
        const switches = [],
              zone     = {
                  currentIndex    : 1,
                  getHeaderGroupId: index => ['q1', 'q1', 'q1', 'q2', 'q2', 'q2'][index] ?? null,
                  isOverDragging  : true,
                  lastInBoundX    : 10,
                  lastInBoundY    : 10,
                  switchItems     : (from, to) => switches.push([from, to])
              },
              walk     = side => SortZone.prototype.moveToGroupEdge.call(zone, side);

        walk(1);
        expect(switches).toEqual([[1, 2]]);
        expect(zone.currentIndex).toBe(2);
        expect(zone.isOverDragging, 'the walk ends an over-drag loop').toBe(false);
        expect(zone.lastInBoundX, 'the next move inside the group is not a duplicate').toBe(null);

        // Already at the last slot: a further move past the edge switches nothing
        walk(1);
        expect(switches).toHaveLength(1);

        walk(-1);
        expect(switches.slice(1)).toEqual([[2, 1], [1, 0]]);
        expect(zone.currentIndex).toBe(0)
    });

    test('a grouped header\'s proxy is clamped to the shown part of its group, at the current scroll (#20626)', async () => {
        const
            {DragDrop} = Neo.main.addon || {},
            sent       = [],
            // Q3 spans [0, 300) in content space, Q4 follows at [300, 600); the toolbar shows viewport x 50 to 450
            zone       = {
                appName              : 'clamp',
                boundaryContainerRect: {bottom: 90, height: 40, left: 50, right: 450, top: 50},
                currentIndex         : 1,
                getHeaderGroupId     : index => ['q3', 'q3', 'q3', 'q4', 'q4', 'q4'][index],
                itemRects            : [0, 100, 200, 300, 400, 500].map(x => ({x, width: 100})),
                ownerRect            : {x: 50},
                scrollLeft           : 0,
                windowId             : 7
            },
            clamp = () => SortZone.prototype.clampProxyToGroup.call(zone);

        Neo.ns('Neo.main.addon', true).DragDrop = {setConfigs: async configs => {sent.push(configs)}};

        try {
            await clamp();
            expect(sent.pop()).toEqual({
                appName              : 'clamp',
                boundaryContainerRect: {bottom: 90, height: 40, left: 50, right: 350, top: 50, width: 300, x: 50, y: 50},
                windowId             : 7
            });

            // Scrolled by 200, Q3's last header is all the toolbar still shows of the group
            zone.scrollLeft = 200;
            await clamp();
            expect(sent.pop().boundaryContainerRect).toMatchObject({left: 50, right: 150, width: 100});

            // Scrolled by 250, the toolbar shows 50 px of Q3, less than the 100 px proxy: the bound grows to the left,
            // where Q3 continues under the toolbar's edge, and never into Q4
            zone.scrollLeft = 250;
            await clamp();
            expect(sent.pop().boundaryContainerRect).toMatchObject({left: 0, right: 100, width: 100});

            // Q4 runs past the toolbar's right edge: the toolbar's edge bounds the proxy there
            zone.currentIndex = 4;
            zone.scrollLeft   = 0;
            await clamp();
            expect(sent.pop().boundaryContainerRect).toMatchObject({left: 350, right: 450});

            // A toolbar ending at x 400 shows 50 px of Q4: the bound grows to the right, where Q4 continues
            zone.boundaryContainerRect = {bottom: 90, height: 40, left: 50, right: 400, top: 50};
            zone.currentIndex          = 3;
            await clamp();
            expect(sent.pop().boundaryContainerRect).toMatchObject({left: 350, right: 450, width: 100});

            // An ungrouped header keeps the toolbar's boundary
            zone.getHeaderGroupId = () => null;
            await clamp();
            expect(sent).toEqual([])
        } finally {
            Neo.main.addon.DragDrop = DragDrop
        }
    });

    test('an ungrouped header steps past a whole group, and has to travel the group\'s extent first', () => {
        // Q4 is three 100px headers with 1px gaps, the ungrouped Id header after it
        const zone = {
            getHeaderGroupId: index => ['q4', 'q4', 'q4', null][index] ?? null,
            getSwitchTarget : SortZone.prototype.getSwitchTarget,
            itemRects       : [{x: 0, width: 100}, {x: 101, width: 100}, {x: 202, width: 100}, {x: 303, width: 60}],
            sortDirection   : 'horizontal'
        };

        expect(zone.getSwitchTarget(3, 2)).toBe(0);                            // Id lands before Q4's first header
        expect(SortZone.prototype.getSwitchExtent.call(zone, 3, 2)).toBe(302); // the whole run, gaps included
        expect(zone.getSwitchTarget(1, 2)).toBe(2);                            // a grouped header switches with its neighbour
        expect(SortZone.prototype.getSwitchExtent.call(zone, 1, 2)).toBe(100)  // over the neighbour's own width
    });

    test('columnIndexOffset counts configured fields before each region, including hidden fields', () => {
        const grid = Neo.create(GridContainer, {
            appName,
            columns: [
                {dataField: 'id', locked: 'start'}, {dataField: 'title', locked: 'start'},
                ...['owner', 'area', 'type', 'start', 'finish'].map(dataField => ({dataField})),
                {dataField: 'status', locked: 'end'}
            ]
        });
        const offsets = () => grid.headerWrapper.getToolbars().map(owner => SortZone.prototype.columnIndexOffset.call({owner}));

        try {
            expect(offsets()).toEqual([0, 2, 7]);
            grid.columns.get('id').hidden = true;
            grid.columns.get('area').hidden = true;
            expect(grid.lockedStartColumns).toHaveLength(1);
            expect(grid.centerColumns).toHaveLength(4);
            expect(offsets()).toEqual([0, 2, 7]);

            grid.columns = [{dataField: 'title'}];
            expect(offsets()).toEqual([0])
        } finally {
            grid.destroy()
        }
    });

    test('a cancelled end skips grid lock-region inference after base cleanup', async () => {
        const
            dragComponent = {wrapperStyle: {}},
            owner         = {
                addDomListeners   : () => {},
                cls               : [],
                removeCls         : Component.prototype.removeCls,
                dragResortable    : true,
                items             : [dragComponent],
                on                : () => {},
                removeDomListeners: () => {},
                style             : {},
                un                : () => {},
                update            : () => {},
                vdom              : {cn: [{cls: ['neo-sortzone-extent-sentinel']}]}
                // Deliberately no gridContainer: reaching lock inference would throw.
            },
            zone = Neo.create(SortZone, {owner});

        Object.assign(zone, {
            currentIndex   : 0,
            dragColumnField: 'alpha',
            dragComponent,
            itemStyles     : [{}],
            ownerStyle     : {},
            sortableItems  : [dragComponent],
            startIndex     : 0,
            timeout        : () => Promise.resolve()
        });

        await zone.processDragEnd({cancelled: true});

        expect(zone.dragColumnField).toBeNull();
        expect(zone.currentIndex).toBe(-1);
        expect(owner.vdom.cn, 'cancellation removes the extent reservation').toEqual([]);

        zone.destroy()
    });

    test('a cancelled drag re-syncs the body its switches moved once its headers have rendered, and re-locks no column', async () => {
        const
            calls         = [],
            column        = {dataField: 'alpha', locked: null},
            dragComponent = {vdom: {}, wrapperStyle: {}},
            owner         = {
                addDomListeners: () => {},
                cls            : [],
                removeCls      : Component.prototype.removeCls,
                dragResortable : true,
                gridContainer  : {
                    columns     : {count: 1, getAt: () => column},
                    repaintCells: () => calls.push('repaintCells')
                },
                items                : [dragComponent],
                // A layout read before the headers render measures the drag's layout, so the measurement waits for it
                measureAfterUpdate   : async () => {calls.push('measureAfterUpdate'); await Promise.resolve(); calls.push('measured')},
                on                   : () => {},
                passSizeToBody       : async () => calls.push('passSizeToBody'),
                removeDomListeners   : () => {},
                scrollLeft           : 0,
                style                : {},
                syncAriaColumnIndexes: () => calls.push('syncAriaColumnIndexes'),
                un                   : () => {},
                update               : () => calls.push('update'),
                vdom                 : {cn: []}
            },
            zone = Neo.create(SortZone, {owner});

        Object.assign(zone, {
            currentIndex   : 0,
            dragColumnField: 'alpha',
            dragComponent,
            dragElement    : {},
            itemStyles     : [{}],
            lastDragClientX: 50,
            ownerStyle     : {},
            // A drop released here would lock the column to the start region
            regionRects    : {start: {left: 0, right: 100}, end: null},
            sortableItems  : [dragComponent],
            startIndex     : 0,
            timeout        : () => Promise.resolve()
        });

        await zone.processDragEnd({cancelled: true});

        expect(column.locked).toBeNull();
        // The toolbar renumbers its headers, and ships the new indexes whole even when a header's own update merges in
        expect(calls).toEqual(['syncAriaColumnIndexes', 'measureAfterUpdate', 'measured', 'repaintCells']);

        zone.destroy()
    });

    test('processDragEnd re-syncs the center header via scrollManager.syncHorizontalScroll instead of stale worker owner.scrollLeft (#22245)', async () => {
        const
            {DomAccess}   = Neo.main || {},
            calls         = [],
            domScrolls    = [],
            column        = {dataField: 'alpha', locked: null},
            dragComponent = {vdom: {}, wrapperStyle: {}},
            gridContainer = {
                columns      : {count: 1, getAt: () => column},
                repaintCells : () => calls.push('repaintCells'),
                scrollManager: {syncHorizontalScroll: async () => calls.push('syncHorizontalScroll')}
            },
            owner         = {
                addDomListeners   : () => {},
                cls               : [],
                removeCls         : Component.prototype.removeCls,
                dragResortable    : true,
                gridContainer,
                id                : 'center-header-toolbar',
                items             : [dragComponent],
                measureAfterUpdate: async () => {calls.push('measureAfterUpdate')},
                on                : () => {},
                promiseUpdate     : async () => {calls.push('promiseUpdate')},
                removeDomListeners: () => {},
                // Stale worker mirror still holds 230 while Main-thread scrollbar already moved to 0
                scrollLeft           : 230,
                style                : {},
                syncAriaColumnIndexes: () => calls.push('syncAriaColumnIndexes'),
                un                   : () => {},
                update               : () => calls.push('update'),
                vdom                 : {cn: []}
            },
            zone          = Neo.create(SortZone, {owner});

        gridContainer.headerToolbar = owner;
        Neo.ns('Neo.main', true).DomAccess = {...DomAccess, scrollTo: async payload => {domScrolls.push(payload)}};

        Object.assign(zone, {
            currentIndex   : 0,
            dragColumnField: 'alpha',
            dragComponent,
            dragElement    : {},
            itemStyles     : [{}],
            ownerStyle     : {},
            sortableItems  : [dragComponent],
            startIndex     : 0,
            timeout        : () => Promise.resolve()
        });

        try {
            await zone.processDragEnd({cancelled: true});

            expect(domScrolls, 'must not write stale worker owner.scrollLeft directly via DomAccess.scrollTo').toEqual([]);
            expect(calls).toEqual([
                'syncAriaColumnIndexes',
                'measureAfterUpdate',
                'repaintCells',
                'promiseUpdate',
                'syncHorizontalScroll'
            ])
        } finally {
            Neo.main.DomAccess = DomAccess;
            zone.destroy()
        }
    });

    test('createDragProxy reads grid.view.scrollTop and subtracts view.pageOffset without touching scrollManager', async () => {
        const
            parent     = Object.getPrototypeOf(SortZone.prototype),
            descriptor = Object.getOwnPropertyDescriptor(parent, 'createDragProxy'),
            DomAccess  = Neo.main?.DomAccess,
            domScrolls = [],
            button     = {dataField: 'alpha', vdom: {cls: ['neo-grid-header-button']}},
            body       = {
                getColumnCells: () => [],
                getDomRect    : async () => ({top: 40}),
                items         : [],
                vdom          : {height: '200000px'}
            },
            grid       = {
                body,
                cls       : ['neo-grid-container'],
                getDomRect: async () => ({bottom: 600}),
                view      : {
                    getContentHeight: () => 400000,
                    pageOffset      : 200000,
                    scrollTop       : 201500
                }
            },
            owner      = {
                addDomListeners   : () => {},
                getTheme          : () => 'neo-theme-neo-light',
                gridContainer     : grid,
                items             : [button],
                layoutLock        : null,
                on                : () => {},
                removeDomListeners: () => {},
                un                : () => {}
            },
            zone       = Neo.create(SortZone, {owner, windowId: 1});

        Neo.ns('Neo.main', true).DomAccess = {...DomAccess, scrollTo: payload => {domScrolls.push(payload)}};
        Object.defineProperty(parent, 'createDragProxy', {
            configurable: true,
            value       : async () => ({style: {}, vdom: {cls: ['neo-grid-header-button'], cn: []}})
        });

        Object.assign(zone, {
            dragElementRect: {y: 0},
            itemRects      : [{height: 40, width: 120, x: 0}],
            startIndex     : 0
        });

        try {
            const config = await zone.createDragProxy({}, false),
                  viewId = config.vdom.cn[0].cn[1].id;

            expect(config.style.height).toBe('599px');
            config.listeners.mounted();

            expect(domScrolls).toEqual([{
                id      : viewId,
                value   : 1500,
                windowId: 1
            }])
        } finally {
            descriptor ? Object.defineProperty(parent, 'createDragProxy', descriptor) : delete parent.createDragProxy;
            Neo.main.DomAccess = DomAccess;
            zone.destroy()
        }
    })
});
