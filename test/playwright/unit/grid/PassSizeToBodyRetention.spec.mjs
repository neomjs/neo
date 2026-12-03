import {setup} from '../../setup.mjs';

const appName = 'PassSizeToBodyRetentionTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import GridContainer  from '../../../../src/grid/Container.mjs';
import Store          from '../../../../src/data/Store.mjs';

function createGrid() {
    const store = Neo.create(Store, {
        keyProperty: 'id',
        model      : {
            fields: [
                {name: 'id',    type: 'Integer'},
                {name: 'title', type: 'String'}
            ]
        },
        data: [{id: 1, title: 'Row 1'}]
    });

    return Neo.create(GridContainer, {
        appName,
        store,
        columns: [
            {dataField: 'id',    text: 'ID',    flex: 1},
            {dataField: 'title', text: 'Title', flex: 2}
        ]
    })
}

test.describe('grid.header.Toolbar & grid.Container passSizeToBody retention (#23105)', () => {
    test('Toolbar#passSizeToBody bails immediately on hidden 0x0 column boxes without retrying', async () => {
        const grid    = createGrid(),
              toolbar = grid.headerToolbar;

        let rectCalls    = 0,
            timeoutCalls = 0;

        toolbar.getLayoutRect = async ids => {
            rectCalls++;
            return ids.map(() => ({height: 0, width: 0, x: 0, y: 0}))
        };
        toolbar.timeout = async () => {
            timeoutCalls++
        };

        await toolbar.passSizeToBody();

        expect(rectCalls).toBe(1);
        expect(timeoutCalls).toBe(0);

        // A visible grid with a hidden column (reporting 0x0 at x=0) finishes in one read without burning retries
        rectCalls    = 0;
        timeoutCalls = 0;
        toolbar.items[1].hidden = true;
        toolbar.getLayoutRect = async () => {
            rectCalls++;
            return [{height: 32, width: 200, x: 0, y: 0}, {height: 0, width: 0, x: 0, y: 0}]
        };

        await toolbar.passSizeToBody(true);

        expect(rectCalls).toBe(1);
        expect(timeoutCalls).toBe(0);
        expect(grid.body.availableWidth).toBe(200);

        grid.destroy()
    });

    test('Toolbar#passSizeToBody publishes zero positions and availableWidth when a visible grid hides its only flex column', async () => {
        const store = Neo.create(Store, {
            keyProperty: 'id',
            model      : {fields: [{name: 'id', type: 'Integer'}]},
            data       : [{id: 1}]
        });
        const grid = Neo.create(GridContainer, {
            appName,
            store,
            columns: [{dataField: 'id', text: 'ID', flex: 1}]
        });
        const toolbar = grid.headerToolbar;

        // First publish a positive width while the sole flex column is visible
        toolbar.getLayoutRect = async () => [{height: 32, width: 200, x: 0, y: 0}];
        await toolbar.passSizeToBody(true);
        expect(grid.body.availableWidth).toBe(200);
        expect(grid.body.columnPositions.getAt(0).width).toBe(200);

        // Intentionally hiding the sole flex column on a visible grid must publish 0 width instead of bailing
        toolbar.items[0].hidden = true;
        await toolbar.passSizeToBody(true);

        expect(grid.body.availableWidth).toBe(0);
        expect(grid.body.columnPositions.getCount()).toBe(1);
        expect(grid.body.columnPositions.getAt(0).width).toBe(0);
        expect(grid.body.columnPositions.getAt(0).x).toBe(0);

        grid.destroy()
    });

    test('Toolbar#passSizeToBody preserves pending forced repaint when a later ordinary resize supersedes its measurement', async () => {
        const grid    = createGrid(),
              toolbar = grid.headerToolbar,
              body    = grid.body;

        let projectCalls = 0,
            refreshCalls = 0;

        const origGroupRow = grid.headerWrapper.groupRow;

        grid.headerWrapper.groupRow = {
            project() {
                projectCalls++
            }
        };
        body.refreshColumns = () => {
            refreshCalls++
        };
        body.items = [{}];

        // Seed initial identical geometry
        toolbar.getLayoutRect = async () => [
            {height: 32, width: 100, x: 0, y: 0},
            {height: 32, width: 200, x: 100, y: 0}
        ];
        await toolbar.passSizeToBody(false, true);
        expect(projectCalls).toBe(1);
        expect(refreshCalls).toBe(1);

        projectCalls = 0;
        refreshCalls = 0;

        // Hold a forced read open while an ordinary passSizeToBody(false, false) supersedes it on identical widths
        let releaseForcedRead,
            readCount = 0;

        toolbar.getLayoutRect = () => {
            readCount++;
            if (readCount === 1) {
                return new Promise(resolve => {
                    releaseForcedRead = () => resolve([
                        {height: 32, width: 100, x: 0, y: 0},
                        {height: 32, width: 200, x: 100, y: 0}
                    ])
                })
            }
            return Promise.resolve([
                {height: 32, width: 100, x: 0, y: 0},
                {height: 32, width: 200, x: 100, y: 0}
            ])
        };

        const forcedPass   = toolbar.passSizeToBody(false, true),
              ordinaryPass = toolbar.passSizeToBody(false, false);

        await ordinaryPass;
        releaseForcedRead();
        await forcedPass;

        expect(projectCalls).toBe(1);
        expect(refreshCalls).toBe(1);

        // Once the forced repaint has been honored, a subsequent ordinary pass on identical widths skips repainting
        await toolbar.passSizeToBody(false, false);
        expect(projectCalls).toBe(1);
        expect(refreshCalls).toBe(1);

        grid.headerWrapper.groupRow = origGroupRow;
        body.items = [];
        grid.destroy()
    });

    test('Toolbar#passSizeToBody iterates bounded retries for slow CSS, caps at 20 attempts, and supersedes stale generations', async () => {
        const grid    = createGrid(),
              toolbar = grid.headerToolbar;

        let rectCalls    = 0,
            timeoutCalls = 0;

        toolbar.getLayoutRect = async () => {
            rectCalls++;

            if (rectCalls === 1) {
                // Slow CSS: visible positive-width boxes still stacked at x = 0
                return [{height: 32, width: 100, x: 0, y: 0}, {height: 32, width: 200, x: 0, y: 32}]
            }

            return [{height: 32, width: 100, x: 0, y: 0}, {height: 32, width: 200, x: 100, y: 0}]
        };
        toolbar.timeout = async () => {
            timeoutCalls++
        };

        await toolbar.passSizeToBody(true);

        expect(rectCalls).toBe(2);
        expect(timeoutCalls).toBe(1);
        expect(grid.body.availableWidth).toBe(300);

        // Unfinished non-zero layout stays bounded at 20 measurements (19 waits) instead of recursing forever
        rectCalls    = 0;
        timeoutCalls = 0;
        toolbar.getLayoutRect = async () => {
            rectCalls++;
            return [{height: 32, width: 100, x: 0, y: 0}, {height: 32, width: 200, x: 0, y: 32}]
        };

        await toolbar.passSizeToBody(true);

        expect(rectCalls).toBe(20);
        expect(timeoutCalls).toBe(19);

        // A superseding passSizeToBody call cancels an in-flight older retry loop
        let releaseFirstWait,
            secondCalls = 0;

        toolbar.getLayoutRect = async () => {
            secondCalls++;

            if (secondCalls === 1) {
                return [{height: 32, width: 100, x: 0, y: 0}, {height: 32, width: 200, x: 0, y: 32}]
            }

            return [{height: 32, width: 140, x: 0, y: 0}, {height: 32, width: 260, x: 140, y: 0}]
        };
        toolbar.timeout = () => new Promise(resolve => {
            releaseFirstWait = resolve
        });

        const firstRun = toolbar.passSizeToBody(true);
        await Promise.resolve();
        const secondRun = toolbar.passSizeToBody(true);

        await secondRun;
        releaseFirstWait();
        await firstRun;

        expect(secondCalls).toBe(2);
        expect(grid.body.availableWidth).toBe(400);

        grid.destroy()
    });

    test('Container#passSizeToBody bails immediately on 0x0 hidden boxes and stops cleanly when destroyed mid-wait', async () => {
        const grid = createGrid();

        let rectCalls    = 0,
            timeoutCalls = 0;

        grid.getLayoutRect = async () => {
            rectCalls++;
            return [
                {height: 0, top: 0, width: 0},
                {height: 0, top: 0, width: 0},
                {height: 0, top: 0, width: 0}
            ]
        };
        grid.timeout = async () => {
            timeoutCalls++
        };

        await grid.passSizeToBody(true);

        expect(rectCalls).toBe(1);
        expect(timeoutCalls).toBe(0);

        // Destroying mid-wait resolves cleanly without an unhandled Neo.isDestroyed rejection
        rectCalls = 0;
        grid.getLayoutRect = async () => {
            rectCalls++;
            return [
                {height: 40, top: 0, width: 400},
                {height: 40, top: 0, width: 400},
                {height: 0,  top: 40, width: 400}
            ]
        };
        grid.timeout = () => new Promise((resolve, reject) => {
            grid.registerAsync(Symbol(), reject)
        });

        const pendingPass = grid.passSizeToBody(true);
        await Promise.resolve();
        grid.destroy();
        await expect(pendingPass).resolves.toBeUndefined();
        expect(rectCalls).toBe(1)
    })
});
