/**
 * @file test/playwright/unit/canvas/GraphScenePoster.spec.mjs
 * @summary Unit-tests `src/util/canvas/PosterExport.mjs`, `src/util/canvas/PngEncoder.mjs`, and
 * `GraphScene#toBlob` without a GL context: zero unplanned `Neo.ns` class registration, remote exposure,
 * dimension & device limit validation, tile planning with shifted `tileOrigin`, segment packing,
 * premultiplied compositing over transparent and opaque grounds, point-size bounds, and PNG chunk CRC-32.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'CanvasGraphScenePosterTest'}});

import {test, expect}    from '@playwright/test';
import Neo               from '../../../../src/Neo.mjs';
import * as core         from '../../../../src/core/_export.mjs';
import GraphScene        from '../../../../src/canvas/GraphScene.mjs';
import {crc32, pngChunk} from '../../../../src/util/canvas/PngEncoder.mjs';
import {
    compositeTile,
    computeMaxPointSize,
    packPathSegments,
    packSegments,
    planTiles,
    validateDimensions
} from '../../../../src/util/canvas/PosterExport.mjs';
import Renderer               from '../../../../examples/component/graphScene/canvas/Renderer.mjs';

/**
 * @summary Asserts that a tile set partitions `[0, width) x [0, height)` with zero gaps and zero overlaps.
 * @param {Array<{height: Number, width: Number, x: Number, y: Number}>} tiles
 * @param {Number} width
 * @param {Number} height
 * @param {Number} maxSide
 */
const assertExactPartition = (tiles, width, height, maxSide) => {
    let area = 0;

    for (let i = 0; i < tiles.length; i++) {
        const a = tiles[i];

        expect(a.width).toBeGreaterThan(0);
        expect(a.height).toBeGreaterThan(0);
        expect(a.width).toBeLessThanOrEqual(maxSide);
        expect(a.height).toBeLessThanOrEqual(maxSide);
        expect(a.x).toBeGreaterThanOrEqual(0);
        expect(a.y).toBeGreaterThanOrEqual(0);
        expect(a.x + a.width).toBeLessThanOrEqual(width);
        expect(a.y + a.height).toBeLessThanOrEqual(height);
        area += a.width * a.height;

        for (let j = i + 1; j < tiles.length; j++) {
            const b        = tiles[j],
                  overlaps = a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

            expect(overlaps, `tiles ${i} and ${j} must not overlap`).toBe(false)
        }
    }

    expect(area, 'tiles must cover the exact full poster area').toBe(width * height)
};

test.describe('GraphScene poster export helpers — namespace hygiene, validation, tiling & compositing', () => {
    test('importing GraphScene and its pure poster helpers registers no unplanned Neo.ns classes', () => {
        expect(Neo.ns('Neo.canvas.GraphScene')).toBe(GraphScene);
        expect(Neo.ns('Neo.canvas.graphScene.PosterExport')).toBeUndefined();
        expect(Neo.ns('Neo.canvas.graphScene.PngEncoder')).toBeUndefined();
        expect(Neo.ns('Neo.util.canvas.PosterExport')).toBeUndefined();
        expect(Neo.ns('Neo.util.canvas.PngEncoder')).toBeUndefined()
    });

    test('toBlob is exposed in remote.app on GraphScene and the example Renderer', () => {
        const scene = Neo.create(GraphScene);

        try {
            expect(scene.remote.app).toContain('toBlob');
            expect(Renderer.remote.app).toContain('toBlob')
        } finally {
            scene.destroy()
        }
    });

    test('validateDimensions permits A2 300 dpi and rejects invalid or oversized dimensions naming limits', () => {
        expect(validateDimensions({height: 4961, width: 7016})).toEqual({height: 4961, width: 7016});
        expect(validateDimensions({height: 2160, width: 3840})).toEqual({height: 2160, width: 3840});

        expect(() => validateDimensions({height: 100, width: 0})).toThrow(/positive integers/);
        expect(() => validateDimensions({height: -10, width: 100})).toThrow(/positive integers/);
        expect(() => validateDimensions({height: 100.5, width: 100})).toThrow(/positive integers/);
        expect(() => validateDimensions({height: 100, width: Number.NaN})).toThrow(/positive integers/);

        expect(() => validateDimensions({height: 100, width: 20000}))
            .toThrow(/max side 16384 px, max area 67108864 px/);
        expect(() => validateDimensions({height: 10000, width: 10000}))
            .toThrow(/max side 16384 px, max area 67108864 px/)
    });

    test('GraphScene#toBlob rejects cleanly when no live WebGL2 context exists', async () => {
        const scene = Neo.create(GraphScene);

        try {
            await expect(scene.toBlob({height: 600, width: 800})).rejects.toThrow(/live WebGL2 context/);

            scene.context     = {canvas: {height: 600, width: 800}};
            scene.contextLost = true;
            await expect(scene.toBlob({height: 600, width: 800})).rejects.toThrow(/live WebGL2 context/)
        } finally {
            scene.destroy()
        }
    });

    test('planTiles partitions single-tile, A2 default, and shifted tileOrigin grids cleanly', () => {
        const single = planTiles({height: 1200, width: 1920});

        expect(single.tiles).toEqual([{height: 1200, width: 1920, x: 0, y: 0}]);

        const a2 = planTiles({height: 4961, width: 7016});

        expect(a2.step).toBeLessThanOrEqual(2048);
        expect(a2.tiles.length).toBeGreaterThan(1);
        assertExactPartition(a2.tiles, 7016, 4961, 2048);

        const shifted = planTiles({height: 4961, tileOrigin: {x: 337, y: 271}, width: 7016});

        assertExactPartition(shifted.tiles, 7016, 4961, 2048);
        expect(shifted.tiles[0]).toEqual({height: 271, width: 337, x: 0, y: 0});
        expect([...new Set(shifted.tiles.map(t => t.x))].slice(0, 3)).toEqual([0, 337, 337 + shifted.step]);
        expect([...new Set(shifted.tiles.map(t => t.y))].slice(0, 3)).toEqual([0, 271, 271 + shifted.step]);

        const capped = planTiles({height: 1000, maxTileSize: 512, tileSize: 2048, width: 1000});

        assertExactPartition(capped.tiles, 1000, 1000, 512);
        expect(capped.tiles).toHaveLength(4);

        const negShift = planTiles({height: 600, tileOrigin: {x: -100, y: -50}, tileSize: 300, width: 600});

        assertExactPartition(negShift.tiles, 600, 600, 300);
        expect(negShift.tiles[0]).toEqual({height: 250, width: 200, x: 0, y: 0})
    });

    test('packSegments and packPathSegments serialize endpoints, colours and focus dims accurately', () => {
        const
            positions = new Float32Array([0, 1, 2,  3, 4, 5,  6, 7, 8]),
            colors    = new Float32Array([0.1, 0.2, 0.3,  0.4, 0.5, 0.6,  0.7, 0.8, 0.9]),
            focusDims = new Float32Array([0, 1,  1, 0,  0, 0]),
            indices   = new Uint32Array([0, 1,  1, 2]),
            second    = packSegments({colors, focusDims, indices, pairCount: 1, pairOffset: 1, positions});

        expect(second).toHaveLength(16);
        expect(Array.from(second.slice(0, 6))).toEqual([3, 4, 5, 6, 7, 8]);
        expect(Array.from(second.slice(6, 12)).map(v => Math.round(v * 10) / 10)).toEqual([0.4, 0.5, 0.6, 0.7, 0.8, 0.9]);
        expect(Array.from(second.slice(12, 16))).toEqual([1, 0, 0, 0]);

        const legs = packPathSegments({colors, path: new Uint32Array([0, 1, 2]), positions});

        expect(legs).toHaveLength(32);
        expect(Array.from(legs.slice(0, 6))).toEqual([0, 1, 2, 3, 4, 5]);
        expect(Array.from(legs.slice(16, 22))).toEqual([3, 4, 5, 6, 7, 8]);
        expect(Array.from(legs.slice(12, 16))).toEqual([0, 0, 0, 0])
    });

    test('compositeTile flips bottom-up premultiplied pixels onto transparent, opaque and translucent grounds', () => {
        // 2x2 bottom-up: row 0 (bottom) = [transparent, half-alpha premul red]; row 1 (top) = [opaque green, empty]
        const pixels = new Uint8Array([
            0, 0, 0, 0,        128, 0, 0, 128,
            0, 200, 0, 255,    0, 0, 0, 0
        ]);

        const transparent = new Uint8ClampedArray(16);

        compositeTile({background: null, dest: transparent, height: 2, pixels, width: 2});
        // top row (was row 1)
        expect(Array.from(transparent.slice(0, 8))).toEqual([0, 200, 0, 255, 0, 0, 0, 0]);
        // bottom row (was row 0): premul (128, 0, 0, 128) -> straight (255, 0, 0, 128)
        expect(Array.from(transparent.slice(8, 16))).toEqual([0, 0, 0, 0, 255, 0, 0, 128]);

        const opaque = new Uint8ClampedArray(16);

        compositeTile({background: [16, 24, 40, 255], dest: opaque, height: 2, pixels, width: 2});
        expect(Array.from(opaque.slice(0, 8))).toEqual([0, 200, 0, 255, 16, 24, 40, 255]);
        expect(Array.from(opaque.slice(8, 12))).toEqual([16, 24, 40, 255]);
        expect(Array.from(opaque.slice(12, 16))).toEqual([
            Math.round(128 + 16 * (1 - 128 / 255)),
            Math.round(0   + 24 * (1 - 128 / 255)),
            Math.round(0   + 40 * (1 - 128 / 255)),
            255
        ]);

        // Strided write into a wider 4-pixel destination row
        const strided = new Uint8ClampedArray(4 * 2 * 4).fill(99);

        compositeTile({background: null, dest: strided, destStride: 4, height: 2, pixels, width: 2});
        expect(Array.from(strided.slice(0, 8))).toEqual([0, 200, 0, 255, 0, 0, 0, 0]);
        expect(Array.from(strided.slice(8, 16))).toEqual([99, 99, 99, 99, 99, 99, 99, 99]);
        expect(Array.from(strided.slice(16, 24))).toEqual([0, 0, 0, 0, 255, 0, 0, 128])
    });

    test('computeMaxPointSize scales with poster scale, respects floor, and ignores points behind the camera', () => {
        const
            M         = GraphScene.orbitMatrix({dist: 4, pitch: 0, target: [0, 0, 0], yaw: 0}, 1, 0.9),
            positions = new Float32Array([0, 0, 0,  0, 0, 10]),
            sizes     = new Float32Array([20, 500]);

        expect(computeMaxPointSize({dist: 4, floor: 0, M, positions, scale: 12.4, sizes})).toBeCloseTo(248, 3);
        expect(computeMaxPointSize({dist: 4, floor: 300, M, positions, scale: 12.4, sizes})).toBeCloseTo(300, 3)
    });

    test('crc32 and pngChunk produce exact IEEE CRC-32 checksums and valid PNG chunk framing', () => {
        const checkBytes = new TextEncoder().encode('123456789');

        expect(crc32(checkBytes)).toBe(0xcbf43926);

        const iend = pngChunk({data: new Uint8Array(0), type: 'IEND'});

        expect(Array.from(iend)).toEqual([0, 0, 0, 0, 73, 69, 78, 68, 0xae, 0x42, 0x60, 0x82])
    })
});
