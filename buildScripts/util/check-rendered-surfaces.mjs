#!/usr/bin/env node
import {execFileSync}                           from 'node:child_process';
import fs                                       from 'node:fs';
import path                                     from 'node:path';
import {parseArgs}                              from 'node:util';
import {findRenderedSurfaceViolations}          from 'neo-agent-skills/pr-body';
import {getThemeNamespace}                      from '../../src/util/Theme.mjs';
import isEntryModule                            from './isEntryModule.mjs';
import {extractThemeClasses, isCssTargetFolder} from './themeCss.mjs';
import {themeCssRoots}                          from './themeCssRoots.mjs';

/**
 * @module buildScripts/util/check-rendered-surfaces
 * @summary Requires the shared rendered-surface PR evidence for changes to built CSS, app trees or themed classes.
 * @description Run from the checkout being reviewed after building its development theme map. Files removed or
 * renamed out of a surface retain their base identity. Workspaces without a generated hierarchy still check
 * their app trees and built CSS folders. The workspace agent layer supplies the PR body validator; when
 * `PR_IS_AGENT === 'false'` (outside contributor PRs from `reusable-pr-baseline.yml`), surface discovery and
 * class-hierarchy validation still run while agent-only PR-body anchors are skipped so reviewers capture frames.
 * @example node buildScripts/util/check-rendered-surfaces.mjs --base origin/dev --pr-body-file /tmp/pr-body.md
 */
const hierarchyPath = 'docs/output/class-hierarchy.json',
      themeMapPath  = 'resources/theme-map.json',
      appTree       = /^(?:apps|examples|docs\/app)\//;

/**
 * @summary Reads Git data from the target checkout.
 * @param {String} root Repository root.
 * @param {String[]} args Git argument vector.
 * @returns {String}
 */
function git(root, ...args) {
    return execFileSync('git', args, {cwd: root, encoding: 'utf8'})
}

/**
 * @summary Reads the prior tracked file, distinguishing absent paths from a failed Git read.
 * @param {String} root Repository root.
 * @param {String} revision Revision hash.
 * @param {String} file Git-relative path.
 * @returns {String|undefined}
 */
function readTracked(root, revision, file) {
    if (git(root, '--literal-pathspecs', 'ls-tree', '--name-only', revision, '--', file)) {
        return git(root, 'show', `${revision}:${file}`)
    }
}

/**
 * @summary Checks the same namespace and prototype-chain stylesheet references as the App worker.
 * @param {String} name Class declared by the changed module.
 * @param {Object} hierarchy Class name to parent name.
 * @param {Object} themeMap Generated runtime stylesheet map.
 * @param {String} file Changed module, for diagnostics.
 * @returns {Boolean}
 */
function hasThemeLineage(name, hierarchy, themeMap, file) {
    const seen = new Set();

    while (name) {
        if (seen.has(name)) throw new Error(`${file}: cycle in ${hierarchyPath} at ${name}`);
        if (!Object.hasOwn(hierarchy, name)) throw new Error(`${file}: ${name} is missing from ${hierarchyPath}`);

        const folders = getThemeNamespace(name).split('.').reduce((entry, part) =>
            entry && Object.hasOwn(entry, part) ? entry[part] : undefined, themeMap);

        if (Array.isArray(folders) && folders.length) return true;

        seen.add(name);
        name = hierarchy[name];

        if (name === 'Neo.core.Base' || name && !name.startsWith('Neo.') && !Object.hasOwn(hierarchy, name)) break
    }

    return false
}

/**
 * @summary Returns the paths that require rendered-surface evidence in a committed diff.
 * @param {Object} options Invocation coordinates.
 * @param {String} options.base Base revision or ref.
 * @param {String} [options.head='HEAD'] Commit represented by the generated metadata in the checkout.
 * @param {String} [options.root=process.cwd()] Checkout to check.
 * @returns {Promise<String[]>}
 */
export async function renderedSurfacePaths({base, head='HEAD', root=process.cwd()}) {
    const baseRevision  = git(root, 'rev-parse', '--verify', '--end-of-options', `${base}^{commit}`).trim(),
          headRevision  = git(root, 'rev-parse', '--verify', '--end-of-options', `${head}^{commit}`).trim(),
          mergeBase     = git(root, 'merge-base', baseRevision, headRevision).trim(),
          changed       = git(root, 'diff', '--name-status', '--no-renames', '-z', mergeBase, headRevision).split('\0'),
          insideNeo     = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).name.includes('neo.mjs'),
          cssRoots      = themeCssRoots(root, {insideNeo}),
          hierarchyFile = path.join(root, hierarchyPath),
          hierarchy     = insideNeo || fs.existsSync(hierarchyFile) ? JSON.parse(fs.readFileSync(hierarchyFile, 'utf8')) : null,
          paths         = [];

    let themeMap, previousHierarchy, parseModule;
    const targetFolders = new Map();

    for (let index = 0; index + 1 < changed.length; index += 2) {
        const status = changed[index], file = changed[index + 1];

        if (appTree.test(file)) {
            paths.push(file);
            continue
        }

        if (file.endsWith('.css')) {
            const cssPath = cssRoots.map(cssRoot => path.relative(cssRoot, path.resolve(root, file)))
                .find(relative => relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));

            if (!cssPath?.includes(path.sep)) continue;

            const folder = cssPath.split(path.sep)[0];

            if (!targetFolders.has(folder)) {
                const current = isCssTargetFolder(cssRoots, folder),
                      before  = current ? undefined : cssRoots.toReversed()
                          .map(cssRoot => path.relative(root, path.join(cssRoot, folder, 'Global.css')).split(path.sep).join('/'))
                          .filter(relative => !relative.startsWith('../') && !path.isAbsolute(relative))
                          .map(global => readTracked(root, mergeBase, global)).find(css => css !== undefined);

                targetFolders.set(folder, current || before !== undefined && extractThemeClasses(before).length > 0)
            }

            if (targetFolders.get(folder)) paths.push(file);
            continue
        }

        if (!hierarchy || !file.startsWith('src/') || !file.endsWith('.mjs')) continue;

        parseModule ??= (await import('./moveSourceTransforms.mjs')).moduleInfo;

        const options = {file: path.join(root, file), engineRoot: insideNeo ? root : path.join(root, 'node_modules/neo.mjs')},
              after   = status === 'D' ? [] : parseModule(git(root, 'show', `${headRevision}:${file}`), options).classNames,
              before  = status === 'A' ? [] : parseModule(git(root, 'show', `${mergeBase}:${file}`), options).classNames;

        if (!after.length && !before.length) continue;

        themeMap ??= JSON.parse(fs.readFileSync(path.join(root, themeMapPath), 'utf8'));

        const matchesHead = after.map(name => hasThemeLineage(name, hierarchy, themeMap, file)).includes(true);

        if (before.length && !previousHierarchy) {
            const previous = readTracked(root, mergeBase, hierarchyPath);
            previousHierarchy = previous === undefined ? hierarchy : JSON.parse(previous)
        }

        // A newly documented class already checked at the head may lack a historical metadata row.
        const matchesBase = before.filter(name => Object.hasOwn(previousHierarchy, name) || !after.includes(name))
            .map(name => hasThemeLineage(name, previousHierarchy, themeMap, file)).includes(true);

        if (matchesHead || matchesBase) paths.push(file)
    }

    return paths
}

if (isEntryModule(import.meta.url)) {
    try {
        const {values} = parseArgs({options: {base: {type: 'string'}, 'pr-body-file': {type: 'string'}, help: {type: 'boolean'}}});

        if (values.help) {
            console.log('Usage: node check-rendered-surfaces.mjs --base <revision> --pr-body-file <markdown>')
        } else {
            if (!values.base || !values['pr-body-file']) throw new Error('Both --base and --pr-body-file are required');

            const paths = await renderedSurfacePaths({base: values.base});

            console.log(paths.length ? `Rendered surfaces:\n${paths.map(file => `  ${file}`).join('\n')}` : 'No rendered surfaces in this diff.');

            if (process.env.PR_IS_AGENT === 'false') {
                console.log('Outside contributor PR (PR_IS_AGENT=false): skipping agent-only rendered-surface PR-body anchors; reviewers capture visual evidence.')
            } else {
                const violations = findRenderedSurfaceViolations(fs.readFileSync(values['pr-body-file'], 'utf8'), {renderedSurface: paths.length > 0});

                if (violations.length) {
                    violations.forEach(violation => console.error(violation));
                    process.exitCode = 1
                }
            }
        }
    } catch (error) {
        console.error(`Rendered surface guard: ${error.message}`);
        process.exitCode = 1
    }
}
