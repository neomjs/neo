import {expect, test} from '@playwright/test'
import {
    carve,
    decodeMasks,
    encodeMasks,
    openingMasks,
    size,
    surface,
    toObj
} from '../../../../../examples/worker/threeShadows/sculpture.mjs'

test('one 64-cell volume casts N, E and O, even when its projections are read from the exported mesh', () => {
    const masks  = openingMasks(),
        model    = carve(masks),
        mesh     = toObj(surface(model.cells)),
        vertices = [],
        cast     = masks.map(() => Array(size).fill(0))
    let quads = 0
    for (const line of mesh.split('\n')) {
        const [type, ...values] = line.split(' ')
        if (type === 'v') vertices.push(values.map(Number))
        if (type !== 'f') continue
        const face = values.map((id) => vertices[Number(id) - 1])
        expect(face).toHaveLength(4)
        const [x, y, z] = [0, 1, 2].map((axis) => Math.min(...face.map((point) => point[axis])))
        // An axis-aligned quad covers a cell in just one projection. Both windings cast onto it.
        if (face.every((v) => v[2] === z)) cast[0][size - 1 - y] |= 1 << x
        if (face.every((v) => v[0] === x)) cast[1][size - 1 - y] |= 1 << (size - 1 - z)
        if (face.every((v) => v[1] === y)) cast[2][z] |= 1 << x
        quads++
    }
    expect(model.cells).toHaveLength(64)
    expect(model.missing).toBe(0)
    expect(model.projections).toEqual(masks)
    expect(cast).toEqual(masks)
    expect(quads).toBe(264)
    expect(new Set(vertices.map((v) => v.join(','))).size).toBe(vertices.length)
})

test('a change to the front stencil can remove a square requested by a different light', () => {
    const masks = openingMasks()
    masks[0][0] ^= 2
    const result = carve(masks)
    expect(result.cells).toHaveLength(62)
    expect(result.missing).toBe(1)
    expect(result.projections[0]).toEqual(masks[0])
    expect(result.projections[2]).not.toEqual(masks[2])
    expect(decodeMasks(encodeMasks(masks))).toEqual(masks)
    expect(openingMasks()[0][0]).not.toBe(masks[0][0])
})

test('only exterior faces survive, and empty or malformed editions are well defined', () => {
    const full = Array.from({length: 3}, () => Array(size).fill(127)),
        empty  = Array.from({length: 3}, () => Array(size).fill(0))
    expect(carve(full).cells).toHaveLength(size ** 3)
    expect(surface(carve(full).cells)).toHaveLength(6 * size ** 2)
    expect(carve(empty)).toEqual({cells: [], missing: 0, projections: empty})
    expect(decodeMasks(encodeMasks(empty))).toEqual(empty)
    for (const invalid of [null, '', 'not-a-shape', '/'.repeat(28), '_'.repeat(28)]) {
        expect(decodeMasks(invalid)).toEqual(openingMasks())
    }
})
