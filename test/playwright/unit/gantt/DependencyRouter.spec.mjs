import {expect, test} from '@playwright/test';
import {setup}        from '../../setup.mjs';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import DependencyRouter from '../../../../src/gantt/DependencyRouter.mjs';

setup({neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false},
    appConfig: {name: 'GanttDependencyRouterTest', isMounted: () => true}});

const {ARROW_STUB_PX, CORNER_RADIUS_PX, OBSTACLE_PAD_PX, SOFT_BYPASS_MAX_EXTRA_PX} = DependencyRouter;

const rowHeight = 24,
      points    = d => DependencyRouter.pathPoints(d),
      first     = list => list[0],
      last      = list => list[list.length - 1],
      // Whether a drop lane keeps the pad clearance from every box
      isClear   = (x, boxes) => !boxes.some(box => x > box.left - OBSTACLE_PAD_PX && x < box.right + OBSTACLE_PAD_PX);

// Every run of a rounded route, corners included (corner start -> control point -> corner end), is horizontal or vertical
const expectOrthogonal = d => {
    const list = points(d);
    for (let n = 1; n < list.length; n++) {
        expect(list[n][0] === list[n - 1][0] || list[n][1] === list[n - 1][1], `run ${n} of "${d}"`).toBe(true)
    }
};

test('the geometry constants keep their documented values', () => {
    expect([ARROW_STUB_PX, CORNER_RADIUS_PX, OBSTACLE_PAD_PX, SOFT_BYPASS_MAX_EXTRA_PX]).toEqual([12, 4, 2, 120])
});

test.describe('formatRoundedPath', () => {
    const format = (pts, radius) => DependencyRouter.formatRoundedPath(pts, radius);

    test('degenerate input gives an empty string or a bare move', () => {
        expect(format([])).toBe('');
        expect(format([[5, 6]])).toBe('M 5 6');
        // Consecutive duplicates collapse into a single vertex
        expect(format([[5, 6], [5, 6], [5, 6]])).toBe('M 5 6')
    });

    test('two points give a straight line, rounded to two decimals', () => {
        expect(format([[0, 0], [10, 0]])).toBe('M 0 0 L 10 0');
        expect(format([[0.123, 0], [10.456, 0]])).toBe('M 0.12 0 L 10.46 0')
    });

    test('points less than 0.05px apart are one vertex', () => {
        expect(format([[0, 0], [0.03, 0], [10, 0]])).toBe('M 0 0 L 10 0')
    });

    test('collinear runs collapse, horizontal and vertical', () => {
        expect(format([[0, 0], [5, 0], [10, 0]])).toBe('M 0 0 L 10 0');
        expect(format([[3, 0], [3, 7], [3, 20]])).toBe('M 3 0 L 3 20')
    });

    test('an orthogonal turn gets a quadratic corner of CORNER_RADIUS_PX by default', () => {
        expect(format([[0, 0], [20, 0], [20, 20]])).toBe('M 0 0 L 16 0 Q 20 0 20 4 L 20 20');
        expect(format([[0, 0], [20, 0], [20, 20]])).toBe(format([[0, 0], [20, 0], [20, 20]], CORNER_RADIUS_PX))
    });

    test('an explicit radius is used while both runs are long enough', () => {
        expect(format([[0, 0], [20, 0], [20, 20]], 8)).toBe('M 0 0 L 12 0 Q 20 0 20 8 L 20 20')
    });

    test('the radius is clamped to half the shorter adjacent run', () => {
        // The second run is 6px long: the radius shrinks from 4 to 3
        expect(format([[0, 0], [20, 0], [20, 6]])).toBe('M 0 0 L 17 0 Q 20 0 20 3 L 20 6');
        // The first run is 6px long
        expect(format([[0, 0], [6, 0], [6, 20]])).toBe('M 0 0 L 3 0 Q 6 0 6 3 L 6 20');
        // Two corners sharing a 4px run take 2px each, so they meet in the middle
        expect(format([[0, 0], [20, 0], [20, 4], [40, 4]]))
            .toBe('M 0 0 L 18 0 Q 20 0 20 2 L 20 2 Q 20 4 22 4 L 40 4')
    });

    test('a corner whose clamped radius is under half a pixel stays sharp', () => {
        expect(format([[0, 0], [20, 0], [20, 0.9]])).toBe('M 0 0 L 20 0 L 20 0.9')
    });
});

test.describe('pathPoints', () => {
    test('splits M and L into vertices', () => {
        expect(points('M 0 0 L 10 0 L 10 5')).toEqual([[0, 0], [10, 0], [10, 5]]);
        expect(points('M 5 6')).toEqual([[5, 6]])
    });

    test('a Q contributes its control point and its end point', () => {
        expect(points('M 0 0 L 16 0 Q 20 0 20 4 L 20 20')).toEqual([[0, 0], [16, 0], [20, 0], [20, 4], [20, 20]])
    });

    test('tolerates surrounding and repeated whitespace', () => {
        expect(points('  M 0 0   L 10 0 ')).toEqual([[0, 0], [10, 0]])
    });

    test('decomposes a rounded route into its straight runs, keeping both endpoints', () => {
        const route = [[0, 0], [50, 0], [50, 30], [120, 30], [120, 80]],
              list  = points(DependencyRouter.formatRoundedPath(route));

        expect(first(list)).toEqual([0, 0]);
        expect(last(list)).toEqual([120, 80]);
        // Every sharp vertex of the route is the control point of its corner
        for (let corner of [[50, 0], [50, 30], [120, 30]]) {
            expect(list).toContainEqual(corner)
        }
        expectOrthogonal(DependencyRouter.formatRoundedPath(route))
    })
});

test.describe('buildPathD', () => {
    const build = data => DependencyRouter.buildPathD({rowHeight, ...data});

    test('FS to a row below and far to the right turns at the midpoint', () => {
        const d = build({type: 'FS', x1: 100, y1: 12, x2: 300, y2: 60});
        expect(d).toBe('M 100 12 L 196 12 Q 200 12 200 16 L 200 56 Q 200 60 204 60 L 300 60')
    });

    test('FS to a row above drops upward through the same lane', () => {
        const d = build({type: 'FS', x1: 100, y1: 60, x2: 300, y2: 12});
        expect(d).toBe('M 100 60 L 196 60 Q 200 60 200 56 L 200 16 Q 200 12 204 12 L 300 12')
    });

    test('FS on the same row to the right is one straight line', () => {
        expect(build({type: 'FS', x1: 100, y1: 12, x2: 300, y2: 12})).toBe('M 100 12 L 300 12')
    });

    test('type is case-insensitive and defaults to FS', () => {
        const ff = build({type: 'FF', x1: 100, y1: 12, x2: 140, y2: 60}),
              fs = build({type: 'FS', x1: 100, y1: 12, x2: 140, y2: 60});

        expect(build({type: 'ff', x1: 100, y1: 12, x2: 140, y2: 60})).toBe(ff);
        expect(build({x1: 100, y1: 12, x2: 140, y2: 60})).toBe(fs);
        expect(build({type: null, x1: 100, y1: 12, x2: 140, y2: 60})).toBe(fs);
        expect(ff).not.toBe(fs)
    });

    test('FS going backwards steps out, runs back below the source and enters from the left', () => {
        const d    = build({type: 'FS', x1: 300, y1: 12, x2: 100, y2: 60}),
              list = points(d);

        expect(first(list)).toEqual([300, 12]);
        expect(last(list)).toEqual([100, 60]);
        // The arrow stub: the last run reaches the target travelling right from x2 - ARROW_STUB_PX
        expect(list[list.length - 2][1]).toBe(60);
        expect(list[list.length - 2][0]).toBeGreaterThanOrEqual(100 - ARROW_STUB_PX);
        expect(list[list.length - 2][0]).toBeLessThan(100);
        // It leaves to the right of the source first
        expect(Math.max(...list.map(p => p[0]))).toBe(300 + ARROW_STUB_PX);
        expectOrthogonal(d)
    });

    test('FS back on the same row loops around instead of overlapping the bars', () => {
        const d    = build({type: 'FS', x1: 300, y1: 12, x2: 100, y2: 12}),
              list = points(d);

        // Down to the row boundary, left past the target stub, back up, then into the target
        expect(Math.max(...list.map(p => p[1]))).toBe(12 + rowHeight / 2);
        expect(Math.min(...list.map(p => p[0]))).toBe(100 - ARROW_STUB_PX);
        expect(list.slice(-2)).toEqual([[92, 12], [100, 12]]);
        expectOrthogonal(d)
    });

    test('FS between a zero-width bar and itself still wraps around it', () => {
        const d    = build({type: 'FS', x1: 100, y1: 12, x2: 100, y2: 12}),
              list = points(d);

        expect(first(list)).toEqual([100, 12]);
        expect(last(list)).toEqual([100, 12]);
        expect(list.slice(-2)).toEqual([[92, 12], [100, 12]]);
        expect(Math.max(...list.map(p => p[0]))).toBe(100 + ARROW_STUB_PX);
        expectOrthogonal(d)
    });

    test('FS with a target stub just past the source stub keeps the stair-step; a milestone source collapses it', () => {
        // x2 - x1 = 14 < 2 * ARROW_STUB_PX: no midpoint lane, the lane is the target stub, left of the source stub
        expect(build({type: 'FS', x1: 100, y1: 12, x2: 114, y2: 60}))
            .toBe('M 100 12 L 108 12 Q 112 12 112 16 L 112 20 Q 112 24 108 24 L 106 24 Q 102 24 102 28 L 102 56 Q 102 60 106 60 L 114 60');
        // The milestone's label stands right of its diamond: with the entry stub 6px past the exit stub the drop
        // goes straight down at the exit stub, no jog at the row boundary
        expect(build({type: 'FS', x1: 100, y1: 12, x2: 130, y2: 60, fromMilestone: true}))
            .toBe('M 100 12 L 108 12 Q 112 12 112 16 L 112 56 Q 112 60 116 60 L 130 60');
        // 10px past it is too far to collapse: the stair-step stays and the milestone does not use the midpoint
        const wide = points(build({type: 'FS', x1: 100, y1: 12, x2: 134, y2: 60, fromMilestone: true}));
        expect(wide).toContainEqual([112, 24]);
        expect(wide).toContainEqual([122, 24]);
        // The same link from a regular bar drops at the midpoint
        expect(points(build({type: 'FS', x1: 100, y1: 12, x2: 134, y2: 60}))).toContainEqual([117, 12])
    });

    test('SS turns left of both bars', () => {
        expect(build({type: 'SS', x1: 100, y1: 12, x2: 140, y2: 60}))
            .toBe('M 100 12 L 92 12 Q 88 12 88 16 L 88 56 Q 88 60 92 60 L 140 60');
        // Left of the leftmost bar, whichever that is
        expect(Math.min(...points(build({type: 'SS', x1: 140, y1: 12, x2: 100, y2: 60})).map(p => p[0]))).toBe(88)
    });

    test('FF turns right of both bars', () => {
        expect(build({type: 'FF', x1: 100, y1: 12, x2: 140, y2: 60}))
            .toBe('M 100 12 L 148 12 Q 152 12 152 16 L 152 56 Q 152 60 148 60 L 140 60');
        expect(Math.max(...points(build({type: 'FF', x1: 140, y1: 12, x2: 100, y2: 60})).map(p => p[0]))).toBe(152)
    });

    test('SF leaves left of the source and enters the target from the right', () => {
        const d    = build({type: 'SF', x1: 300, y1: 12, x2: 100, y2: 60}),
              list = points(d);

        expect(first(list)).toEqual([300, 12]);
        expect(last(list)).toEqual([100, 60]);
        expect(list).toContainEqual([300 - ARROW_STUB_PX, 12]);
        expect(list.slice(-2)).toEqual([[108, 60], [100, 60]]);
        expectOrthogonal(d)
    });

    test('SF with the target right of the source wraps around: out left, across, down past the target, back left', () => {
        const d    = build({type: 'SF', x1: 100, y1: 12, x2: 300, y2: 60}),
              list = points(d);

        expect(first(list)).toEqual([100, 12]);
        expect(last(list)).toEqual([300, 60]);
        // It arrives from the right: the last run starts at x2 + ARROW_STUB_PX
        expect(list.slice(-2)).toEqual([[308, 60], [300, 60]]);
        expect(Math.min(...list.map(p => p[0]))).toBe(100 - ARROW_STUB_PX);
        expectOrthogonal(d)
    });

    test('SF departs from startOffsetY and goes above the source row boundary for an upward link', () => {
        const d    = build({type: 'SF', x1: 300, y1: 60, x2: 100, y2: 12, startOffsetY: 5}),
              list = points(d);

        expect(first(list)).toEqual([300, 65]);
        // Upward: the run towards the target travels along the boundary above the source row (60 - 12)
        expect(list).toContainEqual([288, 48])
    });

    test('dropX moves the vertical run of an FS link to that lane', () => {
        const left  = points(build({type: 'FS', x1: 100, y1: 12, x2: 300, y2: 60, dropX: 50})),
              right = points(build({type: 'FS', x1: 100, y1: 12, x2: 300, y2: 60, dropX: 400}));

        // Left of the source: out to the stub, back along the row boundary to the lane, down, into the target
        expect(left).toContainEqual([50, 24]);
        expect(left).toContainEqual([50, 60]);
        expect(last(left)).toEqual([300, 60]);
        // Right of the target stub: down at the lane, back left along the row above the target, then enter
        expect(right).toContainEqual([400, 48]);
        expect(right).toContainEqual([300 - ARROW_STUB_PX, 48]);
        expect(right.slice(-2)).toEqual([[300 - ARROW_STUB_PX + CORNER_RADIUS_PX, 60], [300, 60]]);
        expectOrthogonal(build({type: 'FS', x1: 100, y1: 12, x2: 300, y2: 60, dropX: 50}));
        expectOrthogonal(build({type: 'FS', x1: 100, y1: 12, x2: 300, y2: 60, dropX: 400}))
    });

    test('dropX replaces the turn lane of SS and FF links', () => {
        expect(points(build({type: 'SS', x1: 100, y1: 12, x2: 140, y2: 60, dropX: 40}))).toContainEqual([40, 12]);
        expect(points(build({type: 'FF', x1: 100, y1: 12, x2: 140, y2: 60, dropX: 200}))).toContainEqual([200, 60])
    });

    test('fork without outX shares a stem and keeps both endpoints', () => {
        const d = build({fork: {stemX: 80}, x1: 100, y1: 12, x2: 300, y2: 60});
        expect(d).toBe('M 100 12 L 84 12 Q 80 12 80 16 L 80 56 Q 80 60 84 60 L 300 60')
    });

    test('fork with outX jogs half a row towards the target before reaching the stem', () => {
        const down = points(build({fork: {stemX: 80, outX: 120}, x1: 100, y1: 12, x2: 300, y2: 60})),
              up   = points(build({fork: {stemX: 80, outX: 120}, x1: 100, y1: 60, x2: 300, y2: 12}));

        expect(down).toContainEqual([120, 24]);
        expect(down).toContainEqual([80, 24]);
        expect(up).toContainEqual([120, 48]);
        expect(up).toContainEqual([80, 48]);
        expect(last(down)).toEqual([300, 60])
    });

    test('entry ends on the target\'s top or bottom edge instead of its anchor', () => {
        const top    = points(build({entry: {x: 200, offsetY: -12}, x1: 100, y1: 12, x2: 300, y2: 60})),
              bottom = points(build({entry: {x: 200, offsetY: 12}, x1: 100, y1: 12, x2: 300, y2: 60}));

        expect(first(top)).toEqual([100, 12]);
        expect(last(top)).toEqual([200, 48]);
        expect(last(bottom)).toEqual([200, 72])
    });

    test('depart starts on the source bar edge and ignores the anchor y', () => {
        const down = points(build({depart: {x: 100, offsetY: 12}, x1: 100, y1: 12, x2: 300, y2: 60}));
        expect(first(down)).toEqual([100, 24]);
        expect(last(down)).toEqual([300, 60]);
        // Along the row boundary, then down at the target stub
        expect(down).toContainEqual([288, 24]);

        const straight = points(build({depart: {x: 100, offsetY: 12}, dropX: 100, x1: 100, y1: 12, x2: 300, y2: 60}));
        expect(straight[0]).toEqual([100, 24]);
        // Dropping at the departure x leaves no horizontal run along the row boundary
        expect(straight.slice(1, 3)).toEqual([[100, 56], [100, 60]])
    });

    test('every type and direction yields an orthogonal route between the anchors', () => {
        for (let type of ['FS', 'SS', 'FF', 'SF']) {
            for (let [x1, x2] of [[100, 300], [300, 100], [100, 100], [100, 110]]) {
                for (let [y1, y2] of [[12, 12], [12, 60], [60, 12]]) {
                    const d    = build({type, x1, x2, y1, y2}),
                          list = points(d);

                    expectOrthogonal(d);
                    expect(first(list), `${type} ${x1}->${x2} ${y1}->${y2}`).toEqual([x1, y1]);
                    expect(last(list), `${type} ${x1}->${x2} ${y1}->${y2}`).toEqual([x2, y2])
                }
            }
        }
    })
});

test.describe('chooseDropX', () => {
    const choose = data => DependencyRouter.chooseDropX({hard: [], soft: [], x1: 0, x2: 300, ...data});

    test('keeps preferredX when nothing is in the way', () => {
        expect(choose({preferredX: 150})).toBe(150);
        // Obstacles that do not cover the lane do not matter
        expect(choose({preferredX: 150, hard: [{left: 200, right: 220}], soft: [{left: 10, right: 30}]})).toBe(150)
    });

    test('the pad clearance is exclusive: exactly pad pixels from the bar edge is clear', () => {
        const hard = [{left: 100, right: 120}];
        expect(choose({preferredX: 100 - OBSTACLE_PAD_PX, hard})).toBe(98);
        expect(choose({preferredX: 120 + OBSTACLE_PAD_PX, hard})).toBe(122);
        // Just inside the pad it has to move
        expect(choose({preferredX: 98.5, hard, x1: 0, x2: 100})).not.toBe(98.5)
    });

    test('goes around a leaf bar one stub clear of its nearer edge', () => {
        const hard = [{left: 90, right: 110}];
        // Left detour is cheaper: both anchors lie to its left
        expect(choose({preferredX: 100, hard, x1: 0, x2: 100})).toBe(90 - ARROW_STUB_PX);
        // Right detour is cheaper: both anchors lie to its right
        expect(choose({preferredX: 100, hard, x1: 120, x2: 200})).toBe(110 + ARROW_STUB_PX);
        // Between the anchors both detours cost the same; the left one wins the tie
        expect(choose({preferredX: 100, hard, x1: 0, x2: 300})).toBe(90 - ARROW_STUB_PX)
    });

    test('never returns a lane inside a hard bar or its pad, across chained bars', () => {
        const hard = [{left: 100, right: 140}, {left: 150, right: 200}];
        for (let preferredX = 60; preferredX <= 260; preferredX += 3) {
            for (let [x1, x2] of [[0, 300], [0, 60], [260, 300]]) {
                const x = choose({preferredX, hard, x1, x2});
                expect(isClear(x, hard), `preferredX ${preferredX}, anchors ${x1}/${x2}, got ${x}`).toBe(true)
            }
        }
    });

    test('a bypass that would run off the left edge of the axis goes right', () => {
        // 5 - ARROW_STUB_PX < 2: the left lane is off the axis
        expect(choose({preferredX: 10, hard: [{left: 5, right: 40}], x1: 0, x2: 20})).toBe(40 + ARROW_STUB_PX)
    });

    test('a forward corridor limits the candidate lanes', () => {
        const hard = [{left: 100, right: 120}];
        // Both sides are inside the corridor: the nearer to preferredX wins, the left one on a tie
        expect(choose({preferredX: 110, hard, corridorMin: 60, corridorMax: 200})).toBe(88);
        // The left lane lies before corridorMin
        expect(choose({preferredX: 110, hard, corridorMin: 95, corridorMax: 200})).toBe(132);
        // The right lane lies past corridorMax
        expect(choose({preferredX: 110, hard, corridorMin: 60, corridorMax: 125})).toBe(88)
    });

    test('an inverted corridor is ignored', () => {
        const hard = [{left: 100, right: 120}];
        expect(choose({preferredX: 110, hard, corridorMin: 200, corridorMax: 60, fallbackX: 250})).toBe(250)
    });

    test('uses fallbackX when it is clear and the preferred lane is blocked', () => {
        const hard = [{left: 100, right: 120}];
        expect(choose({preferredX: 110, hard, fallbackX: 288})).toBe(288);
        // A blocked fallback is not used
        expect(choose({preferredX: 110, hard, fallbackX: 105, x1: 0, x2: 100})).toBe(100 - ARROW_STUB_PX)
    });

    test('a soft summary bracket is avoided while that costs at most SOFT_BYPASS_MAX_EXTRA_PX more than crossing it', () => {
        // Crossing costs |20 - 10| + |20 - 40| = 30. The bracket ends at 88, so the way around is 100: cost 90 + 60 = 150,
        // which is exactly the crossing cost plus 120
        const soft = [{left: 5, right: 88}];
        expect(SOFT_BYPASS_MAX_EXTRA_PX).toBe(120);
        expect(choose({preferredX: 20, soft, x1: 10, x2: 40})).toBe(100);
        // One pixel further and the detour is too long: cross the bracket
        expect(choose({preferredX: 20, soft: [{left: 5, right: 89}], x1: 10, x2: 40})).toBe(20)
    });

    test('a soft bracket between the anchors is avoided at no extra cost', () => {
        const soft = [{left: 100, right: 120}];
        expect(choose({preferredX: 110, soft})).toBe(88)
    });

    test('a hard bar is never crossed, even when a soft bracket makes the detour long', () => {
        const hard = [{left: 100, right: 120}],
              soft = [{left: 5, right: 400}],
              x    = choose({preferredX: 110, hard, soft, x1: 90, x2: 130});

        expect(isClear(x, hard)).toBe(true)
    });
});

test.describe('clipPathD', () => {
    const clip = (d, boxes, pad) => DependencyRouter.clipPathD({boxes, d, pad});

    test('without boxes the route comes back as straight runs', () => {
        expect(clip('M 0 10 L 100 10', [])).toBe('M 0 10 L 100 10');
        expect(clip('M 0 0 L 100 0 L 100 100', [])).toBe('M 0 0 L 100 0 L 100 100')
    });

    test('a box on a run cuts it in two and keeps the parts outside', () => {
        expect(clip('M 0 10 L 100 10', [{x0: 40, y0: 0, x1: 60, y1: 20}])).toBe('M 0 10 L 40 10 M 60 10 L 100 10')
    });

    test('a box beside the run leaves it alone', () => {
        expect(clip('M 0 10 L 100 10', [{x0: 40, y0: 30, x1: 60, y1: 50}])).toBe('M 0 10 L 100 10');
        expect(clip('M 0 10 L 100 10', [{x0: 140, y0: 0, x1: 160, y1: 20}])).toBe('M 0 10 L 100 10')
    });

    test('pad widens the boxes across the run only, never along it', () => {
        const box = {x0: 40, y0: 20, x1: 60, y1: 30};
        // The band of half-width 9 does not reach y 20; half-width 10 touches it
        expect(clip('M 0 10 L 100 10', [box], 9)).toBe('M 0 10 L 100 10');
        expect(clip('M 0 10 L 100 10', [box], 10)).toBe('M 0 10 L 40 10 M 60 10 L 100 10');
        // The cut keeps its x ends: a butt-capped band does not reach beyond the end of its run
        expect(clip('M 0 10 L 100 10', [{x0: 40, y0: 0, x1: 60, y1: 20}], 5)).toBe('M 0 10 L 40 10 M 60 10 L 100 10');
        // Vertical run: the same on the other axis
        const side = {x0: 60, y0: 40, x1: 80, y1: 60};
        expect(clip('M 50 0 L 50 100', [side], 9)).toBe('M 50 0 L 50 100');
        expect(clip('M 50 0 L 50 100', [side], 10)).toBe('M 50 0 L 50 40 M 50 60 L 50 100')
    });

    test('returns null when the boxes cover the whole route', () => {
        expect(clip('M 0 10 L 100 10', [{x0: -10, y0: 0, x1: 110, y1: 20}])).toBeNull();
        // Together, two boxes cover it too
        expect(clip('M 0 10 L 100 10', [{x0: -10, y0: 0, x1: 50, y1: 20}, {x0: 50, y0: 0, x1: 110, y1: 20}])).toBeNull()
    });

    test('returns null for a path without a run', () => {
        expect(clip('M 5 6', [])).toBeNull();
        expect(clip('', [{x0: 0, y0: 0, x1: 10, y1: 10}])).toBeNull()
    });

    test('overlapping boxes cut one gap', () => {
        const boxes = [{x0: 40, y0: 0, x1: 60, y1: 20}, {x0: 50, y0: 0, x1: 80, y1: 20}];
        expect(clip('M 0 10 L 100 10', boxes)).toBe('M 0 10 L 40 10 M 80 10 L 100 10');
        // Order of the boxes does not matter
        expect(clip('M 0 10 L 100 10', [...boxes].reverse())).toBe('M 0 10 L 40 10 M 80 10 L 100 10')
    });

    test('a box at the start of a run leaves only the rest, and a box at the end only the start', () => {
        expect(clip('M 0 10 L 100 10', [{x0: -5, y0: 0, x1: 30, y1: 20}])).toBe('M 30 10 L 100 10');
        expect(clip('M 0 10 L 100 10', [{x0: 70, y0: 0, x1: 120, y1: 20}])).toBe('M 0 10 L 70 10')
    });

    test('a run clipped from its start continues the previous run without a new move', () => {
        const d = 'M 0 0 L 100 0 L 100 100';
        // Only the vertical run is cut, so the horizontal one flows into the piece before the cut
        expect(clip(d, [{x0: 90, y0: 40, x1: 110, y1: 60}])).toBe('M 0 0 L 100 0 L 100 40 M 100 60 L 100 100');
        // Cutting the corner itself starts the next piece with a move
        expect(clip(d, [{x0: 90, y0: -10, x1: 110, y1: 10}])).toBe('M 0 0 L 90 0 M 100 10 L 100 100')
    });

    test('works on a built route: the terminal box is cut away and the arrow end is left out', () => {
        const d       = DependencyRouter.buildPathD({rowHeight, type: 'FS', x1: 100, y1: 12, x2: 300, y2: 60}),
              box     = {x0: 290, y0: 48, x1: 310, y1: 72},
              clipped = clip(d, [box]),
              list    = points(clipped);

        expect(first(list)).toEqual([100, 12]);
        expect(Math.max(...list.map(p => p[0]))).toBe(290);
        // Whatever is left lies outside the box
        expect(list.some(([x, y]) => x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1)).toBe(false)
    })
});
