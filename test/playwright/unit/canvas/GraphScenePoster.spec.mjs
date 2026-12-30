/**
 * @file test/playwright/unit/canvas/GraphScenePoster.spec.mjs
 * @summary Unit-tests `src/util/canvas/PosterExport.mjs`, `src/util/canvas/PosterPlan.mjs`,
 * `src/util/canvas/PngEncoder.mjs`, and `GraphScene#toBlob` without a GL context: zero unplanned
 * `Neo.ns` class registration, remote exposure, policy vs device dimension validation, malformed
 * tile option & tile-count bounds, FBO 2048 padding/billboard promotion, allocation & incomplete-FBO
 * working-size probing, shifted `tileOrigin` grids, segment packing, compositing, and PNG CRC-32.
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
    computeMaxWorkingSize,
    exportPosterBlob,
    MAX_TILE_PADDING,
    MAX_TILE_SIZE,
    MAX_TILES,
    MIN_TILE_SIZE,
    packPathSegments,
    packSegments,
    planTiles,
    probeMaxAllocatableSize,
    probeMaxFramebufferTileSize,
    resolveTilePadding,
    validateDimensions,
    validateTileOptions
} from '../../../../src/util/canvas/PosterExport.mjs';
import Renderer from '../../../../examples/component/graphScene/canvas/Renderer.mjs';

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
        expect(Neo.ns('Neo.util.canvas.PosterPlan')).toBeUndefined();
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

    test('validateDimensions distinguishes policy vs device limits and names the largest working size', () => {
        expect(validateDimensions({height: 4961, width: 7016})).toEqual({height: 4961, width: 7016});
        expect(validateDimensions({height: 2160, width: 3840})).toEqual({height: 2160, width: 3840});

        expect(() => validateDimensions({height: 100, width: 0})).toThrow(/positive integers/);
        expect(() => validateDimensions({height: -10, width: 100})).toThrow(/positive integers/);
        expect(() => validateDimensions({height: 100.5, width: 100})).toThrow(/positive integers/);
        expect(() => validateDimensions({height: 100, width: Number.NaN})).toThrow(/positive integers/);

        let policyErr;

        try {
            validateDimensions({height: 10000, width: 20000})
        } catch (error) {
            policyErr = error
        }

        expect(policyErr?.code).toBe('POSTER_SIZE_EXCEEDED');
        expect(policyErr?.message).toMatch(/policy ceiling \(max side 16384 px, max area 67108864 px\)/);
        expect(policyErr?.message).toMatch(/largest working size is \d+x\d+/);
        expect(policyErr?.maxWorkingSize.width * policyErr?.maxWorkingSize.height).toBeLessThanOrEqual(67_108_864);
        expect(policyErr?.maxWorkingSize.width).toBeLessThanOrEqual(16_384);

        let deviceErr;

        try {
            validateDimensions({deviceMaxSide: 4096, height: 3000, width: 6000})
        } catch (error) {
            deviceErr = error
        }

        expect(deviceErr?.code).toBe('POSTER_SIZE_EXCEEDED');
        expect(deviceErr?.message).toMatch(/device limit \(max side 4096 px/);
        expect(deviceErr?.maxWorkingSize).toEqual({height: 2048, width: 4096});
        expect(computeMaxWorkingSize({height: 10000, maxPixels: 67_108_864, maxSide: 16_384, width: 10000}))
            .toEqual({height: 8192, width: 8192})
    });

    test('validateTileOptions and planTiles reject malformed tile settings and excessive tile counts', () => {
        for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0, -64, 12.5, '512', MIN_TILE_SIZE - 1, MAX_TILE_SIZE + 1]) {
            expect(() => validateTileOptions({tileSize: bad})).toThrow(/tileSize must be an integer/);
            expect(() => planTiles({height: 4961, tileSize: bad, width: 7016})).toThrow(/tileSize must be an integer/)
        }

        for (const badOrigin of ['bad', [0, 0], {x: Number.NaN, y: 0}, {x: 0, y: Number.POSITIVE_INFINITY}]) {
            expect(() => planTiles({height: 1000, tileOrigin: badOrigin, width: 1000})).toThrow(/tileOrigin/)
        }

        let tooManyErr;

        try {
            planTiles({height: 4961, tileSize: MIN_TILE_SIZE, width: 7016})
        } catch (error) {
            tooManyErr = error
        }

        expect(tooManyErr?.code).toBe('POSTER_TOO_MANY_TILES');
        expect(tooManyErr?.tileCount).toBeGreaterThan(MAX_TILES)
    });

    test('resolveTilePadding bounds FBO side to <= 2048 and promotes huge points to zero-pad billboards', () => {
        const normal = resolveTilePadding({largestPoint: 40, maxFboDim: 4096, singleTile: false, useBillboards: false});

        expect(normal.useBillboards).toBe(false);
        expect(normal.pad).toBe(24);
        expect(normal.maxTileInner + 2 * normal.pad).toBeLessThanOrEqual(MAX_TILE_SIZE);

        const huge = resolveTilePadding({largestPoint: MAX_TILE_PADDING * 2 + 20, maxFboDim: 4096, singleTile: false, useBillboards: false});

        expect(huge.useBillboards).toBe(true);
        expect(huge.pad).toBe(0);
        expect(huge.maxTileInner).toBe(MAX_TILE_SIZE);

        const tightDevice = resolveTilePadding({largestPoint: 40, maxFboDim: 512, singleTile: false, useBillboards: false});

        expect(tightDevice.maxTileInner + 2 * tightDevice.pad).toBeLessThanOrEqual(512)
    });

    test('probeMaxAllocatableSize and probeMaxFramebufferTileSize report accurate working device ceilings', async () => {
        const probed = probeMaxAllocatableSize({
            canAllocate: (w, h) => w * h <= 2_000_000,
            height     : 2000,
            width      : 4000
        });

        expect(probed.width * probed.height).toBeLessThanOrEqual(2_000_000);
        expect(probed.width).toBeGreaterThanOrEqual(1990);
        expect(probed.height).toBeGreaterThanOrEqual(995);

        let lastTexSide = 0;

        const mockGl = {
            ALIASED_POINT_SIZE_RANGE: 1,
            CLAMP_TO_EDGE           : 2,
            COLOR_ATTACHMENT0       : 3,
            FRAMEBUFFER             : 4,
            FRAMEBUFFER_COMPLETE    : 0x8CD5,
            FRAMEBUFFER_INCOMPLETE  : 0x8CD6,
            MAX_RENDERBUFFER_SIZE   : 5,
            MAX_TEXTURE_SIZE        : 6,
            MAX_VIEWPORT_DIMS       : 7,
            NEAREST                 : 8,
            RGBA                    : 9,
            RGBA8                   : 10,
            TEXTURE_2D              : 11,
            TEXTURE_MAG_FILTER      : 12,
            TEXTURE_MIN_FILTER      : 13,
            TEXTURE_WRAP_S          : 14,
            TEXTURE_WRAP_T          : 15,
            UNSIGNED_BYTE           : 16,
            bindFramebuffer() {},
            bindTexture() {},
            canvas                  : {height: 600, width: 800},
            checkFramebufferStatus() {
                return lastTexSide <= 512 ? this.FRAMEBUFFER_COMPLETE : this.FRAMEBUFFER_INCOMPLETE
            },
            createFramebuffer: () => ({id: 'fbo'}),
            createTexture    : () => ({id: 'tex'}),
            deleteFramebuffer() {},
            deleteTexture() {},
            framebufferTexture2D() {},
            getParameter(key) {
                if (key === this.MAX_VIEWPORT_DIMS) return [4096, 4096];
                if (key === this.ALIASED_POINT_SIZE_RANGE) return [1, 64];
                return 4096
            },
            isContextLost: () => false,
            texImage2D(target, level, internalFormat, width, height) {
                lastTexSide = Math.max(width, height)
            },
            texParameteri() {}
        };

        expect(probeMaxFramebufferTileSize({fbo: {}, gl: mockGl, maxCandidate: 1024, tex: {}})).toBe(512);

        const fakeRenderer = {
            camera      : {dist: 4, pitch: 0, target: [0, 0, 0], yaw: 0},
            canvasSize  : {devicePixelRatio: 1, height: 600, width: 800},
            className   : 'Neo.canvas.GraphScene',
            constructor : GraphScene,
            contextLost : false,
            focusDims   : null,
            focused     : null,
            focusShare  : 1,
            focusStyle  : {dim: 0.2},
            fov         : 0.9,
            getLodPlan  : () => ({level: 'full', near: []}),
            getNearShare: () => 0,
            gl          : mockGl,
            isDestroyed : false,
            labelStyle  : {family: 'sans-serif', gap: 4, lift: 4, max: 32, outline: 2, size: 12, weight: 600},
            nearFloor   : () => 0,
            nearStyle   : {candidates: 8, width: 120},
            picture     : {height: 600, width: 800, x: 0, y: 0},
            program     : {id: 'prog'},
            scene       : {
                colors   : new Float32Array([1, 1, 1]),
                edges    : new Uint32Array(0),
                paths    : [],
                positions: new Float32Array([0, 0, 0]),
                sizes    : new Float32Array([10])
            },
            sceneGeneration: 1,
            sceneStyle     : {beadAlpha: 1, beadSize: 4, beadsPerLeg: 1, edgeAlpha: 1, nodeAlpha: 1, pathAlpha: 1},
            surfaces       : {beads: {count: 0}, clusters: {count: 0}, edges: {count: 0}, nodes: {count: 1}, paths: []},
            view           : null
        };

        let fboErr, allocErr;
        const origOffscreenCanvas = globalThis.OffscreenCanvas;

        // First verify allocation failure probes working device size cleanly when OffscreenCanvas refuses > 400x400.
        globalThis.OffscreenCanvas = class {
            constructor(w, h) {
                if (w > 400 || h > 400) throw new RangeError('canvas backing store too large');
                this.width  = w;
                this.height = h
            }

            getContext() {
                return {}
            }
        };

        try {
            await exportPosterBlob(fakeRenderer, {height: 800, width: 800})
        } catch (error) {
            allocErr = error
        }

        // Next verify incomplete framebuffer probes largest working WebGL2 tile size (512x512) and poster ceiling.
        globalThis.OffscreenCanvas = class {
            constructor(w, h) {
                this.width  = w;
                this.height = h
            }

            getContext() {
                return {}
            }
        };

        try {
            await exportPosterBlob(fakeRenderer, {height: 800, width: 800})
        } catch (error) {
            fboErr = error
        } finally {
            globalThis.OffscreenCanvas = origOffscreenCanvas
        }

        expect(allocErr?.code).toBe('POSTER_ALLOCATION_FAILED');
        expect(allocErr?.maxWorkingSize).toEqual({height: 400, width: 400});
        expect(allocErr?.message).toMatch(/largest working size on this device is 400x400/);

        expect(fboErr?.code).toBe('POSTER_FRAMEBUFFER_INCOMPLETE');
        expect(fboErr?.maxWorkingSize).toEqual({height: 512, width: 512});
        expect(fboErr?.maxWorkingTileSize).toBeGreaterThanOrEqual(MIN_TILE_SIZE);
        expect(fboErr?.maxWorkingTileSize).toBeLessThan(512);
        expect(fboErr?.message).toMatch(/largest working size is 512x512, largest working tile size is \d+x\d+/);

        // At 512x512 (posterScale = 512/600 <= 1.25, non-billboard), largestPoint = 10 * (512/400) = 12.8;
        // verify the reported inner tileSize plus tiled padding stays within the 512px framebuffer ceiling.
        const reducedPad = resolveTilePadding({largestPoint: 10 * (512 / 400), maxFboDim: 4096, singleTile: false, useBillboards: false}).pad;

        expect(fboErr.maxWorkingTileSize + 2 * reducedPad).toBeLessThanOrEqual(512)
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
