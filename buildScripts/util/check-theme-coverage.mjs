#!/usr/bin/env node
/**
 * @module buildScripts/util/check-theme-coverage
 * @summary Baselined guard for the two-layer theme split: every `resources/css/src/<pkg>/` package
 * that renders user-visible chrome needs values under BOTH Neo classes (`neo-theme-neo-dark` and
 * `neo-theme-neo-light`, which `theme-neo/<pkg>/` serves). A naive "every package has a theme layer" rule is unimplementable —
 * structure/behavior packages (`layout`, `plugin`, `filter`, …) are legitimately theme-free — so
 * the guard carries an explicit baseline of known zero-coverage packages and fails on any NEW one.
 *
 * Three failure directions, because a baseline that only fails one way drifts into a record of
 * things that used to be true:
 *
 *   1. NEW zero-coverage package — a `src/` package with no theme values in either neo theme and
 *      no baseline row. This is the class that left `dashboard` (29 components, 14k LOC of visible
 *      chrome) unthemed in every theme while two apps painted over the gap.
 *   2. HALF-COVERED package — values in exactly one neo theme. A dashboard-class defect reads as
 *      "themed" in one mode and falls back to engine literals in the other; today no package is
 *      one-sided, and the guard keeps it that way.
 *   3. STALE baseline — a baselined package that gained coverage (burn-down: the row must leave
 *      with the gap) or whose package no longer exists. A baseline that cannot shrink stops
 *      measuring anything.
 *
 * `collectThemeCoverageFailures` is pure over the filesystem (injectable paths, no exit/log) so
 * the CLI wrapper and the isolated spec both drive it. All mechanical, not discipline.
 */
import fs                     from 'fs';
import path                   from 'path';
import {fileURLToPath}        from 'url';
import isEntryModule          from './isEntryModule.mjs';
import {resolveThemeClassMap} from './themeCss.mjs';

const __dirname  = path.dirname(fileURLToPath(import.meta.url)),
      repoRoot   = path.resolve(__dirname, '../..'),
      cssRoot    = path.join(repoRoot, 'resources/css'),
      relCssRoot = path.relative(repoRoot, cssRoot).replaceAll('\\', '/'),

      /**
       * The known zero-coverage packages, each with its one-line disposition. Adding a row here is
       * a design decision (the package renders no user-visible chrome of its own), recorded in the
       * same commit that creates the gap — the guard fails the commit otherwise.
       * @type {Object<String,String>}
       */
      BASELINE_ZERO_COVERAGE = {
          filter : 'data-filtering behavior package — renders no user-visible chrome of its own',
          layout : 'flex/grid positioning only — structure, no paint',
          main   : 'an agent light brings its own color with each call — no theme value to set',
          sitemap: 'single-file utility — no chrome of its own'
      };

/**
 * @summary Resolves the `src/`, optional `theme-base/`, and mapped Neo dark/light theme directories
 * for a CSS root through `theme-map.json` and `Global.css` class declarations.
 * @param {String} root CSS root directory.
 * @param {String} [themeMapPath] Optional `theme-map.json` path override.
 * @returns {{baseDir: String, darkDirs: String[], lightDirs: String[], srcDir: String}}
 */
function resolveCoverageDirs(root, themeMapPath) {
    const classMap = resolveThemeClassMap({root, themeMapPath});

    return {
        baseDir  : path.join(root, 'theme-base'),
        darkDirs : (classMap['neo-theme-neo-dark']  || []).map(folder => path.join(root, folder)),
        lightDirs: (classMap['neo-theme-neo-light'] || []).map(folder => path.join(root, folder)),
        srcDir   : path.join(root, 'src')
    }
}

const DEFAULT_DIRS   = resolveCoverageDirs(cssRoot),
      trackedFolders = [...new Set([
          'src',
          ...(fs.existsSync(DEFAULT_DIRS.baseDir) ? ['theme-base'] : []),
          // A gitignored theme map built before a folder was deleted still names it; there is nothing in it to read
          ...[...DEFAULT_DIRS.darkDirs, ...DEFAULT_DIRS.lightDirs].filter(dir => fs.existsSync(dir)).map(dir => path.basename(dir))
      ])];

/**
 * The trees this guard reads, as globs relative to the repository root — the form a workflow
 * `paths:` filter takes, so the sibling alignment spec can hold this guard's mirror to what it
 * actually reads.
 * @type {String[]}
 */
export const SCAN_SURFACE = Object.freeze([
    ...trackedFolders.map(folder => `${relCssRoot}/${folder}/**/*.css`),
    `${relCssRoot}/*/Global.css`
]);

/**
 * @param {String} dir
 * @returns {Boolean} true when dir exists and holds at least one .css file, recursively.
 */
function hasCss(dir) {
    if (!fs.existsSync(dir)) return false;

    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);

        if (entry.isDirectory()) {
            if (hasCss(full)) return true;
        } else if (entry.name.endsWith('.css')) {
            return true;
        }
    }

    return false;
}

/**
 * @summary Collect every theme-coverage violation for the given tree. Pure over the filesystem —
 * no process.exit, no logging.
 * @param {Object} [options]
 * @param {String} [options.baseDir]      optional shared `theme-base` root
 * @param {Object<String,String>} [options.baseline] known zero-coverage packages → justification
 * @param {String} [options.darkDir]      single dark theme root shorthand
 * @param {String[]} [options.darkDirs]   folders mapped to `neo-theme-neo-dark`
 * @param {String} [options.lightDir]     single light theme root shorthand
 * @param {String[]} [options.lightDirs]  folders mapped to `neo-theme-neo-light`
 * @param {String} [options.root]         CSS root directory (`resources/css`)
 * @param {String} [options.srcDir]       the structure layer root (`resources/css/src`)
 * @param {String} [options.themeMapPath] optional `theme-map.json` path override
 * @returns {String[]} failure messages (empty array = clean)
 */
export function collectThemeCoverageFailures({
    baseDir,
    baseline = BASELINE_ZERO_COVERAGE,
    darkDir,
    darkDirs,
    lightDir,
    lightDirs,
    root,
    srcDir,
    themeMapPath
} = {}) {
    const resolved     = root ? resolveCoverageDirs(root, themeMapPath) : DEFAULT_DIRS,
          effectiveSrc = srcDir ?? resolved.srcDir,
          sharedBase   = baseDir ?? (root ? resolved.baseDir : (!darkDir && !lightDir ? resolved.baseDir : null)),
          darkRoots    = darkDirs ?? (darkDir ? [darkDir] : resolved.darkDirs),
          lightRoots   = lightDirs ?? (lightDir ? [lightDir] : resolved.lightDirs),
          failures     = [];

    // Fail closed on an unreadable structure root: an empty package list would otherwise report
    // a clean tree by construction — "read nothing" must never look like "clean".
    if (!fs.existsSync(effectiveSrc)) {
        return [`[surface] structure root ${effectiveSrc} is missing — coverage cannot be verified`];
    }

    if (darkRoots.length === 0 || lightRoots.length === 0) {
        return [`[surface] neo-theme-neo-dark or neo-theme-neo-light has no mapped folder — coverage cannot be verified`];
    }

    const packages = fs.readdirSync(effectiveSrc, {withFileTypes: true})
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name);

    // Same fail-closed on a suspiciously empty enumeration (a wrong path yields zero dirs).
    if (packages.length === 0) {
        return [`[surface] structure root ${effectiveSrc} holds zero packages — coverage cannot be verified`];
    }

    for (const pkg of packages) {
        const shared = Boolean(sharedBase && hasCss(path.join(sharedBase, pkg))),
              dark   = shared || darkRoots.some(dir => hasCss(path.join(dir, pkg))),
              light  = shared || lightRoots.some(dir => hasCss(path.join(dir, pkg)));

        if (dark && light) {
            if (pkg in baseline) {
                failures.push(`[burn-down] ${pkg} has theme coverage now — remove its baseline row so the recorded gap tracks reality`);
            }
        } else if (dark !== light) {
            failures.push(`[half-covered] ${pkg} has values in neo-theme-neo-${dark ? 'dark' : 'light'} only — a standalone host under the other theme renders engine fallbacks`);
        } else if (!(pkg in baseline)) {
            failures.push(`[new-uncovered] ${pkg} is a src/ package with zero theme coverage and no baseline row — either add its values for both Neo classes, or record it in the baseline with a one-line justification`);
        }
    }

    for (const pkg of Object.keys(baseline)) {
        if (!packages.includes(pkg)) {
            failures.push(`[stale-row] baseline names ${pkg} but resources/css/src/${pkg} does not exist — remove the row`);
        }
    }

    return failures;
}

// ─────────────────────────────── CLI ───────────────────────────────
// Only when run directly (`node …/check-theme-coverage.mjs`), not when imported by the spec.
if (isEntryModule(import.meta.url)) {
    const failures = collectThemeCoverageFailures();

    if (failures.length) {
        console.error('✗ theme-coverage guard FAILED:\n');
        for (const failure of failures) console.error(`    ${failure}`);
        console.error('\n  [new-uncovered] a src/ package that renders chrome needs values for neo-theme-neo-dark AND neo-theme-neo-light, or a baselined justification.');
        console.error('  [half-covered]  values in one neo theme only — the other renders engine fallbacks.');
        console.error('  [burn-down]     a baselined gap that closed must leave the baseline in the same commit.');
        console.error('  [stale-row]     the baseline names packages that no longer exist.');
        process.exit(1);
    }

    console.log('✓ theme-coverage guard: every src/ package is themed in both neo themes or baselined with a justification.');
}
