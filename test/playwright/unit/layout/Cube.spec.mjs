import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'LayoutCubeUnitTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Cube           from '../../../../src/layout/Cube.mjs';

import '../../../../src/manager/Instance.mjs';

const appName = 'LayoutCubeUnitTest';

/**
 * Creates a deferred promise with externally callable resolve/reject handles.
 * @returns {{promise: Promise<*>, resolve: Function, reject: Function}}
 */
function createDeferred() {
    let resolve, reject;

    const promise = new Promise((res, rej) => {
        resolve = res;
        reject  = rej
    });

    return {promise, resolve, reject}
}

test.describe('Neo.layout.Cube', () => {
    let instance = null;

    test.afterEach(() => {
        instance?.destroy();
        instance = null
    });

    test('afterSetActiveFace ignores invalid face names and afterSetActiveIndex guards negative or missing items', async () => {
        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'cube'},
            items : [
                {module: Component, html: 'Front'},
                {module: Component, html: 'Back'}
            ]
        });

        await instance.initVnode();

        const {layout} = instance;

        layout.activeFace = 'front';
        expect(layout.activeIndex).toBe(0);

        expect(() => {
            layout.activeFace = 'not-a-face'
        }).not.toThrow();

        expect(layout.activeIndex).toBe(0);

        await expect(layout.afterSetActiveIndex(-1, 0)).resolves.toBeUndefined();
        await expect(layout.afterSetActiveIndex(4, 0)).resolves.toBeUndefined();
        await expect(layout.afterSetActiveIndex(6, 0)).resolves.toBeUndefined()
    });

    test('afterSetActiveIndex aborts post-await update and rotateTo when layout switches during lazy load', async () => {
        const lazyLoad = createDeferred();

        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'cube'},
            items : [
                {module: Component, html: 'Front'},
                {module: () => lazyLoad.promise, html: 'Lazy Back'}
            ]
        });

        await instance.initVnode();
        instance.vnodeInitialized = true;

        const cubeLayout = instance.layout;

        let rotateCalls = 0,
            updateCalls = 0;

        cubeLayout.rotateTo = () => {rotateCalls++};

        const pendingActivation = cubeLayout.afterSetActiveIndex(1, null);

        // Switch layout while loadModule is still in flight
        instance.layout = {ntype: 'base'};

        const origUpdate = instance.update.bind(instance);

        instance.update = () => {
            updateCalls++;
            return origUpdate()
        };

        lazyLoad.resolve({default: Component});
        await pendingActivation;

        expect(updateCalls).toBe(0);
        expect(rotateCalls).toBe(0);

        // Also verify abort during the post-loadModule timeout(100) window
        const paintDelay  = createDeferred(),
              origTimeout = Cube.prototype.timeout;

        Cube.prototype.timeout = () => paintDelay.promise;

        try {
            instance.destroy();

            instance = Neo.create(Container, {
                appName,
                layout: {ntype: 'cube'},
                items : [
                    {module: Component, html: 'Front'},
                    {module: () => Promise.resolve({default: Component}), html: 'Lazy Back'}
                ]
            });

            await instance.initVnode();
            instance.vnodeInitialized = true;

            const secondCube = instance.layout;

            let secondRotateCalls = 0;

            secondCube.rotateTo = () => {secondRotateCalls++};

            const secondPending = secondCube.afterSetActiveIndex(1, null);

            await Promise.resolve();
            await Promise.resolve();

            instance.layout = {ntype: 'base'};

            paintDelay.resolve();
            await secondPending;

            expect(secondRotateCalls).toBe(0)
        } finally {
            Cube.prototype.timeout = origTimeout
        }
    });

    test('nestVdom timeout callback is a no-op if layout was switched before it fires', async () => {
        const nestDelay   = createDeferred(),
              origTimeout = Cube.prototype.timeout;

        Cube.prototype.timeout = () => nestDelay.promise;

        try {
            instance = Neo.create(Container, {
                appName,
                layout: {ntype: 'cube'},
                items : [
                    {module: Component, html: 'Face 0'},
                    {module: Component, html: 'Face 1'}
                ]
            });

            await instance.initVnode();
            instance.vnodeInitialized = true;

            instance.items[0].vdom.removeDom = true;

            // Switch away before nestVdom's delayed callback resolves
            instance.layout = {ntype: 'base'};

            let updateCalls = 0;

            instance.update = () => {updateCalls++};

            nestDelay.resolve();
            await nestDelay.promise;
            await Promise.resolve();

            expect(instance.items[0].vdom.removeDom).toBe(true);
            expect(updateCalls).toBe(0)
        } finally {
            Cube.prototype.timeout = origTimeout
        }
    });

    test('construct promiseUpdate callback does not add neo-animate after layout switch', async () => {
        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'base'},
            items : [{module: Component, html: 'Face 0'}]
        });

        await instance.initVnode();
        instance.vnodeInitialized = true;
        instance.mounted          = true;

        const updateDeferred = createDeferred(),
              origPromiseUpd = instance.promiseUpdate.bind(instance);

        instance.promiseUpdate = () => updateDeferred.promise;

        // Switching to cube on an already-mounted container schedules promiseUpdate().then(addCls('neo-animate'))
        instance.layout = {ntype: 'cube'};

        // Restore and switch back to base before promiseUpdate settles
        instance.promiseUpdate = origPromiseUpd;
        instance.layout        = {ntype: 'base'};

        expect(instance.cls).not.toContain('neo-animate');

        updateDeferred.resolve();
        await updateDeferred.promise;
        await Promise.resolve();

        expect(instance.cls).not.toContain('neo-animate')
    });

    test('fitContainer unsubscribes mounted listener on switch, destroy, and false toggle', async () => {
        // 1. Switch before initVnode (triggers destroy() only)
        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'cube', fitContainer: true}
        });

        expect(instance.toJSON().listeners.mounted?.length).toBe(1);

        instance.layout = {ntype: 'base'};
        expect(instance.toJSON().listeners.mounted).toBeUndefined();

        instance.destroy();

        // 2. Switch after vnodeInitialized (triggers removeRenderAttributes() + destroy())
        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'cube', fitContainer: true}
        });

        instance.vnodeInitialized = true;
        expect(instance.toJSON().listeners.mounted?.length).toBe(1);

        instance.layout = {ntype: 'base'};
        expect(instance.toJSON().listeners.mounted).toBeUndefined();

        instance.destroy();

        // 3. Toggling fitContainer to false before mount unsubscribes listener
        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'cube', fitContainer: true}
        });

        expect(instance.toJSON().listeners.mounted?.length).toBe(1);

        instance.layout.fitContainer = false;
        expect(instance.toJSON().listeners.mounted).toBeUndefined()
    });

    test('updateContainerSize guards null rect, post-await layout switch, and works on mounted switch', async () => {
        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'cube'}
        });

        await instance.initVnode();
        instance.vnodeInitialized = true;

        // 1. Null rect from getDomRect must not throw
        instance.getDomRect = async () => null;
        await expect(instance.layout.updateContainerSize()).resolves.toBeUndefined();

        // 2. Layout switch while getDomRect is in flight must not re-apply cube side CSS vars
        const rectDeferred = createDeferred(),
              cubeLayout   = instance.layout;

        instance.getDomRect = () => rectDeferred.promise;

        const pendingSize = cubeLayout.updateContainerSize();

        instance.layout = {ntype: 'base'};

        rectDeferred.resolve({height: 240, width: 420});
        await pendingSize;

        expect(instance.style['--neo-layout-cube-side-x']).toBeNull();
        expect(instance.style['--neo-layout-cube-side-y']).toBeNull();

        // 3. Happy path: switching an already-mounted container to cube with fitContainer: true syncs sides
        instance.mounted    = true;
        instance.getDomRect = async () => ({height: 280, width: 360});
        instance.layout     = {ntype: 'cube', fitContainer: true};

        await Promise.resolve();
        await Promise.resolve();

        expect(instance.layout.sideX).toBe(360);
        expect(instance.layout.sideY).toBe(280);
        expect(instance.layout.sideZ).toBe(360);

        // 4. Happy path: unmounted container with fitContainer: true updates sides after mounted fires
        const rectCalled = createDeferred();

        instance.destroy();

        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'cube', fitContainer: true}
        });

        instance.getDomRect = async () => {
            rectCalled.resolve();
            return {height: 210, width: 310}
        };

        instance.mounted = true;

        await rectCalled.promise;
        await Promise.resolve();
        await Promise.resolve();

        expect(instance.layout.sideX).toBe(310);
        expect(instance.layout.sideY).toBe(210);
        expect(instance.layout.sideZ).toBe(310)
    })
});
