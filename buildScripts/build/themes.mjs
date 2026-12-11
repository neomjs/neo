import autoprefixer                                                                  from 'autoprefixer';
import chalk                                                                         from 'chalk';
import cssnano                                                                       from 'cssnano';
import {Command}                                                                     from 'commander';
import envinfo                                                                       from 'envinfo';
import fs                                                                            from 'fs-extra';
import inquirer                                                                      from 'inquirer';
import path                                                                          from 'path';
import postcss                                                                       from 'postcss';
import {assertInteractivePrompt}                                                     from '../util/assertInteractivePrompt.mjs';
import {sanitizeInput}                                                               from '../util/sanitizer.mjs';
import {createThemeHookManifest, publishThemeHookManifest, THEME_HOOK_MANIFEST_PATH} from '../util/themeHookManifest.mjs';
import {
    isCssTargetFolder,
    readThemeMapFile,
    resolveThemeClassMap,
    resolveThemeFaces,
    resolveThemeSchemes,
    skippedCssFolders
}                                from '../util/themeCss.mjs';
import {
    cascadeLayer,
    cascadeLayerPlugin,
    themeBoundarySelectors
}                                from '../util/themeCssLayers.mjs';
import {themeCssRoots}        from '../util/themeCssRoots.mjs';
import {resolveThemePreviews} from '../util/themePreviews.mjs';

const
    __dirname        = path.resolve(),
    cwd              = process.cwd(),
    requireJson      = path => JSON.parse(fs.readFileSync(path)),
    packageJson      = requireJson(path.resolve(cwd, 'package.json')),
    insideNeo        = packageJson.name.includes('neo.mjs'),
    neoPath          = path.resolve(insideNeo ? './' : './node_modules/neo.mjs/'),
    programName      = `${packageJson.name} buildThemes`,
    program          = new Command(),
    cssPath          = 'resources/css/',
    frameworkCssPath = path.resolve(neoPath, cssPath),
    cssRoots         = themeCssRoots(cwd, {insideNeo}),
    themeMapFile     = 'resources/theme-map.json',
    themeFolders     = [...new Set(cssRoots.flatMap(root => {
        if (!fs.existsSync(root)) return [];

        return fs.readdirSync(root, {withFileTypes: true})
            .filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && entry.name !== 'src' && isCssTargetFolder(cssRoots, entry.name))
            .map(entry => entry.name)
    }))],
    questions        = [];

program
    .name(programName)
    .version(packageJson.version)
    .option('-i, --info',           'print environment debug info')
    .option('-e, --env <value>',    '"all", "dev", "esm", "prod"',       sanitizeInput)
    .option('-f, --framework')
    .option('-n, --noquestions')
    .option('-t, --themes <value>', ["all", ...themeFolders].join(", "), sanitizeInput)
    .option('-v, --verbose',        'print each compiled stylesheet path')
    .allowUnknownOption()
    .on('--help', () => {
        console.log('\nIn case you have any issues, please create a ticket here:');
        console.log(chalk.cyan(requireJson(path.resolve(neoPath, 'package.json')).bugs.url));
    })
    .parse(process.argv);

const programOpts = program.opts();

if (programOpts.info) {
    console.log(chalk.bold('\nEnvironment Info:'));
    console.log(`\n  current version of ${packageJson.name}: ${packageJson.version}`);
    console.log(`  running from ${__dirname}`);

    envinfo
        .run({
            System           : ['OS', 'CPU'],
            Binaries         : ['Node', 'npm', 'Yarn'],
            Browsers         : ['Chrome', 'Edge', 'Firefox', 'Safari'],
            npmPackages      : ['neo.mjs'],
            npmGlobalPackages: ['neo-app']
        }, {
            duplicates  : true,
            showNotFound: true
        })
        .then(console.log);
} else {
    console.log(chalk.green(programName));

    if (!programOpts.noquestions) {
        if (!programOpts.themes) {
            questions.push({
                type   : 'select',
                name   : 'themes',
                message: 'Please choose the themes to build:',
                choices: ['all', ...themeFolders],
                default: 'all'
            });
        }

        if (!programOpts.env) {
            questions.push({
                type   : 'select',
                name   : 'env',
                message: 'Please choose the environment:',
                choices: ['all', 'dev', 'esm', 'prod'],
                default: 'all'
            });
        }
    }

    assertInteractivePrompt({
        command: `npm run build-themes -- -n -e dev -t all`,
        questions
    });

    (questions.length ? inquirer.prompt(questions) : Promise.resolve({})).then(async answers => {
        const env                  = answers.env      || programOpts.env    || 'all',
              themes               = answers.themes   || programOpts.themes || 'all',
              activeRoots          = programOpts.framework ? [frameworkCssPath] : cssRoots,
              trimEngineDemos      = !insideNeo && !programOpts.framework,
              hasWorkspaceExamples = hasDirectoryEntries(path.join(cwd, 'examples')),
              hasWorkspaceDocsApp  = Boolean(fs.statSync(path.join(cwd, 'docs/app'), {throwIfNoEntry: false})?.isDirectory()),
              keepEngineExamples   = hasWorkspaceExamples || hasWorkspaceDocsApp,
              verbose              = Boolean(programOpts.verbose),
              startDate            = new Date(),
              fileCount            = {development: 0, esm: 0, production: 0};

        // A folder no theme class maps to is never built: name it, so sheets left behind by a moved theme are not lost silently
        skippedCssFolders(activeRoots).forEach(({folder, root}) => console.warn(chalk.yellow(
            `Skipped ${path.relative(cwd, path.join(root, folder))}: no theme class maps to this folder, so its sheets are not built. ` +
            `Theme folders: ${themeFolders.filter(name => name !== 'theme-base').join(', ')}`
        )));

        let themeMap;

        /**
         * @param {Object} file
         * @param {String} target
         */
        function addItemToThemeMap(file, target) {
            let classPath = file.className.split('.'),
                fileName  = classPath.pop(),
                namespace;

            classPath = classPath.join('.');
            namespace = ns(classPath, true, themeMap);

            if (!namespace[fileName]) {
                namespace[fileName] = [target];
            } else {
                if (!namespace[fileName].includes(target)) {
                    namespace[fileName].push(target);
                }
            }
        }

        /**
         * @summary Copies the font family folders beside each theme root (`fonts` next to its `css`: the engine's, each
         * declaring package's, then the workspace's) to `dist/<mode>/resources/fonts`, where the `@font-face` rules
         * resolve them from `dist/<mode>/css/<folder>`. A later root's file replaces an earlier one at the same path,
         * as its sheets do. A loose file there belongs to one app (the Portal hero's face) and stays in the source tree.
         * @param {String} mode development, esm or production
         */
        function copyFontFaces(mode) {
            for (const root of cssRoots) {
                const source = path.join(root, '../fonts');

                if (fs.existsSync(source)) {
                    for (const entry of fs.readdirSync(source, {withFileTypes: true})) {
                        if (entry.isDirectory()) {
                            fs.copySync(path.join(source, entry.name), path.join(cwd, 'dist', mode, 'resources/fonts', entry.name))
                        }
                    }
                }
            }
        }

        /**
         * @param {String} mode development or production
         */
        async function buildEnv(mode) {
            const envStart          = Date.now(),
                  prior             = readThemeMapFile(path.join(cwd, 'dist', mode, themeMapFile)),
                  boundariesChanged = themes !== 'all' && boundaries.join(',') !== themeBoundarySelectors(prior).join(',');

            themeMap = engineSeedMap ? structuredClone(engineSeedMap) : {};
            themeMap.themes  = themesByClass;
            themeMap.schemes = schemes;
            themeMap.fonts   = fonts;

            await buildFiles(getAllCssFiles('src'), mode, 'src');
            copyFontFaces(mode);

            for (const themeFolder of themeFolders) {
                const hasOutput = fs.existsSync(path.join(cwd, 'dist', mode, 'css', themeFolder));

                // Shared bindings are required by every theme. Refresh built scopes when their boundaries change.
                if (themes === 'all' || themes === themeFolder || themeFolder === 'theme-base' ||
                    (boundariesChanged && hasOutput)) {
                    await buildFiles(getAllCssFiles(themeFolder), mode, themeFolder);
                } else if (hasOutput) {
                    // Keep compiled siblings reachable in this mode without restoring entries for deleted sources.
                    for (const file of getAllCssFiles(themeFolder)) {
                        if (fs.statSync(getOutputPath(file, mode, themeFolder), {throwIfNoEntry: false})?.isFile()) {
                            addItemToThemeMap(file, themeFolder)
                        }
                    }
                }
            }

            // A targeted build may retain an older compiled sibling or have no output for it yet.
            themeMap.previews = resolveThemePreviews({cssRoots: [path.join(cwd, 'dist', mode, 'css')], themes: themesByClass});

            // Publish the new boundary set only after all its dependent stylesheets were compiled.
            const serialized = JSON.stringify(themeMap),
                  rootMap    = path.join(cwd, themeMapFile);

            fs.outputFileSync(path.join(cwd, 'dist', mode, themeMapFile), serialized);
            publishThemeHookManifest(path.join(cwd, 'dist', mode, THEME_HOOK_MANIFEST_PATH), hookManifest);

            // Zero-build Development reads the root map. Other modes only seed a missing map.
            if (mode === 'development') {
                fs.outputFileSync(rootMap, serialized)
            } else if (!fs.existsSync(rootMap)) {
                const developmentMap = path.join(cwd, 'dist/development', themeMapFile);

                fs.outputFileSync(rootMap, fs.existsSync(developmentMap) ? fs.readFileSync(developmentMap) : serialized)
            }

            const envTime = ((Date.now() - envStart) / 1000).toFixed(2);
            console.log(chalk.blue(`${programName} dist/${mode}: ${fileCount[mode]} files compiled (${envTime}s)`))
        }

        /**
         * @summary Returns whether a workspace directory exists and contains at least one entry.
         * @param {String} dirPath
         * @returns {Boolean}
         */
        function hasDirectoryEntries(dirPath) {
            try {
                return fs.statSync(dirPath).isDirectory() && fs.readdirSync(dirPath).length > 0
            } catch {
                return false
            }
        }

        /**
         * @summary Decides whether a directory under the Engine's own `resources/css/<target>/` root is omitted in a
         * consumer workspace build. Fresh consumer workspaces skip Engine-internal `apps/` and `examples/` sheets;
         * workspaces with copied examples (`examples/`) keep Engine `examples/**`, and workspaces with a copied docs
         * app (`docs/app`) keep both Engine `apps/docs/**` and `examples/**`, because the docs app mounts Engine
         * examples by reference in its Examples tab while neither create-app copier copies stylesheets.
         * @param {String} relativePath Path relative to the target root (`''`, `'/apps'`, …).
         * @param {String} dirName      Immediate subdirectory name being entered.
         * @returns {Boolean}
         */
        function shouldSkipEngineDir(relativePath, dirName) {
            if (relativePath === '') {
                return (dirName === 'examples' && !keepEngineExamples)
                    || (dirName === 'apps'     && !hasWorkspaceDocsApp)
            }

            if (relativePath === '/apps') {
                return dirName !== 'docs'
            }

            return false
        }

        /**
         * @summary Collects all stylesheet descriptors across the active CSS roots for one target (`src` or a theme).
         * @param {String} target
         * @returns {Object[]}
         */
        function getAllCssFiles(target) {
            return activeRoots.flatMap(root => {
                const targetPath    = path.resolve(root, target),
                      shouldSkipDir = trimEngineDemos && root === frameworkCssPath ? shouldSkipEngineDir : null;
                return fs.existsSync(targetPath) ? getCssFiles(targetPath, [], '', shouldSkipDir) : [];
            });
        }

        /**
         * @summary Recursively collects `.css` files under `dirPath` and derives each sheet's theme-map class name.
         * @param {String}        dirPath
         * @param {Object[]}      [arrayOfFiles=[]]
         * @param {String}        [relativePath='']
         * @param {Function|null} [shouldSkipDir=null] Optional `(relativePath, dirName) => Boolean` predicate to prune
         * unused Engine demo directories in consumer workspace builds.
         * @returns {Object[]}
         */
        function getCssFiles(dirPath, arrayOfFiles=[], relativePath='', shouldSkipDir=null) {
            let files = fs.readdirSync(dirPath),
                className, fileInfo, filePath;

            files.forEach(file => {
                filePath = path.join(dirPath + '/' + file);

                if (fs.statSync(filePath).isDirectory()) {
                    if (shouldSkipDir?.(relativePath, file)) {
                        return
                    }
                    arrayOfFiles = getCssFiles(filePath, arrayOfFiles, relativePath + '/' + file, shouldSkipDir);
                } else {
                    fileInfo = path.parse(file);

                    if (fileInfo.ext === '.css') {
                        className = relativePath === '' ? fileInfo.name : `${relativePath.substring(1)}/${fileInfo.name}`;
                        className = className.split('/').join('.');

                        if (className.startsWith('apps.')) {
                            className = className.split('.');
                            className[0].toLowerCase();
                            className = className.join('.');
                        } else {
                            className = 'Neo.' + className;
                        }

                        arrayOfFiles.push({
                            className,
                            name: fileInfo.name,
                            path: filePath,
                            relativePath
                        });
                    }
                }
            });

            return arrayOfFiles;
        }

        /**
         * @param {Array|String} names The class name string containing dots or an Array of the string parts
         * @param {Boolean} [create] Set create to true to create empty objects for non existing parts
         * @param {Object} [scope] Set a different starting point as globalThis
         * @returns {Object} reference to the toplevel namespace
         */
        function ns(names, create, scope) {
            names = Array.isArray(names) ? names : names.split('.');

            return names.reduce((prev, current) => {
                if (create && !prev[current]) {
                    prev[current] = {};
                }
                if (prev) {
                    return prev[current];
                }
            }, scope || globalThis);
        }

        /**
         * @summary Returns the compiled CSS path for a sheet in one environment and target folder.
         * @param {Object} file
         * @param {String} mode
         * @param {String} target
         * @returns {String}
         */
        function getOutputPath(file, mode, target) {
            return path.resolve(cwd, `dist/${mode}/css/${target}/${file.relativePath}/${file.name}.css`)
        }

        /**
         * @summary Copies each source sheet to `dist/<mode>/css/<target>`, through autoprefixer and into the
         * cascade layer its folder determines, plus cssnano for esm and production; development output carries
         * a source map back to the source.
         * @param {Object[]} files
         * @param {String} mode development or production
         * @param {String} target src or a theme
         */
        async function buildFiles(files, mode, target) {
            let devMode = mode === 'development';

            for (const file of files) {
                addItemToThemeMap(file, target);

                const destPath = getOutputPath(file, mode, target);

                const plugins = [autoprefixer, cascadeLayerPlugin({
                    boundaries,
                    layer: cascadeLayer(target, `${file.relativePath}/${file.name}.css`)
                })];

                if (mode === 'esm' || mode === 'production') {
                    plugins.push(cssnano) // CSSNano works async only
                }

                const postcssResult = await postcss(plugins).process(fs.readFileSync(file.path, 'utf8'), {
                    from: file.path,
                    to  : destPath,
                    map : devMode && {inline: false}
                });

                fs.mkdirpSync(path.dirname(destPath));
                fileCount[mode]++;

                if (verbose) {
                    let currentFileNumber = fileCount.development + fileCount.esm + fileCount.production,
                        processTime       = (Math.round((new Date - startDate) * 100) / 100000).toFixed(2);

                    console.log('Writing file:', currentFileNumber, chalk.blue(`${processTime}s`), destPath)
                }

                fs.writeFileSync(destPath, postcssResult.css);

                if (postcssResult.map) {
                    fs.writeFileSync(`${destPath}.map`, postcssResult.map.toString())
                }
            }
        }

        // Full builds REGENERATE the map from the effective source tree: seeding from the previous
        // artifact made deletions/renames permanent (insertion is create-only, so no key ever left).
        // The only legitimate seed is the ENGINE's map in a workspace build (cwd !== neoPath), which
        // keeps engine components resolvable (guide §8); a workspace's own previous output fossilizes
        // identically and is not a seed either.
        const engineSeedMap = cwd !== neoPath && fs.existsSync(path.resolve(neoPath, themeMapFile))
            ? requireJson(path.resolve(neoPath, themeMapFile))
            : null;

        if (engineSeedMap && trimEngineDemos) {
            if (hasWorkspaceDocsApp && engineSeedMap.apps?.docs) {
                engineSeedMap.apps = {docs: engineSeedMap.apps.docs}
            } else {
                delete engineSeedMap.apps
            }

            if (!keepEngineExamples && engineSeedMap.Neo) {
                delete engineSeedMap.Neo.examples
            }
        }

        const themesByClass = resolveThemeClassMap({
                  cssRoots           : activeRoots,
                  includeWorkspaceMap: false,
                  seedThemes         : engineSeedMap?.themes
              }),
              boundaries    = themeBoundarySelectors(themesByClass),
              schemes       = resolveThemeSchemes({cssRoots: activeRoots, themes: themesByClass}),
              fonts         = resolveThemeFaces({cssRoots: activeRoots, themes: themesByClass}),
              hookManifest  = JSON.stringify(createThemeHookManifest(activeRoots));

        // dist/development
        if (env === 'all' || env === 'dev') {
            console.log(chalk.blue(`${programName} starting dist/development`));
            await buildEnv('development');
        }

        // dist/esm
        if (env === 'all' || env === 'esm') {
            console.log(chalk.blue(`${programName} starting dist/esm`));
            await buildEnv('esm');
        }

        // dist/production
        if (env === 'prod') {
            console.log(chalk.blue(`${programName} starting dist/production`));
            await buildEnv('production');
        } else if (env === 'all') {
            // dist/esm & dist/production contain the same output, so we can just copy it over.
            const cssPath = path.join(cwd, '/dist/production/css');

            fs.mkdirpSync(cssPath, {recursive: true});
            fs.mkdirpSync(path.join(cwd, '/dist/production/resources'), {recursive: true});

            fs.copySync(path.join(cwd, '/dist/esm/css'), cssPath);
            fs.copySync(path.join(cwd, '/dist/esm/resources/theme-map.json'), path.join(cwd, '/dist/production/resources/theme-map.json'));
            copyFontFaces('production');
            publishThemeHookManifest(path.join(cwd, 'dist/production', THEME_HOOK_MANIFEST_PATH), hookManifest);
            console.log(chalk.blue(`${programName} dist/production: copied dist/esm/css (${fileCount.esm} compiled this run)`))
        }

        publishThemeHookManifest(path.join(cwd, THEME_HOOK_MANIFEST_PATH), hookManifest);
    });
}
