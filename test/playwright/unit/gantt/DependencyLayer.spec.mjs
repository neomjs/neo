import {expect, test} from '@playwright/test';
import {setup}        from '../../setup.mjs';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import DependencyLayer from '../../../../src/gantt/DependencyLayer.mjs';
import DependencyStore from '../../../../src/gantt/DependencyStore.mjs';
import RecordFactory   from '../../../../src/data/RecordFactory.mjs';
import TaskModel       from '../../../../src/gantt/TaskModel.mjs';
import TaskStore       from '../../../../src/gantt/TaskStore.mjs';
import TimeAxis        from '../../../../src/timeline/TimeAxis.mjs';

const appName = 'GanttDependencyLayerTest', epoch = Date.UTC(2026, 0, 1);
setup({neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false},
    appConfig: {name: appName, isMounted: () => true}});

test('highlighted edges use neutral classes and markers, and borrowed inputs survive teardown', () => {
    const tasks = Neo.create(TaskStore, {data: [
        {id: 'a', isLeaf: true, startDate: new Date(epoch), endDate: new Date(epoch + 60_000)},
        {id: 'b', isLeaf: true, startDate: new Date(epoch + 120_000), endDate: new Date(epoch + 180_000)}
    ]});
    const edges = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: new Date(epoch), end: new Date(epoch + 600_000), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: tasks, dependencyStore: edges, timeAxis: axis,
        highlightedDependencyIds: ['ab'], viewportWidth: 600});
    try {
        const [arrow] = layer.project();
        expect(arrow.cls).toContain('neo-gantt-dependency-arrow-highlighted');
        expect(arrow.data.highlighted).toBe('true');
        expect(arrow['marker-end']).toContain('__arrowhead-highlighted');
        expect(layer.vdom.html).toContain('data-highlighted="true"')
    } finally { layer.destroy() }
    expect(tasks.isDestroyed).not.toBe(true);
    expect(edges.isDestroyed).not.toBe(true);
    expect(axis.isDestroyed).not.toBe(true);
    tasks.destroy(); edges.destroy(); axis.destroy()
});

test('a link to the second of two successors starting on its end date never crosses the first one\'s bar', () => {
    const date  = x => new Date(epoch + x * 60_000);
    const task  = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    const store = Neo.create(TaskStore, {data: [task('design', 20, 108), task('build', 108, 200), task('test', 108, 160)]});
    const links = Neo.create(DependencyStore, {data: [{id: 'to-test', fromId: 'design', toId: 'test', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, rowHeight: 24, timeAxis: axis, viewportWidth: 400, bufferPx: 0});

    try {
        const [route] = layer.project();
        // Row 1 holds build from x 108 on; the route turns on the boundary below design (y 24) and drops at x 96
        expect(route.d).toBe('M 108 12 L 116 12 Q 120 12 120 16 L 120 20 Q 120 24 116 24 L 100 24 Q 96 24 96 28 L 96 56 Q 96 60 100 60 L 108 60')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('adjacent finish-to-start tasks meet the near edge with a single rounded turn when there is room', () => {
    const date  = x => new Date(epoch + x * 60_000);
    const task  = (id, from, to) => ({id, title:id, isLeaf:true, parentId:null, startDate:date(from), endDate:date(to)});
    const a     = task('a', 10, 60), b = task('b', 60, 100);
    const store = Neo.create(TaskStore, {data:[a, b]});
    const edges = Neo.create(DependencyStore, {data:[{id:'ab', fromId:'a', toId:'b', type:'FS'}]});
    const axis  = Neo.create(TimeAxis, {start:date(0), end:date(200), pxPerMinute:1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore:store, dependencyStore:edges, timeAxis:axis, rowHeight:40, barMarginPct:10});
    const route = () => layer.project()[0].d;

    try {
        expect(route()).toBe('M 60 20 L 68 20 Q 72 20 72 24 L 72 44');
        store.data = [b, a];
        expect(route()).toBe('M 60 60 L 68 60 Q 72 60 72 56 L 72 36');
        layer.barMarginPct = 25;
        expect(route()).toMatch(/L 72 30$/);
        store.data = [a, task('b', 60, 76)];
        expect(route()).toMatch(/L 68 50$/);
        store.data = [a, task('b', 60, 66)];
        expect(route()).toBe('M 60 20 L 68 20 Q 72 20 72 24 L 72 36 Q 72 40 68 40 L 52 40 Q 48 40 48 44 L 48 56 Q 48 60 52 60 L 60 60')
    } finally {
        layer.destroy(); edges.destroy(); store.destroy(); axis.destroy()
    }
});

test('all link types route outside both endpoint bars in both horizontal orders', () => {
    const layer = Neo.create(DependencyLayer, {appName, rowHeight: 40});

    try {
        const source = {left: 100, right: 160, top: 4, bottom: 36};

        for (const type of ['FS', 'SS', 'FF', 'SF']) {
            const x1 = type[0] === 'S' ? source.left : source.right;

            for (const delta of [60, -10]) {
                const x2     = x1 + delta,
                      target = type[1] === 'S'
                          ? {left: x2, right: x2 + 60, top: 44, bottom: 76}
                          : {left: x2 - 60, right: x2, top: 44, bottom: 76},
                      path   = layer.buildPathD({startOffsetY: type === 'SF' ? 8 : 0, type, x1, x2, y1: 20, y2: 60}),
                      points = DependencyLayer.pathPoints(path);

                expect(points.length).toBeGreaterThan(1);

                for (let i = 1; i < points.length; i++) {
                    const [ax, ay] = points[i - 1],
                          [bx, by] = points[i];

                    expect(ax === bx || ay === by, path).toBe(true);

                    for (const {left, right, top, bottom} of [source, target]) {
                        const crosses = ax === bx
                            ? ax > left && ax < right && Math.min(ay, by) < bottom && Math.max(ay, by) > top
                            : ay > top && ay < bottom && Math.min(ax, bx) < right && Math.max(ax, bx) > left;

                        expect(crosses, `${type}, anchor delta ${delta}: ${path}`).toBe(false)
                    }
                }
            }
        }
    } finally {
        layer.destroy()
    }
});

test('the buffered horizontal window intersects the rounded SVG route, including turns outside its anchors', () => {
    const date = x => new Date(epoch + x * 60_000);
    const task = (id, x, extra) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null,
        startDate: date(x), endDate: date(x + 8), ...extra});
    const edge  = (id, fromId, toId, type) => ({id, fromId, toId, type});
    const store = Neo.create(TaskStore, {data: [
        task('a', 100.004), task('b', 100.004), task('c', 200.006), task('d', 200.006),
        task('parent', 650, {isLeaf: false}), task('child', 680, {parentId: 'parent'})
    ]});
    const dependencies = Neo.create(DependencyStore, {data: [
        edge('return-sf', 'c', 'a', 'SF'), edge('left', 'a', 'b', 'SS'), edge('forward', 'a', 'c', 'FS'),
        edge('right', 'c', 'd', 'FF'), edge('return-fs', 'c', 'a', 'FS'), edge('child-link', 'parent', 'child', 'FS')
    ]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(1000), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: dependencies,
        rowHeight: 24, timeAxis: axis, viewportWidth: 1000, bufferPx: 0});
    const project = (scrollLeft, viewportWidth, bufferPx=0) => {
        layer.set({scrollLeft, viewportWidth, bufferPx});
        return layer.project().map(p => [p.data.dependencyId, p.id, p.d])
    };
    try {
        const full = project(0, 1000);
        const byId = new Map(full.map(p => [p[0], p]));
        expect([...byId.keys()]).toEqual(['return-sf','left','forward','right','return-fs','child-link']);
        expect(byId.get('left')).toEqual(['left', layer.id + '__dep__left', 'M 100 12 L 92 12 Q 88 12 88 16 L 88 32 Q 88 36 92 36 L 100 36']);
        expect(byId.get('right')[2]).toBe('M 208.01 60 L 216.01 60 Q 220.01 60 220.01 64 L 220.01 80 Q 220.01 84 216.01 84 L 208.01 84');
        // The SF return leaves above the arrival into c (y 60) and turns on the boundary to row b (y 48).
        expect(byId.get('return-sf')[2]).toBe('M 200.01 55.68 L 191.85 55.68 Q 188.01 55.68 188.01 51.84 L 188.01 51.84 Q 188.01 48 184.17 48 L 124 48 Q 120 48 120 44 L 120 16 Q 120 12 116 12 L 108 12');
        expect(byId.get('return-fs')[2]).toBe('M 208.01 60 L 216.01 60 Q 220.01 60 220.01 56 L 220.01 52 Q 220.01 48 216.01 48 L 92 48 Q 88 48 88 44 L 88 16 Q 88 12 92 12 L 100 12');
        expect(byId.get('forward')[2]).toBe('M 108 12 L 150.01 12 Q 154.01 12 154.01 16 L 154.01 56 Q 154.01 60 158.01 60 L 200.01 60');
        // The left edge needs overscan to touch x=88. The right edge rounds out to 220.01.
        expect(project(86, 1, 1)).toEqual(['left','return-fs'].map(id => byId.get(id)));
        expect(project(86, 1)).toEqual([]);
        expect(project(220.01, 1)).toEqual(['right','return-fs'].map(id => byId.get(id)));
        expect(project(220.011, 1)).toEqual([]);
        expect(project(188.01, 1)).toContainEqual(byId.get('return-sf'));
        expect(project(150, 1)).toEqual(['return-sf','forward','return-fs'].map(id => byId.get(id)));
        expect(project(800, 20)).toEqual([]);
        store.collapse('parent');
        expect(project(0, 1000)).toEqual(full.filter(([id]) => id !== 'child-link'));
        store.expand('parent');
        expect(project(0, 1000)).toEqual(full)
    } finally {
        layer.destroy(); axis.destroy(); dependencies.destroy(); store.destroy()
    }
});

test('with the axis starting past the overscan, a scroll keeps the projected window until it crosses it', () => {
    const date  = x => new Date(epoch + x * 60_000);
    const task  = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    const store = Neo.create(TaskStore, {data: [task('a', 10, 20), task('b', 30, 40)]});
    const links = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(4000), pxPerMinute: 1});
    // The axis starts 800 px into its region, beyond 40 px of overscan
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis,
        axisLeft: 800, bufferPx: 40, scrollLeft: 50, viewportWidth: 1000});
    const project     = layer.project.bind(layer);
    let   projections = 0;

    try {
        project();
        layer.project = () => (projections++, project());

        // Until the axis start scrolls 40 px past the region's left edge, the visible axis stays inside [0, 1040]
        layer.scrollLeft = 51;
        layer.scrollLeft = 839;
        expect(projections).toBe(0);

        layer.scrollLeft = 841;
        expect(projections).toBe(1)
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('links into and out of a milestone meet the left and right points of its diamond', () => {
    const
        date      = x => new Date(epoch + x * 60_000),
        rowHeight = 40,
        half      = DependencyLayer.milestoneHalfSize(rowHeight),
        store     = Neo.create(TaskStore, {data: [
            {id: 'work-a', isLeaf: true, startDate: date(40),  endDate: date(100)},
            {id: 'gate',   isLeaf: true, startDate: date(160), endDate: date(160), milestone: true},
            {id: 'work-b', isLeaf: true, startDate: date(220), endDate: date(280)}
        ]}),
        links     = Neo.create(DependencyStore, {data: [
            {id: 'to-gate-fs',   fromId: 'work-a', toId: 'gate',   type: 'FS'},
            {id: 'from-gate-fs', fromId: 'gate',   toId: 'work-b', type: 'FS'},
            {id: 'from-gate-ss', fromId: 'gate',   toId: 'work-b', type: 'SS'},
            {id: 'to-gate-ff',   fromId: 'work-a', toId: 'gate',   type: 'FF'},
            {id: 'to-gate-sf',   fromId: 'work-a', toId: 'gate',   type: 'SF'}
        ]}),
        axis      = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1}),
        layer     = Neo.create(DependencyLayer, {
            appName, bufferPx: 0, dependencyStore: links, rowHeight, taskStore: store, timeAxis: axis, viewportWidth: 400
        });

    try {
        const byId = new Map(layer.project().map(route => [route.data.dependencyId, route]));

        expect(half).toBe(11);
        expect(byId.get('to-gate-fs').d).toMatch(new RegExp(`^M 100 20 .* L ${160 - half} 60$`));
        expect(byId.get('from-gate-fs').d).toBe(`M ${160 + half} 60 L ${160 + half + 8} 60 Q ${160 + half + 12} 60 ${160 + half + 12} 64 L ${160 + half + 12} 76 Q ${160 + half + 12} 80 ${160 + half + 16} 80 L 204 80 Q 208 80 208 84 L 208 96 Q 208 100 212 100 L 220 100`);
        expect(byId.get('from-gate-ss').d).toMatch(new RegExp(`^M ${160 - half} 60 .* L 220 100$`));
        expect(byId.get('to-gate-ff').d).toMatch(new RegExp(`^M 100 20 .* L ${160 + half} 60$`));
        expect(byId.get('to-gate-sf').d).toBe(`M 40 20 L 32 20 Q 28 20 28 24 L 28 36 Q 28 40 32 40 L ${160 + half + 8} 40 Q ${160 + half + 12} 40 ${160 + half + 12} 44 L ${160 + half + 12} 56 Q ${160 + half + 12} 60 ${160 + half + 8} 60 L ${160 + half} 60`);

        // When a successor starts just past a milestone's exit stub (inX within 2*r of outX), drop straight down at outX
        // instead of inserting a tiny stair-step jog on the row boundary
        const straightDrop = layer.buildPathD({fromMilestone: true, type: 'FS', x1: 160 + half, x2: 160 + half + 26, y1: 60, y2: 100});
        expect(straightDrop).toBe(`M ${160 + half} 60 L ${160 + half + 8} 60 Q ${160 + half + 12} 60 ${160 + half + 12} 64 L ${160 + half + 12} 96 Q ${160 + half + 12} 100 ${160 + half + 16} 100 L ${160 + half + 26} 100`)
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('uses insetInlineStart for axisLeft and honors negative RTL scrollLeft offsets', () => {
    const date  = x => new Date(epoch + x * 60_000);
    const task  = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    const store = Neo.create(TaskStore, {data: [task('a', 10, 20), task('b', 30, 40)]});
    const links = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(4000), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {
        appName,
        taskStore      : store,
        dependencyStore: links,
        timeAxis       : axis,
        axisLeft       : 800,
        bufferPx       : 40,
        scrollLeft     : -50,
        viewportWidth  : 1000
    });
    const project     = layer.project.bind(layer);
    let   projections = 0;

    try {
        project();
        expect(layer.vdom.style.insetInlineStart).toBe('800px');

        layer.project = () => (projections++, project());

        // Negative RTL scroll stays inside [0, 1040] until |scrollLeft| - axisLeft exceeds bufferPx (40).
        layer.scrollLeft = -839;
        expect(layer.needsReprojection(-839)).toBe(false);
        expect(projections).toBe(0);

        layer.scrollLeft = -841;
        expect(projections).toBe(1)
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('a link to a task with null dates draws nothing', () => {
    const date  = x => new Date(epoch + x * 60_000);
    const store = Neo.create(TaskStore, {data: [
        {id: 'a', isLeaf: true, startDate: date(10), endDate: date(20)},
        {id: 'b', isLeaf: true, startDate: null, endDate: null}
    ]});
    const links = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, rowHeight: 24, timeAxis: axis, viewportWidth: 400, bufferPx: 0});
    try {
        expect(layer.project()).toEqual([])
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('a link with lag projects an escaped label before its arrowhead, through the labels; a link without lag projects none', () => {
    const day  = 86_400_000,
          date = x => new Date(epoch + x * day),
          task = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    const store = Neo.create(TaskStore, {data: [task('a', 1, 3), task('b', 5, 7), task('c', 7, 9), task('d', 2, 4)]});
    const links = Neo.create(DependencyStore, {data: [
        {id: 'ab', fromId: 'a', toId: 'b', type: 'FS', lag: 2, lagUnit: 'day'},
        {id: 'bc', fromId: 'b', toId: 'c', type: 'FS', lag: 0, lagUnit: 'day'},
        {id: 'cd', fromId: 'c', toId: 'd', type: 'FF', lag: -90, lagUnit: 'minute'}
    ]});
    // 100 px per day
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(12), pxPerMinute: 100 / 1440});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, rowHeight: 40,
        timeAxis: axis, viewportWidth: 1200});

    try {
        const [ab, bc, cd] = layer.project();
        // The finish-to-start arrow arrives at b's start (x 500, row 1 centre y 60) from the inline start
        expect(ab.lagLabel).toEqual({text: '+2d', insetInlineEnd: 1200 - 500 + 12, top: 60});
        expect(bc.lagLabel).toBeNull();
        // A finish link arrives at d's finish (x 400) from the inline end
        expect(cd.lagLabel).toEqual({text: '-90m', insetInlineStart: 412, top: 140});
        expect(layer.vdom.html.match(/neo-gantt-dependency-lag/g)).toHaveLength(2);
        expect(layer.vdom.html).toContain('style="inset-inline-end:712px;top:60px" data-dependency-lag="ab">+2d</div>');
        expect(layer.vdom.html).not.toContain('data-dependency-lag="bc"');
        // Only the arrow names its link in data-dependency-id
        expect(layer.vdom.html.match(/data-dependency-id="ab"/g)).toHaveLength(1);

        layer.labels = {...layer.labels, lagDay: '<b>{lag} days</b>'};
        expect(layer.arrows[0].lagLabel.text).toBe('<b>+2 days</b>');
        expect(layer.vdom.html).toContain('>&lt;b&gt;+2 days&lt;/b&gt;</div>');
        expect(layer.formatLag(4, 'hours')).toBe('+4h');
        expect(layer.formatLag(0, 'day')).toBe('');
        // Shown as scheduled, unrounded: a thousandth of a day still delays the successor
        expect(layer.formatLag(0.001, 'day')).toBe('<b>+0.001 days</b>');
        expect(layer.formatLag(-1.005, 'hour')).toBe('-1.005h');
        // A second lagged link into b arrives at the same point: its label stacks above the first one
        links.add({id: 'db', fromId: 'd', toId: 'b', type: 'FS', lag: 1, lagUnit: 'day'});
        expect(layer.project().map(({lagLabel}) => lagLabel?.top)).toEqual([60, undefined, 140, 48])
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('each link lies on a transparent hit path, and its selection survives a re-projection', () => {
    const date  = x => new Date(epoch + x * 60_000);
    const task  = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    const store = Neo.create(TaskStore, {data: [task('a', 10, 20), task('b', 60, 80), task('c', 100, 120)]});
    const links = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}, {id: 'bc', fromId: 'b', toId: 'c', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(4000), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis,
        bufferPx: 0, dependencyCreation: true, viewportWidth: 400});
    const hits = () => [...layer.vdom.html.matchAll(/<path id="[^"]+__hit__[^"]+" class="([^"]+)" d="([^"]+)" role="img" aria-label="([^"]+)" data-dependency-hit="([^"]+)">/g)]
        .map(([, cls, d, name, id]) => ({cls, d, id, name}));

    try {
        const arrows = layer.project();
        // Each hit path follows its arrow, less the stretch where its band would cover the source's finish dot
        expect(hits().map(({cls, id, name}) => ({cls, id, name}))).toEqual(arrows.map(({data}) => ({cls: 'neo-gantt-dependency-hit',
            id: `string:${data.dependencyId}`, name: `Link from ${data.fromId} to ${data.toId}`})));
        // a's arrow runs 20 px from its finish (x 20, y 24), then down: its hit path starts 11.5 px beyond the finish
        expect(arrows[0].d).toBe('M 20 24 L 36 24 Q 40 24 40 28 L 40 68 Q 40 72 44 72 L 60 72');
        expect(hits()[0].d.startsWith('M 31.5 24 ')).toBe(true);
        expect(hits()[0].d.endsWith('L 60 72')).toBe(true);
        // Without link creation no bar has a terminal: the hit path follows the whole route
        layer.dependencyCreation = false;
        expect(hits()[0].d.startsWith('M 20 24 ')).toBe(true);
        expect(hits()[0].d.endsWith('L 60 72')).toBe(true);
        layer.dependencyCreation = true;
        // Each hit path has its own node id
        expect(layer.vdom.html).toContain(`id="${layer.id}__hit__string:ab"`);

        layer.selectedDependencyIds = ['bc'];
        expect(layer.arrows.map(({data}) => data.selected)).toEqual([undefined, 'true']);
        expect(hits()[1].cls).toBe('neo-gantt-dependency-hit neo-selected');
        expect(layer.vdom.html).toContain('data-type="FS" data-selected="true"');

        // A scroll beyond the projected window re-projects from the stores: the link stays selected
        layer.scrollLeft = 2000;
        layer.scrollLeft = 0;
        expect(layer.arrows[1].data.selected).toBe('true');
        expect(hits()[1].cls).toBe('neo-gantt-dependency-hit neo-selected');

        layer.selectedDependencyIds = [];
        expect(layer.vdom.html).not.toContain('selected')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('a selection keeps the type of its key: the link keyed 7 and the one keyed "7" are told apart', () => {
    const date         = x => new Date(epoch + x * 60_000);
    const task         = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    const store        = Neo.create(TaskStore, {data: [task('a', 10, 20), task('b', 60, 80)]});
    const links        = Neo.create(DependencyStore, {data: [{id: 7, fromId: 'a', toId: 'b', type: 'FS'}, {id: '7', fromId: 'a', toId: 'b', type: 'SS'}]});
    const axis         = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1});
    const layer        = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis, viewportWidth: 400});
    const selectedHits = () => [...layer.vdom.html.matchAll(/class="neo-gantt-dependency-hit neo-selected"[^>]* data-dependency-hit="([^"]+)"/g)].map(([, id]) => id);

    try {
        layer.project();
        expect(layer.vdom.html).toContain('data-dependency-hit="number:7"');
        expect(layer.vdom.html).toContain('data-dependency-hit="string:7"');

        layer.selectedDependencyIds = [7];
        expect(selectedHits()).toEqual(['number:7']);
        expect(layer.arrows.map(({data}) => `${data.type}:${data.selected}`)).toEqual(['FS:true', 'SS:undefined']);

        layer.selectedDependencyIds = ['7'];
        expect(selectedHits()).toEqual(['string:7'])
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('a lag label stands beside the last run of a link that drops onto or rises to its adjacent target', () => {
    const day  = 86_400_000,
          date = x => new Date(epoch + x * day),
          task = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    // b starts where a and c finish, in the rows above and below it
    const store = Neo.create(TaskStore, {data: [task('a', 1, 3), task('b', 3, 5), task('c', 1, 3)]});
    const links = Neo.create(DependencyStore, {data: [
        {id: 'ab', fromId: 'a', toId: 'b', type: 'FS', lag: 2, lagUnit: 'day'},
        {id: 'cb', fromId: 'c', toId: 'b', type: 'FS', lag: 1, lagUnit: 'hour'}
    ]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(12), pxPerMinute: 100 / 1440});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, rowHeight: 40,
        timeAxis: axis, viewportWidth: 1200});

    try {
        const [ab, cb] = layer.project();
        // Each route turns down or up at x 312 and ends at b's top (60 - 14.4) or bottom (60 + 14.4)
        expect(ab.d.endsWith('L 312 45.6')).toBe(true);
        expect(cb.d.endsWith('L 312 74.4')).toBe(true);
        // On the inline-start side of that run, 4 px from it: above the tip for a, below it for c
        expect(ab.lagLabel).toEqual({text: '+2d', insetInlineEnd: 1200 - 312 + 4, top: 45.6});
        expect(cb.lagLabel).toEqual({text: '+1h', insetInlineEnd: 1200 - 312 + 4, top: 74.4, below: true});
        expect(layer.vdom.html).toContain('class="neo-gantt-dependency-lag neo-below" style="inset-inline-end:892px;top:74.4px"')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('clipPathD leaves out the stretches of a route inside its boxes, through a rounded corner, at either end or between', () => {
    const box = (x0, y0, x1, y1) => ({x0, y0, x1, y1});
    expect(DependencyLayer.clipPathD({boxes: [box(-5, -5, 20, 18)], d: 'M 0 0 L 10 0 L 10 40'})).toBe('M 10 18 L 10 40');
    expect(DependencyLayer.clipPathD({boxes: [box(5, 30, 15, 50)], d: 'M 0 0 L 10 0 L 10 40'})).toBe('M 0 0 L 10 0 L 10 30');
    expect(DependencyLayer.clipPathD({boxes: [box(-5, -5, 8, 2)], d: 'M 0 0 L 6 0 Q 10 0 10 4 L 10 30'})).toBe('M 8 0 L 10 0 L 10 4 L 10 30');
    // A box in the middle splits the route in two
    expect(DependencyLayer.clipPathD({boxes: [box(10, -5, 20, 5)], d: 'M 0 0 L 40 0'})).toBe('M 0 0 L 10 0 M 20 0 L 40 0');
    expect(DependencyLayer.clipPathD({boxes: [box(-6, -11, 20, 11)], d: 'M 0 0 L 20 0'})).toBeNull();
    // A band grows each box across its run only: 4 px above and below a horizontal run, beside a vertical one
    expect(DependencyLayer.clipPathD({boxes: [box(10, 2, 20, 8)], d: 'M 0 0 L 40 0', pad: 4})).toBe('M 0 0 L 10 0 M 20 0 L 40 0');
    expect(DependencyLayer.clipPathD({boxes: [box(10, 5, 20, 8)], d: 'M 0 0 L 40 0', pad: 4})).toBe('M 0 0 L 40 0');
    expect(DependencyLayer.clipPathD({boxes: [box(2, 10, 8, 20)], d: 'M 0 0 L 0 40', pad: 4})).toBe('M 0 0 L 0 10 M 0 20 L 0 40')
});

/**
 * @summary Samples the 8 px band of an `M`/`L` path, across and along each run, and returns the samples inside any
 * of the boxes.
 * @param {String}   d
 * @param {Object[]} boxes
 * @returns {Number[][]}
 */
function bandInside(d, boxes) {
    const found = [];
    for (const run of d.split('M').filter(Boolean)) {
        const points = run.split('L').map(pair => pair.trim().split(' ').map(Number));
        for (let n = 1; n < points.length; n++) {
            const [ax, ay] = points[n - 1], [bx, by] = points[n],
                  length   = Math.hypot(bx - ax, by - ay) || 1,
                  [nx, ny] = [-(by - ay) / length, (bx - ax) / length];
            for (let t = 0; t <= 1; t += 0.05) for (let s = -4; s <= 4; s += 1) {
                const x = ax + (bx - ax) * t + nx * s,
                      y = ay + (by - ay) * t + ny * s;
                if (boxes.some(({x0, x1, y0, y1}) => x > x0 + 0.01 && x < x1 - 0.01 && y > y0 + 0.01 && y < y1 - 0.01)) found.push([x, y])
            }
        }
    }
    return found
}

// A finish dot, hovered: from 1.5 px before its bar's finish to 11.5 px beyond, 6.5 px above and below its centre
const dotBox = ([x, y]) => ({x0: x - 1.5, x1: x + 11.5, y0: y - 6.5, y1: y + 6.5});

test('a compact link beside a finish terminal keeps a hit path outside it, and the whole route without link creation', () => {
    const day  = 86_400_000,
          date = x => new Date(epoch + x * day),
          task = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    // b starts where a finishes, in the next row; c is far off
    const store = Neo.create(TaskStore, {data: [task('a', 1, 3), task('b', 3, 5), task('c', 8, 9)]});
    const links = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}, {id: 'ac', fromId: 'a', toId: 'c', type: 'FF'}]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(12), pxPerMinute: 100 / 1440});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, rowHeight: 20,
        dependencyCreation: true, timeAxis: axis, viewportWidth: 1200});
    const boxes = [[300, 10], [500, 30], [900, 50]].map(dotBox);

    try {
        let [ab, ac] = layer.project();
        // The adjacent link turns down 12 px beyond a's finish: its band keeps off a's dot, beside it and below it
        // down to the arrowhead at b's top
        expect(ab.d.startsWith('M 300 10')).toBe(true);
        expect(ab.hit.d).toBe('M 311.5 10 L 312 10 M 312 16.5 L 312 22.8');
        expect(layer.vdom.html).toContain('data-dependency-hit="string:ab"');
        expect(bandInside(ab.hit.d, boxes)).toEqual([]);
        // The finish-to-finish link keeps a hit path between the dots, its band off them
        expect(bandInside(ac.hit.d, boxes)).toEqual([]);

        // Bars filling their rows leave the shortest route: it keeps the stretch down to the arrowhead, named
        layer.barMarginPct = 0;
        [ab] = layer.arrows;
        expect(ab.d).toBe('M 300 10 L 308 10 Q 312 10 312 14 L 312 20');
        expect(ab.hit.d).toBe('M 311.5 10 L 312 10 M 312 16.5 L 312 20');
        expect(ab.hit.name).toBe('Link from a to b');
        expect(bandInside(ab.hit.d, boxes)).toEqual([]);
        layer.barMarginPct = 14;

        // A chart that offers no link creation draws no terminals: the hit paths follow the whole routes
        layer.dependencyCreation = false;
        [ab] = layer.arrows;
        expect(ab.hit.d.startsWith('M 300 10')).toBe(true);
        // Nor where creation rejects a task: only c may start links here
        layer.dependencyCreation = from => from.id === 'c';
        [ab] = layer.arrows;
        expect(ab.hit.d.startsWith('M 300 10')).toBe(true)
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('a hit path leaves out the finish terminal of a task in a row it crosses', () => {
    const date = x => new Date(epoch + x * 60_000);
    const task = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    // m, between a and b, finishes just left of where a's link turns down (x 40) so m's bar is clear while its dot straddles x 40
    const store = Neo.create(TaskStore, {data: [task('a', 10, 20), task('m', 26, 36), task('b', 60, 80)]});
    const links = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis,
        dependencyCreation: true, viewportWidth: 400});

    try {
        let [ab] = layer.project();
        expect(ab.d).toBe('M 20 24 L 36 24 Q 40 24 40 28 L 40 116 Q 40 120 44 120 L 60 120');
        // Beyond a's dot, then down to m's dot and on below it to b
        expect(ab.hit.d).toContain('L 40 65.5 M 40 78.5 L 40 116');
        expect(bandInside(ab.hit.d, [[20, 24], [36, 72], [80, 120]].map(dotBox))).toEqual([]);

        // Where only a may start links, m has no dot to leave out
        layer.dependencyCreation = from => from.id === 'a';
        [ab] = layer.arrows;
        expect(ab.hit.d).not.toContain('M 40 78.5');
        expect(ab.hit.d.startsWith('M 31.5 24 ')).toBe(true)
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('a crossed bar narrower than the minimum width has its dot at the drawn finish, not at its end date', () => {
    const date = x => new Date(epoch + x * 60_000);
    const task = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    // m lasts a minute: drawn 4 px wide by default its dot is clear of a's route at x 40, drawn 10 px wide it is not
    const store = Neo.create(TaskStore, {data: [task('a', 10, 20), task('m', 20, 21), task('b', 60, 80)]});
    const links = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis,
        dependencyCreation: true, viewportWidth: 400});

    try {
        let [ab] = layer.project();
        expect(ab.d).toBe('M 20 24 L 36 24 Q 40 24 40 28 L 40 116 Q 40 120 44 120 L 60 120');
        expect(ab.hit.d).not.toContain('M 40 78.5');
        expect(ab.hit.d.startsWith('M 31.5 24 ')).toBe(true);

        layer.minBarWidthPx = 10;
        [ab] = layer.arrows;
        expect(ab.hit.d).toContain('L 40 65.5 M 40 78.5 L 40 116');
        expect(bandInside(ab.hit.d, [[20, 24], [30, 72], [80, 120]].map(dotBox))).toEqual([]);

        // A task wholly before the axis has no bar drawn, so no dot at the axis start either
        store.getAt(1).set({startDate: date(-30), endDate: date(-20)});
        [ab] = layer.project();
        expect(ab.hit.d).not.toContain('M 40 78.5')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('the dots a long route passes are looked up by its stretch of the axis, and not at all without link creation', () => {
    const day  = 86_400_000,
          date = x => new Date(epoch + x * day),
          rows = 700,
          data = Array.from({length: rows}, (v, i) => ({id: `t${i}`, title: `t${i}`, isLeaf: true, collapsed: false,
              parentId: null, startDate: date(i % 50), endDate: date(i % 50 + 1)}));
    // Each link runs from a task near the top to one near the bottom, past hundreds of rows
    const store = Neo.create(TaskStore, {data});
    const links = Neo.create(DependencyStore, {data: Array.from({length: 250}, (v, i) => ({id: `l${i}`,
        fromId: `t${i}`, toId: `t${rows - 250 + i}`, type: 'SS'}))});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(60), pxPerMinute: 100 / 1440});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, rowHeight: 20,
        timeAxis: axis, viewportWidth: 6000});

    try {
        const routes = layer.project();
        expect(routes.length).toBe(250);
        // Without link creation no dot is indexed or looked up
        expect(routes.every(route => layer.terminalBoxes(route.d).length === 0)).toBe(true);

        layer.dependencyCreation = true;
        const counts = layer.arrows.map(route => layer.terminalBoxes(route.d).length);
        // A dot every 50 rows per day: a route's vertical run, two days wide at most, meets a few dozen of 700
        expect(Math.max(...counts)).toBeLessThan(rows / 10);
        // Nor does the lookup miss one: checked against every dot, each bar 100 px a day
        const dots = data.map((task, i) => dotBox([(i % 50 + 1) * 100, i * 20 + 10]));
        expect(layer.arrows.filter((route, i) => i % 25 === 0)
            .every(route => route.hit.d === null || bandInside(route.hit.d, dots).length === 0)).toBe(true)
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('a task title reading like a placeholder stays as written in the link name', () => {
    const date  = x => new Date(epoch + x * 60_000);
    const store = Neo.create(TaskStore, {data: [
        {id: 'a', title: 'A {to}', isLeaf: true, collapsed: false, parentId: null, startDate: date(10), endDate: date(20)},
        {id: 'b', title: 'B {from}', isLeaf: true, collapsed: false, parentId: null, startDate: date(60), endDate: date(80)}
    ]});
    const links = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis, viewportWidth: 400});

    try {
        expect(layer.project()[0].hit.name).toBe('Link from A {to} to B {from}')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});


/**
 * @summary Tests whether a point `[px, py]` falls within `HIT_HALF_PX` (4 px) of any straight run in an SVG `M`/`L` path.
 * @param {String} d
 * @param {Number} px
 * @param {Number} py
 * @returns {Boolean}
 */
function hitsPath(d, px, py) {
    if (!d) return false;
    for (const run of d.split('M').filter(Boolean)) {
        const points = run.split('L').map(pair => pair.trim().split(' ').map(Number));
        for (let n = 1; n < points.length; n++) {
            const [ax, ay] = points[n - 1],
                  [bx, by] = points[n],
                  minX     = Math.min(ax, bx) - 4,
                  maxX     = Math.max(ax, bx) + 4,
                  minY     = Math.min(ay, by) - 4,
                  maxY     = Math.max(ay, by) + 4;
            if (px >= minX && px <= maxX && py >= minY && py <= maxY) return true
        }
    }
    return false
}

test('consecutive aligned finish-to-start successors share a visual-only fork stem with branch-only hit targets', () => {
    const date = x => new Date(epoch + x * 60_000);
    const task = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    // Zero-gap aligned successors (a spans x=0..20, b and c start at x=20 on rows 1 and 2)
    const store = Neo.create(TaskStore, {data: [task('a', 0, 20), task('b', 20, 50), task('c', 20, 40)]});
    const links = Neo.create(DependencyStore, {data: [
        {id: 'ab', fromId: 'a', toId: 'b', type: 'FS'},
        {id: 'ac', fromId: 'a', toId: 'c', type: 'FS'}
    ]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis, viewportWidth: 400});

    try {
        let [ab, ac] = layer.project();
        expect(ab.d).toBe('M 20 24 L 28 24 Q 32 24 32 28 L 32 44 Q 32 48 28 48 L 12 48 Q 8 48 8 52 L 8 68 Q 8 72 12 72 L 20 72');
        expect(ac.d).toBe('M 20 24 L 28 24 Q 32 24 32 28 L 32 44 Q 32 48 28 48 L 12 48 Q 8 48 8 52 L 8 116 Q 8 120 12 120 L 20 120');

        // Hit targets cover only each branch's horizontal entry; the shared stem at (8, 60) is visual-only
        expect(ab.hit.d).toBe('M 8 72 L 20 72');
        expect(ac.hit.d).toBe('M 8 120 L 20 120');
        expect(hitsPath(ab.hit.d, 8, 60)).toBe(false);
        expect(hitsPath(ac.hit.d, 8, 60)).toBe(false);
        expect(hitsPath(ab.hit.d, 17, 72)).toBe(true);
        expect(hitsPath(ac.hit.d, 17, 72)).toBe(false);
        expect(hitsPath(ac.hit.d, 17, 120)).toBe(true);
        expect(hitsPath(ab.hit.d, 17, 120)).toBe(false);

        // Mirrored RTL coordinates (x -> 400 - x) preserve branch-only hit separation
        expect(hitsPath('M 392 72 L 380 72', 392, 60)).toBe(false);
        expect(hitsPath('M 392 120 L 380 120', 392, 60)).toBe(false);
        expect(hitsPath('M 392 72 L 380 72', 383, 72)).toBe(true);
        expect(hitsPath('M 392 120 L 380 120', 383, 120)).toBe(true);

        // Deleting the first branch (ab) leaves ac intact and selectable
        links.removeAt(0);
        let [surviving] = layer.project();
        expect(surviving.data.dependencyId).toBe('ac');
        expect(surviving.hit.key).toBe('string:ac');
        expect(surviving.hit.name).toBe('Link from a to c');
        expect(hitsPath(surviving.hit.d, 17, 120)).toBe(true);

        layer.selectedDependencyIds = ['ac'];
        expect(layer.arrows[0].data.selected).toBe('true')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('fork routing works when the predecessor row sits below its consecutive aligned successors', () => {
    const date = x => new Date(epoch + x * 60_000);
    const task = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    // Predecessor 'a' (x=0..20) is below successors 'b' and 'c' (starting at x=20 on rows 0 and 1)
    const store = Neo.create(TaskStore, {data: [task('c', 20, 40), task('b', 20, 50), task('a', 0, 20)]});
    const links = Neo.create(DependencyStore, {data: [
        {id: 'ab', fromId: 'a', toId: 'b', type: 'FS'},
        {id: 'ac', fromId: 'a', toId: 'c', type: 'FS'}
    ]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis, viewportWidth: 400});

    try {
        let [ab, ac] = layer.project();
        // Upward fork: fromRow=2 (y=120), jogY=96, stemX=8, entering row 1 (y=72) and row 0 (y=24)
        expect(ab.d).toBe('M 20 120 L 28 120 Q 32 120 32 116 L 32 100 Q 32 96 28 96 L 12 96 Q 8 96 8 92 L 8 76 Q 8 72 12 72 L 20 72');
        expect(ac.d).toBe('M 20 120 L 28 120 Q 32 120 32 116 L 32 100 Q 32 96 28 96 L 12 96 Q 8 96 8 92 L 8 28 Q 8 24 12 24 L 20 24');
        expect(ab.hit.d).toBe('M 8 72 L 20 72');
        expect(ac.hit.d).toBe('M 8 24 L 20 24')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('wide-gap consecutive aligned successors fork down the midpoint stem', () => {
    const date  = x => new Date(epoch + x * 60_000);
    const task  = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    const store = Neo.create(TaskStore, {data: [task('a', 10, 20), task('b', 60, 90), task('c', 60, 80)]});
    const links = Neo.create(DependencyStore, {data: [
        {id: 'ab', fromId: 'a', toId: 'b', type: 'FS'},
        {id: 'ac', fromId: 'a', toId: 'c', type: 'FS'}
    ]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis, viewportWidth: 400});

    try {
        let [ab, ac] = layer.project();
        // Midpoint stem at x = (20 + 60) / 2 = 40
        expect(ab.d).toBe('M 20 24 L 36 24 Q 40 24 40 28 L 40 68 Q 40 72 44 72 L 60 72');
        expect(ac.d).toBe('M 20 24 L 36 24 Q 40 24 40 28 L 40 116 Q 40 120 44 120 L 60 120');
        expect(ab.hit.d).toBe('M 40 72 L 60 72');
        expect(ac.hit.d).toBe('M 40 120 L 60 120')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('fork falls back to individual routes when successors are staggered, non-consecutive, or blocked by a bar', () => {
    const date = x => new Date(epoch + x * 60_000);
    const task = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    // Staggered start dates (b starts at 60, c starts at 80) -> no fork
    const store = Neo.create(TaskStore, {data: [task('a', 10, 20), task('b', 60, 90), task('c', 80, 100)]});
    const links = Neo.create(DependencyStore, {data: [
        {id: 'ab', fromId: 'a', toId: 'b', type: 'FS'},
        {id: 'ac', fromId: 'a', toId: 'c', type: 'FS'}
    ]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis, viewportWidth: 400});

    try {
        let [ab, ac] = layer.project();
        expect(ab.d).toBe('M 20 24 L 36 24 Q 40 24 40 28 L 40 68 Q 40 72 44 72 L 60 72');
        expect(ac.d).toBe('M 20 24 L 46 24 Q 50 24 50 28 L 50 116 Q 50 120 54 120 L 80 120');

        // Align start dates to 60 on non-consecutive rows (inserting a bar at row 1, x=30..50) -> falls back from fork
        // and routes cleanly around blocker (never slicing through x=30..50 on row 1)
        store.getAt(2).set({startDate: date(60), endDate: date(90)});
        store.insert(1, task('blocker', 30, 50));
        [ab, ac] = layer.project();
        for (const route of [ab, ac]) {
            const pts = DependencyLayer.pathPoints(route.d);
            for (let i = 1; i < pts.length; i++) {
                const [ax, ay]    = pts[i - 1], [bx, by] = pts[i];
                const hitsBlocker = ax === bx
                    ? ax > 30 && ax < 50 && Math.min(ay, by) < 96 && Math.max(ay, by) > 48
                    : ay > 48 && ay < 96 && Math.min(ax, bx) < 50 && Math.max(ax, bx) > 30;
                expect(hitsBlocker, route.d).toBe(false)
            }
        }
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('fork routing remains invariant under horizontal scrolling and prepares labels only for visible routes', () => {
    const date  = x => new Date(epoch + x * 60_000);
    const task  = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    const tasks = [task('a', 10, 20), task('b', 60, 90), task('c', 60, 80)];
    const edges = [
        {id: 'ab', fromId: 'a', toId: 'b', type: 'FS'},
        {id: 'ac', fromId: 'a', toId: 'c', type: 'FS'}
    ];
    const store = Neo.create(TaskStore, {data: tasks});
    const links = Neo.create(DependencyStore, {data: edges});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(100_000), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis, viewportWidth: 100, bufferPx: 0});

    try {
        const before = layer.project().map(r => r.d);
        layer.scrollLeft = 25;
        const after = layer.project().map(r => r.d);
        expect(after).toEqual(before);

        // 1,500 links with only 1 inside the visible viewport invokes formatLag once
        const bulkTasks = [task('vis-a', 10, 20), task('vis-b', 40, 60)];
        const bulkEdges = [{id: 'vis-ab', fromId: 'vis-a', toId: 'vis-b', type: 'FS', lag: 2, lagUnit: 'day'}];
        for (let i = 1; i < 1500; i++) {
            const offset = 5000 + i * 20;
            bulkTasks.push(task(`off-a-${i}`, offset, offset + 5), task(`off-b-${i}`, offset + 10, offset + 15));
            bulkEdges.push({id: `off-${i}`, fromId: `off-a-${i}`, toId: `off-b-${i}`, type: 'FS', lag: 1, lagUnit: 'day'})
        }
        store.data = bulkTasks;
        links.data = bulkEdges;
        layer.scrollLeft = 0;

        let   lagCalls      = 0;
        const origFormatLag = layer.formatLag.bind(layer);
        layer.formatLag = (...args) => (lagCalls++, origFormatLag(...args));

        const projected = layer.project();
        expect(projected).toHaveLength(1);
        expect(lagCalls).toBe(1)
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('a distant successor leaves its source bar edge, clear of the compact link to the adjacent successor', () => {
    const date  = x => new Date(epoch + x * 60_000);
    const task  = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, startDate: date(from), endDate: date(to)});
    const a     = task('a', 20, 100), b = task('b', 100, 180), gap = task('gap', 200, 240), c = task('c', 100, 160);
    const store = Neo.create(TaskStore, {data: [a, b, gap, c]});
    const links = Neo.create(DependencyStore, {data: [
        {id: 'ab', fromId: 'a', toId: 'b', type: 'FS'},
        {id: 'ac', fromId: 'a', toId: 'c', type: 'FS'}
    ]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(100_000), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis,
        rowHeight: 40, barMarginPct: 10, viewportWidth: 200, bufferPx: 0});

    try {
        let [ab, ac] = layer.project();
        // The compact link drops at x 112; the long one leaves a's bottom edge at x 88, left of b's bar
        expect(ab.d).toBe('M 100 20 L 108 20 Q 112 20 112 24 L 112 44');
        expect(ac.d).toBe('M 88 36 L 88 136 Q 88 140 92 140 L 100 140');
        expect([ab.hit.name, ac.hit.name]).toEqual(['Link from a to b', 'Link from a to c']);
        expect(hitsPath(ac.hit.d, 112, 44)).toBe(false);

        layer.selectedDependencyIds = ['ac'];
        expect(layer.arrows.map(arrow => arrow.data.selected)).toEqual([undefined, 'true']);

        layer.scrollLeft = 60;
        expect(layer.project().map(arrow => arrow.d)).toEqual([ab.d, ac.d]);
        layer.scrollLeft = 0;

        // Upward mirror: the long link leaves a's top edge
        store.data = [c, gap, b, a];
        expect(layer.project()[1].d).toBe('M 88 124 L 88 24 Q 88 20 92 20 L 100 20');

        // A start 14 px past the source finish still departs from the bar, then crosses on the row boundary
        store.data = [a, task('b', 114, 180), gap, task('c', 114, 160)];
        expect(layer.project()[1].d).toBe('M 96 36 L 96 38 Q 96 40 98 40 L 99 40 Q 102 40 102 43 L 102 136 Q 102 140 106 140 L 114 140');

        // Without a compact sibling the long link keeps its route
        store.data = [a, b, gap, c];
        links.removeAt(0);
        expect(layer.project()[0].d).toBe('M 100 20 L 108 20 Q 112 20 112 24 L 112 36 Q 112 40 108 40 L 92 40 Q 88 40 88 44 L 88 136 Q 88 140 92 140 L 100 140')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('indexTerminals keeps non-endpoint rows raw on a lazy TaskStore while still clipping crossed raw terminals', () => {
    const iso  = mins => new Date(epoch + mins * 60_000).toISOString();
    const rows = Array.from({length: 256}, (_, i) => ({
        id       : `row-${i}`,
        title    : `Task ${i}`,
        isLeaf   : true,
        collapsed: false,
        parentId : null,
        startDate: i === 2 ? iso(10) : i === 3 ? iso(26) : i === 4 ? iso(20) : i === 230 ? iso(60) : iso(200),
        endDate  : i === 2 ? iso(20) : i === 3 ? iso(36) : i === 4 ? iso(21) : i === 230 ? iso(80) : iso(220)
    }));
    const store = Neo.create(TaskStore, {autoInitRecords: false, initialChunkSize: 0, data: rows});
    const links = Neo.create(DependencyStore, {data: [{id: 'near-far', fromId: 'row-2', toId: 'row-230', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: new Date(epoch), end: new Date(epoch + 400 * 60_000), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis,
        dependencyCreation: true, viewportWidth: 400});

    try {
        let   [arrow] = layer.project();
        const warm    = store.items.filter(row => RecordFactory.isRecord(row)).map(row => row.id);

        // Only the two link endpoints hydrate; crossed raw row-3, row-4, and offscreen row-240 stay raw
        expect(warm).toEqual(['row-2', 'row-230']);
        expect(arrow.d).toBe('M 20 120 L 36 120 Q 40 120 40 124 L 40 11060 Q 40 11064 44 11064 L 60 11064');
        // Raw row-3 finishes at x=36 so its dot (34.5..47.5) crosses the vertical stem at x=40 (y=168), clipped without hydrating row-3
        expect(arrow.hit.d).toContain('L 40 161.5 M 40 174.5 L 40 11060');

        // Widening minBarWidthPx pushes raw narrow row-4 (20..21) into the hit band, still without hydrating it
        layer.minBarWidthPx = 10;
        [arrow] = layer.arrows;
        expect(store.items.filter(row => RecordFactory.isRecord(row)).map(row => row.id)).toEqual(['row-2', 'row-230']);
        expect(arrow.hit.d).toContain('M 40 174.5 L 40 209.5 M 40 222.5 L 40 11060')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('predicate dependencyCreation hydrates only route-adjacent candidates and caches per-row decisions on a lazy TaskStore', () => {
    const iso  = mins => new Date(epoch + mins * 60_000).toISOString();
    const rows = Array.from({length: 256}, (_, i) => ({
        id       : `row-${i}`,
        title    : `Task ${i}`,
        isLeaf   : true,
        collapsed: false,
        parentId : null,
        startDate: i === 2 ? iso(10) : i === 3 ? iso(26) : i === 230 ? iso(60) : iso(300),
        endDate  : i === 2 ? iso(20) : i === 3 ? iso(36) : i === 230 ? iso(80) : iso(320)
    }));
    const calls = new Map();
    const store = Neo.create(TaskStore, {autoInitRecords: false, initialChunkSize: 0, data: rows});
    const links = Neo.create(DependencyStore, {data: [{id: 'near-far', fromId: 'row-2', toId: 'row-230', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: new Date(epoch), end: new Date(epoch + 400 * 60_000), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis,
        dependencyCreation: task => {
            calls.set(task.id, (calls.get(task.id) || 0) + 1);
            return task.id === 'row-2'
        },
        viewportWidth: 400});

    try {
        let   [arrow] = layer.project();
        const warm    = store.items.filter(row => RecordFactory.isRecord(row)).map(row => row.id);

        // Non-candidate offscreen rows stay raw and never trigger the predicate
        expect(warm).not.toContain('row-240');
        expect(warm.length).toBeLessThan(10);
        expect(calls.has('row-240')).toBe(false);
        // Only row-2 is admitted, so row-3's dot is NOT clipped
        expect(arrow.hit.d).not.toContain('M 40 174.5');
        expect(arrow.hit.d.startsWith('M 31.5 120 ')).toBe(true);

        // Repeated terminalBoxes lookup reuses cached predicate decisions
        const row3CallsBefore = calls.get('row-3') || 0;
        layer.terminalBoxes(arrow.d);
        expect(calls.get('row-3') || 0).toBe(row3CallsBefore);

        // Admitting row-3 clips its dot accurately
        layer.dependencyCreation = task => task.id === 'row-2' || task.id === 'row-3';
        [arrow] = layer.arrows;
        expect(arrow.hit.d).toContain('L 40 161.5 M 40 174.5 L 40 11060')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('models with mapped terminal fields fall back to record hydration in indexTerminals', () => {
    class MappedTerminalTaskModel extends TaskModel {
        static config = {
            className: 'Test.Unit.Gantt.MappedTerminalTaskModel',
            fields   : [
                ...TaskModel.config.fields.filter(f => f.name !== 'startDate' && f.name !== 'endDate'),
                {name: 'startDate', type: 'Date', mapping: 'span.from'},
                {name: 'endDate',   type: 'Date', mapping: 'span.to'}
            ]
        }
    }
    Neo.setupClass(MappedTerminalTaskModel);

    const date  = mins => new Date(epoch + mins * 60_000);
    const task  = (id, from, to) => ({id, title: id, isLeaf: true, collapsed: false, parentId: null, span: {from: date(from), to: date(to)}});
    const store = Neo.create(TaskStore, {autoInitRecords: false, initialChunkSize: 0, model: MappedTerminalTaskModel,
        data: [task('a', 10, 20), task('m', 26, 36), task('b', 60, 80)]});
    const links = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}]});
    const axis  = Neo.create(TimeAxis, {start: date(0), end: date(400), pxPerMinute: 1});
    const layer = Neo.create(DependencyLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis,
        dependencyCreation: true, viewportWidth: 400});

    try {
        const [ab] = layer.project();
        expect(ab.d).toBe('M 20 24 L 36 24 Q 40 24 40 28 L 40 116 Q 40 120 44 120 L 60 120');
        // Mapped m row hydrates via fallback and its dot at x=36 (34.5..47.5) is clipped cleanly at x=40
        expect(ab.hit.d).toContain('L 40 65.5 M 40 78.5 L 40 116')
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('a projection measures each bar once, however many links pass its row', () => {
    const reads = [];

    class MeasuringLayer extends DependencyLayer {
        static config = {className: 'Test.Unit.Gantt.MeasuringLayer'}

        static projectedTerminalFields(data) {
            reads.push(data.index);
            return super.projectedTerminalFields(data)
        }
    }

    Neo.setupClass(MeasuringLayer);

    const date  = x => new Date(epoch + x * 60_000),
          store = Neo.create(TaskStore, {data: Array.from({length: 40}, (_, i) => ({
              id: `t${i}`, title: `t${i}`, isLeaf: true, parentId: null, startDate: date(i * 10), endDate: date(i * 10 + 8)
          }))}),
          // Each link passes the 19 rows between its ends, so the rows in the middle lie under up to 19 links
          links = Neo.create(DependencyStore, {data: Array.from({length: 20}, (_, i) => ({
              id: `l${i}`, fromId: `t${i}`, toId: `t${i + 20}`, type: 'FS'
          }))}),
          axis  = Neo.create(TimeAxis, {start: date(0), end: date(500), pxPerMinute: 1}),
          layer = Neo.create(MeasuringLayer, {appName, taskStore: store, dependencyStore: links, timeAxis: axis, viewportWidth: 600});

    try {
        reads.length = 0;
        expect(layer.project()).toHaveLength(20);
        expect(reads.toSorted((a, b) => a - b)).toEqual(Array.from({length: 38}, (_, i) => i + 1))
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});

test('multi-row obstacle-aware routing clears intervening bars, shares fan-out/fan-in stems with exclusive hits, and paints selected links last', () => {
    const day   = 86_400_000,
          date  = d => new Date(Date.UTC(2026, 10, d)),
          pxDay = 36,
          tasks = [
              {id: 'design',     title: 'Design',        isLeaf: false, collapsed: false, parentId: null,     startDate: date(2),  endDate: date(9)},
              {id: 'wireframes', title: 'Wireframes',    isLeaf: true,  collapsed: false, parentId: 'design', startDate: date(2),  endDate: date(4)},
              {id: 'visual',     title: 'Visual design', isLeaf: true,  collapsed: false, parentId: 'design', startDate: date(4),  endDate: date(6)},
              {id: 'prototype',  title: 'Prototype',     isLeaf: true,  collapsed: false, parentId: 'design', startDate: date(5),  endDate: date(9)},
              {id: 'build',      title: 'Build',         isLeaf: false, collapsed: false, parentId: null,     startDate: date(9),  endDate: date(16)},
              {id: 'data',       title: 'Data layer',    isLeaf: true,  collapsed: false, parentId: 'build',  startDate: date(9),  endDate: date(12)},
              {id: 'grid',       title: 'Grid views',    isLeaf: true,  collapsed: false, parentId: 'build',  startDate: date(10), endDate: date(13)},
              {id: 'scheduling', title: 'Scheduling',    isLeaf: true,  collapsed: false, parentId: 'build',  startDate: date(12), endDate: date(16)},
              {id: 'launch',     title: 'Launch',        isLeaf: false, collapsed: false, parentId: null,     startDate: date(17), endDate: date(21)},
              {id: 'load',       title: 'Load test',     isLeaf: true,  collapsed: false, parentId: 'launch', startDate: date(17), endDate: date(19)},
              {id: 'golive',     title: 'Go live',       isLeaf: true,  collapsed: false, parentId: 'launch', startDate: date(19), endDate: date(21)}
          ],
          edges = [
              {id: 'w-v', fromId: 'wireframes', toId: 'visual',     type: 'FS'},
              {id: 'v-p', fromId: 'visual',     toId: 'prototype',  type: 'FS'},
              {id: 'p-d', fromId: 'prototype',  toId: 'data',       type: 'FS'},
              {id: 'p-g', fromId: 'prototype',  toId: 'grid',       type: 'FS'},
              {id: 'd-s', fromId: 'data',       toId: 'scheduling', type: 'FS'},
              {id: 'g-s', fromId: 'grid',       toId: 'scheduling', type: 'FS'},
              {id: 's-l', fromId: 'scheduling', toId: 'load',       type: 'FS'},
              {id: 'l-g', fromId: 'load',       toId: 'golive',     type: 'FS'}
          ],
          store = Neo.create(TaskStore, {data: tasks}),
          links = Neo.create(DependencyStore, {data: edges}),
          axis  = Neo.create(TimeAxis, {start: date(2), end: date(22), pxPerMinute: pxDay / 1440}),
          layer = Neo.create(DependencyLayer, {
              appName, taskStore: store, dependencyStore: links, timeAxis: axis,
              rowHeight: 26, barMarginPct: 14, viewportWidth: 1000
          });

    const assertZeroLeafCrossings = (routes, orderedTasks) => {
        const halfBar = layer.rowHeight * (50 - layer.barMarginPct) / 100;
        for (const route of routes) {
            const pts = DependencyLayer.pathPoints(route.d);
            expect(route.d).toContain(' Q ');
            for (let rowIdx = 0; rowIdx < orderedTasks.length; rowIdx++) {
                const task = orderedTasks[rowIdx];
                if (!task.isLeaf || task.id === route.data.fromId || task.id === route.data.toId) continue;
                const left   = axis.dateToOffset(task.startDate),
                      right  = axis.dateToOffset(task.endDate),
                      top    = rowIdx * layer.rowHeight + layer.rowHeight / 2 - halfBar,
                      bottom = rowIdx * layer.rowHeight + layer.rowHeight / 2 + halfBar;

                for (let i = 1; i < pts.length; i++) {
                    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
                    const crosses  = ax === bx
                        ? ax > left + 0.5 && ax < right - 0.5 && Math.min(ay, by) < bottom - 0.5 && Math.max(ay, by) > top + 0.5
                        : ay > top + 0.5 && ay < bottom - 0.5 && Math.min(ax, bx) < right - 0.5 && Math.max(ax, bx) > left + 0.5;
                    expect(crosses, `${route.data.dependencyId} crossed ${task.id}: ${route.d}`).toBe(false)
                }
            }
        }
    };

    try {
        const routes = layer.project(),
              byId   = new Map(routes.map(r => [r.data.dependencyId, r]));

        // Fixed-size userSpaceOnUse resting and active markers avoid SVG2 context-stroke incompatibilities (Safari/WebKit)
        expect(layer.vdom.html).toContain('markerUnits="userSpaceOnUse"');
        expect(layer.vdom.html).toContain(`id="${layer.id}__arrowhead-active"`);
        expect(layer.vdom.html).toContain(`--neo-gantt-marker-active:url(#${layer.id}__arrowhead-active)`);

        // Zero intermediate leaf-bar crossings across the full plan
        assertZeroLeafCrossings(routes, tasks);

        // Overlapping Visual design -> Prototype enters Prototype's start face (x = 3*36 = 108), never mid-bar
        expect(byId.get('v-p').d.endsWith('L 108 91')).toBe(true);

        // Prototype -> Data layer and Prototype -> Grid views share a clear stem left of Build (x = 7*36 - 12 = 240)
        // with exclusive non-overlapping hit segments
        expect(byId.get('p-d').hit.d).toBe('M 240 143 L 252 143');
        expect(hitsPath(byId.get('p-d').hit.d, 240, 120)).toBe(false);
        expect(hitsPath(byId.get('p-g').hit.d, 240, 120)).toBe(false);
        expect(hitsPath(byId.get('p-d').hit.d, 246, 143)).toBe(true);
        expect(hitsPath(byId.get('p-g').hit.d, 246, 143)).toBe(false);
        expect(hitsPath(byId.get('p-g').hit.d, 270, 169)).toBe(true);
        expect(hitsPath(byId.get('p-d').hit.d, 270, 169)).toBe(false);

        // Data layer -> Scheduling and Grid views -> Scheduling share a clean right-hand bus with exclusive hits
        expect(hitsPath(byId.get('d-s').hit.d, 380, 143)).toBe(true);
        expect(hitsPath(byId.get('g-s').hit.d, 380, 143)).toBe(false);
        expect(hitsPath(byId.get('g-s').hit.d, 408, 174)).toBe(true);
        expect(hitsPath(byId.get('d-s').hit.d, 408, 174)).toBe(false);

        // Selecting the earlier sibling in a shared stem paints it LAST in a dedicated selected SVG overlay above lag
        // labels, with a full rounded halo matching `p.d` (not the branch-only/clipped `p.hit.d`), while keeping `arrows[]` order
        links.get('p-d').lag = 1;
        layer.selectedDependencyIds = ['p-d'];
        expect(layer.arrows.map(a => a.data.dependencyId).indexOf('p-d')).toBe(2);
        const pdRoute = layer.arrows[2];
        expect(layer.vdom.html).toContain(`id="${pdRoute.id}__halo" class="neo-gantt-dependency-halo neo-selected" d="${pdRoute.d}"`);
        expect(layer.vdom.html).toContain('class="neo-gantt-dependency-svg neo-gantt-dependency-svg-selected"');
        expect(layer.vdom.html.indexOf('neo-gantt-dependency-svg-selected')).toBeGreaterThan(layer.vdom.html.indexOf('data-dependency-lag="p-d"'));
        expect(layer.vdom.html.indexOf('data-dependency-id="p-d"')).toBeGreaterThan(layer.vdom.html.indexOf('data-dependency-lag="p-d"'));
        expect(layer.vdom.html.indexOf('data-dependency-id="p-d"')).toBeGreaterThan(layer.vdom.html.indexOf('data-dependency-id="p-g"'));
        layer.selectedDependencyIds = [];
        expect(layer.vdom.html).not.toContain('neo-gantt-dependency-svg-selected');

        // Reversed row order (upward links) and zoomed axis both preserve zero leaf-bar crossings
        const reversed = [...tasks].reverse().map(t => ({...t, parentId: null}));
        store.data = reversed;
        assertZeroLeafCrossings(layer.project(), reversed);

        axis.pxPerMinute = 60 / 1440;
        assertZeroLeafCrossings(layer.project(), reversed)
    } finally {
        layer.destroy(); links.destroy(); store.destroy(); axis.destroy()
    }
});
