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
    let instance       = null,
        secondInstance = null;

    test.afterEach(() => {
        instance?.destroy();
        secondInstance?.destroy();
        instance       = null;
        secondInstance = null
    });

    test('beforeSetActiveFace validates face names, retains previous value, logs error, and allows null', async () => {
        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'cube'},
            items : [
                {module: Component, html: 'Front'},
                {module: Component, html: 'Back'}
            ]
        });

        await instance.initVnode();

        const {layout}     = instance,
              errors       = [],
              origConsoleE = console.error;

        console.error = (...args) => errors.push(args);

        try {
            layout.activeFace = 'front';
            expect(layout.activeFace).toBe('front');
            expect(layout.activeIndex).toBe(0);

            expect(() => {
                layout.activeFace = 'fornt'
            }).not.toThrow();

            expect(layout.activeFace).toBe('front');
            expect(layout.activeIndex).toBe(0);
            expect(errors.length).toBe(1);
            expect(errors[0][0]).toContain('activeFace');
            expect(errors[0]).toContain('front');
            expect(errors[0]).toContain('bottom');

            layout.activeFace = null;
            expect(layout.activeFace).toBeNull();
            expect(errors.length).toBe(1);

            await expect(layout.afterSetActiveIndex(-1, 0)).resolves.toBeUndefined();
            await expect(layout.afterSetActiveIndex(6, 0)).resolves.toBeUndefined()
        } finally {
            console.error = origConsoleE
        }
    });

    test('activeIndex set before faces exist rotates to that face and stays on it when faces are added later', async () => {
        instance = Neo.create(Container, {
            appName,
            layout: {
                ntype      : 'cube',
                activeIndex: 2
            }
        });

        await instance.initVnode();

        expect(instance.layout.activeIndex).toBe(2);
        expect(instance.layout.rotateX).toBe(0);
        expect(instance.layout.rotateY).toBe(90);
        expect(instance.layout.rotateZ).toBe(0);
        expect(instance.style['--neo-layout-cube-rot-y']).toBe('90deg');

        instance.add([
            {module: Component, html: 'Front'},
            {module: Component, html: 'Back'},
            {module: Component, html: 'Left'}
        ]);

        expect(instance.layout.activeIndex).toBe(2);
        expect(instance.layout.rotateY).toBe(90);
        expect(instance.style['--neo-layout-cube-rot-y']).toBe('90deg')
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

        const cubeLayout = instance.layout,
              lazyItem   = instance.items[1];

        let rotateCalls = 0,
            updateCalls = 0;

        cubeLayout.rotateTo = () => {rotateCalls++};

        cubeLayout.activeIndex = 1;

        const pendingLoad = cubeLayout.loadingModules.get(lazyItem);

        // Switch layout while loadModule is still in flight
        instance.layout = {ntype: 'base'};

        const origUpdate = instance.update.bind(instance);

        instance.update = () => {
            updateCalls++;
            return origUpdate()
        };

        lazyLoad.resolve({default: Component});
        await pendingLoad;
        await Promise.resolve();

        expect(updateCalls).toBe(0);
        expect(rotateCalls).toBe(0)
    });

    test('picking another face while an earlier lazy face is loading keeps the cube on the newer face', async () => {
        const lazyLoad = createDeferred();

        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'cube'},
            items : [
                {module: Component, html: 'Front'},
                {module: () => lazyLoad.promise, html: 'Lazy Back'},
                {module: Component, html: 'Left'}
            ]
        });

        await instance.initVnode();
        instance.vnodeInitialized = true;

        const cubeLayout = instance.layout,
              lazyItem   = instance.items[1];

        // Start loading face 1 ('back': [0, 180, 0])
        cubeLayout.activeIndex = 1;

        const pendingLoad = cubeLayout.loadingModules.get(lazyItem);

        // Before face 1 resolves, user picks face 2 ('left': [0, 90, 0])
        cubeLayout.activeIndex = 2;

        expect(cubeLayout.rotateY).toBe(90);
        expect(instance.style['--neo-layout-cube-rot-y']).toBe('90deg');

        // Now face 1 finishes loading and its post-update 100ms paint delay completes
        lazyLoad.resolve({default: Component});
        await pendingLoad;
        await cubeLayout.timeout(150);

        expect(instance.items[1]).toBeInstanceOf(Component);
        expect(cubeLayout.activeIndex).toBe(2);
        expect(cubeLayout.rotateX).toBe(0);
        expect(cubeLayout.rotateY).toBe(90);
        expect(cubeLayout.rotateZ).toBe(0);
        expect(instance.style['--neo-layout-cube-rot-y']).toBe('90deg')
    });

    test('removeChildAttributes strips all cube face classes on removeAt (without index) so moving into another cube leaves no stale face class', async () => {
        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'cube'},
            items : [
                {module: Component, html: 'Front'},
                {module: Component, html: 'Back', wrapperCls: ['custom-cls']},
                {module: Component, html: 'Left'}
            ]
        });

        await instance.initVnode();
        instance.vnodeInitialized = true;

        const backFace = instance.items[1];

        expect(backFace.wrapperCls).toEqual(expect.arrayContaining(['custom-cls', 'neo-face', 'neo-face-z', 'back']));

        // Container#removeAt(index, false) calls layout.removeChildAttributes(item) with index === undefined
        const removed = instance.removeAt(1, false);

        expect(removed).toBe(backFace);
        expect(removed.wrapperCls).toContain('custom-cls');
        expect(removed.wrapperCls).not.toContain('neo-face');
        expect(removed.wrapperCls).not.toContain('neo-face-z');
        expect(removed.wrapperCls).not.toContain('back');

        // Moving the removed item into another cube at index 0 must only carry 'front', not 'back'
        secondInstance = Neo.create(Container, {
            appName,
            layout: {ntype: 'cube'}
        });

        await secondInstance.initVnode();
        secondInstance.vnodeInitialized = true;

        secondInstance.add(removed);

        expect(removed.wrapperCls).toEqual(expect.arrayContaining(['custom-cls', 'neo-face', 'neo-face-z', 'front']));
        expect(removed.wrapperCls).not.toContain('back')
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

    test('updateContainerSize guards null rect, post-await layout switch, post-await destroy, and works on mounted switch', async () => {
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

        // 3. Container destroy while getDomRect is in flight must not mutate or throw
        instance.layout = {ntype: 'cube'};

        const destroyRectDeferred = createDeferred(),
              destroyedCube       = instance.layout;

        instance.getDomRect = () => destroyRectDeferred.promise;

        const pendingDestroyedSize = destroyedCube.updateContainerSize();

        instance.destroy();
        instance = null;

        destroyRectDeferred.resolve({height: 240, width: 420});
        await expect(pendingDestroyedSize).resolves.toBeUndefined();

        expect(destroyedCube.sideX).toBe(300);
        expect(destroyedCube.sideY).toBe(300);
        expect(destroyedCube.sideZ).toBe(300);

        // 4. Happy path: switching an already-mounted container to cube with fitContainer: true syncs sides
        instance = Neo.create(Container, {
            appName,
            layout: {ntype: 'base'}
        });

        await instance.initVnode();
        instance.vnodeInitialized = true;
        instance.mounted          = true;
        instance.getDomRect       = async () => ({height: 280, width: 360});
        instance.layout           = {ntype: 'cube', fitContainer: true};

        await Promise.resolve();
        await Promise.resolve();

        expect(instance.layout.sideX).toBe(360);
        expect(instance.layout.sideY).toBe(280);
        expect(instance.layout.sideZ).toBe(360);

        // 5. Happy path: unmounted container with fitContainer: true updates sides after mounted fires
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
