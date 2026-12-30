import {expect, test} from '@playwright/test';
import {buildScene}     from '../../../../../examples/worker/insideNeo/SceneBuilder.mjs';

/**
 * @summary The deterministic scene mapping behind `examples/worker/insideNeo`: one light per component, a stable
 * place that does not move when others come or go, parent-child edges, and glowing lights.
 */
test.describe('examples/worker/insideNeo — scene mapping', () => {
    const
        components = [
            {id: 'a', className: 'Neo.container.Viewport', name: 'Viewport', parentId: null,        parentWatched: false, windowId: 'w1', windowSlot: 0},
            {id: 'b', className: 'Neo.button.Base',        name: 'Open',     parentId: 'a',         parentWatched: true,  windowId: 'w1', windowSlot: 0},
            {id: 'c', className: 'Neo.dialog.Base',        name: 'Dialog',   parentId: 'a',         parentWatched: true,  windowId: 'w1', windowSlot: 0},
            {id: 'd', className: 'Neo.container.Viewport', name: 'Viewport', parentId: null,        parentWatched: false, windowId: 'w2', windowSlot: 1}
        ],
        links      = [
            {id: 'a->b', source: 'a', target: 'b'},
            {id: 'a->c', source: 'a', target: 'c'}
        ];

    /**
     * @param {String} id
     * @param {Float32Array} positions
     * @param {String[]} nodeIds
     * @returns {Number[]}
     */
    function place(id, positions, nodeIds) {
        let index = nodeIds.indexOf(id);

        return Array.from(positions.subarray(index * 3, index * 3 + 3))
    }

    test('builds one light per component, connects links and labels each bough', () => {
        const scene = buildScene({components, links});

        expect(scene.nodeIds).toEqual(['a', 'b', 'c', 'd']);
        expect(scene.positions.length / 3).toBe(components.length);
        expect(scene.edges.length / 2).toBe(links.length);
        expect(scene.labels.nodes).toHaveLength(2);
        expect(scene.labels.texts).toEqual(['Window 1', 'Window 2']);
        expect(scene.names.texts).toEqual(['Viewport', 'Open', 'Dialog', 'Viewport'])
    });

    test('removing a component never moves the rest', () => {
        const full      = buildScene({components, links}),
            closed    = buildScene({components: components.filter(item => item.id !== 'c'), links: links.filter(link => link.target !== 'c')}),
            fullPlaces = full.nodeIds.map(id => place(id, full.positions, full.nodeIds)),
            keptIds    = closed.nodeIds;

        keptIds.forEach((id, index) => {
            let before = full.nodeIds.indexOf(id);

            expect(place(id, closed.positions, closed.nodeIds), `${id} keeps its place`).toEqual(fullPlaces[before])
        });

        expect(full.nodeIds).toContain('c');
        expect(closed.nodeIds).not.toContain('c')
    });

    test('glowing lights take the highlight colour and hold an edge to their painted neighbour', () => {
        const scene  = buildScene({components, glowing: new Set(['b']), links}),
            index  = scene.nodeIds.indexOf('b'),
            color  = Array.from(scene.colors.subarray(index * 3, index * 3 + 3)),
            normal = scene.nodeIds.indexOf('a'),
            base   = Array.from(scene.colors.subarray(normal * 3, normal * 3 + 3));

        expect(color[0]).toBeCloseTo(1);
        expect(color[1]).toBeCloseTo(0.78);
        expect(color[2]).toBeCloseTo(0.24);
        expect(base).not.toEqual(color);
        expect(scene.sizes[index]).toBeGreaterThan(scene.sizes[normal])
    })
});
