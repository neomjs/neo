import { setup } from '../../setup.mjs';

setup();

import { test, expect } from '@playwright/test';

import Neo from '../../../../src/Neo.mjs';
import * as core from '../../../../src/core/_export.mjs';
import ToastManager from '../../../../src/manager/Toast.mjs';

test('returns null for invalid or removed legacy physical positions', () => {
    for (const position of ['xx', 'tl', 'tc', 'tr', 'bl', 'bc', 'br']) {
        const result = ToastManager.createToast({
            position,
            msg    : 'hi',
            appName: 'A'
        });

        expect(result, `position "${position}"`).toBeNull();
    }
});

test('returns null when msg is missing', () => {
    const result = ToastManager.createToast({
        appName: 'A'
    });

    expect(result).toBeNull();
});

test('returns null when appName is missing', () => {
    const result = ToastManager.createToast({
        msg: 'hi'
    });

    expect(result).toBeNull();
});

test('Neo.toast calls the Toast manager', () => {
    expect(typeof Neo.toast).toBe('function');

    const result = Neo.toast({
        position: 'xx',
        msg: 'hi',
        appName: 'A'
    });

    expect(result).toBeNull();
});

test('has the expected default configuration', () => {
    expect(ToastManager.maxToasts).toBe(3);
    expect(ToastManager.running).toEqual({});
    expect(ToastManager.createPositionMap()).toEqual({
        'bottom-center': [], 'bottom-end': [], 'bottom-start': [],
        'top-center'   : [], 'top-end'   : [], 'top-start'   : []
    });
});

test('tracks running toasts per appName, enforces maxToasts per windowId realm, stacks realms concurrently, and deletes empty app entries', async () => {
    const
        rectCalls = [],
        makeToast = ({id, appName, windowId, position = 'top-end', height = 50}) => ({
            id,
            appName,
            windowId,
            position,
            running: false,
            style  : {},
            height,
            initVnode() {},
            update() {},
            async getDomRect(ids, winId) {
                rectCalls.push({ids, windowId: winId});
                return ids.map(itemId => ({height: ToastManager.get(itemId)?.height || 50}));
            }
        });

    const
        w1a = makeToast({id: 'toast-w1-a', appName: 'MultiWinApp', windowId: 1, height: 40}),
        w1b = makeToast({id: 'toast-w1-b', appName: 'MultiWinApp', windowId: 1, height: 60}),
        w1c = makeToast({id: 'toast-w1-c', appName: 'MultiWinApp', windowId: 1, height: 50}),
        w1d = makeToast({id: 'toast-w1-d', appName: 'MultiWinApp', windowId: 1, height: 45}),
        w2a = makeToast({id: 'toast-w2-a', appName: 'MultiWinApp', windowId: 2, height: 80}),
        w2b = makeToast({id: 'toast-w2-b', appName: 'MultiWinApp', windowId: 2, height: 70});

    try {
        ToastManager.register(w1a);
        ToastManager.register(w1b);
        ToastManager.register(w1c);
        ToastManager.register(w1d);
        ToastManager.register(w2a);
        ToastManager.register(w2b);

        // Window 1 is capped at maxToasts=3 (w1d stays queued), while window 2 still admits w2a and w2b
        expect(ToastManager.running.MultiWinApp['top-end']).toEqual([
            'toast-w2-b', 'toast-w2-a', 'toast-w1-c', 'toast-w1-b', 'toast-w1-a'
        ]);
        expect(w1a.running).toBe(true);
        expect(w1b.running).toBe(true);
        expect(w1c.running).toBe(true);
        expect(w1d.running).toBe(false);
        expect(w2a.running).toBe(true);
        expect(w2b.running).toBe(true);

        rectCalls.length = 0;
        await ToastManager.updateItemsInPosition('toast-w2-b');

        expect(rectCalls).toEqual([
            {ids: ['toast-w2-b', 'toast-w2-a'], windowId: 2},
            {ids: ['toast-w1-c', 'toast-w1-b', 'toast-w1-a'], windowId: 1}
        ]);

        // Window 2 stacks independently from top: 16px (margin=16, w2b height=70 -> w2a at 16+70+16 = 102px)
        expect(w2b.style.top).toBe('16px');
        expect(w2a.style.top).toBe('102px');

        // Window 1 stacks independently from top: 16px (w1c=50 -> w1b at 82px, w1b=60 -> w1a at 158px)
        expect(w1c.style.top).toBe('16px');
        expect(w1b.style.top).toBe('82px');
        expect(w1a.style.top).toBe('158px');

        // Removing w1a and unregistering it frees a slot in window 1, admitting w1d
        ToastManager.removeToast(w1a.id);
        ToastManager.unregister(w1a);
        expect(w1d.running).toBe(true);
        expect(ToastManager.running.MultiWinApp['top-end']).toEqual([
            'toast-w1-d', 'toast-w2-b', 'toast-w2-a', 'toast-w1-c', 'toast-w1-b'
        ]);

        // Removing all remaining toasts deletes the app entry without updateItemsInPosition recreating it
        for (const t of [w1b, w1c, w1d, w2a, w2b]) {
            ToastManager.removeToast(t.id);
            ToastManager.unregister(t);
        }
        expect('MultiWinApp' in ToastManager.running).toBe(false);
    } finally {
        for (const t of [w1a, w1b, w1c, w1d, w2a, w2b]) {
            ToastManager.removeToast(t.id);
            ToastManager.unregister(t);
        }
    }
});

test('repositionToast updates stack membership, clears obsolete vertical offset, reflows only the toast window, and cleans up after removal', async () => {
    const
        rectCalls = [],
        makeToast = ({id, appName, windowId, position = 'top-end', height = 50}) => ({
            id,
            appName,
            windowId,
            position,
            running: false,
            style  : {},
            height,
            initVnode() {},
            update() {},
            async getDomRect(ids, winId) {
                rectCalls.push({ids, windowId: winId});
                return ids.map(itemId => ({height: ToastManager.get(itemId)?.height || 50}));
            }
        });

    const
        topPeer    = makeToast({id: 'toast-top-peer',    appName: 'MoveApp', windowId: 1, position: 'top-end',      height: 50}),
        mover      = makeToast({id: 'toast-mover',       appName: 'MoveApp', windowId: 1, position: 'top-end',      height: 50}),
        bottomPeer = makeToast({id: 'toast-bottom-peer', appName: 'MoveApp', windowId: 1, position: 'bottom-start', height: 60}),
        otherWin   = makeToast({id: 'toast-other-win',   appName: 'MoveApp', windowId: 2, position: 'top-end',      height: 50});

    try {
        ToastManager.register(topPeer);
        ToastManager.register(mover);
        ToastManager.register(bottomPeer);
        ToastManager.register(otherWin);

        await ToastManager.updateItemsInPosition(mover.id);
        await ToastManager.updateItemsInPosition(bottomPeer.id);

        expect(mover.style.top).toBe('16px');
        expect(topPeer.style.top).toBe('82px');
        expect(bottomPeer.style.bottom).toBe('16px');

        rectCalls.length = 0;
        mover.position = 'bottom-start';
        await ToastManager.repositionToast({newPosition: 'bottom-start', oldPosition: 'top-end', toast: mover});

        expect(ToastManager.running.MoveApp['top-end']).toEqual(['toast-other-win', 'toast-top-peer']);
        expect(ToastManager.running.MoveApp['bottom-start']).toEqual(['toast-mover', 'toast-bottom-peer']);
        expect(rectCalls).toEqual([
            {ids: ['toast-top-peer'], windowId: 1},
            {ids: ['toast-mover', 'toast-bottom-peer'], windowId: 1}
        ]);
        expect(mover.style.top).toBeNull();
        expect(mover.style.bottom).toBe('16px');
        expect(bottomPeer.style.bottom).toBe('82px');
        expect(topPeer.style.top).toBe('16px');

        // Removing the moved toast removes it from bottom-start and reflows bottomPeer back to 16px
        ToastManager.removeToast(mover.id);
        ToastManager.unregister(mover);
        await ToastManager.updatePositionStack({appName: 'MoveApp', position: 'bottom-start', targetWindowId: 1});

        expect(ToastManager.running.MoveApp['bottom-start']).toEqual(['toast-bottom-peer']);
        expect(bottomPeer.style.bottom).toBe('16px');
    } finally {
        for (const t of [topPeer, mover, bottomPeer, otherWin]) {
            ToastManager.removeToast(t.id);
            ToastManager.unregister(t);
        }
    }
});