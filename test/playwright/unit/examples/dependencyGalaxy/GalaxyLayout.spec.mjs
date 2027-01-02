import {test, expect} from '@playwright/test';
import '../../../setup.mjs';
await import('../../../../../src/Neo.mjs');
const {default: GalaxyLayout} = await import('../../../../../examples/worker/dependencyGalaxy/GalaxyLayout.mjs');

const records = [
    {location: '', name: 'root', depth: 0, dependents: 0},
    {location: 'node_modules/a', name: 'a', depth: 1, dependents: 3},
    {location: 'node_modules/b', name: 'b', depth: 2, dependents: 1, duplicate: true}
];

const edges = [
    {source: '', target: 'node_modules/a'},
    {source: 'node_modules/a', target: 'node_modules/b'}
];

test('produces a deterministic scene', () => {
    expect(GalaxyLayout.createScene(records, edges))
        .toEqual(GalaxyLayout.createScene(records, edges));
});

test('places the root at the centre and packages by depth', () => {
    const {positions} = GalaxyLayout.createScene(records, edges);

    expect(Array.from(positions.slice(0, 3))).toEqual([0, 0, 0]);

    expect(Math.hypot(...positions.slice(3, 6))).toBeCloseTo(30);
    expect(Math.hypot(...positions.slice(6, 9))).toBeCloseTo(60);
});

test('sizes packages by dependent count', () => {
    const {sizes} = GalaxyLayout.createScene(records, edges);

    expect(sizes[1]).toBeGreaterThan(sizes[2]);
});

test('maps dependency edges to scene indices', () => {
    const scene = GalaxyLayout.createScene(records, edges);

    expect(Array.from(scene.edges)).toEqual([0, 1, 1, 2]);
    expect(scene.positions.length).toBe(9);
    expect(scene.colors.length).toBe(9);
});

test('creates a scene containing 3000 nodes', () => {
    const large = Array.from({length: 3000}, (_, index) => ({
        location  : index ? `node_modules/package-${index}` : '',
        name      : `package-${index}`,
        depth     : index ? index % 5 + 1 : 0,
        dependents: index % 10
    }));

    const scene = GalaxyLayout.createScene(large, []);

    expect(scene.positions.length).toBe(9000);
    expect(scene.sizes.length).toBe(3000);
    expect(scene.positions.every(Number.isFinite)).toBe(true);
});
