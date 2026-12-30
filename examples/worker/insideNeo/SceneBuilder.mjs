/**
 * @module examples/worker/insideNeo/SceneBuilder
 * @summary The deterministic graph the watcher draws: one light per watched component, one bough per window,
 * links between parents and children, and changed lights in gold.
 */

/**
 * @summary FNV-1a 32-bit hash of a string, stable across calls and platforms.
 * @param {String} text
 * @returns {Number}
 */
export function hash(text) {
    let hash = 2166136261;

    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash  = Math.imul(hash, 16777619)
    }

    return hash >>> 0
}

/**
 * @summary The centre of a window's bough. A slot's place never depends on how many windows exist.
 * @param {Number} slot
 * @returns {Number[]} `[x, y, z]`
 */
export function windowCenter(slot) {
    let angle = slot * 2.399963229728653;

    return [Math.cos(angle) * 3.6, 0, Math.sin(angle) * 3.6]
}

/**
 * @summary The colour of a window's bough and its lights.
 * @param {Number} slot
 * @returns {Number[]} `[r, g, b]`
 */
export function windowColor(slot) {
    let colors = [
        [0.24, 0.78, 0.94],
        [0.98, 0.56, 0.36],
        [0.66, 0.46, 0.96],
        [0.36, 0.84, 0.52],
        [0.94, 0.44, 0.66]
    ];

    return colors[slot % colors.length]
}

/**
 * @summary A unit direction inside a bough derived from the component's id, so adding or removing any
 * component never moves the rest.
 * @param {String} id
 * @returns {Number[]}
 */
export function localDirection(id) {
    let value = hash(id),
        z     = 1 - 2 * ((value & 0xffff) / 0xffff),
        theta = (((value >>> 16) & 0xffff) / 0xffff) * Math.PI * 2,
        r     = Math.sqrt(Math.max(0, 1 - z * z)) * 0.9;

    return [Math.cos(theta) * r, z * 0.65, Math.sin(theta) * r]
}

/**
 * @summary A window's bough label from its stable slot.
 * @param {Number} slot
 * @returns {String}
 */
export function windowLabel(slot) {
    return `Window ${slot + 1}`
}

/**
 * @summary Builds the typed graph arrays for `Neo.examples.worker.insideNeo.canvas.Renderer`.
 * @param {Object}   options
 * @param {Object[]} options.components Watched component rows, each `{id, className, name, parentId, windowId, windowSlot}`
 * @param {Object[]} options.links      Parent-to-child rows, each `{source, target}`
 * @param {Set<String>} [options.glowing] Component ids whose lights glow
 * @returns {{colors: Float32Array, edges: Uint32Array, labels: Object|undefined, names: Object, nodeIds: String[], positions: Float32Array, sizes: Float32Array}}
 */
export function buildScene({components=[], links=[], glowing=new Set()}) {
    let
        count      = components.length,
        positions  = new Float32Array(count * 3),
        colors     = new Float32Array(count * 3),
        sizes      = new Float32Array(count),
        names      = [],
        labelNodes = [],
        labelTexts = [],
        indexById  = new Map(),
        centres    = new Map(),
        edges      = [];

    components.forEach((component, index) => {
        let slot   = component.windowSlot ?? 0,
            [cx, cy, cz] = windowCenter(slot),
            [dx, dy, dz] = localDirection(component.id),
            isGlow = glowing.has(component.id),
            color  = isGlow ? [1, 0.78, 0.24] : windowColor(slot),
            label  = component.name || component.className || component.id;

        indexById.set(component.id, index);

        positions.set([cx + dx, cy + dy, cz + dz], index * 3);
        colors.set(color, index * 3);
        sizes[index] = isGlow ? 48 : (component.parentWatched ? 26 : 36);
        names.push(label);

        if (!centres.has(slot)) {
            centres.set(slot, index);
            labelNodes.push(index);
            labelTexts.push(windowLabel(slot))
        }
    });

    links.forEach(({source, target}) => {
        let from = indexById.get(source),
            to   = indexById.get(target);

        if (from !== undefined && to !== undefined) {
            edges.push(from, to)
        }
    });

    // Components without a watched parent hang from the first light of their bough, keeping each bough connected
    components.forEach((component, index) => {
        if (!component.parentWatched) {
            let centre = centres.get(component.windowSlot ?? 0);

            if (centre !== undefined && centre !== index) {
                edges.push(centre, index)
            }
        }
    });

    return {
        colors,
        edges      : Uint32Array.from(edges),
        labels     : labelNodes.length ? {color: '#ffffff', nodes: labelNodes, outline: '#111827', texts: labelTexts} : undefined,
        names      : {color: '#ffffff', outline: '#111827', texts: names},
        nodeIds    : components.map(component => component.id),
        positions,
        sizes
    }
}
