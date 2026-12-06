/**
 * @module Neo.examples.worker.threeShadows.sculpture
 * @summary Carves the maximal voxel solid consistent with three orthographic silhouettes. The editable masks are
 * requests; the projected masks are observations of the resulting solid. Their difference is the missing shadow.
 */
export const size = 7

const opening = [
    ['1100001', '1110001', '1111001', '1011101', '1001111', '1000111', '1000011'],
    ['1111111', '1100000', '1100000', '1111111', '1111111', '1100000', '1111111'],
    ['0111110', '1111111', '1000001', '1000001', '1000001', '1111111', '0111110']
]

/** @summary Returns independent row bitmasks, leftmost pixel in the low bit, for the opening N/E/O sculpture. */
export function openingMasks() {
    return opening.map((rows) => rows.map((row) => parseInt([...row].reverse().join(''), 2)))
}

/** @summary Packs three seven-row masks into a fixed-length, URL-safe edition code. */
export function encodeMasks(masks) {
    return btoa(String.fromCharCode(...masks.flat()))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
}

/** @summary Accepts only canonical 21-byte, seven-bit editions. Invalid or missing codes open the original work. */
export function decodeMasks(code) {
    if (typeof code !== 'string' || !/^[\w-]{28}$/.test(code)) return openingMasks()
    const bytes = Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0))
    if (bytes.some((value) => value >= 1 << size)) return openingMasks()
    return [bytes.slice(0, size), bytes.slice(size, 2 * size), bytes.slice(2 * size)]
}

/** @summary Intersects three extruded masks, then projects only the surviving cells back onto all three screens. */
export function carve(masks) {
    const cells     = [],
        projections = masks.map(() => Array(size).fill(0))
    for (let row = 0; row < size; row++) {
        for (let z = 0; z < size; z++) {
            const sideBit = 1 << (size - 1 - z)
            if (!(masks[1][row] & sideBit)) continue
            const stripe = masks[0][row] & masks[2][z]
            for (let x = 0; x < size; x++) {
                if (!(stripe & (1 << x))) continue
                cells.push([x, size - 1 - row, z])
                projections[0][row] |= 1 << x
                projections[1][row] |= sideBit
                projections[2][z] |= 1 << x
            }
        }
    }

    let missing = 0
    masks.forEach((plane, index) =>
        plane.forEach((row, y) => {
            let absent = row & ~projections[index][y]
            while (absent) {
                missing++
                absent &= absent - 1
            }
        })
    )
    return {cells, missing, pieces: countPieces(cells), projections}
}

/** @summary Counts physically distinct parts. A shared edge or corner does not weld two blocks together. */
export function countPieces(cells) {
    const remaining = new Map(cells.map((cell) => [cell.join(','), cell]))
    let   pieces    = 0
    while (remaining.size) {
        const queue = [remaining.values().next().value]
        remaining.delete(queue[0].join(','))
        pieces++
        while (queue.length) {
            const cell = queue.pop()
            for (const [step] of sides) {
                const key    = cell.map((value, i) => value + step[i]).join(','),
                    neighbor = remaining.get(key)
                if (neighbor) {
                    remaining.delete(key)
                    queue.push(neighbor)
                }
            }
        }
    }
    return pieces
}

// Each outer quad winds counterclockwise when seen from outside its voxel.
const sides = [
    [
        [1, 0, 0],
        [
            [1, 0, 0],
            [1, 1, 0],
            [1, 1, 1],
            [1, 0, 1]
        ]
    ],
    [
        [-1, 0, 0],
        [
            [0, 0, 1],
            [0, 1, 1],
            [0, 1, 0],
            [0, 0, 0]
        ]
    ],
    [
        [0, 1, 0],
        [
            [0, 1, 1],
            [1, 1, 1],
            [1, 1, 0],
            [0, 1, 0]
        ]
    ],
    [
        [0, -1, 0],
        [
            [0, 0, 0],
            [1, 0, 0],
            [1, 0, 1],
            [0, 0, 1]
        ]
    ],
    [
        [0, 0, 1],
        [
            [0, 0, 1],
            [1, 0, 1],
            [1, 1, 1],
            [0, 1, 1]
        ]
    ],
    [
        [0, 0, -1],
        [
            [0, 1, 0],
            [1, 1, 0],
            [1, 0, 0],
            [0, 0, 0]
        ]
    ]
]

/** @summary Builds the exposed skin shared by the artist’s view and OBJ export. Internal voxel faces are omitted. */
export function surface(cells) {
    const occupied = new Set(cells.map((cell) => cell.join(','))),
        faces      = []
    for (const [x, y, z] of cells) {
        for (const [normal, offsets] of sides) {
            if (occupied.has([x + normal[0], y + normal[1], z + normal[2]].join(','))) continue
            const edges = offsets.map((start, i) => {
                const end  = offsets[(i + 1) % offsets.length],
                    step   = start.map((value, j) => (normal[j] ? 0 : value + end[j] - 1)),
                    next   = [x + step[0], y + step[1], z + step[2]],
                    raised = next.map((value, j) => value + normal[j])
                return occupied.has(raised.join(',')) ? 'crease' : occupied.has(next.join(',')) ? 'flat' : 'rim'
            })
            faces.push({normal, edges, corners: offsets.map(([a, b, c]) => [x + a, y + b, z + c]), cell: [x, y, z]})
        }
    }
    return faces
}

/** @summary Writes an OBJ in unit cubes with shared vertices and outward-facing exposed quads. */
export function toObj(faces) {
    const vertices = new Map(),
        polygons   = []
    for (const {corners} of faces) {
        const polygon = corners.map((point) => {
            const key = point.join(' ')
            if (!vertices.has(key)) vertices.set(key, vertices.size + 1)
            return vertices.get(key)
        })
        polygons.push('f ' + polygon.join(' '))
    }
    return [
        '# Three Shadows | Neo.mjs',
        'o Three_Shadows',
        ...Array.from(vertices.keys(), (key) => 'v ' + key),
        ...polygons,
        ''
    ].join('\n')
}
