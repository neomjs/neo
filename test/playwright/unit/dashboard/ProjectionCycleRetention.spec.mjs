import {setup} from '../../setup.mjs';

const appName = 'ProjectionCycleRetentionTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import DockWorkspace   from '../../../../src/dashboard/dock/Workspace.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';

function createDocument(extraId) {
    const items = {
        preview: {reference: 'Preview', title: 'Preview'}
    };

    const tabIds = ['preview'];

    if (extraId) {
        items[extraId] = {reference: extraId, title: extraId};
        tabIds.push(extraId)
    }

    return {
        schema: 'neo.dock.zone.v1',
        root  : 'main-tabs',
        items,
        nodes : {
            'main-tabs': {
                activeItemId: tabIds[tabIds.length - 1],
                items       : tabIds,
                type        : 'tabs'
            }
        }
    }
}

function countLiveProjectionCycles() {
    let count = 0;

    for (const instance of InstanceManager.map.values()) {
        if (instance.className === 'Neo.dashboard.dock.projection.Cycle') {
            count++
        }
    }

    return count
}

test.describe('Neo.dashboard.dock.projection.Cycle retention (#23105)', () => {
    test('repeated projections retire superseded Cycle instances and workspace destroy leaves zero live Cycles', async () => {
        const baseline  = countLiveProjectionCycles(),
              workspace = Neo.create(DockWorkspace, {appName, dockModel: createDocument()});

        const promises = [];

        for (let i = 0; i < 10; i++) {
            const doc = createDocument(`pane-${i}`);

            workspace.setSilent({dockModel: doc});
            promises.push(workspace.projectDockZoneDocument(doc))
        }

        await Promise.all(promises);
        // Allow retirement microtasks attached to settled predecessor promises to flush
        await Promise.resolve();
        await Promise.resolve();

        expect(countLiveProjectionCycles() - baseline).toBe(1);
        expect(workspace.projectionCycle.isDestroyed).toBeFalsy();

        const lastCycle = workspace.projectionCycle;

        workspace.destroy();
        await Promise.resolve();
        await Promise.resolve();

        expect(lastCycle.isDestroyed).toBe(true);
        expect(countLiveProjectionCycles()).toBe(baseline);

        // Late fire-and-forget callbacks (e.g. FLIP play settling after cycle retirement) must no-op cleanly
        expect(() => lastCycle.stamp('flipPlayed')).not.toThrow();
        expect(() => lastCycle.beginWait('late')()).not.toThrow()
    });

    test('destroying a Workspace with an in-flight projection still resolves adoption null and destroys the Cycle', async () => {
        const baseline   = countLiveProjectionCycles(),
              workspace  = Neo.create(DockWorkspace, {appName, dockModel: createDocument()}),
              refresh    = workspace.projectDockZoneDocument(createDocument('queued')),
              cycle      = workspace.projectionCycle,
              {adoption} = cycle;

        workspace.destroy();
        await refresh.catch(() => {});
        await Promise.resolve();
        await Promise.resolve();

        expect(await adoption).toBeNull();
        expect(cycle.isDestroyed).toBe(true);
        expect(countLiveProjectionCycles()).toBe(baseline)
    })
});
