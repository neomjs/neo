import Base from '../../../src/core/Base.mjs';

/**
 * @summary Creates a deterministic radial dependency graph.
 * @class Neo.examples.worker.dependencyGalaxy.GalaxyLayout
 */
class GalaxyLayout extends Base {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.examples.worker.dependencyGalaxy.GalaxyLayout'
    }

    /**
     * @summary Positions packages on spherical shells by dependency depth.
     * @param {Array} records
     * @param {Array} edges
     * @returns {Object}
     */
    static createScene(records, edges) {
        let count       = records.length,
              positions = new Float32Array(count * 3),
              colors    = new Float32Array(count * 3),
              sizes     = new Float32Array(count),
              indices   = new Map(),
              shells    = new Map(),
              angle     = Math.PI * (3 - Math.sqrt(5)),
              maxDepth  = records.reduce((max, record) =>
                  Math.max(max, record.depth ?? 0), 0);

        records.forEach((record, index) => {
            indices.set(record.location, index);

            let depth = record.depth ?? maxDepth + 1;

            if (!shells.has(depth)) {
                shells.set(depth, [])
            }

            shells.get(depth).push(index);

            let color = !record.location ? [1, 1, 1]
                : record.duplicate ? [1, 0.55, 0.15]
                : record.dev ? [0.55, 0.4, 1]
                : [0.2, 0.8, 0.9];

            colors.set(color, index * 3);
            sizes[index] = !record.location
                ? 8
                : 2 + Math.log2(record.dependents + 1)
        });

        for (let [depth, members] of shells) {
            if (depth === 0) {
                continue
            }

            let radius = depth * 30;

            members.forEach((index, offset) => {
                let y       = 1 - 2 * (offset + 0.5) / members.length,
                      r     = Math.sqrt(1 - y * y),
                      theta = angle * offset;

                positions.set([
                    radius * r * Math.cos(theta),
                    radius * y,
                    radius * r * Math.sin(theta)
                ], index * 3)
            })
        }

        let links = [];

        for (let edge of edges) {
            if (indices.has(edge.source) && indices.has(edge.target)) {
                links.push(indices.get(edge.source), indices.get(edge.target))
            }
        }

        return {
            positions,
            colors,
            sizes,
            edges: new Uint32Array(links),
            names: {
                color: '#ffffff',
                texts: records.map(record => `${record.name} ${record.version || ''}`.trim())
            }
        }
    }
}

export default Neo.setupClass(GalaxyLayout);
