import Base from '../../../src/data/normalizer/Base.mjs';

/**
 * @summary Converts npm lockfiles into installed package records.
 * @class Neo.examples.worker.dependencyGalaxy.LockfileNormalizer
 * @extends Neo.data.normalizer.Base
 */
class LockfileNormalizer extends Base {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.examples.worker.dependencyGalaxy.LockfileNormalizer'
    }

    /**
     * @summary Matches a link target against workspace path patterns.
     * @param {String} location
     * @param {Array|Object} workspaces
     * @returns {Boolean}
     */
    isWorkspace(location, workspaces) {
        let patterns = Array.isArray(workspaces)
            ? workspaces
            : workspaces?.packages || [];

        return patterns.some(pattern => {
            let expression = pattern
                .replace(/^\.\//, '')
                .replace(/\/$/, '')
                .split(/(\*\*\/|\*\*|\*|\?)/)
                .map(part => {
                    switch (part) {
                        case '**/': return '(?:.*/)?';
                        case '**': return '.*';
                        case '*': return '[^/]*';
                        case '?': return '[^/]';
                        default: return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                    }
                }).join('');

            return new RegExp(`^${expression}$`).test(location)
        })
    }

    /**
     * @summary Normalizes installed packages and their dependency edges.
     * @param {Object} lock
     * @returns {Object}
     */
    normalize(lock) {
        let me = this;

        if (![2, 3].includes(lock?.lockfileVersion) ||
            !lock.packages ||
            typeof lock.packages !== 'object' ||
            Array.isArray(lock.packages) ||
            !Object.hasOwn(lock.packages, '') ||
            Object.values(lock.packages).some(entry =>
                !entry || typeof entry !== 'object' || Array.isArray(entry))) {
            throw new Error('Expected an npm version 2 or 3 package-lock.json file.')
        }

        let packages  = lock.packages,
              records = [],
              edges   = [];

        for (let location of Object.keys(packages).sort()) {
            if (location && !location.split('/').includes('node_modules')) {
                continue
            }

            let entry      = packages[location],
                  physical = entry.link ? entry.resolved : location,
                  source   = packages[physical];

            if (!source) {
                throw new Error(`Missing package target: ${physical}`)
            }

            let name = source.name ||
                location.split('node_modules/').at(-1) ||
                lock.name;

            records.push({
                id        : location,
                name,
                version   : source.version,
                location,
                linkTarget: entry.link ? physical : null,
                dev       : Boolean(entry.dev || source.dev),
                dependents: 0
            });

            let dependencies = {
                ...source.dependencies,
                ...source.optionalDependencies,
                ...source.peerDependencies,
                ...(!location ? source.devDependencies : {})
            };

            for (let dependency of Object.keys(dependencies).sort()) {
                let target = me.resolveDependency({packages, location: physical, name: dependency});

                if (target !== null) {
                    edges.push({
                        source: location,
                        name  : dependency,
                        target
                    })
                }
            }
        }

        for (let record of records) {
            if (record.linkTarget &&
                record.location === `node_modules/${record.name}` &&
                me.isWorkspace(record.linkTarget, packages[''].workspaces) &&
                !edges.some(edge => edge.source === '' && edge.target === record.location)) {
                edges.push({
                    source: '',
                    name  : record.name,
                    target: record.location
                })
            }
        }

        let byLocation = new Map(records.map(record => [record.location, record])),
              incoming = new Map(),
              outgoing = new Map(),
              versions = new Map();

        for (let record of records) {
            record.depth = null;

            if (record.location) {
                if (!versions.has(record.name)) {
                    versions.set(record.name, new Set())
                }

                versions.get(record.name).add(record.version)
            }
        }

        for (let {source, target} of edges) {
            if (!incoming.has(target)) {
                incoming.set(target, new Set())
            }

            if (!outgoing.has(source)) {
                outgoing.set(source, new Set())
            }

            incoming.get(target).add(source);
            outgoing.get(source).add(target)
        }

        let queue = [''];

        byLocation.get('').depth = 0;

        for (let index = 0; index < queue.length; index++) {
            let location = queue[index];

            for (let target of outgoing.get(location) || []) {
                let record = byLocation.get(target);

                if (record && record.depth === null) {
                    record.depth = byLocation.get(location).depth + 1;
                    queue.push(target)
                }
            }
        }

        for (let record of records) {
            record.dependents = incoming.get(record.location)?.size || 0;
            record.duplicateCount = record.location
                ? versions.get(record.name)?.size || 0
                : 0;
            record.duplicate  = record.location !== '' &&
                (versions.get(record.name)?.size || 0) > 1
        }

        return {
            data      : records,
            edges,
            totalCount: records.length
        }
    }

    /**
     * @summary Resolves a dependency from its physical package location.
     * @param {Object} packages
     * @param {String} location
     * @param {String} name
     * @returns {String|null}
     */
    resolveDependency({packages, location, name}) {
        let parts = location ? location.split('/') : [];

        while (true) {
            if (parts.at(-1) !== 'node_modules') {
                let candidate = [...parts, 'node_modules', name].join('/');

                if (Object.hasOwn(packages, candidate)) {
                    return candidate
                }
            }

            if (!parts.length) {
                return null
            }

            parts.pop()
        }
    }
}

export default Neo.setupClass(LockfileNormalizer);
