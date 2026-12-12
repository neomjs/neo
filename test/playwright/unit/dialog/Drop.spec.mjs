/**
 * @file test/playwright/unit/dialog/Drop.spec.mjs
 * @summary Pins where a dropped `Neo.dialog.Base` lands: the position from the drop, the size from the drag start, and
 * the same at every stage the drag proxy can be in by then.
 */

import {setup} from '../../setup.mjs';

const appName = 'DialogDropTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Dialog         from '../../../../src/dialog/Base.mjs';
import Rectangle      from '../../../../src/util/Rectangle.mjs';

// Imported for its side effect: `manager/Instance.mjs` assigns `Neo.get`, which teardown needs.
import '../../../../src/manager/Instance.mjs';

/**
 * @param {Neo.dialog.Base} dialog
 * @returns {Object} The geometry the dialog's style holds
 */
const geometry = ({style}) => ({height: style.height, left: style.left, top: style.top, width: style.width});

/**
 * Lets everything that only waits for a promise run
 * @returns {Promise<void>}
 */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test.describe('dialog.Base drop', () => {
    let addon, applyDeltas, deltas, dialog, setConfigs, setDragProxyElement;

    test.beforeEach(() => {
        ({applyDeltas}                      = Neo);
        ({addon: {DragDrop: addon}}         = Neo.main);
        ({setConfigs, setDragProxyElement}  = addon);

        deltas = [];

        Neo.applyDeltas = async (windowId, delta) => {deltas.push(...[delta].flat())};

        Object.assign(addon, {
            setConfigs         : async () => ({boundaryContainerRect: null}),
            setDragProxyElement: async () => {}
        })
    });

    test.afterEach(() => {
        dialog && !dialog.isDestroyed && dialog.destroy();
        Neo.applyDeltas = applyDeltas;
        Object.assign(addon, {setConfigs, setDragProxyElement})
    });

    /**
     * @summary A dialog whose header was pressed and moved: 400 × 300 px at 100 / 100
     * @param {Object} [config]
     */
    const startDrag = async config => {
        dialog = Neo.create(Dialog, {appName, autoInitVnode: false, autoMount: false, resizable: false, windowId: 1, ...config});

        // The drag zone's module loads lazily
        await expect.poll(() => dialog.dragListenersAdded).toBe(true);

        dialog.onDragStart({
            clientX   : 150,
            clientY   : 110,
            gestureId : 1,
            path      : [{id: dialog.id, rect: {bottom: 400, height: 300, left: 100, right: 500, top: 100, width: 400, x: 100, y: 100}}],
            targetPath: []
        })
    };

    test('a drop that overtakes the main thread\'s answer moves the dialog, and brings up no proxy later', async () => {
        let answer;

        addon.setConfigs = () => new Promise(resolve => {answer = resolve});

        await startDrag();
        dialog.onDragEnd({clientX: 30, clientY: 170, proxyPosition: {left: -20, top: 160}});

        expect(geometry(dialog)).toEqual({height: '300px', left: '-20px', top: '160px', width: '400px'});
        expect(dialog.isDragging).toBe(false);

        answer({boundaryContainerRect: null});
        await settle();

        expect(dialog.dragZone.dragProxy).toBe(null)
    });

    test('a drop before the proxy is in the DOM moves the dialog and retires the proxy', async () => {
        await startDrag();
        await settle();

        const {dragProxy} = dialog.dragZone;

        expect(dragProxy.mounted, 'the proxy waits for its stylesheet').toBe(false);

        dialog.onDragEnd({clientX: 250, clientY: 130, proxyPosition: {left: 200, top: 120}});

        expect(geometry(dialog)).toEqual({height: '300px', left: '200px', top: '120px', width: '400px'});
        expect(dragProxy.isDestroyed).toBe(true);
        expect(dialog.dragZone.dragProxy).toBe(null);

        await settle();
        expect(deltas).toEqual([{action: 'removeNode', id: dragProxy.id}])
    });

    test('a drag held to one axis keeps the other one', async () => {
        await startDrag({dragZoneConfig: {moveHorizontal: false}});
        await settle();

        dialog.onDragEnd({clientX: 250, clientY: 130, proxyPosition: {left: 200, top: 120}});

        expect(geometry(dialog)).toEqual({height: '300px', left: '100px', top: '120px', width: '400px'})
    });

    test('a keepInBoundary dialog lands inside its container, wherever the drop was', async () => {
        await startDrag({boundaryContainerId: 'workspace', keepInBoundary: true});
        await settle();

        dialog.getDomRect = async id => id === 'workspace' ? new Rectangle(0, 0, 900, 600) : new Rectangle(0, 0, 0, 0);

        await dialog.onDragEnd({clientX: 850, clientY: 590, proxyPosition: {left: 800, top: 580}});

        expect(geometry(dialog)).toEqual({height: '300px', left: '500px', top: '300px', width: '400px'})
    });

    test('a drop after a cancel writes nothing', async () => {
        await startDrag();
        await settle();

        dialog.onDragCancel();
        dialog.onDragEnd({clientX: 250, clientY: 130, proxyPosition: {left: 200, top: 120}});

        expect(geometry(dialog)).toEqual({height: undefined, left: undefined, top: undefined, width: undefined})
    })
});
