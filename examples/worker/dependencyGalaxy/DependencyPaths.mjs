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
              stack  = [[target]];

        for (let {source, target} of edges) {
            if (!incoming.has(target)) {
                incoming.set(target, new Set())
            }

            incoming.get(target).add(source)
        }

        let visited = 0;

        while (stack.length && paths.length < limit && visited++ < 20000) {
            let path   = stack.pop(),
                  node = path[path.length - 1];

            if (node === '') {
                paths.push([...path].reverse());
                continue
            }

            for (let parent of incoming.get(node) || []) {
                if (!path.includes(parent)) {
                    stack.push([...path, parent])
                }
            }
        }

        return paths.sort((a, b) => a.length - b.length)
    }

    /**
     * @summary Finds a shortest dependency path to an installed package.
     * @param {Array} edges
     * @param {String} target
     * @returns {Array|null}
     */
    static findPath(edges, target) {
        let outgoing   = new Map(),
              previous = new Map([['', null]]),
              queue    = [''];

        for (let edge of edges) {
            if (!outgoing.has(edge.source)) {
                outgoing.set(edge.source, [])
            }

            outgoing.get(edge.source).push(edge.target)
        }

        for (let index = 0; index < queue.length; index++) {
            let source = queue[index];

            if (source === target) {
                let path = [];

                for (let node = target; node !== null; node = previous.get(node)) {
                    path.push(node)
                }

                return path.reverse()
            }

            for (let next of outgoing.get(source) || []) {
                if (!previous.has(next)) {
                    previous.set(next, source);
                    queue.push(next)
                }
            }
        }

        return null
    }
}

export default Neo.setupClass(DependencyPaths);
