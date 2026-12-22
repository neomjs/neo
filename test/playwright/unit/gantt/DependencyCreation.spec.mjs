import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import Gantt              from '../../../../src/gantt/Container.mjs';
import DependencyLayer    from '../../../../src/gantt/DependencyLayer.mjs';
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
        gantt.onBarKeyDown({key: 'ArrowRight', ctrlKey : true, shiftKey: true, path: [milestoneBar, root(gantt)]});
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

test('a click selects a link, Escape or a click elsewhere clears it, and Delete unlinks it through the store or the service', () => {
    const gantt = chart(['a', 'b', 'c'], [0, 6], true, {dependencyStore: {data: [
        {id: 'ab', fromId: 'a', toId: 'c', type: 'FS'}, {id: 'bc', fromId: 'b', toId: 'c', type: 'SS'}
    ]}});
    const hit = id => ({path: [{cls: ['neo-gantt-dependency-hit'], data: {dependencyHit: `string:${id}`}}, root(gantt)]}),
          key = (key, target={tagName: 'div'}) => gantt.onSchedulerKeyDown({key, path: [target, root(gantt)]});

    try {
        gantt.onDependencyClick(hit('ab'));
        expect(gantt.selectedDependencyIds).toEqual(['ab']);
        expect(gantt.dependencyLayer.selectedDependencyIds).toEqual(['ab']);
        expect(gantt.dependencyLayer.arrows.find(arrow => arrow.data.dependencyId === 'ab').data.selected).toBe('true');
        key('Escape');
        expect(gantt.dependencyLayer.selectedDependencyIds).toEqual([]);

        gantt.onDependencyClick(hit('ab'));
        gantt.onDependencyClick({path: [bar(gantt, 'a'), root(gantt)]});
        expect(gantt.selectedDependencyIds).toEqual([]);

        // A key typed into a field is not a command for the selected link
        gantt.onDependencyClick(hit('ab'));
        key('Delete', {tagName: 'input'});
        key('Backspace', {tagName: 'div', isContentEditable: true});
        expect(gantt.dependencyStore.get('ab')).toBeTruthy();

        key('Delete');
        expect(gantt.dependencyStore.get('ab')).toBeFalsy();
        expect(gantt.selectedDependencyIds).toEqual([]);
        expect(gantt.dependencyLayer.arrows.map(arrow => arrow.data.dependencyId)).toEqual(['bc']);
        expect(gantt.unlinkTasks('ab')).toEqual({status: 'refused', reason: 'unknown-link'});

        // A service that owns the links decides; a link it keeps stays selected
        const asked = [];
        gantt.schedule = {unlinkTasks: edge => (asked.push(edge.id), {status: 'refused', message: 'Locked'})};
        gantt.onDependencyClick(hit('bc'));
        key('Delete');
        expect(asked).toEqual(['bc']);
        expect(gantt.selectedDependencyIds).toEqual(['bc']);
        gantt.schedule = {dependencyStore: {}, unlinkTasks: () => ({status: 'committed'})};
        expect(gantt.unlinkTasks({id: 'bc'})).toEqual({status: 'refused', message: gantt.labels.refusedStoreMismatch});
        gantt.schedule = null;
        expect(gantt.unlinkTasks(gantt.dependencyStore.get('bc')).status).toBe('committed');
        expect(gantt.dependencyStore.getCount()).toBe(0)
    } finally {
        const {store, dependencyStore, timeAxis} = gantt;
        gantt.destroy();
        for (const owned of [store, dependencyStore, timeAxis]) if (!owned.isDestroyed) owned.destroy()
    }
});

test('where dependencyCreation refuses a link\'s endpoints, unlinkTasks refuses and Delete leaves the selected link', () => {
    const gantt = chart(['a', 'b', 'c'], [0, 6], false, {dependencyStore: {data: [
        {id: 'ab', fromId: 'a', toId: 'c', type: 'FS'}, {id: 'bc', fromId: 'b', toId: 'c', type: 'SS'}
    ]}});
    const select = id => gantt.onDependencyClick({path: [{cls: ['neo-gantt-dependency-hit'], data: {dependencyHit: `string:${id}`}}, root(gantt)]}),
          del    = () => gantt.onSchedulerKeyDown({key: 'Delete', path: [{tagName: 'div'}, root(gantt)]}),
          asked  = [];

    try {
        // Creation off: a link still selects, but neither Delete nor a service removes it
        gantt.schedule = {unlinkTasks: edge => (asked.push(edge.id), {status: 'committed'})};
        select('ab');
        del();
        expect(gantt.dependencyStore.get('ab')).toBeTruthy();
        expect(gantt.selectedDependencyIds).toEqual(['ab']);
        expect(asked).toEqual([]);
        expect(gantt.unlinkTasks('ab')).toEqual({status: 'refused', reason: 'invalid-endpoints'});
        gantt.schedule = null;

        // A predicate admits only links from `b`: the link from `a` stays, the one from `b` goes
        gantt.dependencyCreation = from => from.id === 'b';
        del();
        expect(gantt.dependencyStore.get('ab')).toBeTruthy();
        select('bc');
        del();
        expect(gantt.dependencyStore.get('bc')).toBeFalsy();
        expect(gantt.dependencyStore.getCount()).toBe(1)
    } finally {
        const {store, dependencyStore, timeAxis} = gantt;
        gantt.destroy();
        for (const owned of [store, dependencyStore, timeAxis]) if (!owned.isDestroyed) owned.destroy()
    }
});

test('a link whose successor is gone is refused, by unlinkTasks and by Delete, as linkTasks refuses it', () => {
    const gantt = chart(['a', 'b', 'c', 'd'], [0, 6], true, {dependencyStore: {data: [{id: 'ad', fromId: 'a', toId: 'd', type: 'FS'}]}});
    const asked = [];

    try {
        gantt.onDependencyClick({path: [{cls: ['neo-gantt-dependency-hit'], data: {dependencyHit: 'string:ad'}}, root(gantt)]});
        gantt.store.remove(gantt.store.get('d'));
        gantt.schedule = {unlinkTasks: edge => (asked.push(edge.id), {status: 'committed'})};
        gantt.onSchedulerKeyDown({key: 'Delete', path: [{tagName: 'div'}, root(gantt)]});
        expect(gantt.dependencyStore.get('ad')).toBeTruthy();
        expect(gantt.unlinkTasks('ad')).toEqual({status: 'refused', reason: 'invalid-endpoints'});
        expect(asked).toEqual([]);
        expect(gantt.linkTasks({fromId: 'a', toId: 'd'})).toEqual({status: 'refused', reason: 'invalid-endpoints'})
    } finally {
        const {store, dependencyStore, timeAxis} = gantt;
        gantt.destroy();
        for (const owned of [store, dependencyStore, timeAxis]) if (!owned.isDestroyed) owned.destroy()
    }
});

test('a record a service puts under the selected key while removing the selected one is neither selected nor deleted', () => {
    const gantt = chart(['a', 'b', 'c', 'd'], [0, 6], true, {dependencyStore: {data: [{id: 'x', fromId: 'a', toId: 'd', type: 'FS'}]}});
    const del   = () => gantt.onSchedulerKeyDown({key: 'Delete', path: [{tagName: 'div'}, root(gantt)]});

    try {
        gantt.schedule = {unlinkTasks: record => {
            gantt.dependencyStore.remove(record);
            gantt.dependencyStore.add({id: 'x', fromId: 'c', toId: 'd', type: 'FS'});
            return {status: 'committed'}
        }};
        gantt.onDependencyClick({path: [{cls: ['neo-gantt-dependency-hit'], data: {dependencyHit: 'string:x'}}, root(gantt)]});
        del();
        expect(gantt.dependencyStore.get('x').fromId).toBe('c');
        expect(gantt.selectedDependencyIds).toEqual([]);
        del();
        expect(gantt.dependencyStore.get('x').fromId).toBe('c')
    } finally {
        const {store, dependencyStore, timeAxis} = gantt;
        gantt.destroy();
        for (const owned of [store, dependencyStore, timeAxis]) if (!owned.isDestroyed) owned.destroy()
    }
});

test('unlinkTasks refuses a record replaced under its key, and still takes the current record, a key object or a key', () => {
    const gantt = chart(['a', 'b', 'c', 'd'], [0, 6], true, {dependencyStore: {data: [{id: 'x', fromId: 'a', toId: 'd', type: 'FS'}]}});
    const asked = [];

    try {
        const stale = gantt.dependencyStore.get('x');
        gantt.dependencyStore.remove(stale);
        gantt.dependencyStore.add({id: 'x', fromId: 'c', toId: 'd', type: 'FS'});
        gantt.schedule = {unlinkTasks: edge => (asked.push(edge.id), {status: 'committed'})};
        expect(gantt.unlinkTasks(stale)).toEqual({status: 'refused', reason: 'unknown-link'});
        expect(asked).toEqual([]);
        gantt.schedule = null;
        expect(gantt.dependencyStore.get('x').fromId).toBe('c');

        const current = gantt.dependencyStore.get('x');
        expect(gantt.unlinkTasks(current)).toEqual({status: 'committed', edge: current});
        gantt.dependencyStore.add([{id: 'y', fromId: 'a', toId: 'd', type: 'FS'}, {id: 'z', fromId: 'c', toId: 'd', type: 'SS'}]);
        expect(gantt.unlinkTasks({id: 'y'}).status).toBe('committed');
        expect(gantt.unlinkTasks('z').status).toBe('committed');
        expect(gantt.dependencyStore.getCount()).toBe(0)
    } finally {
        const {store, dependencyStore, timeAxis} = gantt;
        gantt.destroy();
        for (const owned of [store, dependencyStore, timeAxis]) if (!owned.isDestroyed) owned.destroy()
    }
});

test('with a dependency store keyed by another field than id, a click and Delete, and unlinkTasks with a record, remove the link meant', () => {
    // The first link's id `c` is the second link's key
    const gantt = chart(['a', 'b', 'c', 'd'], [0, 6], true, {dependencyStore: {keyProperty: 'fromId', data: [
        {id: 'c', fromId: 'a', toId: 'd', type: 'FS'}, {id: 'different', fromId: 'c', toId: 'd', type: 'FS'}
    ]}});
    const arrows = () => gantt.dependencyLayer.arrows;

    try {
        // The route keeps its `data-dependency-id`; its hit path names the store key
        const first = arrows().find(arrow => arrow.data.dependencyId === 'c');
        expect(first.hit.key).toBe('string:a');
        gantt.onDependencyClick({path: [{cls: ['neo-gantt-dependency-hit'], data: {dependencyHit: first.hit.key}}, root(gantt)]});
        expect(gantt.selectedDependencyIds).toEqual(['a']);
        gantt.onSchedulerKeyDown({key: 'Delete', path: [{tagName: 'div'}, root(gantt)]});
        expect(gantt.dependencyStore.get('a')).toBeFalsy();
        expect(gantt.dependencyStore.get('c').id).toBe('different');
        expect(arrows().map(arrow => arrow.data.dependencyId)).toEqual(['different']);

        expect(gantt.unlinkTasks(gantt.dependencyStore.get('c')).status).toBe('committed');
        expect(gantt.dependencyStore.getCount()).toBe(0)
    } finally {
        const {store, dependencyStore, timeAxis} = gantt;
        gantt.destroy();
        for (const owned of [store, dependencyStore, timeAxis]) if (!owned.isDestroyed) owned.destroy()
    }
});

test('Delete removes exactly the clicked link when one is keyed 7 and another "7"', () => {
    const gantt = chart(['a', 'b', 'c'], [0, 6], true, {dependencyStore: {data: [
        {id: 7, fromId: 'a', toId: 'c', type: 'FS'}, {id: '7', fromId: 'b', toId: 'c', type: 'SS'}
    ]}});
    // The click carries the hit path's dataset as the DOM serializes it: strings only
    const click = type => {
        const [, key] = gantt.dependencyLayer.vdom.html.match(new RegExp(`data-dependency-hit="(${type}:7)"`));
        gantt.onDependencyClick({path: [{cls: ['neo-gantt-dependency-hit'], data: {dependencyHit: key}}, root(gantt)]})
    };
    const del = () => gantt.onSchedulerKeyDown({key: 'Delete', path: [{tagName: 'div'}, root(gantt)]});

    try {
        click('number');
        expect(gantt.selectedDependencyIds).toEqual([7]);
        del();
        expect(gantt.dependencyStore.get(7)).toBeNull();
        expect(gantt.dependencyStore.get('7')).toBeTruthy();
        expect(gantt.selectedDependencyIds).toEqual([]);

        click('string');
        expect(gantt.selectedDependencyIds).toEqual(['7']);
        del();
        expect(gantt.dependencyStore.getCount()).toBe(0)
    } finally {
        const {store, dependencyStore, timeAxis} = gantt;
        gantt.destroy();
        for (const owned of [store, dependencyStore, timeAxis]) if (!owned.isDestroyed) owned.destroy()
    }
});

test('Delete removes exactly the clicked link when the HTML parser would merge their keys, "two\\rparts" and "two\\nparts"', () => {
    const gantt = chart(['a', 'b', 'c'], [0, 6], true, {dependencyStore: {data: [
        {id: 'two\rparts', fromId: 'a', toId: 'c', type: 'FS'}, {id: 'two\nparts', fromId: 'b', toId: 'c', type: 'SS'}
    ]}});
    // An HTML parser turns `\r\n` and `\r` in an attribute into `\n`
    const keys = [...gantt.dependencyLayer.vdom.html.matchAll(/data-dependency-hit="([^"]+)"/g)].map(([, key]) => key.replace(/\r\n?/g, '\n'));

    try {
        expect(new Set(keys).size).toBe(2);
        gantt.onDependencyClick({path: [{cls: ['neo-gantt-dependency-hit'], data: {dependencyHit: keys[0]}}, root(gantt)]});
        expect(gantt.selectedDependencyIds).toEqual(['two\rparts']);
        gantt.onSchedulerKeyDown({key: 'Delete', path: [{tagName: 'div'}, root(gantt)]});
        expect(gantt.dependencyStore.get('two\rparts')).toBeFalsy();
        expect(gantt.dependencyStore.get('two\nparts')).toBeTruthy()
    } finally {
        const {store, dependencyStore, timeAxis} = gantt;
        gantt.destroy();
        for (const owned of [store, dependencyStore, timeAxis]) if (!owned.isDestroyed) owned.destroy()
    }
});

test('a key with a lone surrogate, a percent sign or a NUL projects beside an ordinary link, and Delete removes exactly it', () => {
    const odd   = ['\uD800', '50%', 'a\0b'],
          gantt = chart(['a', 'b', 'c'], [0, 6], true, {dependencyStore: {data: [
              {id: 'plain', fromId: 'a', toId: 'c', type: 'FS'},
              ...odd.map((id, i) => ({id, fromId: 'b', toId: 'c', type: ['SS', 'FF', 'FS'][i]}))
          ]}});
    const keys = () => [...gantt.dependencyLayer.vdom.html.matchAll(/data-dependency-hit="([^"]+)"/g)].map(([, key]) => key);

    try {
        expect(gantt.dependencyLayer.arrows).toHaveLength(4);
        expect(keys()).toHaveLength(4);
        for (const id of odd) {
            const key = keys().find(key => DependencyLayer.parseTypedKey(key) === id);
            // Nothing the HTML parser would rewrite is left in the attribute
            expect(key).not.toMatch(/[\r\0]/);
            gantt.onDependencyClick({path: [{cls: ['neo-gantt-dependency-hit'], data: {dependencyHit: key}}, root(gantt)]});
            expect(gantt.selectedDependencyIds).toEqual([id]);
            gantt.onSchedulerKeyDown({key: 'Delete', path: [{tagName: 'div'}, root(gantt)]});
            expect(gantt.dependencyStore.get(id)).toBeFalsy()
        }
        expect(gantt.dependencyStore.get('plain')).toBeTruthy()
    } finally {
        const {store, dependencyStore, timeAxis} = gantt;
        gantt.destroy();
        for (const owned of [store, dependencyStore, timeAxis]) if (!owned.isDestroyed) owned.destroy()
    }
});

test('a selected key that comes to name another link, in a replaced record or a swapped store, deletes nothing', () => {
    const gantt  = chart(['a', 'b', 'c'], [0, 6], true, {dependencyStore: {data: [{id: 'shared', fromId: 'a', toId: 'b', type: 'FS'}]}});
    const select = () => gantt.onDependencyClick({path: [{cls: ['neo-gantt-dependency-hit'], data: {dependencyHit: 'string:shared'}}, root(gantt)]}),
          del    = () => gantt.onSchedulerKeyDown({key: 'Delete', path: [{tagName: 'div'}, root(gantt)]}),
          link   = () => gantt.dependencyStore.get('shared');
    let first;

    try {
        // The record behind the selected key is replaced in the same store
        select();
        gantt.dependencyStore.remove(link());
        gantt.dependencyStore.add({id: 'shared', fromId: 'b', toId: 'c', type: 'FS'});
        expect(gantt.selectedDependencyIds).toEqual([]);
        del();
        expect(link().fromId).toBe('b');

        // The chart's store is swapped for one with another link under the selected key
        select();
        expect(gantt.selectedDependencyIds).toEqual(['shared']);
        first = gantt.dependencyStore;
        gantt.dependencyStore = Neo.create(DependencyStore, {data: [{id: 'shared', fromId: 'a', toId: 'c', type: 'FS'}]});
        expect(gantt.selectedDependencyIds).toEqual([]);
        del();
        expect(link().toId).toBe('c')
    } finally {
        const {store, dependencyStore, timeAxis} = gantt;
        gantt.destroy();
        for (const owned of [store, dependencyStore, timeAxis, first]) if (owned && !owned.isDestroyed) owned.destroy()
    }
});
