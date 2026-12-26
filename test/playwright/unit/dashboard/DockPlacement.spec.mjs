import {setup} from '../../setup.mjs';
setup({appConfig: {name: 'DockPlacementTest'}});

import {expect, test}    from '@playwright/test';
import Neo               from '../../../../src/Neo.mjs';
import * as core         from '../../../../src/core/_export.mjs';
import Transaction       from '../../../../src/manager/Transaction.mjs';
import WindowManager     from '../../../../src/manager/Window.mjs';
import DragCoordinator   from '../../../../src/manager/DragCoordinator.mjs';
import Persistence       from '../../../../src/dashboard/dock/model/Persistence.mjs';
import WorkspaceDocument from '../../../../src/dashboard/dock/model/WorkspaceDocument.mjs';
import Placement         from '../../../../src/dashboard/dock/window/Placement.mjs';
import WorkspaceSet      from '../../../../src/dashboard/dock/window/WorkspaceSet.mjs';

/** @summary Creates one item-disjoint, validated dock document. @param {String} key @returns {Object} */
function document(key) {
    return {
        schema: WorkspaceDocument.SCHEMA,
        root  : 'root',
        items : {[key]: {reference: key}},
        nodes : {root: {type: 'tabs', items: [key], activeItemId: key}}
    }
}

/** @summary Emits a real window-manager geometry report. @param {String} windowId @param {Number} x @param {Number} y */
function move(windowId, x, y) {
    WindowManager.onWindowPositionChange({windowId, screenLeft: x, screenTop: y, outerWidth: 420, outerHeight: 340, innerWidth: 400, innerHeight: 300})
}

test.describe('Dock relative placement participant', () => {
    let groupId, placement, workspaces, settleMs;
    const mainWindow = 'placement-main-window', popupWindow = 'placement-popup-window';

    test.beforeEach(() => {
        settleMs = DragCoordinator.nativeWindowDropSettleMs;
        DragCoordinator.nativeWindowDropSettleMs = 10;
        ({groupId} = Transaction.bind({windowId: mainWindow, workspaceKey: 'main'}));
        Transaction.setHistoryDepth({groupId, depth: 5});
        const reserved = Transaction.reserve({groupId, workspaceKey: 'popup'});
        Transaction.bind({...reserved, windowId: popupWindow});
        workspaces = Neo.create(WorkspaceSet, {manager: Transaction, getGroupId: () => groupId, documentModel: WorkspaceDocument});
        const docs = {'workstation-main': document('main'), popup: document('popup')};
        for (const key of Object.keys(docs)) {
            workspaces.register(key, {getDocument: () => docs[key], setDocument: value => docs[key] = value})
        }
        move(mainWindow, 100, 80);
        move(popupWindow, 500, 300);
        placement = Neo.create(Placement, {groupId, mainWorkspaceKey: 'workstation-main'})
    });

    test.afterEach(() => {
        placement?.destroy();
        workspaces?.destroy();
        Transaction.retireGroup(groupId);
        WindowManager.unregister(mainWindow);
        WindowManager.unregister(popupWindow);
        DragCoordinator.nativeWindowDropSettleMs = settleMs
    });

    test('the hint is relative, frozen and separate from workspace documents', () => {
        expect(placement.hints).toEqual({popup: {dx: 400, dy: 220, fallbackTarget: {workspaceKey: 'workstation-main', nodeId: 'root'}}});
        expect(Object.isFrozen(placement.hints.popup.fallbackTarget)).toBe(true);
        expect(workspaces.ids()).toEqual(['workstation-main', 'popup']);
        expect(workspaces.has('placementHints')).toBe(false);
        expect(workspaces.getDocument('placementHints')).toBeNull();
        expect(() => placement.prepare({'workstation-main': placement.hints.popup})).toThrow(/main workspace/);
        expect(() => placement.prepare({popup: {...placement.hints.popup, windowId: popupWindow}})).toThrow(/unexpected/)
    });

    test('render-host replacement reuses one owner and explicit Group retirement destroys it', () => {
        expect(Placement.forGroup({groupId, mainWorkspaceKey: 'workstation-main'})).toBe(placement);
        Transaction.retireGroup(groupId);
        expect(placement.isDestroyed).toBe(true)
    });

    test('a free popup burst appends one observed before/after row after quiescence', async () => {
        move(popupWindow, 510, 310);
        move(popupWindow, 540, 320);
        move(popupWindow, 560, 350);
        expect(Transaction.get(groupId).history).toBeNull();
        await expect.poll(() => Transaction.get(groupId).history?.count).toBe(1);
        const row = Transaction.get(groupId).history.current;
        expect(row.cause).toBe('native-popup-move');
        expect(row.participants[0].before.popup).toMatchObject({dx: 400, dy: 220});
        expect(row.participants[0].after.popup).toMatchObject({dx: 460, dy: 270});
        expect(placement.hints.popup).toEqual(row.participants[0].after.popup);
        expect(Transaction.get(groupId).snapshot.participants.placementHints).toEqual(placement.hints)
    });

    test('a common main and popup translation records no popup transaction when the relative hint is unchanged', async () => {
        const reports = [], original = placement.onGeometry;
        placement.onGeometry = event => reports.push({...event, generation: placement.generation()});
        try {
            move(mainWindow, 160, 120);
            move(popupWindow, 560, 340)
        } finally {
            placement.onGeometry = original
        }
        await placement.ingest(reports.find(event => event.windowId === mainWindow));
        const group   = Transaction.get(groupId),
              before  = JSON.stringify({snapshot: group.snapshot, history: group.history?.toJSON() ?? null}),
              commits = [], listener = event => {if (event.groupId === groupId) commits.push(event)};
        Transaction.on('commit', listener);
        try {
            const result = await placement.ingest(reports.find(event => event.windowId === popupWindow));

            expect(result).toBeNull();
            expect(commits).toEqual([]);
            expect(JSON.stringify({snapshot: group.snapshot, history: group.history?.toJSON() ?? null})).toBe(before)
        } finally {
            Transaction.un('commit', listener)
        }
    });

    for (const emptyBaseline of [false, true]) test(`queued out-and-back observations retain both genuine relative moves (${emptyBaseline ? 'initial baseline' : 'existing hint'})`, async () => {
        if (emptyBaseline) {
            placement.destroy();
            placement = Neo.create(Placement, {groupId, mainWorkspaceKey: 'workstation-main', initialHints: {}})
        }
        const reports = [], original = placement.onGeometry;
        placement.onGeometry = event => reports.push({...event, generation: placement.generation()});
        try {
            move(popupWindow, 560, 350);
            move(popupWindow, 500, 300)
        } finally {
            placement.onGeometry = original
        }
        const group = Transaction.get(groupId);
        let release;
        const gate    = new Promise(resolve => {release = resolve}),
              blocked = Transaction.enqueue(group, () => gate),
              first   = placement.ingest(reports[0]), second = placement.ingest(reports[1]);
        release();
        await Promise.all([blocked, first, second]);

        expect(placement.hints.popup).toMatchObject({dx: 400, dy: 220});
        expect(group.history.count).toBe(2);
        expect(group.history.cursor).toBe(1);
        expect(group.history.rows.map(row => ({cause: row.cause,
            before: row.participants[0].before.popup, after: row.participants[0].after.popup}))).toMatchObject([
            {cause: 'native-popup-move', before: {dx: 400, dy: 220}, after: {dx: 460, dy: 270}},
            {cause: 'native-popup-move', before: {dx: 460, dy: 270}, after: {dx: 400, dy: 220}}
        ])
    });

    test('an admitted Group write settles before a later observation is compared with the hint', async () => {
        const reports = [], original = placement.onGeometry;
        placement.onGeometry = event => reports.push({...event, generation: placement.generation()});
        try {
            move(popupWindow, 560, 350);
            move(popupWindow, 500, 300)
        } finally {
            placement.onGeometry = original
        }
        const group = Transaction.get(groupId);
        let release;
        const gate        = new Promise(resolve => {release = resolve}),
              blocked     = Transaction.enqueue(group, () => gate),
              write       = placement.write({popup: {...placement.hints.popup, dx: 460, dy: 270}}, 'queued-placement-control'),
              observation = placement.ingest(reports[1]);
        release();
        await Promise.all([blocked, write, observation]);

        expect(placement.hints.popup).toMatchObject({dx: 400, dy: 220});
        expect(group.history.count).toBe(2);
        expect(group.history.current.participants[0]).toMatchObject({
            before: {popup: {dx: 460, dy: 270}}, after: {popup: {dx: 400, dy: 220}}
        })
    });

    test('moving the main frame rebases hints and snapshot without changing history or popup geometry', async () => {
        move(popupWindow, 550, 330);
        await expect.poll(() => Transaction.get(groupId).history?.count).toBe(1);
        const group = Transaction.get(groupId), history = JSON.stringify(group.history.toJSON());
        const popup = WindowManager.get(popupWindow).outerRect;
        move(mainWindow, 200, 120);
        await expect.poll(() => placement.hints.popup.dx).toBe(350);
        expect(placement.hints.popup.dy).toBe(210);
        expect(JSON.stringify(group.history.toJSON())).toBe(history);
        expect(WindowManager.get(popupWindow).outerRect).toBe(popup);
        expect(group.snapshot.participants.placementHints.popup).toMatchObject({dx: 350, dy: 210});
        expect(placement.hints).not.toHaveProperty('workstation-main')
    });

    test('moving the main frame when no popups exist commits no transaction', async () => {
        placement.destroy();
        Transaction.release(popupWindow);
        WindowManager.unregister(popupWindow);
        placement = Neo.create(Placement, {groupId, mainWorkspaceKey: 'workstation-main', initialHints: {}});

        const reports  = [],
              original = placement.onGeometry;
        placement.onGeometry = event => reports.push({...event, generation: placement.generation()});
        try {
            move(mainWindow, 220, 140)
        } finally {
            placement.onGeometry = original
        }

        const group    = Transaction.get(groupId),
              before   = JSON.stringify({snapshot: group.snapshot, history: group.history?.toJSON() ?? null}),
              commits  = [],
              listener = event => {if (event.groupId === groupId) commits.push(event)};

        Transaction.on('commit', listener);
        try {
            const result = await placement.ingest(reports[0]);

            expect(result).toBeNull();
            expect(commits).toEqual([]);
            expect(JSON.stringify({snapshot: group.snapshot, history: group.history?.toJSON() ?? null})).toBe(before)
        } finally {
            Transaction.un('commit', listener)
        }
    });

    test('one main-frame observation rebases two popup hints in one snapshot and keeps headless hints', async () => {
        let secondDocument = document('second');
        workspaces.register('popup-two', {getDocument: () => secondDocument, setDocument: value => secondDocument = value});
        const reserved = Transaction.reserve({groupId, workspaceKey: 'popup-two'});
        Transaction.bind({...reserved, windowId: 'placement-popup-two'});
        move('placement-popup-two', 700, 400);
        await placement.write(placement.observedHints(), 'placement-baseline', 'preserve');
        move(popupWindow, 560, 350);
        await expect.poll(() => Transaction.get(groupId).history?.count).toBe(1);
        const group   = Transaction.get(groupId), version = group.snapshot.version;
        const history = JSON.stringify(group.history.toJSON());
        move(mainWindow, 150, 100);
        await expect.poll(() => placement.hints['popup-two']?.dx).toBe(550);
        expect(placement.hints.popup).toMatchObject({dx: 410, dy: 250});
        expect(group.snapshot.version).toBe(version + 1);
        expect(JSON.stringify(group.history.toJSON())).toBe(history);
        Transaction.release('placement-popup-two');
        const headless = placement.hints['popup-two'];
        move(mainWindow, 180, 110);
        await expect.poll(() => placement.hints.popup.dx).toBe(380);
        expect(placement.hints['popup-two']).toEqual(headless);
        WindowManager.unregister('placement-popup-two')
    });

    test('a binding generation changing before settle prevents a stale write', async () => {
        move(popupWindow, 560, 350);
        const old = Transaction.getBinding(groupId, 'popup');
        Transaction.release(popupWindow);
        Transaction.bind({groupId, workspaceKey: 'popup', generationToken: old.generationToken, windowId: 'placement-popup-reloaded'});
        await expect.poll(() => placement.lastWrite !== null).toBe(true);
        expect(await placement.lastWrite).toBeNull();
        expect(Transaction.get(groupId).history).toBeNull();
        expect(placement.hints.popup.dx).toBe(400)
    });

    test('a tagged restore retires an earlier buffered free move without swallowing another window move', async () => {
        const secondWindow   = 'placement-recovery-control-window';
        let   secondDocument = document('recovery-control');
        workspaces.register('popup-two', {getDocument: () => secondDocument, setDocument: value => secondDocument = value});
        const reserved = Transaction.reserve({groupId, workspaceKey: 'popup-two'});
        Transaction.bind({...reserved, windowId: secondWindow});

        try {
            move(secondWindow, 700, 400);
            await placement.write(placement.observedHints(), 'placement-baseline', 'preserve');

            move(popupWindow, 560, 350);
            WindowManager.onWindowPositionChange({
                windowId    : popupWindow,
                nativeEffect: {transactionId: 'native-return-recovery', effectId: 'restore-frame'},
                screenLeft  : 500, screenTop: 300,
                outerWidth  : 420, outerHeight: 340, innerWidth: 400, innerHeight: 300
            });
            move(secondWindow, 750, 430);

            // The later real move is the settle-clock control; no arbitrary sleep certifies absence.
            await expect.poll(() => placement.hints['popup-two']?.dx).toBe(650);
            expect(placement.hints.popup).toMatchObject({dx: 400, dy: 220});
            const history = Transaction.get(groupId).history;
            expect(history.count).toBe(1);
            expect(history.current.cause).toBe('native-popup-move');
            expect(history.current.participants[0].after['popup-two']).toMatchObject({dx: 650, dy: 350})
        } finally {
            WindowManager.unregister(secondWindow)
        }
    });

    test('undo and redo observe their native effects without recording them again; a later free move still appends', async () => {
        const popup = WindowManager.get(popupWindow);
        popup.nativeRoute = {ownerWindowId: mainWindow, targetWindowId: popupWindow, nativeHandleKey: 'popup-route'};
        popup.capabilities = {position: true};
        placement.readScreen = async () => ({availLeft: 0, availTop: 0, availWidth: 2000, availHeight: 1400});
        placement.readGeometry = async () => WindowManager.get(popupWindow).outerRect;
        placement.moveWindow = async (route, position, nativeEffect) => {
            WindowManager.onWindowPositionChange({
                windowId  : route.targetWindowId, nativeEffect,
                screenLeft: position.x, screenTop: position.y,
                outerWidth: 420, outerHeight: 340, innerWidth: 400, innerHeight: 300
            });
            return true
        };
        move(popupWindow, 600, 400);
        await expect.poll(() => Transaction.get(groupId).history?.count).toBe(1);
        const group = Transaction.get(groupId), row = group.history.current;
        await Transaction.undo({groupId});
        await expect.poll(() => placement.receipts[0]?.status).toBe('applied');
        expect(placement.receipts[0].observed).toEqual({dx: 400, dy: 220});
        expect(group.history.cursor).toBe(-1);
        expect(group.history.canRedo).toBe(true);
        expect(group.history.count).toBe(1);
        expect(group.history.getAt(0)).toBe(row);

        await Transaction.redo({groupId});
        await expect.poll(() => placement.receipts[0]?.observed.dx).toBe(500);
        expect(group.history.count).toBe(1);
        expect(group.history.cursor).toBe(0);
        move(popupWindow, 700, 440);
        await expect.poll(() => group.history.count).toBe(2);
        expect(group.history.current.cause).toBe('native-popup-move');
        expect(group.history.current.participants[0].after.popup).toMatchObject({dx: 600, dy: 360})
    });

    test('clamping uses the usable screen and a refused move records the observed coordinates, never the request', async () => {
        const popup = WindowManager.get(popupWindow);
        popup.nativeRoute = {ownerWindowId: mainWindow, targetWindowId: popupWindow, nativeHandleKey: 'popup-route'};
        popup.capabilities = {position: true};
        placement.readScreen = async () => ({availLeft: 0, availTop: 20, availWidth: 1000, availHeight: 800});
        let requested;
        placement.moveWindow = async (route, position) => { requested = position; return false };
        placement.readGeometry = async () => ({x: 510, y: 310, width: 420, height: 340});
        const hint    = {...placement.hints.popup, dx: 5000, dy: -5000};
        const receipt = await placement.applyHint('popup', hint, {transactionId: 'clamp-test'});
        expect(requested).toEqual({x: 580, y: 20});
        expect(receipt.status).toBe('refused');
        expect(receipt.observed).toEqual({dx: 410, dy: 230});
        expect(receipt).not.toHaveProperty('x');
        expect(receipt).not.toHaveProperty('windowId');

        requested = null;
        placement.readScreen = async () => null;
        const fallback = await placement.applyHint('popup', hint, {transactionId: 'fallback-test'});
        expect(fallback.status).toBe('fallback');
        expect(fallback.fallbackTarget).toEqual({workspaceKey: 'workstation-main', nodeId: 'root'});
        expect(requested).toBeNull()
    });

    test('a native completion from a retired binding cannot update the successor receipt', async () => {
        const popup = WindowManager.get(popupWindow);
        popup.nativeRoute = {ownerWindowId: mainWindow, targetWindowId: popupWindow, nativeHandleKey: 'popup-route'};
        popup.capabilities = {position: true};
        placement.readScreen = async () => ({availLeft: 0, availTop: 0, availWidth: 2000, availHeight: 1400});
        let release, started;
        const entered = new Promise(resolve => started = resolve);
        placement.moveWindow = () => { started(); return new Promise(resolve => release = resolve) };
        placement.readGeometry = async () => { throw new Error('a retired handle must not be read') };
        const pending = placement.applyHint('popup', placement.hints.popup, {transactionId: 'retired-test'});
        await entered;
        const old = Transaction.getBinding(groupId, 'popup');
        Transaction.release(popupWindow);
        Transaction.bind({groupId, workspaceKey: 'popup', generationToken: old.generationToken, windowId: 'placement-popup-reloaded'});
        release(true);
        expect((await pending).status).toBe('stale');
        expect(placement.receipts.filter(receipt => receipt.transactionId === 'retired-test')).toEqual([])
    });

    // A reset or a root-edge wrap commits main without the node a hint was captured against.
    const replaceMainRoot = () => workspaces.write({'workstation-main': {
        schema: WorkspaceDocument.SCHEMA,
        root  : 'reset-root',
        items : {main: {reference: 'main'}},
        nodes : {'reset-root': {type: 'tabs', items: ['main'], activeItemId: 'main'}}
    }}, {cause: 'reset'});

    test('a document commit that removes the fallback node leaves the hints capturable, and undo restores the target', async () => {
        await replaceMainRoot();
        const {errors} = Persistence.captureTopologyPerspective(placement.documents(), {layoutId: 'stale-hint', placementHints: placement.hints});
        expect(errors).toEqual([]);
        expect(placement.hints.popup).toEqual({dx: 400, dy: 220, fallbackTarget: {workspaceKey: 'workstation-main', nodeId: 'reset-root'}});
        expect(Object.isFrozen(placement.hints.popup.fallbackTarget)).toBe(true);

        await Transaction.undo({groupId});
        expect(placement.hints.popup.fallbackTarget).toEqual({workspaceKey: 'workstation-main', nodeId: 'root'})
    });

    test('a popup move after the fallback node is gone still records its row', async () => {
        await replaceMainRoot();
        move(popupWindow, 560, 320);
        await expect.poll(() => Transaction.get(groupId).history.current.cause).toBe('native-popup-move');
        expect(placement.hints.popup).toEqual({dx: 460, dy: 240, fallbackTarget: {workspaceKey: 'workstation-main', nodeId: 'reset-root'}})
    });

    test('a malformed fallback target reaches validation unchanged', () => {
        const documents = placement.documents();
        for (const fallbackTarget of [
            {workspaceKey: 'workstation-main', nodeId: ''},
            {workspaceKey: 'workstation-main', nodeId: '  '},
            {workspaceKey: 'workstation-main'},
            {workspaceKey: 'workstation-main', nodeId: 42}
        ]) {
            const hints = {popup: {dx: 1, dy: 2, fallbackTarget}};
            expect(Placement.resolveFallbacks(hints, documents)).toBe(hints);
            expect(() => placement.prepare(hints)).toThrow(/non-empty nodeId/)
        }
        expect(() => placement.prepare({popup: {dx: 1, dy: 2, fallbackTarget: {workspaceKey: 'workstation-main', nodeId: 'gone', windowId: popupWindow}}}))
            .toThrow(/unexpected field "windowId"/)
    })
});
