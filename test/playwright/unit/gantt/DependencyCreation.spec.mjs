import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import Gantt              from '../../../../src/gantt/Container.mjs';
import DependencyStore    from '../../../../src/gantt/DependencyStore.mjs';
import GanttEventDragZone from '../../../../src/gantt/EventDragZone.mjs';
import TaskStore          from '../../../../src/gantt/TaskStore.mjs';

const appName = 'GanttDependencyCreationTest';
setup({neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}});

function chart(keys, calendar, dependencyCreation=true, config={}) {
    const data = keys.map((id, i) => ({
        id, title: String(id), isLeaf: i !== 1, parentId: i === 2 ? keys[1] : null, collapsed: false,
        startDate: new Date('2026-11-12T08:00:00Z'), endDate: new Date('2026-11-12T16:00:00Z')
    }));
    return Neo.create(Gantt, {appName, store: {data}, dependencyStore: {data: []}, dependencyCreation, useInternalId: true, ...config,
        timeAxis: {start: '2026-11-11', end: '2026-11-19', nonWorkingDays: calendar, pxPerMinute: 0.05}});
}

function bar(gantt, taskId) {
    const record = gantt.store.get(taskId);
    return gantt.timelineColumn.cellRenderer({record, row: {id: 'row-' + taskId}, gridContainer: gantt})
        .cn[0].cn.find(node => node.cls.includes('neo-timeline-bar'))
}

function root(gantt) {
    return {id: gantt.id, cls: ['neo-gantt']}
}

async function drop(chart, source, other, target, cancelled=false) {
    const sourceBar = bar(chart, source), terminal = sourceBar.cn.find(node => node.data?.linkFrom !== undefined);
    const path      = [terminal, sourceBar, root(chart)];
    await chart.onBarDragStart({clientX: 10, clientY: 42, path, targetPath: path});
    other.body.containerWidth  = 800;
    other.view.availableHeight = 300;
    const row  = other.body.items.find(item => item.record === other.store.get(target)).vdom;
    const data = {clientX: 140, clientY: 80, path, targetPath: [row, root(other)]};
    chart.eventDragZone.onDragMove(data);
    expect(chart.eventDragZone.pendingDrop).toBeNull();
    chart.eventDragZone.onDragEnd({...data, cancelled})
}

test.beforeEach(() => {
    Neo.ns('Neo.main.addon.DragDrop', true);
    Neo.main.addon.DragDrop = {setConfigs: async () => ({})}
});

test('summary and milestone bars identify the record they represent, and milestones render a centred diamond with no resize handles', () => {
    const gantt = chart(['prepare', 'build', 'inspect'], [0, 6], true, {rowHeight: 40});
    try {
        const summary = bar(gantt, 'build');
        expect(summary.cls).toContain('neo-gantt-bar-summary');
        expect(summary.cn.some(node => node.cls?.includes('neo-resizable-end'))).toBe(true);
        expect(bar(gantt, 'inspect').cls).not.toContain('neo-gantt-bar-summary');
        expect(bar(gantt, 'inspect').cn.some(node => node.cls?.includes('neo-resizable-end'))).toBe(true);

        const
            inspection = gantt.store.get('inspect'),
            dateOffset = gantt.timeAxis.dateToOffset(inspection.startDate);

        inspection.set({milestone: true, endDate: inspection.startDate});

        const
            milestoneBar = bar(gantt, 'inspect'),
            diamond      = milestoneBar.cn.find(node => node.cls?.includes('neo-gantt-milestone-diamond')),
            label        = milestoneBar.cn.find(node => node.cls?.includes('neo-gantt-milestone-label'));

        expect(milestoneBar.cls).toContain('neo-gantt-bar-milestone');
        expect(milestoneBar.style).toMatchObject({
            height          : '22px',
            insetInlineStart: `${dateOffset - 11}px`,
            top             : 'calc(50% - 11px)',
            width           : '22px'
        });
        expect(diamond).toMatchObject({
            tag    : 'svg',
            viewBox: '0 0 22 22'
        });
        expect(diamond.cn[0].points).toBe('11,1 21,11 11,21 1,11');
        expect(label?.text).toBe('inspect');
        expect(milestoneBar.cn.some(node => node.cls?.includes('neo-timeline-bar-handle'))).toBe(false);

        const beforeStart = +inspection.startDate;
        gantt.onBarKeyDown({key: 'ArrowRight', shiftKey: true, path: [milestoneBar, root(gantt)]});
        expect(+inspection.endDate).toBe(beforeStart);

        gantt.moveTask('inspect', {endDate: new Date(beforeStart + 3_600_000)}, {resizeEdge: 'end', source: 'resize'});
        expect(+inspection.endDate).toBe(beforeStart);

        gantt.moveTask('inspect', {startDate: new Date(beforeStart + 7_200_000)});
        expect(+inspection.startDate).toBe(beforeStart + 7_200_000);
        expect(+inspection.endDate).toBe(beforeStart + 7_200_000)
    } finally {
        gantt.destroy()
    }
});

test('link feedback follows the live graph before the pointer is released', async () => {
    const gantt     = chart(['source', 'group', 'target'], [0, 6]);
    const edges     = gantt.dependencyStore, zone = gantt.eventDragZone;
    const sourceBar = bar(gantt, 'source'), port = sourceBar.cn.find(node => node.data?.linkFrom);
    const path      = [{...port, rect: {left: 10, top: 10, width: 10, height: 10}}, sourceBar, root(gantt)];
    const data      = {clientX: 100, clientY: 80, path, targetPath: [bar(gantt, 'target'), root(gantt)]};
    try {
        await gantt.onBarDragStart({clientX: 15, clientY: 15, path});
        zone.dragMove(data);
        expect(zone.linkTarget).toBe(gantt.store.get('target'));
        expect(edges.getCount()).toBe(0);

        // A reverse edge added in another view makes this offer cyclic while the pointer stays still.
        edges.add({id: 'reverse', fromId: 'target', toId: 'source', type: 'FS'});
        expect(zone.linkTarget).toBeNull();
        zone.dragEnd(data);
        expect(edges.getCount()).toBe(1);
        expect(edges.getSuccessors('source')).toEqual([])
    } finally {
        gantt.destroy()
    }
});

test('a dependency store swapped mid-gesture stops feeding link feedback', async () => {
    // An app-owned store outlives the swap, so only the unsubscribe can silence it.
    const oldEdges  = Neo.create(DependencyStore, {data: []});
    const gantt     = chart(['source', 'group', 'target'], [0, 6], true, {dependencyStore: oldEdges});
    const zone      = gantt.eventDragZone;
    const sourceBar = bar(gantt, 'source'), port = sourceBar.cn.find(node => node.data?.linkFrom);
    const path      = [{...port, rect: {left: 10, top: 10, width: 10, height: 10}}, sourceBar, root(gantt)];
    const data      = {clientX: 100, clientY: 80, path, targetPath: [bar(gantt, 'target'), root(gantt)]};
    try {
        await gantt.onBarDragStart({clientX: 15, clientY: 15, path});
        zone.dragMove(data);
        expect(zone.linkTarget).toBe(gantt.store.get('target'));

        gantt.dependencyStore = {data: []};
        const newEdges  = gantt.dependencyStore, refresh = zone.refreshLinkFeedback;
        let   refreshes = 0;
        expect(newEdges).not.toBe(oldEdges);
        zone.refreshLinkFeedback = function(...args) {refreshes++; return refresh.apply(this, args)};

        // The replaced store is unsubscribed: a cycle it gains no longer reaches the gesture.
        oldEdges.add({id: 'stale-reverse', fromId: 'target', toId: 'source', type: 'FS'});
        expect(refreshes).toBe(0);
        expect(zone.linkTarget).toBe(gantt.store.get('target'));

        // The current store still is subscribed.
        newEdges.add({id: 'live-reverse', fromId: 'target', toId: 'source', type: 'FS'});
        expect(refreshes).toBeGreaterThan(0);
        expect(zone.linkTarget).toBeNull();
        zone.dragEnd({...data, cancelled: true})
    } finally {
        oldEdges.isDestroyed || oldEdges.destroy();
        gantt.destroy()
    }
});

class CustomTerminalZone extends GanttEventDragZone {
    static config = {className: 'Test.gantt.CustomTerminalZone'}

    getLinkTerminal(path=[]) {
        this.resolutions = (this.resolutions || 0) + 1;
        return path.find(node => node.data?.customFinish)
    }
}
const TerminalZone = Neo.setupClass(CustomTerminalZone);

test('the configured zone admits its custom finish terminal while task movement is disabled', async () => {
    const gantt = chart(['up','group','child'], [0,6], true, {
        barDraggable: false, eventDragZoneConfig: {module: TerminalZone}
    });
    const {store, dependencyStore, timeAxis, eventDragZone} = gantt;
    try {
        const source  = bar(gantt,'up'), path = [{data:{customFinish:true, linkFrom:'up'}}, source, root(gantt)];
        const initial = +store.get('up').endDate;
        await gantt.onBarDragStart({path, targetPath:path});
        expect(eventDragZone.linkSource).toBe(store.get('up'));
        expect(eventDragZone.resolutions).toBe(1);
        eventDragZone.onDragEnd({path, targetPath:[bar(gantt,'group'), root(gantt)]});
        expect(dependencyStore.getSuccessors('up').map(edge => edge.toId)).toEqual(['group']);
        expect(+store.get('up').endDate).toBe(initial);

        const standard = [source.cn.find(node => node.data?.linkFrom), source, root(gantt)];
        await gantt.onBarDragStart({path:standard});
        expect(eventDragZone.initialSnapshot).toBeNull();
        expect(eventDragZone.resolutions).toBe(2)
    } finally {
        gantt.destroy();store.destroy();dependencyStore.destroy();
        if (!timeAxis.isDestroyed) timeAxis.destroy()
    }
});

test('an endpoint armed by config binds to its row once the row renders, as a later assignment does', () => {
    // A stable body id makes the configured bar id the one the first row renders: `${row.id}__bar__${key}`
    const store  = Neo.create(TaskStore, {data: [{id: 'a', title: 'Alpha', isLeaf: true, parentId: null, startDate: new Date('2026-11-12T08:00:00Z'), endDate: new Date('2026-11-12T16:00:00Z')}]}),
          record = store.get('a'),
          barId  = 'kbd-body__row-0__bar__a',
          status = () => gantt.items.find(item => item.cls?.includes('neo-gantt-link-status')).text,
          gantt  = Neo.create(Gantt, {appName, store, body: {id: 'kbd-body'}, dependencyStore: {data: []}, dependencyCreation: true,
              keyboardLinkSource: {record, barId}, timeAxis: {start: '2026-11-11', end: '2026-11-19', pxPerMinute: 0.05}});

    try {
        expect(gantt.isKeyboardLinkSource(record, barId)).toBe(true);
        expect(status()).toContain('Link from Alpha');
        gantt.body.containerWidth  = 800;
        gantt.view.availableHeight = 300;
        expect(gantt.timelineColumn.getBarNodeId(gantt.body.items[0].vdom, 'a')).toBe(barId);
        expect(gantt.keyboardLinkSource?.row).toBe(gantt.body.items[0]);
        gantt.view.createViewData();
        expect(gantt.isKeyboardLinkSource(record, barId)).toBe(true);
        expect(status()).toContain('Link from Alpha');
        gantt.onBarKeyDown({key: 'Escape'});
        expect(gantt.isKeyboardLinkSource(record, barId)).toBe(false);
        expect(status()).toBe('');
        gantt.keyboardLinkSource = {record, barId};
        expect(status()).toContain('Link from Alpha');
        gantt.cancelKeyboardLink();
        expect(status()).toBe('')
    } finally {
        const {dependencyStore, timeAxis} = gantt;
        gantt.destroy();
        for (const owned of [store, dependencyStore, timeAxis]) if (!owned.isDestroyed) owned.destroy()
    }
});

for (const [keys, daysOff] of [[['stage:7', 'mix/52', 'review:4'], [0, 6]], [[27,52,85], [5]]]) {
    test('shares pointer, key and script link commands for keys ' + keys.join(', '), async () => {
        const [a,b,c] = keys, gantt = chart(keys, daysOff), other = chart(keys, daysOff);
        try {
            expect(bar(gantt, a).cn.some(node => node.cls?.includes('neo-resizable-end'))).toBe(true);
            await drop(gantt, a, other, b);
            await drop(gantt, a, gantt, b, true);
            expect(gantt.dependencyStore.getCount()).toBe(0);
            await drop(gantt, a, gantt, b);
            expect(gantt.dependencyStore.getSuccessors(a).map(e => e.toId)).toEqual([String(b)]);
            expect(gantt.linkTasks({fromId: a, toId: b})).toMatchObject({status:'refused',reason:'duplicate'});
            expect(gantt.linkTasks({fromId: b, toId: a})).toMatchObject({status:'refused',reason:'cycle'});
            expect(gantt.linkTasks({fromId: b, toId: b}).status).toBe('refused');
            await gantt.store.collapse(b);
            expect(gantt.linkTasks({fromId: a, toId: c}).status).toBe('committed');
            expect(+gantt.store.get(a).endDate).toBe(+new Date('2026-11-12T16:00:00Z'));
            const key = id => ({key:'l',path:[bar(other,id),root(other)]});
            other.onBarKeyDown(key(a)); other.onBarKeyDown({key:'Escape'}); other.onBarKeyDown(key(a));
            expect(other.onBarKeyDown(key(c)).status).toBe('committed');
            expect(other.dependencyStore.getCount()).toBe(1)
        } finally {
            for (const instance of [gantt, other]) {
                const {store, dependencyStore, timeAxis} = instance;
                instance.destroy();
                for (const owned of [store, dependencyStore, timeAxis]) if (!owned.isDestroyed) owned.destroy()
            }
        }
    })
}
