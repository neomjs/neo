import fs                     from 'node:fs';
import path                   from 'node:path';
import {declaredPackageRoots} from './declaredPackageRoots.mjs';

/**
 * @summary Selects installed Engine demos for a normal consumer theme build and its watcher.
 * A docs config means docs, whether the workspace opens the Engine's app or holds a copy of it.
 * Only a copied docs app also loads Engine examples. Workspace and declared-package roots do
 * not use this filter.
 * @param {String} repoRoot Consumer workspace root.
 * @returns {{docs: Boolean, examples: Boolean, shouldSkipDir: Function}}
 */
export function consumerDemoCssPolicy(repoRoot) {
    const docs     = fs.existsSync(path.join(repoRoot, 'docs/neo-config.json'));
    let   examples = fs.existsSync(path.join(repoRoot, 'docs/app'));

    if (!examples) {
        try {
            examples = fs.readdirSync(path.join(repoRoot, 'examples')).length > 0
        } catch {}
    }

    return {
        docs,
        examples,

        shouldSkipDir(relativePath, dirName) {
            if (relativePath === '') {
                return (dirName === 'examples' && !examples) || (dirName === 'apps' && !docs)
            }

            return relativePath === 'apps' && dirName !== 'docs'
        }
    }
}

/**
 * @summary The theme source roots of a repository, in override order: the Engine's, then the root each
 * installed package declares as `neo.css`, then the workspace's own. Inside the Engine there is one.
 * @description The one list that `build-themes`, `create-theme` and `watch-themes` read, so a sheet each
 * of them sees is the sheet the others see. A later root replaces an earlier root's sheet at the same
 * path. Packages come in name order, and a declared root that is missing or leaves its package throws
 * (see {@link declaredPackageRoots}). The Engine and workspace roots need not exist yet.
 *
 * Whether `repoRoot` is the Engine checkout is the caller's call, because the build scripts recognise it
 * differently: `create-theme` by the exact package name `neo.mjs`, the theme builder and watcher by a
 * package name that contains it.
 * @param {String} repoRoot Workspace or Engine repository root.
 * @param {Object} options
 * @param {Boolean} options.insideNeo `repoRoot` is the Engine checkout.
 * @returns {String[]} Absolute directories.
 */
export function themeCssRoots(repoRoot, {insideNeo}) {
    const framework = path.join(repoRoot, insideNeo ? '' : 'node_modules/neo.mjs', 'resources/css');

    if (insideNeo) {
        return [framework]
    }

    return [...new Set([
        framework,
        ...declaredPackageRoots(repoRoot, 'css', {single: true}).map(entry => entry.sourceRoot),
        path.join(repoRoot, 'resources/css')
    ])]
}
