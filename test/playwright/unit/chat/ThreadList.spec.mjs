import {setup} from '../../setup.mjs';

const appName = 'ChatThreadListUnitTest';

setup({
    appConfig: {
        name             : appName,
        vnodeInitialising: false
    },
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Catalog        from '../../../../src/localization/Catalog.mjs';
import deCatalog      from '../../../../src/localization/catalogs/de.mjs';
import esCatalog      from '../../../../src/localization/catalogs/es.mjs';
import ThreadModel    from '../../../../src/chat/model/Thread.mjs';
import ThreadsStore   from '../../../../src/chat/store/Threads.mjs';
import ThreadList     from '../../../../src/chat/ThreadList.mjs';
import ThreadRow      from '../../../../src/chat/ThreadRow.mjs';
import ToastManager   from '../../../../src/manager/Toast.mjs';

class CustomThreadRow extends ThreadRow {
    static config = {
        className: 'Test.Unit.Chat.ThreadList.CustomThreadRow',
        ntype    : 'test-chat-custom-thread-row',
        badge_   : ''
    }
}

Neo.setupClass(CustomThreadRow);

class CustomThreadList extends ThreadList {
    static config = {
        className: 'Test.Unit.Chat.ThreadList.CustomThreadList',
        ntype    : 'test-chat-custom-thread-list'
    }

    getRowConfig(record) {
        return {
            ...super.getRowConfig(record),
            badge : `tag:${record.id}`,
            module: CustomThreadRow
        }
    }
}

Neo.setupClass(CustomThreadList);

/**
 * @summary Unit tests for Neo.chat.model.Thread, Neo.chat.store.Threads, Neo.chat.ThreadRow, and Neo.chat.ThreadList.
 */
test.describe('Neo.chat.ThreadList', () => {
    let list,
        seq = 0;

    const createList = async (config={}) => {
        list = Neo.create(config.module || ThreadList, {
            appName,
            height  : 320,
            id      : `chat-thread-list-unit-${++seq}`,
            windowId: 'win-unit',
            ...config
        });

        await list.initVnode();
        list.mounted = true;
        list.onResize({rect: {height: config.height ?? 320}});
        list.createItems(true);
        return list
    };

    test.beforeEach(() => {
        Neo.main.DomAccess.align ??= () => {};
        Neo.main.DomAccess.focus ??= () => {};
        Neo.main.DomAccess.selectNode ??= () => {}
    });

    test.afterEach(() => {
        list && !list.isDestroyed && list.destroy();
        list = null;
        Catalog.clearEngineCatalogs();

        // A mounted toast ends with its fade-out, and no browser ends one here
        for (const toast of [...ToastManager.items]) {
            toast.mounted = false;
            toast.removeCls('neo-toast-fade-out');
            toast.destroy()
        }
    });

    test('Thread model defaults and Threads store priority sort (pinned > waiting > updatedAt) with reapplyOnRecordChange', () => {
        const t1    = Date.parse('2026-12-29T10:00:00Z'),
              t2    = Date.parse('2026-12-29T11:00:00Z'),
              t3    = Date.parse('2026-12-29T12:00:00Z'),
              store = Neo.create(ThreadsStore, {
                  data: [
                      {id: 'idle-new',    status: 'idle',    title: 'Idle newer',    updatedAt: t3},
                      {id: 'wait-old',    status: 'waiting', title: 'Waiting older', updatedAt: t1},
                      {id: 'pin-old',     pinned: true,      status: 'idle',         title: 'Pinned older', updatedAt: t1},
                      {id: 'pin-wait',    pinned: true,      status: 'waiting',      title: 'Pinned waiting', updatedAt: t1},
                      {id: 'run-mid',     status: 'running', title: 'Running mid',   updatedAt: t2},
                      {id: 'default-row'}
                  ]
              });

        try {
            const def = store.get('default-row');

            expect(def.pinned).toBe(false);
            expect(def.preview).toBe('');
            expect(def.status).toBe('idle');
            expect(def.title).toBe('');
            expect(def.unread).toBe(false);
            expect(def.updatedAt).toBeNull();
            expect(store.model).toBeInstanceOf(ThreadModel);

            expect(store.items.map(r => r.id)).toEqual([
                'pin-wait',
                'pin-old',
                'wait-old',
                'idle-new',
                'run-mid',
                'default-row'
            ]);

            // Mutating status to 'waiting' re-sorts automatically via reapplyOnRecordChange
            store.get('run-mid').status = 'waiting';
            expect(store.items.map(r => r.id)).toEqual([
                'pin-wait',
                'pin-old',
                'run-mid',
                'wait-old',
                'idle-new',
                'default-row'
            ]);

            // Pinning an unpinned thread promotes it into the pinned group
            store.get('idle-new').pinned = true;
            expect(store.items.map(r => r.id)).toEqual([
                'pin-wait',
                'idle-new',
                'pin-old',
                'run-mid',
                'wait-old',
                'default-row'
            ]);

            // App-supplied sorters override defaults cleanly
            const customStore = Neo.create(ThreadsStore, {
                data   : [
                    {id: 'b', pinned: false, title: 'Bravo', updatedAt: t1},
                    {id: 'a', pinned: true,  title: 'Alpha', updatedAt: t3},
                    {id: 'c', pinned: false, title: 'Charlie', updatedAt: t2}
                ],
                sorters: [{direction: 'ASC', property: 'title'}]
            });

            expect(customStore.items.map(r => r.id)).toEqual(['a', 'b', 'c']);
            customStore.destroy()
        } finally {
            store.destroy()
        }
    });

    test('search_ matches title or untitled preview fallback and cleans up on clear', async () => {
        await createList({
            store: {
                data: [
                    {id: 't1', preview: 'hidden draft keyword', title: 'Release notes',  updatedAt: 3000},
                    {id: 't2', preview: 'Investigate memory leak', title: '',            updatedAt: 2000},
                    {id: 't3', preview: '',                        title: '',            updatedAt: 1000}
                ]
            }
        });

        // Matches titled thread by title
        list.search = 'release';
        expect(list.store.items.map(r => r.id)).toEqual(['t1']);

        // Does NOT leak preview text on a thread that already has a title
        list.search = 'hidden';
        expect(list.store.items.map(r => r.id)).toEqual([]);

        // Matches untitled thread by preview fallback
        list.search = 'memory leak';
        expect(list.store.items.map(r => r.id)).toEqual(['t2']);

        // Live rename re-evaluates search filter automatically
        list.store.allItems.get('t3').title = 'Memory leak triage';
        expect(list.store.items.map(r => r.id)).toEqual(['t2', 't3']);

        // Clearing search removes the filter and restores all records
        list.search = '';
        expect(list.store.getCount()).toBe(3);
        expect(list.store.getFilter(null, 'chat-thread-search')).toBeNull()
    });

    test('getRowConfig(record) subclass seam customizes pooled row module and projected props', async () => {
        await createList({
            module: CustomThreadList,
            store : {
                data: [
                    {id: 'alpha', status: 'running', title: 'Alpha thread', updatedAt: 2000},
                    {id: 'beta',  status: 'idle',    title: 'Beta thread',  updatedAt: 1000}
                ]
            }
        });

        expect(list.items[0]).toBeInstanceOf(CustomThreadRow);
        expect(list.items[0].badge).toBe('tag:alpha');
        expect(list.items[1].badge).toBe('tag:beta')
    });

    test('AC-2: 50 concurrent running threads coalesce to <= 1 list update per animation frame', async () => {
        const now  = Date.parse('2026-12-29T12:00:00Z'),
              data = Array.from({length: 50}, (_, i) => ({
                  id       : `run-${i}`,
                  preview  : `Step 0 for thread ${i}`,
                  status   : 'running',
                  title    : `Worker thread ${i}`,
                  updatedAt: now - i * 1000
              }));

        await createList({
            frameCoalesceMs: 16,
            height         : 320,
            nowFn          : () => now,
            store          : {data}
        });

        let   updateCalls       = 0;
        const origExecuteUpdate = list.executeVdomUpdate.bind(list);

        list.executeVdomUpdate = (...args) => {
            updateCalls++;
            return origExecuteUpdate(...args)
        };

        try {
            // Burst 1: all 50 threads mutate in the same tick -> strictly 1 list update after flush
            for (let i = 0; i < 50; i++) {
                list.store.get(`run-${i}`).preview = `Step 1 for thread ${i}`
            }

            expect(updateCalls).toBe(0);
            await list.timeout(40);
            expect(updateCalls).toBe(1);

            // Offscreen-only mutations trigger 0 list updates
            updateCalls = 0;
            for (let i = 25; i < 50; i++) {
                list.store.get(`run-${i}`).preview = `Offscreen step for thread ${i}`
            }

            await list.timeout(40);
            expect(updateCalls).toBe(0);

            // Sustained 1-second storm: rapid bursts across all 50 concurrent running threads -> <= 1 update/frame
            updateCalls = 0;
            const started = Date.now();
            let   tick    = 0;

            while (Date.now() - started < 1000) {
                tick++;
                for (let i = 0; i < 50; i++) {
                    list.store.get(`run-${i}`).unread = (tick + i) % 2 === 0
                }
                await list.timeout(45)
            }

            await list.timeout(30);
            expect(tick).toBeGreaterThanOrEqual(15);
            expect(updateCalls).toBeGreaterThan(0);
            expect(updateCalls).toBeLessThanOrEqual(63)
        } finally {
            delete list.executeVdomUpdate
        }
    });

    test('AC-5: single shared timer for N rows updates relative time accurately after 1 hour and clears on destroy', async () => {
        const origSetInterval   = globalThis.setInterval,
              origClearInterval = globalThis.clearInterval,
              createdTimers     = [],
              clearedTimers     = [];

        globalThis.setInterval = (...args) => {
            const id = origSetInterval(...args);
            createdTimers.push(id);
            return id
        };
        globalThis.clearInterval = id => {
            clearedTimers.push(id);
            return origClearInterval(id)
        };

        try {
            let   clock     = Date.parse('2026-12-29T12:04:00Z');
            const createdAt = Date.parse('2026-12-29T12:00:00Z'),
                  data      = Array.from({length: 120}, (_, i) => ({
                      id       : `t-${i}`,
                      title    : `Thread ${i}`,
                      updatedAt: createdAt - i * 60000
                  }));

            await createList({
                nowFn               : () => clock,
                relativeTimeInterval: 30000,
                store               : {data}
            });

            // Exactly ONE timer created for all 120 rows
            expect(createdTimers).toHaveLength(1);
            expect(list.items[0].relativeTime).toBe('4 min. ago');

            // Advance clock by 1 hour
            clock += 3600 * 1000;
            const changed = list.refreshRelativeTimes();

            expect(changed).toBeGreaterThan(0);
            expect(list.items[0].relativeTime).toBe('1 hr. ago');

            list.destroy();
            expect(clearedTimers).toContain(createdTimers[0])
        } finally {
            globalThis.setInterval   = origSetInterval;
            globalThis.clearInterval = origClearInterval
        }
    });

    test('XSS safety: titles and previews render strictly via text (never html) with untitled fallback', async () => {
        const xssTitle   = '<img src=x onerror=alert(1)>',
              xssPreview = '<script>window.__xss=1</script>';

        // Use an untyped store so raw HTML-like payloads reach ThreadRow unstripped, proving ThreadRow uses VDOM text only
        await createList({
            store: {
                data : [
                    {id: 'xss-1', title: xssTitle, updatedAt: 3000},
                    {id: 'xss-2', preview: xssPreview, title: '', updatedAt: 2000},
                    {id: 'xss-3', preview: '', title: '', updatedAt: 1000}
                ],
                model: {
                    fields: [
                        {name: 'id',        type: 'String'},
                        {name: 'pinned',    type: 'Boolean', defaultValue: false},
                        {name: 'preview',   type: 'Html',    defaultValue: ''},
                        {name: 'status',    type: 'String',  defaultValue: 'idle'},
                        {name: 'title',     type: 'Html',    defaultValue: ''},
                        {name: 'unread',    type: 'Boolean', defaultValue: false},
                        {name: 'updatedAt', type: 'Date',    defaultValue: null}
                    ]
                }
            }
        });

        const [row0, row1, row2] = list.items,
              titleNode0         = row0.vdom.cn[0].cn[2],
              titleNode1         = row1.vdom.cn[0].cn[2],
              titleNode2         = row2.vdom.cn[0].cn[2];

        expect(titleNode0.text).toBe(xssTitle);
        expect(titleNode0.html).toBeUndefined();
        expect(titleNode1.text).toBe(xssPreview);
        expect(titleNode1.html).toBeUndefined();
        expect(titleNode2.text).toBe('Untitled');
        expect(titleNode2.cls).toContain('neo-chat-thread-title-untitled')
    });

    test('ADR 0046 i18n: status badges, untitled fallback, and SwipeActions undoText follow active locale', async () => {
        Catalog.registerEngineCatalog('de', deCatalog);
        Catalog.registerEngineCatalog('es', esCatalog);

        await createList({
            localeProvider: {locale: 'de'},
            store         : {
                data: [
                    {id: 'th-1', status: 'waiting', title: '', updatedAt: 2000},
                    {id: 'th-2', status: 'failed',  title: 'Build', updatedAt: 1000}
                ]
            }
        });

        const [row0, row1] = list.items;

        expect(row0.vdom.cn[0].cn[2].text).toBe('Unbenannt');
        expect(row0.vdom.cn[1].cn[0].cn[1].text).toBe('Wartet');
        expect(row1.vdom.cn[1].cn[0].cn[1].text).toBe('Fehlgeschlagen');

        // SwipeActions commit passes localized undoText to ToastManager
        const plugin  = list.getPlugin('plugin-list-swipe-actions'),
              rowNode = list.getVdomRoot().cn[2],
              binding = plugin.getBinding({
                  path: [{
                      id  : rowNode.id,
                      data: {
                          poolIndex  : String(rowNode.data.poolIndex),
                          recordId   : String(rowNode.data.recordId),
                          slotBinding: String(rowNode.data.slotBinding)
                      }
                  }]
              });

        expect(plugin.commit(binding)).toBe(true);
        expect(list.store.get('th-2')).toBeNull();

        const toast = ToastManager.items.at(-1);
        expect(toast.action.text).toBe('Rückgängig');
        expect(toast.msg).toContain('Build');

        // Undo restores the deleted thread
        toast.action.handler();
        expect(list.store.get('th-2')).not.toBeNull();

        // Switching locale to Spanish updates labels live
        list.localeProvider.locale = 'es';
        expect(list.items[0].vdom.cn[0].cn[2].text).toBe('Sin título');
        expect(list.items[0].vdom.cn[1].cn[0].cn[1].text).toBe('En espera')
    });

    test('actions_ reactively toggles rename/pin/delete across shortcuts, menu, overflow button, and swipe', async () => {
        await createList({
            store: {
                data: [
                    {id: 'a1', title: 'First',  updatedAt: 2000},
                    {id: 'a2', title: 'Second', updatedAt: 1000}
                ]
            }
        });

        expect(list.items[0].vdom.cn[0].cn[4].removeDom).toBe(false);

        list.actions = {delete: false, pin: true, rename: false};

        expect(list.startRename('a1')).toBe(false);
        expect(list.deleteThread('a1')).toBeNull();
        expect(list.togglePin('a1')).toBe(true);
        expect(list.store.get('a1').pinned).toBe(true);

        const menu = list.openActionMenu({record: list.store.get('a1'), targetId: list.getSlotId(0)});
        expect(menu.store.items.map(i => i.id)).toEqual(['pin']);
        menu.unmount();

        // Disabling all actions hides the per-row overflow trigger
        list.actions = [];
        expect(list.items[0].vdom.cn[0].cn[4].removeDom).toBe(true);
        expect(list.openActionMenu({record: list.store.get('a1'), targetId: list.getSlotId(0)})).toBeNull()
    });

    test('inline rename commits on Enter, blur, and pooled record swap onto the PREVIOUS record, and cancels on Escape', async () => {
        await createList({
            store: {
                data: [
                    {id: 'r1', title: 'Original One', updatedAt: 3000},
                    {id: 'r2', title: 'Original Two', updatedAt: 2000},
                    {id: 'r3', title: 'Original Three', updatedAt: 1000}
                ]
            }
        });

        // 1. Enter commits
        expect(list.startRename('r1')).toBe(true);
        const row0 = list.items[0];
        expect(row0.editing).toBe(true);
        row0.onRenameInputChange({value: 'Renamed via Enter'});
        row0.onRenameInputKeyDown({key: 'Enter'});
        expect(list.store.get('r1').title).toBe('Renamed via Enter');
        expect(list.editingRecordId).toBeNull();

        // 2. Escape cancels
        expect(list.startRename('r1')).toBe(true);
        row0.onRenameInputChange({value: 'Cancelled draft'});
        row0.onRenameInputKeyDown({key: 'Escape'});
        expect(list.store.get('r1').title).toBe('Renamed via Enter');
        expect(list.editingRecordId).toBeNull();

        // 3. Blur commits
        expect(list.startRename('r2')).toBe(true);
        const row1 = list.items[1];
        row1.onRenameInputChange({value: 'Renamed via Blur'});
        row1.onRenameInputBlur();
        expect(list.store.get('r2').title).toBe('Renamed via Blur');

        // 4. Pooled record swap while editing is open saves pending draft onto PREVIOUS record before switching
        expect(list.startRename('r2')).toBe(true);
        row1.onRenameInputChange({value: 'Saved before recycle'});

        // Simulate pool slot recycling to r3 before blur/Enter fires
        row1.set({editing: false, recordId: 'r3', title: 'Original Three'}, true);

        expect(list.store.get('r2').title).toBe('Saved before recycle');
        expect(list.store.get('r3').title).toBe('Original Three');
        expect(list.editingRecordId).toBeNull()
    });

    test('swipe observer binding & delete toggle, menu targetId, IME/rename refresh hold, and cross-store Undo', async () => {
        const originalStore = Neo.create(ThreadsStore, {
            data: [
                {id: 'x1', status: 'idle', title: 'Alpha', updatedAt: 3000},
                {id: 'x2', status: 'idle', title: 'Beta',  updatedAt: 2000},
                {id: 'x3', status: 'idle', title: 'Gamma', updatedAt: 1000}
            ]
        });
        const nextStore = Neo.create(ThreadsStore, {
            data: [{id: 'other-1', title: 'Other workspace', updatedAt: 5000}]
        });

        try {
            await createList({store: originalStore});

            // SwipeActions observers run bound and reveal/clear the trailing Delete button; delete: false clears plugin.action
            const plugin = list.getPlugin('plugin-list-swipe-actions'),
                  slot0  = list.getSlotId(0);

            expect(typeof plugin.action).toBe('function');
            plugin.set({distance: 80, slotId: slot0});

            const slot0Node = list.vdom.cn.find(n => n?.id === slot0);
            expect(slot0Node.cls).toContain('neo-swiping');
            expect(slot0Node.cn.some(c => c?.id === `${slot0}__swipe-delete`)).toBe(true);

            list.actions = {delete: false, pin: true, rename: true};
            expect(plugin.action).toBeNull();
            expect(plugin.distance).toBe(0);
            expect(slot0Node.cls).not.toContain('neo-swiping');
            expect(slot0Node.cn.some(c => c?.id === `${slot0}__swipe-delete`)).toBe(false);

            list.actions = {delete: true, pin: true, rename: true};
            expect(typeof plugin.action).toBe('function');

            // getActiveTarget returns targetId (not slotId) so openActionMenu aligns to the row
            const slot1  = list.getSlotId(1),
                  target = list.getActiveTarget([{cls: ['neo-list-item'], id: slot1}]);

            expect(target).toEqual({record: list.store.get('x2'), targetId: slot1});

            const menu = list.openActionMenu(target);
            expect(menu.align.target).toBe(slot1);
            menu.unmount();

            // IME composition Enter/Escape ignored while composing, and store updates hold while editingRecordId is set
            list.mounted = true;
            expect(list.startRename('x2')).toBe(true);
            const editRow = list.getEditingRow();
            editRow.onRenameInputChange({value: '日本語'});
            editRow.onRenameInputKeyDown({isComposing: true, key: 'Enter'});
            expect(list.editingRecordId).toBe('x2');
            expect(list.store.get('x2').title).toBe('Beta');

            list.store.get('x3').status = 'waiting';
            expect(list.editingRecordId).toBe('x2');
            expect(editRow.editing).toBe(true);

            editRow.onRenameInputChange({value: 'Ship the pipeline'});
            editRow.onRenameInputKeyDown({isComposing: false, key: 'Enter'});
            expect(list.store.get('x2').title).toBe('Ship the pipeline');
            expect(list.editingRecordId).toBeNull();

            // Undo restores into the original store after switching list.store, leaving the new store untouched
            const receipt = list.deleteThread('x1', {showToast: false});

            expect(originalStore.get('x1')).toBeNull();

            list.store = nextStore;
            receipt.undo();

            expect(originalStore.get('x1')?.title).toBe('Alpha');
            expect(nextStore.get('x1')).toBeNull();
            expect(nextStore.getCount()).toBe(1)
        } finally {
            list?.destroy();
            list = null;
            originalStore.destroy();
            nextStore.destroy()
        }
    })
});
