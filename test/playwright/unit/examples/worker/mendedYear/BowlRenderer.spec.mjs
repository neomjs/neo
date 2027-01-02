/**
 * @file test/playwright/unit/examples/worker/mendedYear/BowlRenderer.spec.mjs
 * @summary Holds the renderer of the Mended Year example to its rules: it follows what is named and then rests, it shows and finds the
 * same seam in the same place, it knows only the cracks of its day, and it survives a lost context.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'MendedYearBowlRendererTest'}});

import {expect, test} from '@playwright/test';
import fs             from 'node:fs';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Bowl           from '../../../../../../examples/worker/mendedYear/Bowl.mjs';
import BowlRenderer   from '../../../../../../examples/worker/mendedYear/canvas/BowlRenderer.mjs';
import Bugs           from '../../../../../../examples/worker/mendedYear/Bugs.mjs';
import Cracks         from '../../../../../../examples/worker/mendedYear/Cracks.mjs';
import Mesh           from '../../../../../../examples/worker/mendedYear/canvas/Mesh.mjs';

const
    {asOf, bugs}            = JSON.parse(fs.readFileSync(new URL('../../../../../../resources/examples/data/mendedYear.json', import.meta.url), 'utf8')),
    {cuts, days, end, year} = Bugs.createCuts(bugs, asOf),
    size                    = {devicePixelRatio: 1, height: 900, width: 1440},
    view                    = {date: end, tilt: .46, turn: 0, zoom: 1};

/**
 * @summary A canvas for text and colors. Every color reads as the same grey.
 */
class FlatCanvas {
    getContext() {
        const pen = {getImageData: () => ({data: [128, 128, 128, 255]}), letterSpacing: ''};

        ['beginPath', 'clearRect', 'ellipse', 'fill', 'fillRect', 'fillText', 'moveTo', 'quadraticCurveTo', 'restore', 'save', 'scale', 'stroke', 'translate']
            .forEach(name => pen[name] = () => {});
        return pen
    }
}

/**
 * @summary A graphics card that notes what it's told to draw, and with which values.
 * @returns {{canvas: EventTarget, draws: Object[], gl: Object, textures: Object[]}}
 */
function createCard() {
    const canvas  = Object.assign(new EventTarget(), {height: size.height, width: size.width}), draws = [], textures = [];
    let   program = null;

    const own = {
        attachShader       : (target, shader) => target.text += shader.text,
        canvas,
        createProgram      : () => ({text: '', values: {}}),
        createShader       : () => ({text: ''}),
        drawElements       : (mode, count, type, offset) => draws.push({count, first: offset / 4, values: {...program.values}}),
        getActiveUniform   : (target, index) => ({name: own.names(target)[index]}),
        getProgramParameter: (target, what) => what === 'ACTIVE_UNIFORMS' ? own.names(target).length : true,
        getUniformLocation : (target, name) => name,
        isContextLost      : () => false,
        names              : target => [...new Set([...target.text.matchAll(/uniform\s+\w+\s+([^;]+);/g)].flatMap(([, names]) => names.split(/\s*,\s*/)))],
        shaderSource       : (shader, text) => shader.text = text,
        texImage2D         : (...args) => textures.push(args),
        uniformMatrix4fv   : (name, flip, value) => program.values[name] = value,
        useProgram         : target => program = target
    };

    return {canvas, draws, textures, gl: new Proxy(own, {
        get: (target, name) => name in target ? target[name] : /^uniform\d/.test(name) ? (key, value) => program.values[key] = value :
            /^[A-Z\d_]+$/.test(name) ? name : () => ({})
    })}
}

test.describe('Neo.examples.worker.mendedYear.canvas.BowlRenderer', () => {
    let card, time;

    /**
     * @summary Grants the frames the renderer asks for, 60 a second.
     * @param {Number} [most=900]
     * @returns {Object[]} What was shown in each of them
     */
    function run(most=900) {
        const shown = [];

        while (BowlRenderer.clock.animationId !== null && shown.length < most) {
            BowlRenderer.clock.cancel();
            BowlRenderer.onFrame(time += 1000 / 60);
            shown.push({...BowlRenderer.shown})
        }

        return shown
    }

    test.beforeAll(() => {
        globalThis.OffscreenCanvas = FlatCanvas
    });

    test.afterAll(() => {
        delete globalThis.OffscreenCanvas
    });

    test.beforeEach(() => {
        card = createCard();
        time = 0;

        BowlRenderer.set({canvas: card.canvas, canvasId: 'bowl', context: card.gl, windowId: 'one'});
        BowlRenderer.updateSize(size);
        BowlRenderer.onGraphMounted();
        BowlRenderer.setBugs({bugs: cuts, days, year})
    });

    test.afterEach(() => {
        BowlRenderer.setFound({ids: null});
        BowlRenderer.clearGraph();
        BowlRenderer.clock.cancel()
    });

    test('follows to another day without passing it, and then draws nothing more', () => {
        BowlRenderer.setView({...view, date: 0});
        run();
        BowlRenderer.setView({...view, date: 200});

        const dates = run().map(({date}) => date),
              drawn = BowlRenderer.frames;

        expect(dates.at(-1)).toBe(200);
        expect(Math.max(...dates)).toBe(200);
        expect(dates.length).toBeGreaterThan(20);
        expect(dates.length).toBeLessThan(120);

        expect(BowlRenderer.clock.animationId).toBeNull();
        expect(run()).toEqual([]);
        expect(BowlRenderer.frames).toBe(drawn)
    });

    test('lets gold flow while the year goes by, and is exact on the day at which it stands', () => {
        BowlRenderer.setView({...view, date: 0});
        run();
        card.draws.length = 0;
        BowlRenderer.setView({...view, date: 200});
        run();

        const paces = card.draws.flatMap(({values: {uPace}}) => uPace ? [uPace] : []);

        expect(paces.some(([open, flow]) => open === 3 && flow === 7)).toBe(true);
        expect(paces.at(-1)).toEqual([1e-4, 1e-4])
    });

    test('stops at a day that is named while the year rushes by, and never passes it', () => {
        BowlRenderer.setView({...view, date: 0});
        run();
        BowlRenderer.setView({...view, date: 300});
        run(20);

        const near = BowlRenderer.shown.date + 1;

        expect(BowlRenderer.speed.date).toBeGreaterThan(200);
        BowlRenderer.setView({...view, date: near});

        const dates = run().map(({date}) => date);

        expect(dates.at(-1)).toBe(near);
        expect(Math.max(...dates)).toBe(near)
    });

    test('is there at once for those who want no motion', () => {
        BowlRenderer.setView({...view, date: 0});
        run();
        BowlRenderer.setView({date: 300, still: true, tilt: 1, turn: 2, zoom: 3});

        expect(run()).toEqual([{date: 300, focus: 0, hand: 300, reach: 1, tilt: 1, turn: 2, zoom: 3}])
    });

    test('turns the shorter way', () => {
        BowlRenderer.setView({...view, turn: 6.2});
        run();
        BowlRenderer.setView({...view, turn: .1});

        const turns = run().map(({turn}) => turn);

        expect(turns.at(-1)).toBeCloseTo(.1 + Math.PI * 2, 9);
        expect(Math.min(...turns)).toBeGreaterThanOrEqual(6.2)
    });

    test('finds each seam where the card draws it, on the front and through the opening on the far side', () => {
        const picked = {inside: 0, outside: 0}, wrong = [];

        for (const [tilt, turn, zoom] of [[.46, 0, 1], [.3, 2.4, 2], [.9, 4.9, 1.4]]) {
            card.draws.length = 0;
            BowlRenderer.setView({...view, still: true, tilt, turn, zoom});
            run();

            const {uEye: eye, uLens, uShift, uTurn: [cos, sin]} = card.draws[2].values,
                  {scale}                                       = BowlRenderer.camera();

            cuts.forEach(({id}, index) => {
                const place = BowlRenderer.whereIs({id});

                for (const side of ['outside', 'inside']) {
                    // As the card does it: the wheel turns, and the lens brings the place to the screen
                    const {normal, point: [px, py, pz]} = Bowl.placeOf({...place, side}),
                          point                         = [px * cos - pz * sin, py, px * sin + pz * cos],
                          facing                        = [normal[0] * cos - normal[2] * sin, normal[1], normal[0] * sin + normal[2] * cos],
                          way                           = point.map((value, axis) => value - eye[axis]),
                          far                           = Math.hypot(...way),
                          isSeen                        = facing.reduce((sum, value, axis) => sum - value * way[axis], 0) / far > .35,
                          met                           = isSeen && Bowl.meet({from: eye, way: way.map(value => value / far)});

                    // Only what isn't hidden behind the front wall
                    if (met && met.isInside === (side === 'inside') && Math.abs(met.up - place.up) < .02) {
                        const [x, y, , w] = [0, 1, 2, 3].map(row => point.reduce((sum, value, axis) => sum + uLens[row + axis * 4] * value, uLens[row + 12])),
                              found       = BowlRenderer.pick({x: (x / w + uShift[0] + 1) / 2 * size.width, y: (1 - y / w - uShift[1]) / 2 * size.height});

                        picked[side]++;

                        if (found !== id) {
                            // In the dense months two seams may cross the same pixel
                            const other = BowlRenderer.bugs.findIndex(bug => bug.id === found),
                                  near  = BowlRenderer.cracks.nearest(place, crack => crack === other);

                            (near ? near.distance : 1) > 1 / scale && wrong.push([index, found])
                        }
                    }
                }
            })
        }

        expect(picked.outside).toBeGreaterThan(900);
        expect(picked.inside).toBeGreaterThan(300);
        expect(wrong).toEqual([])
    });

    test('knows only the cracks of its day', () => {
        BowlRenderer.setView({...view, date: 60, still: true, turn: .6});
        run();

        const found = new Set();

        for (let x = 560; x < 1240; x += 8) {
            for (let y = 160; y < 600; y += 8) {
                found.add(BowlRenderer.pick({x, y}))
            }
        }

        found.delete(null);
        expect(found.size).toBeGreaterThan(40);
        expect([...found].filter(id => cuts.find(cut => cut.id === id).found > 60)).toEqual([])
    });

    test('takes a place for a crack within a fingertip, and for clay in the middle of a shard', () => {
        const on = zoom => {
            const found = [];

            BowlRenderer.setView({...view, still: true, tilt: .3, zoom});
            run();

            // A patch of the wall in front, wherever the camera puts it
            const {x, y} = BowlRenderer.camera();

            for (let across = -80; across <= 80; across += 8) {
                for (let down = -80; down <= 80; down += 8) {
                    found.push(BowlRenderer.pick({x: x + across, y: y + down}))
                }
            }

            return found.filter(id => id === null).length / found.length
        };

        // Seen as a whole there's a crack nearly everywhere. From close up one looks at the clay between them
        expect(on(1)).toBeLessThan(.05);
        expect(on(6)).toBeGreaterThan(.2);
        expect(on(6)).toBeLessThan(.95)
    });

    test('finds nothing beside the bowl, and nothing before it has been drawn', () => {
        expect(BowlRenderer.pick({x: 900, y: 450})).toBeNull();

        BowlRenderer.setView({...view, still: true});
        run();
        expect(BowlRenderer.pick({x: 900, y: 450})).not.toBeNull();
        expect(BowlRenderer.pick({x: 60, y: 60})).toBeNull();
        expect(BowlRenderer.pick({x: 700, y: 700})).toBeNull()
    });

    test('draws every seam once, the longest waits on top, and lets the chosen one glow', () => {
        BowlRenderer.setView({...view, still: true});
        run();

        const {count, ranges} = BowlRenderer.scene.seam,
              inOrder         = [...ranges].reverse();

        expect(ranges).toHaveLength(cuts.length);
        expect(inOrder.every(([first, length], index) => length > 0 && first === (index ? inOrder[index - 1][0] + inOrder[index - 1][1] : 0))).toBe(true);
        expect(ranges[0][0] + ranges[0][1]).toBe(count);

        card.draws.length = 0;
        BowlRenderer.setView({...view, chosen: cuts[7].id, still: true});
        run();

        // The table, the wheel and the clay, the light around what is open, all seams, and then the chosen one: its light and itself
        const open  = cuts.flatMap(({mended}, index) => mended === null ? [ranges[index]] : []),
              parts = card.draws.slice(3).map(({count, first}) => [first, count]);

        expect(parts).toEqual([...open, [0, count], ranges[7], ranges[7]]);
        expect(card.draws.slice(3).map(({values}) => values.uHalo > 0)).toEqual([...open.map(() => true), false, true, false])
    });

    test('tells the card for every seam on which days the cracks open that it ends on', () => {
        const first                              = cuts.slice(0, 60),
              cracks                             = Neo.create(Cracks, {bugs: first}),
              {corners, ranges, size, triangles} = Mesh.createSeams({bugs: first, cracks}),
              told                               = ranges.map(([start]) => {
                  const at = triangles[start] * size;
                  return [...corners.slice(at + size - 2, at + size)]
              }),
              // The way along the seam, from 0 to 1, at the first and at the last corner on the outside of the wall
              ways                               = ranges.map(([start], index) => {
                  const at = triangles[start], count = cracks.pathOf(index).length * 2;
                  return [at, at + count - 1].map(corner => corners[corner * size + 9])
              });

        // The foot and the rim are there from the beginning
        expect(told).toEqual(cracks.lines.map(({on}) => on.map(index => Math.fround(index < 0 ? -1 : first[index].found))));
        expect(told.flat().filter(day => day > 0).length).toBeGreaterThan(60);

        // The light of a seam is round at its ends, but not where it goes on over the rim, or stops on the foot
        expect(ways.map(way => way.map(value => value > 0 && value < 1))).toEqual(cracks.lines.map(({on}) => on.map(index => index < 0)));

        cracks.destroy()
    });

    test('lets everything else step back behind the chosen seam, and come forward again', () => {
        BowlRenderer.setView({...view, still: true});
        run();
        BowlRenderer.setView({...view, chosen: cuts[7].id});

        const back = run().map(({focus}) => focus);

        expect(back.at(-1)).toBe(1);
        expect(back[0]).toBeLessThan(.3);
        expect(card.draws.at(-1).values.uFocus).toBe(1);

        BowlRenderer.setView(view);
        expect(run().at(-1).focus).toBe(0);

        BowlRenderer.setFound({ids: [cuts[9].id]});
        expect(run().at(-1).focus).toBe(1)
    });

    test('writes the day the page names on the wheel, and only when it is another one', () => {
        const written = () => card.textures.filter(([canvas, , , width]) => width === 'RGBA' || canvas).length;

        BowlRenderer.setView({...view, date: 40.2, still: true});
        run();
        expect(BowlRenderer.today).toBe('10 February');

        const before = written();

        BowlRenderer.setView({...view, date: 40.9, still: true});
        run();
        expect(written()).toBe(before);

        // On its way there the picture is behind, the words are not
        BowlRenderer.setView({...view, date: 100});
        BowlRenderer.clock.cancel();
        BowlRenderer.onFrame(0);
        expect(BowlRenderer.shown.date).toBeLessThan(100);
        expect(BowlRenderer.today).toBe('11 April');
        expect(written()).toBe(before + 1)
    });

    test('points with the hand to the day of the chosen bug, and names it, and back to the day of the picture', () => {
        const {found, id} = cuts[0],
              place       = BowlRenderer.whereIs({id}),
              // The angle of the hand, and the heights at which it ends on both sides of the wall
              hand        = () => {
                  const {uBand, uReach} = card.draws.findLast(({values}) => values.uReach).values;
                  return [uBand[2] * days, ...uReach].map(value => Number(value.toFixed(6)))
              },
              heights     = up => ['outside', 'inside'].map(side => Number(Bowl.placeOf({side, turn: 0, up}).point[1].toFixed(6)));

        BowlRenderer.setView({...view, date: 300});
        run();
        expect(hand()).toEqual([300, ...heights(1)]);

        BowlRenderer.setView({...view, chosen: id, date: 300});
        run();
        expect(hand()).toEqual([Number(found.toFixed(6)), ...heights(place.up)]);
        expect(BowlRenderer.shown.date).toBe(300);
        expect(BowlRenderer.today).toBe('Found 23 January');

        BowlRenderer.setView({...view, date: 300});
        run();
        expect(hand()).toEqual([300, ...heights(1)]);
        expect(BowlRenderer.today).toBe('28 October')
    });

    test('tells the card which seams a word has found', () => {
        const ids = [cuts[3].id, cuts[1000].id, cuts.at(-1).id];

        BowlRenderer.setView({...view, still: true});
        BowlRenderer.setFound({ids});
        run();

        const lit = card.textures.map(args => args.at(-1)).findLast(data => data instanceof Uint8Array);

        expect([...lit].flatMap((value, index) => value ? [index] : [])).toEqual([3, 1000, cuts.length - 1]);
        expect(card.draws.at(-1).values.uSearch).toBe(1);

        BowlRenderer.setFound({ids: null});
        run();
        expect(card.draws.at(-1).values.uSearch).toBe(0)
    });

    test('shows the same picture again after the context was lost', () => {
        BowlRenderer.setView({...view, chosen: cuts[7].id, date: 250, still: true});
        run();

        const before = card.draws.splice(0),
              event  = new Event('webglcontextlost', {cancelable: true});

        card.canvas.dispatchEvent(event);

        // Without this the browser never gives it back
        expect(event.defaultPrevented).toBe(true);

        BowlRenderer.render();
        run();
        expect(card.draws).toEqual([]);

        card.canvas.dispatchEvent(new Event('webglcontextrestored'));
        run();
        expect(card.draws).toEqual(before)
    });

    test('answers those who wait: yes when the picture rests, no when the canvas went away', async () => {
        BowlRenderer.setView({...view, date: 0});
        run();
        BowlRenderer.setView({...view, date: 100});

        const drawn = BowlRenderer.whenDrawn();

        run();
        expect(await drawn).toBe(true);

        const gone = BowlRenderer.whenDrawn();

        BowlRenderer.clearGraph();
        expect(await gone).toBe(false);
        expect(BowlRenderer.scene).toBeNull()
    });

    test('answers no where the browser has no WebGL 2', async () => {
        BowlRenderer.clearGraph();
        BowlRenderer.set({canvas: card.canvas, canvasId: 'bowl', context: null});
        BowlRenderer.updateSize(size);
        BowlRenderer.setBugs({bugs: cuts, days, year});
        BowlRenderer.setView({...view, still: true});

        const drawn = BowlRenderer.whenDrawn();

        run();
        expect(await drawn).toBe(false);
        expect(card.draws).toEqual([])
    });

    test('has room beside the words for the whole wheel, and on a tall page below them for the bowl', () => {
        for (const [width, height] of [[1920, 1080], [1440, 900], [1280, 720], [1024, 768], [844, 390], [820, 1180], [768, 1024], [390, 844], [360, 640]]) {
            const {scale, x, y} = BowlRenderer.constructor.frameOf({height, width}),
                  // On a tall page the edge of the wheel may leave, but not the months
                  radius        = width > height ? Mesh.wheel.radius : Mesh.wheel.band[1],
                  // The words above, and the controls or the sheet below
                  [top, bottom] = width > height ? [0, height - 72] : [height < 760 ? 215 : 262, height - 250];

            expect(x - scale * radius, `${width}x${height}`).toBeGreaterThan(width > height ? width * .2 : 0);
            expect(x + scale * radius, `${width}x${height}`).toBeLessThan(width);
            expect(y - scale * .88, `${width}x${height}`).toBeGreaterThan(top);
            expect(y + scale * 1.3, `${width}x${height}`).toBeLessThan(bottom)
        }
    });
});
