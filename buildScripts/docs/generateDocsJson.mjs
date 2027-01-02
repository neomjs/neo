import fs   from 'fs-extra';
import path from 'path';
import {buildReferencePreview,
        generateClassHierarchy} from './referencePreview/build.mjs';

/**
 * @module buildScripts/docs/generateDocsJson
 * @summary Single-pass native Acorn documentation generator emitting canonical
 * `docs/output/{index.json,search.json,classes/<ClassName>.json,class-hierarchy.json}`
 * and optional `practice.json` atomically within the 25 MB output budget.
 */

console.log('Starting native API documentation generation...');
const totalStartTime = new Date();

const __dirname   = path.resolve(),
      cwd         = process.cwd(),
      requireJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8')),
      packageJson = requireJson(path.resolve(cwd, 'package.json')),
      insideNeo   = packageJson.name.includes('neo.mjs'),
      neoPath     = insideNeo ? '' : 'node_modules/neo.mjs/',
      appNames    = [],
      files       = [`${neoPath}src/**/*.mjs`, `${neoPath}ai/**/*.mjs`, `${neoPath}docs/app/**/*.mjs`],
      // Underscore-prefixed paths, plus the gitignored machine-local config overlays
      // (ai/config.mjs + ai/mcp/server/*/config.mjs): their canonical doc source is the
      // tracked config.template.mjs sibling, which IS parsed — parsing the overlay too
      // double-documents identical content and couples the build to per-machine state.
      excludePattern = /(^|\/|\\)_|ai\/config\.mjs$|ai\/mcp\/server\/[^/]+\/config\.mjs$/;

// Surface actionable Option E migration guidance whenever a consumer workspace still carries
// a copied pre-14.3 `docs/app/` tree (which looks for retired `structure.json` / `all.json`).
if (!insideNeo && fs.existsSync(path.resolve(cwd, 'docs/app/store/Api.mjs'))) {
    console.warn([
        '',
        'WARNING: Detected a copied legacy Docs app (`docs/app/store/Api.mjs`) in this workspace.',
        'Neo.mjs now serves the Docs reader directly from `node_modules/neo.mjs/docs/app/view/Viewport.mjs`',
        'and generates compact `docs/output/{index.json,search.json,classes/*.json}` (without `all.json` or `structure.json`).',
        'Migrate in 3 steps:',
        '  1. Replace `docs/app.mjs` with:',
        '       import Viewport from \'../node_modules/neo.mjs/docs/app/view/Viewport.mjs\';',
        '       export const onStart = () => Neo.app({mainView: Viewport, name: \'Docs\'});',
        '  2. Delete the legacy copied `docs/app/` directory (and remove `jsdoc-api` from `package.json` if present).',
        '  3. Update `docs/neo-config.json` with the v14.3 reader defaults (and remove retired `HighlightJS` if present):',
        '       "mainThreadAddons": ["DragDrop", "LocalStorage", "Navigator", "ResizeObserver", "Stylesheet"],',
        '       "themes"          : ["neo-theme-neo-dark", "neo-theme-neo-light", "neo-theme-light", "neo-theme-dark"],',
        '       "themeStorageKey" : "docsTheme"',
        '     Keep `<script src="../src/MicroLoader.mjs" type="module"></script>` in `docs/index.html`.',
        ''
    ].join('\n'))
}

let appJsonPath = path.resolve(cwd, 'buildScripts/myApps.json'),
    appJson;

if (fs.existsSync(appJsonPath)) {
    appJson = requireJson(appJsonPath)
} else {
    appJsonPath = path.resolve(__dirname, 'buildScripts/webpack/json/myApps.json');

    if (fs.existsSync(appJsonPath)) {
        appJson = requireJson(appJsonPath)
    } else {
        appJson = requireJson(path.resolve(__dirname, 'buildScripts/webpack/json/myApps.template.json'))
    }
}

appJson?.apps.forEach(key => {
    if (key !== 'Docs') { // the docs app is automatically included
        appNames.push(key);
        files.push(`apps/${key.toLowerCase()}/**/*.mjs`)
    }
});

let hierarchyCount = 0;

buildReferencePreview({
    appNames,
    cwd,
    excludePattern,
    extraFiles: async ({rawClasses, resolvedFiles}) => {
        const hierarchyJson = await generateClassHierarchy({
            appNames,
            cwd,
            excludePattern,
            existingClasses: rawClasses,
            existingFiles  : resolvedFiles,
            files          : insideNeo ? [...files, 'apps/**/*.mjs'] : files,
            insideNeo
        });

        hierarchyCount = Object.keys(hierarchyJson).length;

        return {
            'class-hierarchy.json': `${JSON.stringify(hierarchyJson, null, 1)}\n`
        }
    },
    files,
    includePractice: true,
    insideNeo,
    outputDir      : path.resolve(cwd, 'docs/output')
})
    .then(result => {
        const sizeMb = (result.totalBytes / 1_000_000).toFixed(2);
        console.log(`Generated docs/output (${result.index.classes.length} classes, ${sizeMb} MB, sourceRevision: ${result.index.sourceRevision.status})`);
        console.log(`Generated docs/output/class-hierarchy.json (${hierarchyCount} classes)`);
        if (result.index.practice) {
            const omitted = result.practiceOmissions;
            console.log(`Generated docs/output/practice.json (${omitted.length} omissions${omitted.length ? ': ' + omitted.join(', ') : ''})`)
        }

        const totalTime = (Math.round((new Date() - totalStartTime) * 100) / 100000).toFixed(2);
        console.log(`\nTotal documentation generation time: ${totalTime}s`)
    })
    .catch(err => {
        console.error(err.stack);
        process.exitCode = 1
    });
