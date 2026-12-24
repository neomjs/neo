import {setup} from '../../setup.mjs';

const appName = 'ThemeDeferredMountTest';

setup({
    neoConfig: {allowVdomUpdatesInTests: true, useVdomWorker: false},
    appConfig: {name: appName}
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import '../../../../src/manager/Instance.mjs';

test.describe('theme-deferred first mount', () => {
    let app, awaitsThemeFiles, component, count, on, un, deltas, listeners, unitMode, worker;

    test.beforeEach(() => {
        worker    = Neo.currentWorker;
        app       = Neo.apps[1];
        unitMode  = Neo.config.unitTestMode;
        count     = worker.countLoadingThemeFiles;
        ({awaitsThemeFiles} = worker);
        on        = worker.on;
        un        = worker.un;
        deltas    = Neo.applyDeltas;
        listeners = new Set();
        component = Neo.create(Component, {appName, hidden: true, parentId: 'document.body', windowId: 1});

        Neo.config.unitTestMode       = false;
        worker.countLoadingThemeFiles = 1;
        worker.awaitsThemeFiles       = () => true;
        worker.on = (name, fn) => {if (name === 'themeFilesArrived') listeners.add(fn)};
        worker.un = (name, fn) => {if (name === 'themeFilesArrived') listeners.delete(fn)}
    });

    test.afterEach(() => {
        Neo.config.unitTestMode       = unitMode;
        worker.countLoadingThemeFiles = count;
        worker.awaitsThemeFiles       = awaitsThemeFiles;
        worker.on                     = on;
        worker.un                     = un;
        Neo.applyDeltas               = deltas;
        Neo.apps[1]                   = app;
        Neo.appsByName[appName]       = [app];
        component.isDestroyed || component.destroy()
    });

    const finish = () => {
        worker.countLoadingThemeFiles = 0;
        [...listeners].forEach(fn => {listeners.delete(fn); fn()})
    };

    test('an app retiring before its queued first render settles without mounting a dead target', async () => {
        let creates = 0;
        component.createVnodeTree = async () => {creates++};
        const flight = component.initVnode(true), outcome = flight.then(value => ({value}), error => ({error: String(error)}));
        expect(listeners.size).toBe(1);
        expect(component.app).toBe(app);

        delete Neo.apps[1];
        delete Neo.appsByName[appName];
        expect(component.app).toBeNull();
        finish();

        expect(await outcome).toEqual({value: undefined});
        expect(creates).toBe(0);
        expect(component.isVnodeInitializing).toBe(false)
    });

    test('destroying before themes finish settles and releases the pending listener', async () => {
        let   settled = false;
        const flight  = component.initVnode(true).then(() => {settled = true});
        expect(listeners.size).toBe(1);
        component.destroy();
        expect(listeners.size).toBe(0);
        await expect.poll(() => settled, {timeout: 1000}).toBe(true);
        await flight
    });

    test('a reparented target still renders against its live replacement app', async () => {
        let creates = 0;
        component.createVnodeTree = async () => {creates++};
        const flight      = component.initVnode(true);
        const replacement = {...app};
        Neo.apps[1] = replacement;
        Neo.appsByName[appName] = [replacement];
        finish();
        await flight;
        expect(creates).toBe(1);
        expect(component.app).toBe(replacement)
    });

    test('a still-live target re-enters exactly once and settles only when its real render does', async () => {
        let creates = 0, release, settled = false;
        component.createVnodeTree = () => {creates++; return new Promise(resolve => {release = resolve})};
        const flight = component.initVnode(true).then(() => {settled = true});
        expect(creates).toBe(0);
        finish();
        expect(creates).toBe(1);
        expect(settled).toBe(false);
        release();
        await flight;
        expect(settled).toBe(true);
        expect(listeners.size).toBe(0)
    })
});
