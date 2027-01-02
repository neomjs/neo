import Base from '../../../src/core/Base.mjs';

/**
 * @summary Finds directed dependency paths from the root project.
 * @class Neo.examples.worker.dependencyGalaxy.DependencyPaths
 */
class DependencyPaths extends Base {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.examples.worker.dependencyGalaxy.DependencyPaths'
    }

    /**
     * @summary Finds up to limit directed, cycle-free dependency paths.
     * @param {Object[]} edges
     * @param {String} target
     * @param {Number} limit
     * @returns {Array[]}
     */
    static findPaths({edges, target, limit=10}) {
        let incoming = new Map(),
              paths  = [],
              queue  = [[target]];

        for (let {source, target} of edges) {
            if (!incoming.has(target)) {
                incoming.set(target, new Set())
            }

            incoming.get(target).add(source)
        }

        let visited = 0;

        while (visited < queue.length && paths.length < limit && visited < 20000) {
            let path   = queue[visited++],
                  node = path[path.length - 1];

            if (node === '') {
                paths.push([...path].reverse());
                continue
            }

            for (let parent of incoming.get(node) || []) {
                if (!path.includes(parent)) {
                    queue.push([...path, parent])
                }
            }
        }

        return paths
    }

}

export default Neo.setupClass(DependencyPaths);
