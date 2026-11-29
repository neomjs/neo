#!/usr/bin/env node
/**
 * @module buildScripts/util/theme-census
 * @summary Counts the shape of the theme tree so that a number deciding the design system comes from one
 * instrument any reviewer can re-run, instead of a private script per seat.
 *
 * Nine sections: custom properties per layer, what an engine component value is made of (each theme's, and
 * `theme-base`'s), what a light
 * and dark pair differ in, the component names every full theme declares, declarations no CSS reads,
 * structural reads without a fallback that nothing declares, colour literals and corner radius literals
 * in structural rules (`radiusLiterals` in `themeCss.mjs`, the reading `check-theme-radius-literals`
 * enforces), and the words that name a background, a text colour, an icon colour and a state.
 *
 * The default report prints findings without failing. Versioning and publishing use `--require-complete`
 * to refuse an Engine release while either scheme of any paired theme has unresolved Engine reads.
 *
 * Reading rules: comments are stripped (`themeCss.mjs`, shared with the theme guards); a declaration is
 * `--name: value` ended by `;` or by the block's `}`; a read is `var(--name` followed by `,` (a fallback)
 * or `)` (none). In section 7 a colour literal is a hex colour or an `rgb()` / `rgba()` / `hsl()` / `hsla()`
 * call, and the bare ones are told from those inside a `var()` fallback, which a theme reaches by setting the
 * property. Section 2 reads a component value through `colourSources`, the reading `check-theme-palette`
 * enforces in `theme-base`: a `color-mix()` of two colours is a `mix`, and a raw colour (hex, a colour
 * function or a named colour) is a colour literal, in `theme-base` inside a fallback too. A theme or structural file below
 * `apps/` or `examples/` belongs to that area, every other one to `engine`. A name declared more than
 * once in an area takes its first declaration in sorted file order, and section 1 counts those names
 * and the ones declared again with another value. A full theme is one of a light and dark pair, named
 * alike but for its last word.
 *
 *     npm run theme-census                   Markdown tables for resources/css
 *     npm run theme-census -- --json         the census object
 *     npm run theme-census -- --root <dir>   another tree holding src/ and theme-* directories
 *     npm run theme-census -- --require-complete   require all paired themes to resolve every Engine read
 */
import fs                                                                                                          from 'node:fs';
import path                                                                                                        from 'node:path';
import {fileURLToPath}                                                                                             from 'node:url';
import isEntryModule                                                                                               from './isEntryModule.mjs';
import {RUNTIME_PROPERTIES, colourSources, cssFiles, radiusLiterals, readCss, resolveThemeClassMap, stripVarCalls} from './themeCss.mjs';
import {kindOf}                                                                                                    from './themeNameShapes.mjs';

const
    cssRoot     = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../resources/css'),
    AREAS       = ['engine', 'apps', 'examples'],
    KINDS       = ['sem', 'cmp', 'palette', 'role', 'variable', 'mix', 'colourLiteral', 'literal'],
    LAYERS      = ['palette', 'role', 'sem', 'cmp', 'component'],
    DECLARATION = /(?<![\w-])(--[A-Za-z0-9_-]+)\s*:\s*([^;{}]+)(?:;|(?=\}))/g,
    READ        = /var\(\s*(--[A-Za-z0-9_-]+)\s*([,)])/g,
    COLOUR      = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g,
    // the design system's palette names, and the primitive scales and `--core-*` / `--cyber-*` tokens
    PALETTE     = /^--(?:neo-)?(palette-|core-|gray-|purple-|green-|red-|orange-|yellow-|blue-|spacing-|height-|borderradius-|cyber-|white|black|Transparent)/,
    SEM         = /^--(?:neo-)?sem-/,
    CMP         = /^--(?:neo-)?cmp-/,
    STATES      = new Set(['hover', 'active', 'disabled', 'pressed', 'selected', 'focus', 'focused', 'checked', 'invalid', 'readonly']),
    // per meaning, the first word whose pattern a name matches
    WORDS       = {
        background: [['background-color', /-background-color(-|$)/], ['background', /-background(-|$)/], ['bg', /-bg(-|$)/], ['surface', /-surface(-|$)/]],
        text      : [['text-color', /-text-color(-|$)/], ['font-color', /-font-color(-|$)/], ['fg', /-fg(-|$)/], ['text', /-text(-|$)/], ['color', /(?<!background)(?<!border)(?<!glyph)(?<!icon)-color(-|$)/]],
        icon      : [['glyph-color', /-glyph-color(-|$)/], ['icon-color', /-icon-color(-|$)/]]
    };

/**
 * @param {String} name
 * @returns {String} `palette`, `role`, `sem`, `cmp` or `component`
 */
function layerOf(name) {
    return SEM.test(name) ? 'sem' : CMP.test(name) ? 'cmp' : PALETTE.test(name) ? 'palette' : kindOf(name) === 'role' ? 'role' : 'component'
}

/**
 * @param {String} dir
 * @param {String} file
 * @returns {String} `engine`, `apps` or `examples`
 */
function areaOf(dir, file) {
    const first = path.relative(dir, file).split(path.sep)[0];

    return first === 'apps' || first === 'examples' ? first : 'engine'
}

/**
 * @param {Function} create
 * @returns {Object} One value per area, made by `create`.
 */
function perArea(create) {
    return Object.fromEntries(AREAS.map(area => [area, create(area)]))
}

/**
 * @param {String} css
 * @returns {Number} The colour literals in `css`.
 */
function colourCount(css) {
    return css.match(COLOUR)?.length ?? 0
}

/**
 * @summary Reads one directory of stylesheets: per area, its files, its declarations (first value per
 * name), the names declared again and the ones declared again with another value, and its reads
 * (name → whether some read has no fallback).
 * @param {String} dir
 * @returns {Object}
 */
function readTree(dir) {
    const
        files      = perArea(() => 0),
        declared   = perArea(() => new Map()),
        redeclared = perArea(() => new Set()),
        conflicts  = perArea(() => new Set()),
        reads      = perArea(() => new Map()),
        css        = {};

    for (const file of cssFiles(dir)) {
        const area = areaOf(dir, file), text = readCss(file);

        files[area]++;
        css[path.relative(dir, file).replaceAll('\\', '/')] = {area, text};

        for (const [, name, raw] of text.matchAll(DECLARATION)) {
            const value = raw.split(/\s+/).filter(Boolean).join(' ');

            if (!declared[area].has(name)) {
                declared[area].set(name, value)
            } else {
                redeclared[area].add(name);
                // which value wins is then a matter of load order and specificity, not of the theme file
                declared[area].get(name) === value || conflicts[area].add(name)
            }
        }

        for (const [, name, close] of text.matchAll(READ)) {
            reads[area].set(name, reads[area].get(name) || close === ')')
        }
    }

    return {files, declared, redeclared, conflicts, reads, css}
}

/**
 * @param {Map<String,String>} declared
 * @param {String} layer
 * @returns {Map<String,String>} The entries of `layer`.
 */
function inLayer(declared, layer) {
    return new Map([...declared].filter(([name]) => layerOf(name) === layer))
}

/**
 * @param {String} value
 * @param {Boolean} [rawFallback=false] Count a raw colour in a `var()` fallback as raw, as `check-theme-palette`
 * does in `theme-base`. A theme's own value counts by its read: a theme reaches that fallback by setting the
 * property.
 * @returns {String} What a component value is made of.
 */
function compositionOf(value, rawFallback = false) {
    const {mixes, raw} = colourSources(value);

    if (mixes.length) {
        return 'mix'
    }

    const refs = [...value.matchAll(READ)].map(([, name]) => layerOf(name));

    if (!refs.length || (rawFallback && raw.length)) {
        return raw.length ? 'colourLiteral' : 'literal'
    }

    return refs.includes('cmp') ? 'cmp' : refs.includes('sem') ? 'sem' : refs.includes('palette') ? 'palette' : refs.includes('role') ? 'role' : 'variable'
}

/**
 * @summary Counts the values of one tree by what each is made of, for section 2.
 * @param {Map<String,String>} values Component name → value
 * @param {Boolean} [rawFallback=false] Passed to `compositionOf`
 * @returns {Object} How many of the values each kind holds (`compositionOf`), and the total.
 */
function compositionCounts(values, rawFallback = false) {
    const counts = Object.fromEntries(KINDS.map(kind => [kind, 0]));

    values.forEach(value => counts[compositionOf(value, rawFallback)]++);

    return {...counts, total: values.size}
}

/**
 * @param {String[]} names Component names.
 * @returns {Object} Counts per word for a background, a text colour and an icon colour, and where a state word sits.
 */
function namingOf(names) {
    const naming = Object.fromEntries(Object.keys(WORDS).map(meaning => [meaning, {}]));

    naming.state = {last: 0, elsewhere: 0};

    for (const name of names) {
        for (const [meaning, words] of Object.entries(WORDS)) {
            const word = words.find(([, pattern]) => pattern.test(name))?.[0];

            word && (naming[meaning][word] = (naming[meaning][word] || 0) + 1)
        }

        const
            stem   = name.startsWith('--neo-') ? name.slice(6) : name.slice(2),
            parts  = stem.split('-'),
            states = parts.map((part, index) => index > 0 && STATES.has(part) ? index : -1).filter(index => index > 0);

        states.length && naming.state[states.at(-1) === parts.length - 1 ? 'last' : 'elsewhere']++
    }

    return naming
}

/**
 * @summary Merges one or more directories loaded for a single theme in folder load order: intra-folder
 * duplicate declarations keep the first value in sorted file order and count in `redeclared`/`conflicts`,
 * while a later mapped folder overrides an earlier folder's value for the same property.
 * @param {String|String[]} dirs
 * @returns {Object}
 */
function readThemeTree(dirs) {
    const dirList = Array.isArray(dirs) ? dirs : [dirs];

    if (dirList.length === 1) {
        return readTree(dirList[0])
    }

    const
        files      = perArea(() => 0),
        declared   = perArea(() => new Map()),
        redeclared = perArea(() => new Set()),
        conflicts  = perArea(() => new Set()),
        reads      = perArea(() => new Map()),
        css        = {};

    for (const dir of dirList) {
        const part   = readTree(dir),
              prefix = `${path.basename(dir)}/`;

        for (const area of AREAS) {
            files[area] += part.files[area];
            part.redeclared[area].forEach(name => redeclared[area].add(name));
            part.conflicts[area].forEach(name => conflicts[area].add(name));

            for (const [name, value] of part.declared[area]) {
                declared[area].set(name, value)
            }

            for (const [name, bare] of part.reads[area]) {
                reads[area].set(name, reads[area].get(name) || bare)
            }
        }

        for (const [rel, entry] of Object.entries(part.css)) {
            css[prefix + rel] = entry
        }
    }

    return {files, declared, redeclared, conflicts, reads, css}
}

/**
 * @summary Counts the theme tree under `root`. Pure over the filesystem: no logging, no exit.
 * @param {Object} [options]
 * @param {String} [options.root=resources/css] Holds `src/` and the mapped theme directories.
 * @param {Object<String,String>} [options.runtimeProperties=RUNTIME_PROPERTIES] Read although no CSS declares them.
 * @param {String} [options.themeMapPath] Optional `theme-map.json` path override.
 * @returns {Object} `{runtime, themes, pairs, shared, structural}`, plain JSON; `runtime` names the
 * runtime-set properties this census excused.
 */
export function collectThemeCensus({root = cssRoot, runtimeProperties = RUNTIME_PROPERTIES, themeMapPath} = {}) {
    const
        srcDir           = path.join(root, 'src'),
        baseDir          = path.join(root, 'theme-base'),
        classMap         = resolveThemeClassMap({root, themeMapPath}),
        singleFolderUses = new Map(),
        classEntries     = Object.entries(classMap)
            .map(([themeClass, folders]) => [
                themeClass,
                folders.filter(folder => (
                    folder !== 'src' &&
                    folder !== 'theme-base' &&
                    fs.existsSync(path.join(root, folder))
                ))
            ])
            .filter(([, folders]) => folders.length > 0);

    // reading nothing must never look like a tree without findings
    if (!classEntries.length || !fs.existsSync(srcDir)) {
        throw new Error(`theme-census: ${root} needs src/ and at least one mapped theme directory`)
    }

    for (const [, folders] of classEntries) {
        if (folders.length === 1) {
            singleFolderUses.set(folders[0], (singleFolderUses.get(folders[0]) || 0) + 1)
        }
    }

    const
        keyByClass = new Map(classEntries.map(([themeClass, folders]) => [
            themeClass,
            folders.length === 1 && singleFolderUses.get(folders[0]) === 1 ? folders[0] : themeClass
        ])),
        entriesByKey = [...classEntries]
            .map(([themeClass, folders]) => ({folders, key: keyByClass.get(themeClass), themeClass}))
            .sort((a, b) => a.key.localeCompare(b.key)),
        names        = entriesByKey.map(entry => entry.key),
        src          = readTree(srcDir),
        themeBase    = fs.existsSync(baseDir) ? readTree(baseDir) : null,
        trees        = Object.fromEntries(entriesByKey.map(({folders, key}) => [
            key,
            readThemeTree(folders.map(folder => path.join(root, folder)))
        ])),
        sharedTrees  = themeBase ? [src, themeBase] : [src],
        readNames    = new Set([...sharedTrees, ...Object.values(trees)].flatMap(tree => AREAS.flatMap(area => [...tree.reads[area].keys()]))),
        srcNames     = new Set(sharedTrees.flatMap(tree => AREAS.flatMap(area => [...tree.declared[area].keys()]))),
        pairs        = classEntries
            .filter(([themeClass]) => /dark$/.test(themeClass) && keyByClass.has(themeClass.replace(/dark$/, 'light')))
            .map(([darkClass]) => ({
                dark : keyByClass.get(darkClass),
                light: keyByClass.get(darkClass.replace(/dark$/, 'light'))
            }))
            .sort((a, b) => a.dark.localeCompare(b.dark)),
        full         = [...new Set(pairs.flatMap(({dark, light}) => [dark, light]))].sort(),
        themes       = {};

    for (const name of names) {
        const
            tree       = trees[name],
            engine     = inLayer(tree.declared.engine, 'component'),
            themeNames = new Set(AREAS.flatMap(area => [...tree.declared[area].keys()]));

        themes[name] = {
            files      : tree.files,
            properties : perArea(area => ({...Object.fromEntries(LAYERS.map(layer => [layer, inLayer(tree.declared[area], layer).size])), total: tree.declared[area].size})),
            redeclared : perArea(area => ({count: tree.redeclared[area].size, conflicting: [...tree.conflicts[area]].sort()})),
            composition: compositionCounts(engine),
            unread     : perArea(area => Object.fromEntries(LAYERS.map(layer => [layer, [...inLayer(tree.declared[area], layer).keys()].filter(property => !readNames.has(property)).sort()]))),
            unresolved : perArea(area => [...src.reads[area]].filter(([property, bare]) => bare && !themeNames.has(property) && !srcNames.has(property) && !(property in runtimeProperties)).map(([property]) => property).sort()),
            naming     : namingOf([...engine.keys()])
        }
    }

    return {
        runtime: Object.keys(runtimeProperties).sort(),
        themes,
        // the component values every theme shares, declared once
        base : themeBase ? {composition: compositionCounts(inLayer(themeBase.declared.engine, 'component'), true)} : null,
        pairs: pairs.map(({dark, light}) => ({
            dark,
            light,
            layers: Object.fromEntries(LAYERS.map(layer => {
                const a = inLayer(trees[dark].declared.engine, layer), b = inLayer(trees[light].declared.engine, layer), both = [...a.keys()].filter(property => b.has(property));

                return [layer, {
                    shared   : both.length,
                    identical: both.filter(property => a.get(property) === b.get(property)).length,
                    differ   : both.filter(property => a.get(property) !== b.get(property)).length,
                    onlyDark : a.size - both.length,
                    onlyLight: b.size - both.length
                }]
            }))
        })),
        shared: {
            themes   : full,
            component: full.length ? [...inLayer(trees[full[0]].declared.engine, 'component').keys()].filter(property => full.every(theme => trees[theme].declared.engine.has(property))).length : 0
        },
        structural: {
            files         : src.files,
            colourLiterals: Object.fromEntries(Object.entries(src.css)
                .filter(([, {area}]) => area === 'engine')
                .map(([file, {text}]) => {
                    const rules = text.replace(DECLARATION, ''), bare = colourCount(stripVarCalls(rules));

                    return [file, {bare, inFallback: colourCount(rules) - bare}]
                })
                .filter(([, {bare, inFallback}]) => bare + inFallback > 0)
                .sort(([fileA, a], [fileB, b]) => b.bare - a.bare || b.inFallback - a.inFallback || fileA.localeCompare(fileB))),
            radiusLiterals: Object.entries(src.css)
                .filter(([, {area}]) => area === 'engine')
                .flatMap(([file, {text}]) => radiusLiterals(text).map(literal => ({file, ...literal})))
                .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
        }
    }
}

/**
 * @param {String[]} header
 * @param {Array[]} rows
 * @returns {String} A Markdown table.
 */
function table(header, rows) {
    return [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map(row => `| ${row.join(' | ')} |`)].join('\n')
}

/**
 * @param {Object} counts word → count
 * @returns {String} `word n · word n`, most used first.
 */
function words(counts) {
    return Object.entries(counts).sort(([, a], [, b]) => b - a).map(([word, count]) => `\`${word}\` ${count}`).join(' · ') || '—'
}

/**
 * @summary Renders a census as Markdown, one table per section.
 * @param {Object} census From {@link collectThemeCensus}.
 * @param {String} [label='resources/css'] The measured tree as the heading names it: a relative path, so
 * that a pasted report carries no local home directory.
 * @returns {String}
 */
export function renderCensus(census, label = 'resources/css') {
    const
        names     = Object.keys(census.themes),
        layerHead = ['Palette', 'Roles', '`--sem-*`', '`--cmp-*`', 'Component'],
        literals  = Object.entries(census.structural.colourLiterals),
        bare      = literals.reduce((sum, [, counts]) => sum + counts.bare, 0),
        fallback  = literals.reduce((sum, [, counts]) => sum + counts.inFallback, 0),
        radii     = census.structural.radiusLiterals,
        runtime   = census.runtime.map(property => `\`${property}\``).join(', ') || 'none';

    return [
        `# Theme census: \`${label}\``,
        `${names.length} themes; full themes (light and dark pairs): ${census.shared.themes.join(', ') || 'none'}.`,
        '## 1. Files and unique custom properties per layer',
        table(['Theme', 'Area', 'Files', ...layerHead, 'Unique', 'Declared again (another value)'], names.flatMap(name => AREAS.map(area => {
            const {files, properties, redeclared} = census.themes[name];

            return [name, area, files[area], ...LAYERS.map(layer => properties[area][layer]), properties[area].total, `${redeclared[area].count} (${redeclared[area].conflicting.length})`]
        }))),
        '## 2. What an engine component value is made of',
        table(['Theme', 'Values', 'via a role', 'via `--sem-*`', 'via `--cmp-*`', 'via palette', 'via another variable', 'Two-colour mix', 'Colour literal', 'Other literal'], [
            ...names.map(name => [name, census.themes[name].composition]),
            ...census.base ? [['`theme-base`', census.base.composition]] : []
        ].map(([name, {role, sem, cmp, palette, variable, mix, colourLiteral, literal, total}]) =>
            [name, total, role, sem, cmp, palette, variable, mix, colourLiteral, literal])),
        '## 3. Light and dark pairs (engine files)',
        table(['Pair', 'Layer', 'Shared names', 'Identical', 'Differ', 'Only dark', 'Only light'], census.pairs.flatMap(({dark, light, layers}) => LAYERS.map(layer => {
            const {shared, identical, differ, onlyDark, onlyLight} = layers[layer];

            return [`${dark} / ${light}`, layer, shared, identical, differ, onlyDark, onlyLight]
        }))),
        '## 4. Component names every full theme declares (engine files)',
        `${census.shared.component} names.`,
        '## 5. Declared and never read by any CSS under the root (unread of declared)',
        table(['Theme', 'Area', ...layerHead], names.flatMap(name => AREAS.map(area => {
            const {properties, unread} = census.themes[name];

            return [name, area, ...LAYERS.map(layer => `${unread[area][layer].length} of ${properties[area][layer]}`)]
        }))),
        '## 6. Structural reads without a fallback that neither the theme nor a structural file declares',
        `Set at runtime, so not counted: ${runtime}.`,
        table(['Theme', 'Engine', 'Apps', 'Examples', 'Engine names (up to 8)'], names.map(name => {
            const {unresolved} = census.themes[name];

            return [name, ...AREAS.map(area => unresolved[area].length), unresolved.engine.slice(0, 8).map(property => `\`${property}\``).join(', ') || '—']
        })),
        '## 7. Colour literals in structural rules (engine files)',
        `${bare + fallback} in ${literals.length} files: ${bare} bare, ${fallback} inside a \`var()\` fallback, which a theme overrides by setting the property.`,
        table(['File', 'Bare', 'Inside a `var()` fallback'], literals.map(([file, {bare: own, inFallback}]) => [`\`${file}\``, own, inFallback])),
        '## 8. Corner radius literals in structural rules (engine files)',
        `${radii.length} in ${new Set(radii.map(({file}) => file)).size} file(s); \`check-theme-radius-literals\` names the ones that stay by design.`,
        table(['File', 'Line', 'Property', 'Value'], radii.map(({file, line, property, value}) => [`\`${file}\``, line, `\`${property}\``, `\`${value}\``])),
        '## 9. Naming (engine component names)',
        table(['Theme', 'A background', 'A text colour', 'An icon colour', 'State word last', 'State word elsewhere'], names.map(name => {
            const {background, text, icon, state} = census.themes[name].naming;

            return [name, words(background), words(text), words(icon), state.last, state.elsewhere]
        }))
    ].join('\n\n') + '\n'
}

if (isEntryModule(import.meta.url)) {
    const
        args  = process.argv.slice(2),
        index = args.indexOf('--root');

    if (index !== -1 && !args[index + 1]) {
        console.error('theme-census: --root needs a directory');
        process.exit(1)
    }

    const
        root   = index === -1 ? cssRoot : path.resolve(args[index + 1]),
        census = collectThemeCensus({root});

    if (args.includes('--require-complete')) {
        const classes = Object.keys(resolveThemeClassMap({root})),
              schemes = census.pairs.flatMap(({dark, light}) => [dark, light]);

        if (!schemes.length) {
            console.error('theme-census: no light/dark pair found for release');
            process.exitCode = 1
        }
        for (const cls of classes) {
            const match = /^(.*)-(dark|light)$/.exec(cls);
            if (match && !classes.includes(`${match[1]}-${match[2] === 'light' ? 'dark' : 'light'}`)) {
                console.error(`theme-census: ${cls} is missing its companion scheme`);
                process.exitCode = 1
            }
        }
        for (const name of schemes) {
            const missing = census.themes[name].unresolved.engine;

            if (missing.length) {
                console.error(`theme-census: unresolved Engine reads for ${name} (${missing.length}): ${missing.join(', ')}`);
                process.exitCode = 1
            }
        }
    } else {
        process.stdout.write(args.includes('--json') ? JSON.stringify(census, null, 4) + '\n' : renderCensus(census, path.relative(process.cwd(), root) || '.'))
    }
}
