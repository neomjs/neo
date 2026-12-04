import {test, expect}              from '@playwright/test';
import {execFileSync, spawnSync}   from 'node:child_process';
import {createHash}                from 'node:crypto';
import fs                          from 'node:fs';
import os                          from 'node:os';
import path                        from 'node:path';
import {fileURLToPath}             from 'node:url';
import postcss                     from 'postcss';
import {
    generateTheme,
    listThemes,
    orderThemeClasses
}                                  from '../../../../buildScripts/create/theme.mjs';
import {
    inspectThemePalettes,
    parseColor
}                                  from '../../../../buildScripts/util/check-theme-palette.mjs';
import {findFaceViolations}  from '../../../../buildScripts/util/check-theme-value-files.mjs';
import {collectThemeCensus}  from '../../../../buildScripts/util/theme-census.mjs';
import {extractThemeClasses} from '../../../../buildScripts/util/themeCss.mjs';
import {
    PALETTE_GRADES,
    PALETTE_SLOTS
}                                  from '../../../../buildScripts/util/themeNameShapes.mjs';
import {
    LINEAR_SRGB_GAMUT_TOLERANCE,
    fitOklchChromaToSrgb,
    inspectGeneratedThemePalette,
    oklchToUnclampedLinearSrgb,
    verifySerializedPaletteGamut
}                                  from '../../../../buildScripts/util/themeOklchPalette.mjs';

const repoRoot   = fileURLToPath(new URL('../../../../', import.meta.url)),
      createPath = path.join(repoRoot, 'buildScripts/create/theme.mjs'),
      buildPath  = path.join(repoRoot, 'buildScripts/build/themes.mjs'),
      // A theme is a folder whose Global.css declares a theme class, so theme-base is none
      shippedThemes = fs.readdirSync(path.join(repoRoot, 'resources/css'), {withFileTypes: true})
          .filter(entry => {
              const globalFile = path.join(repoRoot, 'resources/css', entry.name, 'Global.css');

              return entry.isDirectory() && entry.name.startsWith('theme-') && fs.existsSync(globalFile) &&
                  extractThemeClasses(fs.readFileSync(globalFile, 'utf8')).length > 0;
          })
          .map(entry => entry.name).sort();

test.describe('buildScripts/create/theme.mjs consumer workspace scaffolding', () => {
    let root, engineRoot, cssRoot;

    const write = (file, value) => {
        fs.mkdirSync(path.dirname(file), {recursive: true});
        fs.writeFileSync(file, value);
    };

    const read = file => fs.readFileSync(file, 'utf8');

    const cssShape = (css, retarget) => {
        const ast = postcss.parse(css);

        if (retarget) {
            ast.walkRules(rule => {
                rule.selector = rule.selector.replace(/\.[a-zA-Z_][\w-]*/g, token => retarget.has(token.slice(1)) ? `.${retarget.get(token.slice(1))}` : token);
            });
        }

        const project = node => {
            const value = {type: node.type};

            for (const key of ['selector', 'name', 'params', 'prop', 'value', 'important']) {
                if (node[key] !== undefined) value[key] = node[key];
            }

            if (node.nodes) value.nodes = node.nodes.filter(child => child.type !== 'comment').map(project);
            return value;
        };

        return project(ast);
    };

    const snapshot = dir => {
        const entries = [];

        const visit = folder => {
            for (const name of fs.readdirSync(folder).sort()) {
                const file = path.join(folder, name),
                      stat = fs.lstatSync(file),
                      rel  = path.relative(dir, file);

                if (stat.isSymbolicLink()) {
                    entries.push([rel, 'link', fs.readlinkSync(file)]);
                } else if (stat.isDirectory()) {
                    entries.push([rel, 'directory']);
                    visit(file);
                } else {
                    entries.push([rel, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]);
                }
            }
        };

        visit(dir);
        return entries;
    };

    const generate = (options={}) => generateTheme({
        cwd      : root,
        baseTheme: 'theme-neo-dark',
        themeName: 'theme-acme',
        ...options
    });

    const refuseWithoutWrites = options => {
        const before = snapshot(root);

        expect(() => generate(options)).toThrow();
        expect(snapshot(root)).toEqual(before);
    };

    test.beforeEach(() => {
        root       = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'neo-create-theme-'));
        engineRoot = path.join(root, 'node_modules/neo.mjs');
        cssRoot    = path.join(root, 'resources/css');

        write(path.join(root, 'package.json'), JSON.stringify({
            name        : 'theme-consumer-fixture',
            version     : '1.0.0',
            dependencies: {'neo.mjs': '1.0.0'}
        }));
        fs.mkdirSync(engineRoot, {recursive: true});
        fs.copyFileSync(path.join(repoRoot, 'package.json'), path.join(engineRoot, 'package.json'));

        // Physical npm layout: the build must resolve from the consumer's actual package, not a symlink.
        for (const theme of ['theme-neo', 'theme-classic']) {
            fs.cpSync(path.join(repoRoot, 'resources/css', theme), path.join(engineRoot, 'resources/css', theme), {recursive: true});
        }

        // Every shipped theme declares a light and a dark class, so `theme-neo-dark` is planted as a single-class base,
        // the shape a workspace or package theme may still have
        write(path.join(engineRoot, 'resources/css/theme-neo-dark/Global.css'),
            ':where(:root:has(> .neo-theme-neo-dark), .neo-theme-neo-dark) {\n    --neo-color-scheme: dark;\n}\n\n' +
            ':where(.neo-theme-neo-dark) {\n    --neo-core-fontfamily-sans: \'Source Sans 3\', sans-serif;\n    --neo-duration-fast       : 120ms;\n}\n');

        // The base's widget sheet is planted, so the generator's contract does not follow which packages moved to theme-base
        write(path.join(engineRoot, 'resources/css/theme-neo-dark/button/Base.css'), ':where(.neo-theme-neo-dark) {\n    --neo-button-background-color: #000;\n}\n');

        for (const sheet of ['Global.css', 'button/Base.css']) {
            fs.mkdirSync(path.dirname(path.join(engineRoot, 'resources/css/src', sheet)), {recursive: true});
            fs.copyFileSync(path.join(repoRoot, 'resources/css/src', sheet), path.join(engineRoot, 'resources/css/src', sheet));
        }
    });

    test.afterEach(() => {
        fs.rmSync(root, {recursive: true, force: true});
    });

    test('snapshots every base file, preserves selector weight, and leaves the base unchanged', () => {
        const base   = path.join(engineRoot, 'resources/css/theme-neo-dark'),
              before = snapshot(base);

        generate();

        const target = path.join(cssRoot, 'theme-acme'),
              after  = snapshot(target);

        expect(after.map(([file]) => file)).toEqual(before.map(([file]) => file));
        expect(read(path.join(target, 'Global.css'))).toContain(':where(.neo-theme-acme)');
        expect(read(path.join(target, 'Global.css'))).toMatch(/--neo-core-fontfamily-sans\s*:/);
        expect(read(path.join(target, 'Global.css'))).toMatch(/--neo-duration-fast\s*:\s*120ms/);
        expect(read(path.join(target, 'button/Base.css'))).toContain(':where(.neo-theme-acme)');
        expect(snapshot(base)).toEqual(before);
    });

    test("keeps a base theme's @font-face blocks after its variables, copied and with a new ramp", () => {
        const base = path.join(engineRoot, 'resources/css/theme-neo/Global.css'),
              ramp = {hue: 250, chroma: 0.1};

        write(base, `${read(base)}\n@font-face {\n    font-family: 'Source Sans 3';\n    src: url('../../resources/fonts/source-sans-3/source-sans-3-latin-normal.woff2') format('woff2');\n}\n`);

        generate({baseTheme: 'theme-neo'});
        generate({baseTheme: 'theme-neo', themeName: 'theme-acme-ramp', palette: Object.fromEntries(PALETTE_SLOTS.map(slot => [slot, ramp]))});

        for (const theme of ['theme-acme', 'theme-acme-ramp']) {
            const sheet = path.join(cssRoot, theme, 'Global.css'),
                  last  = postcss.parse(read(sheet)).nodes.filter(node => node.type !== 'comment').at(-1);

            expect(`@${last.name} ${last.first.value}`).toBe("@font-face 'Source Sans 3'");
            expect(findFaceViolations(sheet, true)).toEqual([])
        }
    });

    test('the noninteractive CLI produces a theme that the real consumer builder builds and maps', () => {
        test.setTimeout(60_000);

        execFileSync(process.execPath, [createPath, '--name', 'theme-acme', '--base', 'theme-neo-dark', '--noquestions'], {
            cwd: root, encoding: 'utf8', stdio: 'pipe'
        });
        execFileSync(process.execPath, [buildPath, '-n', '-e', 'dev', '-t', 'theme-acme'], {
            cwd: root, encoding: 'utf8', stdio: 'pipe'
        });

        const distRoot   = path.join(root, 'dist/development/css'),
              global     = read(path.join(distRoot, 'theme-acme/Global.css')),
              button     = read(path.join(distRoot, 'theme-acme/button/Base.css')),
              structural = read(path.join(distRoot, 'src/Global.css')),
              map        = JSON.parse(read(path.join(root, 'resources/theme-map.json')));

        expect(global).toContain(':where(.neo-theme-acme)');
        expect(global).toMatch(/--neo-color-scheme\s*:\s*dark/);
        expect(global).toMatch(/--neo-core-fontfamily-sans\s*:/);
        expect(global).not.toContain('.neo-theme-neo-dark');
        expect(global).toMatch(/--neo-duration-fast\s*:\s*120ms/);
        expect(structural).toMatch(/--neo-duration-fast\s*:\s*0ms/);
        expect(structural).not.toMatch(/--neo-duration-fast\s*:\s*120ms/);
        const scope = postcss.parse(button).nodes.find(node => node.name === 'layer' && node.nodes).first;
        expect(scope.name).toBe('scope');
        expect(scope.params).toBe('(.neo-theme-acme) to (:is(.neo-theme-acme, .neo-theme-dark, .neo-theme-light, .neo-theme-neo-dark, .neo-theme-neo-light))');
        expect(scope.first.selector).toBe(':where(:scope.neo-theme-acme), :where(.neo-theme-scope)');
        expect(scope.first.first.prop).toBe('--neo-button-background-color');
        expect(map.Neo.Global).toContain('theme-acme');
        expect(map.Neo.button.Base).toEqual(expect.arrayContaining(['src', 'theme-acme']));
        expect(JSON.parse(read(path.join(root, 'dist/development/resources/theme-map.json')))).toEqual(map);
    });

    test('the installed generator resolves its build tools inside the installed Engine', () => {
        const installedPath = path.join(engineRoot, 'buildScripts/create/theme.mjs'),
              lock          = JSON.parse(read(path.join(repoRoot, 'package-lock.json'))),
              manifest      = JSON.parse(read(path.join(engineRoot, 'package.json'))),
              parsers       = ['postcss', 'postcss-selector-parser'],
              packages      = new Set(parsers);

        expect(manifest.dependencies).toBeUndefined();
        for (const name of parsers) expect(manifest.devDependencies[name]).toBeTruthy();

        // The generator and the relative modules it imports, as the installed Engine ships them
        const collectRelativeImports = entryRelative => {
            const visited = new Set(),
                  queue   = [entryRelative];

            while (queue.length) {
                const current = queue.shift();

                if (visited.has(current)) continue;
                visited.add(current);

                const source = read(path.join(repoRoot, current));

                for (const match of source.matchAll(/\bfrom\s+['"](\.[^'"]+)['"]/g)) {
                    const resolved = path.relative(
                        repoRoot,
                        path.resolve(path.dirname(path.join(repoRoot, current)), match[1])
                    ).replaceAll('\\', '/');

                    visited.has(resolved) || queue.push(resolved);
                }
            }

            return [...visited];
        };

        for (const relative of collectRelativeImports('buildScripts/create/theme.mjs')) {
            fs.mkdirSync(path.dirname(path.join(engineRoot, relative)), {recursive: true});
            fs.copyFileSync(path.join(repoRoot, relative), path.join(engineRoot, relative));
        }

        // The scaffolder installs Engine development tools in this nested package. Keep the
        // fixture physical and limited to the parsers' graph so repository resolution cannot help.
        for (const name of packages) {
            const relative = `node_modules/${name}`,
                  metadata = lock.packages[relative];

            for (const dependency of Object.keys({...metadata.dependencies, ...metadata.peerDependencies})) {
                if (!metadata.peerDependenciesMeta?.[dependency]?.optional) packages.add(dependency);
            }

            const source = path.join(repoRoot, relative);

            fs.cpSync(source, path.join(engineRoot, relative), {
                recursive  : true,
                dereference: true,
                filter     : file => !path.relative(source, file).split(path.sep).includes('node_modules')
            });
        }

        expect(snapshot(root).some(([, kind]) => kind === 'link')).toBe(false);

        execFileSync(process.execPath, [installedPath, '--name', 'theme-acme', '--base', 'theme-neo-dark', '--noquestions'], {
            cwd: root, encoding: 'utf8', stdio: 'pipe'
        });

        expect(read(path.join(cssRoot, 'theme-acme/Global.css'))).toContain(':where(.neo-theme-acme)');
        expect(read(path.join(cssRoot, 'theme-acme/button/Base.css'))).toContain(':where(.neo-theme-acme)');
    });

    for (const baseTheme of shippedThemes) {
        test(`every ${baseTheme} sheet keeps its shape with only its theme classes retargeted`, () => {
            const base = path.join(engineRoot, 'resources/css', baseTheme);
            fs.cpSync(path.join(repoRoot, 'resources/css', baseTheme), base, {recursive: true});
            generate({baseTheme});

            const target    = path.join(cssRoot, 'theme-acme'),
                  entries   = folder => snapshot(folder).map(([file]) => file).filter(file => file.endsWith('.css')),
                  originals = entries(base),
                  // One class becomes the new theme's class; a folder that declares a light and a dark class keeps each scheme suffix
                  classes   = extractThemeClasses(read(path.join(base, 'Global.css'))),
                  retarget  = new Map(classes.map(name => [
                      name,
                      classes.length === 1 ? 'neo-theme-acme' : `neo-theme-acme-${name.match(/(light|dark)$/)[1]}`
                  ]));

            expect(originals.length).toBeGreaterThan(0);
            expect(classes.length).toBeGreaterThan(0);
            expect(entries(target)).toEqual(originals);

            const motionRoles = new Set([
                '--neo-duration-fast', '--neo-duration-base', '--neo-duration-panel', '--neo-duration-stage',
                '--neo-duration-stagger', '--neo-ease-out', '--neo-ease-in'
            ]);
            const declarations = postcss.parse(read(path.join(target, 'Global.css')));

            for (const name of retarget.values()) {
                const declared = new Set();
                declarations.walkRules(rule => {
                    if (rule.selector.includes(`.${name}`)) {
                        rule.each(node => {
                            if (node.type === 'decl' && motionRoles.has(node.prop)) declared.add(node.prop);
                        });
                    }
                });
                expect(declared, `${baseTheme}: ${name} motion roles`).toEqual(motionRoles);
            }

            for (const entry of originals) {
                expect(cssShape(read(path.join(target, entry))), `${baseTheme}/${entry}`).toEqual(
                    cssShape(read(path.join(base, entry)), retarget)
                );
            }
        });
    }

    // A consumer whose name merely contains `neo.mjs` is still a consumer: only the exact name marks the Engine
    for (const consumer of ['theme-consumer-fixture', 'neo.mjs-demo']) {
        test(`lists installed, declaring-package and workspace themes once for ${consumer}, without admitting unrelated packages`, () => {
            for (const theme of shippedThemes) {
                fs.cpSync(path.join(repoRoot, 'resources/css', theme), path.join(engineRoot, 'resources/css', theme), {recursive: true});
            }

            write(path.join(root, 'package.json'), JSON.stringify({
                name        : consumer,
                version     : '1.0.0',
                dependencies: {'neo.mjs': '1.0.0', '@fixture/skin': '1.0.0', 'plain-skin': '1.0.0'}
            }));
            write(path.join(root, 'node_modules/@fixture/skin/package.json'), JSON.stringify({name: '@fixture/skin', neo: {css: 'skin'}}));
            write(path.join(root, 'node_modules/@fixture/skin/skin/theme-package/Global.css'), ':root .neo-theme-package { --fixture: package; }');
            write(path.join(cssRoot, 'theme-workspace/Global.css'), ':root .neo-theme-workspace { --fixture: workspace; }');
            write(path.join(cssRoot, 'theme-neo-dark/Global.css'), ':where(.neo-theme-neo-dark) { --fixture: duplicate; }');
            write(path.join(cssRoot, 'theme-base/button/Base.css'), '[class*="neo-theme-"] { --fixture: shared; }');
            write(path.join(cssRoot, 'theme-unmapped/Global.css'), ':root { --fixture: no-theme-class; }');
            write(path.join(cssRoot, 'theme-fake'), 'not a folder');

            for (const name of ['plain-skin', 'unlisted-skin']) {
                const pkg = path.join(root, 'node_modules', name);
                write(path.join(pkg, 'package.json'), JSON.stringify({name, ...(name === 'unlisted-skin' ? {neo: {css: 'skin'}} : {})}));
                write(path.join(pkg, 'skin/theme-ignored/Global.css'), ':root .neo-theme-ignored { --fixture: ignored; }');
            }

            // `theme-neo-dark` is the single-class base `beforeEach` plants in the installed Engine
            expect(listThemes(root)).toEqual([...new Set([...shippedThemes, 'theme-neo-dark', 'theme-package', 'theme-workspace'])].sort());
        });
    }

    test('inside the Engine, named exactly neo.mjs, only its own themes are listed', () => {
        write(path.join(root, 'package.json'), JSON.stringify({name: 'neo.mjs', version: '1.0.0', dependencies: {'@fixture/skin': '1.0.0'}}));
        write(path.join(root, 'node_modules/@fixture/skin/package.json'), JSON.stringify({name: '@fixture/skin', neo: {css: 'skin'}}));
        write(path.join(root, 'node_modules/@fixture/skin/skin/theme-package/Global.css'), ':root .neo-theme-package { --fixture: package; }');
        write(path.join(cssRoot, 'theme-engine/Global.css'), ':root .neo-theme-engine { --fixture: engine; }');
        write(path.join(cssRoot, 'theme-base/button/Base.css'), '[class*="neo-theme-"] { --fixture: base; }');

        expect(listThemes(root)).toEqual(['theme-engine']);
    });

    test('retargets mapped non-theme-* and dual-scheme base folders with one selectable-folder policy and prints the destination\'s actual classes', () => {
        write(path.join(engineRoot, 'resources/css/brand_v2/Global.css'), ':where(.neo-theme-brand) { --brand: 1; }');
        write(path.join(engineRoot, 'resources/css/brand_v2/button/Base.css'), ':where(.neo-theme-brand) { --button-gap: 4px; }');
        write(path.join(engineRoot, 'resources/css/split_widgets/button/Base.css'), ':where(.neo-theme-brand) { --button-pad: 8px; }');
        write(path.join(engineRoot, 'resources/css/shared-neo/Global.css'), [
            '.neo-theme-neo-light { --neo-color-scheme: light; }',
            '.neo-theme-neo-dark  { --neo-color-scheme: dark; }'
        ].join('\n'));
        write(path.join(engineRoot, 'resources/css/theme-base/button/Base.css'), '[class*="neo-theme-"] { --shared: 1; }');
        write(path.join(engineRoot, 'resources/theme-map.json'), JSON.stringify({
            themes: {
                'neo-theme-brand'    : ['brand_v2', 'split_widgets'],
                'neo-theme-neo-dark' : ['shared-neo', 'theme-neo-dark'],
                'neo-theme-neo-light': ['shared-neo']
            }
        }));

        expect(listThemes(root)).toContain('brand_v2');
        expect(listThemes(root)).toContain('shared-neo');
        expect(listThemes(root)).not.toContain('split_widgets');
        expect(listThemes(root)).not.toContain('theme-base');

        refuseWithoutWrites({baseTheme: 'split_widgets'});
        refuseWithoutWrites({baseTheme: 'theme-base'});
        refuseWithoutWrites({themeName: 'theme-base'});

        generate({baseTheme: 'brand_v2', themeName: 'theme-acme'});
        expect(read(path.join(cssRoot, 'theme-acme/Global.css'))).toContain(':where(.neo-theme-acme)');
        expect(read(path.join(cssRoot, 'theme-acme/button/Base.css'))).toContain(':where(.neo-theme-acme)');

        const dualOut = execFileSync(
            process.execPath,
            [createPath, '--name', 'theme-dual', '--base', 'shared-neo', '--noquestions'],
            {cwd: root, encoding: 'utf8', stdio: 'pipe'}
        );

        expect(read(path.join(cssRoot, 'theme-dual/Global.css'))).toContain('.neo-theme-dual-light');
        expect(read(path.join(cssRoot, 'theme-dual/Global.css'))).toContain('.neo-theme-dual-dark');
        expect(dualOut).toContain('"neo-theme-dual-dark"');
        expect(dualOut).toContain('"neo-theme-dual-light"');
        expect(dualOut).not.toContain('"neo-theme-dual"');
    });

    test('noninteractive CLI requires both flags and refuses incomplete input without writes or a prompt', () => {
        const before = snapshot(root);

        for (const args of [[], ['--name', 'theme-acme'], ['--base', 'theme-neo-dark']]) {
            const result = spawnSync(process.execPath, [createPath, '--noquestions', ...args], {
                cwd: root, encoding: 'utf8', timeout: 5000
            });

            expect(result.error).toBeUndefined();
            expect(result.signal).toBeNull();
            expect(result.status).toBeGreaterThan(0);
            expect(snapshot(root)).toEqual(before);
        }
    });

    test('declared packages extend the base and sparse workspace files win without dropping engine files', () => {
        const packageRoot = path.join(root, 'node_modules/@fixture/skin'),
              packageCss  = path.join(packageRoot, 'skin'),
              button      = read(path.join(engineRoot, 'resources/css/theme-neo-dark/button/Base.css'));

        write(path.join(root, 'package.json'), JSON.stringify({
            name        : 'theme-consumer-fixture',
            version     : '1.0.0',
            dependencies: {'neo.mjs': '1.0.0', '@fixture/skin': '1.0.0', 'plain-skin': '1.0.0'}
        }));
        write(path.join(packageRoot, 'package.json'), JSON.stringify({name: '@fixture/skin', neo: {css: 'skin'}}));
        write(path.join(packageCss, 'theme-neo-dark/button/Base.css'), button + '\n:where(.neo-theme-neo-dark) { --fixture-layer: package; }\n');
        write(path.join(packageCss, 'theme-neo-dark/apps/fixture/Widget.css'), ':where(.neo-theme-neo-dark) { --fixture-widget: package; }\n');
        write(path.join(cssRoot, 'theme-neo-dark/button/Base.css'), button + '\n:where(.neo-theme-neo-dark) { --fixture-layer: workspace; }\n');

        for (const name of ['plain-skin', 'unlisted-skin']) {
            const pkg = path.join(root, 'node_modules', name);
            write(path.join(pkg, 'package.json'), JSON.stringify({name, ...(name === 'unlisted-skin' ? {neo: {css: 'skin'}} : {})}));
            write(path.join(pkg, 'skin/theme-neo-dark/Ignored.css'), ':where(.neo-theme-neo-dark) { --ignored: true; }\n');
        }

        generate();

        const target = path.join(cssRoot, 'theme-acme');

        expect(read(path.join(target, 'button/Base.css'))).toContain('--fixture-layer: workspace');
        expect(read(path.join(target, 'button/Base.css'))).not.toContain('--fixture-layer: package');
        expect(read(path.join(target, 'apps/fixture/Widget.css'))).toContain(':where(.neo-theme-acme)');
        expect(fs.existsSync(path.join(target, 'Global.css'))).toBe(true);
        expect(fs.existsSync(path.join(target, 'Ignored.css'))).toBe(false);
    });

    test('renames selector classes without changing class-looking literals, assets or nesting', () => {
        const base      = path.join(engineRoot, 'resources/css/theme-literals'),
              assetName = 'icon.neo-theme-literals.svg',
              asset     = '<svg xmlns="http://www.w3.org/2000/svg"><title>.neo-theme-literals</title></svg>';

        write(path.join(base, assetName), asset);
        write(path.join(base, 'Global.css'), [
            ':where(.neo-theme-literals) {',
            '    content: ".neo-theme-literals";',
            '    --quoted-theme: ".neo-theme-literals";',
            '    --raw-theme: .neo-theme-literals;',
            `    background-image: url("./${assetName}");`,
            '    & > .fixture-glyph { --nested: true; }',
            '}',
            '.neo-theme-literals[data-theme=".neo-theme-literals"] { outline: 0; }',
            '.scope {',
            '    &.neo-theme-literals .fixture-glyph { --scoped: true; }',
            '}'
        ].join('\n'));

        generate({baseTheme: 'theme-literals'});

        const target       = path.join(cssRoot, 'theme-acme'),
              ast          = postcss.parse(read(path.join(target, 'Global.css'))),
              declarations = new Map(),
              selectors    = [];

        ast.walkDecls(declaration => declarations.set(declaration.prop, declaration.value));
        ast.walkRules(rule => selectors.push(rule.selector));

        expect(selectors).toEqual([
            ':where(.neo-theme-acme)',
            '& > .fixture-glyph',
            '.neo-theme-acme[data-theme=".neo-theme-literals"]',
            '.scope',
            '&.neo-theme-acme .fixture-glyph'
        ]);
        expect(declarations.get('content')).toBe('".neo-theme-literals"');
        expect(declarations.get('--quoted-theme')).toBe('".neo-theme-literals"');
        expect(declarations.get('--raw-theme')).toBe('.neo-theme-literals');
        expect(declarations.get('background-image')).toContain(`./${assetName}`);
        expect(read(path.join(target, assetName))).toBe(asset);
        expect(fs.existsSync(path.join(target, 'icon.neo-theme-acme.svg'))).toBe(false);
    });

    test('rejects invalid base and destination names before writing', () => {
        for (const themeName of ['../escape', 'neo-theme-acme', 'theme-', 'theme-acme/nested', 'theme-acme space']) {
            refuseWithoutWrites({themeName});
        }

        refuseWithoutWrites({baseTheme: '../theme-neo-dark'});
    });

    test('refuses missing bases and self-extension without materializing a destination', () => {
        refuseWithoutWrites({baseTheme: 'theme-missing'});
        refuseWithoutWrites({themeName: 'theme-neo-dark'});
    });

    test('refuses existing local and installed destinations without overwriting either', () => {
        write(path.join(cssRoot, 'theme-acme/keep.txt'), 'caller-owned');

        refuseWithoutWrites({});
        refuseWithoutWrites({themeName: 'theme-classic'});
    });

    test('rejects a symlink within a base tree before copying any files', () => {
        const secret = path.join(root, 'outside.css');

        write(secret, ':root { --outside: untouched; }\n');
        fs.symlinkSync(secret, path.join(engineRoot, 'resources/css/theme-neo-dark/linked.css'));

        refuseWithoutWrites({});
    });

    test('rejects symlink destination ancestry without writing through it', () => {
        const outside = path.join(root, 'outside-css');

        fs.mkdirSync(outside);
        fs.mkdirSync(path.dirname(cssRoot), {recursive: true});
        fs.symlinkSync(outside, cssRoot, 'dir');

        refuseWithoutWrites({});
        expect(fs.readdirSync(outside)).toEqual([]);
    });

    test('also generates from an engine checkout without an installed neo package', () => {
        fs.cpSync(path.join(engineRoot, 'resources/css'), cssRoot, {recursive: true});
        fs.copyFileSync(path.join(repoRoot, 'package.json'), path.join(root, 'package.json'));
        fs.rmSync(path.join(root, 'node_modules'), {recursive: true});

        generate({baseTheme: 'theme-classic'});

        const target = path.join(cssRoot, 'theme-acme');

        expect(read(path.join(target, 'button/Base.css'))).toContain(':where(.neo-theme-acme-light)');
        expect(read(path.join(target, 'button/Base.css'))).toContain(':where(.neo-theme-acme-dark)');
        expect(extractThemeClasses(read(path.join(target, 'Global.css'))).sort()).toEqual(['neo-theme-acme-dark', 'neo-theme-acme-light']);
    });

    test('scaffolds 7x11 OKLCH palette ramps with shared grade lightness and explicit zero, in-gamut and high-chroma controls', () => {
        const customLadder = [0.982, 0.955, 0.872, 0.786, 0.696, 0.608, 0.540, 0.466, 0.386, 0.276, 0.164],
              palette      = {
                  neutral: {hue: 270, chroma: 0},     // explicit neutral/zero-chroma control
                  info   : {hue: 240, chroma: 0.008}, // explicit already in-gamut control across all 11 grades
                  brand  : {hue: 161, chroma: 0.35},  // explicit high-chroma out-of-gamut control
                  accent : {hue: 267, chroma: 0.19},
                  danger : {hue: 26,  chroma: 0.20},
                  warning: {hue: 70,  chroma: 0.15},
                  success: {hue: 150, chroma: 0.17}
              };

        // Direct unit controls on fitOklchChromaToSrgb before full Global.css emission
        const zeroControl    = fitOklchChromaToSrgb(0.608, 0, 270),
              inGamutControl = fitOklchChromaToSrgb(0.608, 0.042, 240),
              clippedControl = fitOklchChromaToSrgb(0.955, 0.35, 161);

        expect(zeroControl.clamped).toBe(false);
        expect(zeroControl.chroma).toBe(0);
        expect(zeroControl.linearRgb[0]).toBeCloseTo(zeroControl.linearRgb[1], 12);
        expect(zeroControl.linearRgb[1]).toBeCloseTo(zeroControl.linearRgb[2], 12);

        expect(inGamutControl.clamped).toBe(false);
        expect(inGamutControl.chroma).toBe(0.042);

        expect(oklchToUnclampedLinearSrgb(0.955, 0.35, 161).some(ch => ch < 0 || ch > 1)).toBe(true);
        expect(clippedControl.clamped).toBe(true);
        expect(clippedControl.lightness).toBe(0.955);
        expect(clippedControl.hue).toBe(161);
        expect(clippedControl.chroma).toBeGreaterThan(0);
        expect(clippedControl.chroma).toBeLessThan(0.35);

        let diagnostics = null;

        generate({
            baseTheme    : 'theme-neo',
            themeName    : 'theme-studio',
            palette,
            lightness    : customLadder,
            onDiagnostics: report => { diagnostics = report; }
        });

        const globalCss   = read(path.join(cssRoot, 'theme-studio/Global.css')),
              gamutReport = verifySerializedPaletteGamut(globalCss, LINEAR_SRGB_GAMUT_TOLERANCE);

        expect(gamutReport.checked).toBe(77);
        expect(diagnostics).not.toBeNull();
        expect(diagnostics.failures).toEqual([]);
        expect(diagnostics.palettes).toEqual([
            'neo-theme-studio-light (light)',
            'neo-theme-studio-dark (dark)'
        ]);

        // Sibling theme whose slug extends theme-studio must not leak into theme-studio's isolated diagnostics
        generate({
            baseTheme: 'theme-neo',
            themeName: 'theme-studio-pro',
            palette  : {
                ...palette,
                accent: {hue: 142, chroma: 0.058}
            }
        });

        const isolatedStudio = inspectGeneratedThemePalette({
            cwd      : root,
            roots    : [path.join(engineRoot, 'resources/css'), cssRoot],
            themeName: 'theme-studio'
        });

        expect(isolatedStudio.allFailures.some(line => line.includes('theme-studio-pro'))).toBe(true);
        expect(isolatedStudio.failures).toEqual([]);
        expect(isolatedStudio.palettes).toEqual([
            'neo-theme-studio-light (light)',
            'neo-theme-studio-dark (dark)'
        ]);

        const paletteProp = (slot, grade) => '--' + ['neo', 'palette', slot, grade].join('-');

        for (let index = 0; index < PALETTE_GRADES.length; index++) {
            const grade    = PALETTE_GRADES[index],
                  expected = customLadder[index];

            for (const slot of PALETTE_SLOTS) {
                const entry = gamutReport.entries.get(paletteProp(slot, grade));

                expect(entry, `missing ${slot}-${grade}`).toBeDefined();
                expect(entry.lightness).toBe(expected);

                for (const channel of entry.linearRgb) {
                    expect(channel).toBeGreaterThanOrEqual(-LINEAR_SRGB_GAMUT_TOLERANCE);
                    expect(channel).toBeLessThanOrEqual(1 + LINEAR_SRGB_GAMUT_TOLERANCE);
                }
            }

            expect(gamutReport.entries.get(paletteProp('neutral', grade)).chroma).toBe(0);
            expect(gamutReport.entries.get(paletteProp('info', grade)).chroma).toBe(0.008);
        }

        expect(gamutReport.entries.get('--neo-palette-brand-50').chroma).toBeLessThan(0.35);
        expect(gamutReport.entries.get('--neo-palette-brand-100').chroma).toBeLessThan(0.35);
        expect(globalCss).toContain('.neo-theme-studio-light {--neo-color-scheme: light}');
        expect(globalCss).toContain('.neo-theme-studio-dark  {--neo-color-scheme: dark}');
        expect(globalCss).toMatch(/--neo-palette-white\s*:\s*#fff/);
        expect(globalCss).toMatch(/--neo-palette-shade-3\s*:/);
        expect(globalCss).toMatch(/--neo-color-background-canvas\s*:/);
        expect(globalCss).toMatch(/--neo-duration-fast\s*:\s*120ms/);
    });

    test('distinguishes unclamped linear-sRGB gamut checks from display-clipped RGB and surfaces remaining role-contrast failures on CLI', () => {
        test.setTimeout(60_000);

        // Display-clipped parseColor clamps RGB to [0, 1] and cannot detect an out-of-gamut oklch() value;
        // oklchToUnclampedLinearSrgb and verifySerializedPaletteGamut reject it directly.
        const outOfGamutCss = 'oklch(0.960 0.310 161.0)',
              clippedParsed = parseColor(outOfGamutCss),
              unclamped     = oklchToUnclampedLinearSrgb(0.96, 0.31, 161);

        expect(clippedParsed).not.toBeNull();
        expect(clippedParsed.rgba.slice(0, 3).every(ch => ch >= 0 && ch <= 1)).toBe(true);
        expect(unclamped.some(ch => ch < -LINEAR_SRGB_GAMUT_TOLERANCE || ch > 1 + LINEAR_SRGB_GAMUT_TOLERANCE)).toBe(true);

        const tamperedGlobal = read(path.join(repoRoot, 'resources/css/theme-neo/Global.css'))
            .replace(/--neo-palette-brand-100\s*:\s*oklch\([^)]+\)/, `--neo-palette-brand-100          : ${outOfGamutCss}`);

        expect(() => verifySerializedPaletteGamut(tamperedGlobal, LINEAR_SRGB_GAMUT_TOLERANCE)).toThrow(/exceeds sRGB in unclamped linear-sRGB/);

        // Real OKLCH lightness != luminance case on the stock theme-neo ladder: green-hue accent (142 deg)
        // fits sRGB at every grade yet lands at 4.40:1 (< 4.5:1) for text-accent on background-accent-subtle —
        // scaffold writes editable Global.css AND surfaces the exact [pair] contrast failure for the author.
        const cliOut = execFileSync(process.execPath, [
            createPath,
            '--name', 'theme-lowcontrast',
            '--base', 'theme-neo',
            '--noquestions',
            '--slot', 'neutral=95,0.012',
            '--slot', 'accent=142,0.058',
            '--slot', 'brand=78,0.140',
            '--slot', 'danger=26,0.200',
            '--slot', 'warning=52,0.150',
            '--slot', 'success=150,0.160',
            '--slot', 'info=235,0.130'
        ], {cwd: root, encoding: 'utf8', stdio: 'pipe'});

        const emittedPath = path.join(cssRoot, 'theme-lowcontrast/Global.css'),
              emittedCss  = read(emittedPath);

        expect(fs.existsSync(emittedPath)).toBe(true);
        expect(verifySerializedPaletteGamut(emittedCss, LINEAR_SRGB_GAMUT_TOLERANCE).checked).toBe(77);
        expect(cliOut).toContain('Palette contrast warnings');
        expect(cliOut).toContain('[pair] resources/css/theme-lowcontrast/Global.css .neo-theme-lowcontrast-light (light) --neo-color-text-accent on --neo-color-background-accent-subtle');

        const guardCheck = inspectThemePalettes({
            baseColoursAllowed: {},
            cssRoots          : [path.join(engineRoot, 'resources/css'), cssRoot],
            root
        });

        expect(guardCheck.failures.some(line => line.includes('theme-lowcontrast/Global.css') && line.includes('[pair]'))).toBe(true);
    });

    test('scaffolds via CLI --slot with Global.css only, lists light before dark, stays complete on theme-base, and keeps copy-only full snapshots', () => {
        test.setTimeout(60_000);

        expect(orderThemeClasses(['neo-theme-studio-dark', 'neo-theme-studio-light'])).toEqual([
            'neo-theme-studio-light',
            'neo-theme-studio-dark'
        ]);
        expect(orderThemeClasses(['neo-theme-cyberpunk'])).toEqual(['neo-theme-cyberpunk']);
        expect(orderThemeClasses(['neo-theme-b-dark', 'neo-theme-a-dark', 'neo-theme-a-light', 'neo-theme-b-light'])).toEqual([
            'neo-theme-a-light',
            'neo-theme-a-dark',
            'neo-theme-b-light',
            'neo-theme-b-dark'
        ]);

        const cliOut = execFileSync(process.execPath, [
            createPath,
            '--name', 'theme-studio',
            '--base', 'theme-neo',
            '--noquestions',
            '--slot', 'neutral=250,0.014',
            '--slot', 'accent=258,0.165',
            '--slot', 'brand=165,0.135',
            '--slot', 'danger=26,0.200',
            '--slot', 'warning=68,0.145',
            '--slot', 'success=150,0.160',
            '--slot', 'info=235,0.130'
        ], {cwd: root, encoding: 'utf8', stdio: 'pipe'});

        expect(cliOut).toContain('Palette check: PASS (neo-theme-studio-light (light), neo-theme-studio-dark (dark))');
        expect(cliOut).toContain('Add "neo-theme-studio-light", "neo-theme-studio-dark" to your application\'s neo-config.json themes array to select them.');

        const baseDir    = path.join(engineRoot, 'resources/css/theme-neo'),
              targetDir  = path.join(cssRoot, 'theme-studio'),
              globalPath = path.join(targetDir, 'Global.css'),
              files      = dir => snapshot(dir).filter(([, kind]) => kind !== 'directory').map(([file]) => file);

        // Palette mode emits Global.css only — zero copied examples/**, apps/**, or theme-neo widget overrides
        expect(files(targetDir)).toEqual(['Global.css']);
        expect(verifySerializedPaletteGamut(read(globalPath), LINEAR_SRGB_GAMUT_TOLERANCE).checked).toBe(77);

        // Verify the Global.css-only theme has zero unresolved Engine reads against src/ + theme-base/
        const censusRoot = path.join(root, 'census-css');
        fs.mkdirSync(censusRoot, {recursive: true});
        fs.symlinkSync(path.join(repoRoot, 'resources/css/src'),        path.join(censusRoot, 'src'));
        fs.symlinkSync(path.join(repoRoot, 'resources/css/theme-base'), path.join(censusRoot, 'theme-base'));
        fs.cpSync(targetDir, path.join(censusRoot, 'theme-studio'), {recursive: true});

        const census = collectThemeCensus({root: censusRoot});
        expect(census.themes['neo-theme-studio-light'].unresolved.engine).toEqual([]);
        expect(census.themes['neo-theme-studio-dark'].unresolved.engine).toEqual([]);

        // Copy-only mode (without --slot/--palette) still snapshots all base files and lists light before dark
        const copyOut = execFileSync(process.execPath, [
            createPath,
            '--name', 'theme-copy',
            '--base', 'theme-neo',
            '--noquestions'
        ], {cwd: root, encoding: 'utf8', stdio: 'pipe'});

        expect(files(path.join(cssRoot, 'theme-copy'))).toEqual(files(baseDir));
        expect(copyOut).toContain('Add "neo-theme-copy-light", "neo-theme-copy-dark" to your application\'s neo-config.json themes array to select them.');

        // Hand-edit one role in Global.css and build themes: the edited CSS compiles directly with no manifest or regeneration
        const edited = read(globalPath).replace('--neo-radius-medium               : 8px;', '--neo-radius-medium               : 2px;');
        fs.writeFileSync(globalPath, edited);

        execFileSync(process.execPath, [buildPath, '-n', '-e', 'dev', '-t', 'theme-studio'], {
            cwd: root, encoding: 'utf8', stdio: 'pipe'
        });

        const builtGlobal = read(path.join(root, 'dist/development/css/theme-studio/Global.css'));

        expect(builtGlobal).toMatch(/--neo-radius-medium\s*:\s*2px/);
        expect(builtGlobal).toContain('.neo-theme-studio-light');
        expect(builtGlobal).toContain('.neo-theme-studio-dark');
    });

    test('refuses malformed OKLCH ramp inputs before writing any partial theme', () => {
        const validPalette = {
            neutral: {hue: 270, chroma: 0.02},
            accent : {hue: 267, chroma: 0.18},
            brand  : {hue: 161, chroma: 0.16},
            danger : {hue: 26,  chroma: 0.19},
            warning: {hue: 70,  chroma: 0.14},
            success: {hue: 150, chroma: 0.16},
            info   : {hue: 240, chroma: 0.13}
        };

        // Missing slot
        const missingBrand = {...validPalette};
        delete missingBrand.brand;
        refuseWithoutWrites({baseTheme: 'theme-neo', themeName: 'theme-bad', palette: missingBrand});

        // Unknown slot
        refuseWithoutWrites({baseTheme: 'theme-neo', themeName: 'theme-bad', palette: {...validPalette, primary: {hue: 200, chroma: 0.1}}});

        // Negative chroma and out-of-range hue
        refuseWithoutWrites({baseTheme: 'theme-neo', themeName: 'theme-bad', palette: {...validPalette, accent: {hue: 267, chroma: -0.01}}});
        refuseWithoutWrites({baseTheme: 'theme-neo', themeName: 'theme-bad', palette: {...validPalette, accent: {hue: 400, chroma: 0.1}}});
        refuseWithoutWrites({baseTheme: 'theme-neo', themeName: 'theme-bad', palette: {...validPalette, accent: {hue: Number.NaN, chroma: 0.1}}});

        // Malformed lightness ladders (wrong length, non-descending, out of (0, 1), or without palette)
        refuseWithoutWrites({baseTheme: 'theme-neo', themeName: 'theme-bad', palette: validPalette, lightness: [0.9, 0.8, 0.7]});
        refuseWithoutWrites({
            baseTheme: 'theme-neo',
            themeName: 'theme-bad',
            palette  : validPalette,
            lightness: [0.985, 0.960, 0.875, 0.875, 0.700, 0.610, 0.544, 0.470, 0.390, 0.280, 0.168]
        });
        refuseWithoutWrites({
            baseTheme: 'theme-neo',
            themeName: 'theme-bad',
            palette  : validPalette,
            lightness: [1.0, 0.960, 0.875, 0.790, 0.700, 0.610, 0.544, 0.470, 0.390, 0.280, 0.168]
        });
        refuseWithoutWrites({
            baseTheme: 'theme-neo',
            themeName: 'theme-bad',
            lightness: [0.985, 0.960, 0.875, 0.790, 0.700, 0.610, 0.544, 0.470, 0.390, 0.280, 0.168]
        });

        // Base theme without 7x11 --neo-palette-* ramp
        write(path.join(cssRoot, 'theme-plain/Global.css'), '.neo-theme-plain { --neo-color-scheme: light; }\n');
        refuseWithoutWrites({baseTheme: 'theme-plain', themeName: 'theme-bad', palette: validPalette});

        // Malformed CLI --slot and --palette inputs leave workspace untouched
        const before = snapshot(root);

        for (const badArgs of [
            ['--name', 'theme-bad', '--base', 'theme-neo', '--noquestions', '--slot', 'accent=267'],
            ['--name', 'theme-bad', '--base', 'theme-neo', '--noquestions', '--palette', '{not-json']
        ]) {
            const res = spawnSync(process.execPath, [createPath, ...badArgs], {
                cwd: root, encoding: 'utf8', timeout: 5000
            });

            expect(res.status).toBeGreaterThan(0);
            expect(snapshot(root)).toEqual(before);
        }
    });

    test('round-trips per-grade hue and chroma arrays through --palette and rejects non-11 array lengths cleanly', () => {
        const
            ladder = [0.985, 0.96, 0.875, 0.79, 0.7, 0.61, 0.544, 0.47, 0.39, 0.28, 0.168],
            slots  = {
                neutral: {
                    chroma: [0.002, 0.004, 0.012, 0.021, 0.031, 0.04, 0.042, 0.04, 0.034, 0.022, 0.008],
                    hue   : [265, 266, 267, 268, 269, 270, 271, 272, 273, 274, 275]
                },
                accent: {
                    chroma: [0.004, 0.014, 0.045, 0.075, 0.1, 0.12, 0.115, 0.105, 0.09, 0.065, 0.035],
                    hue   : [262, 263, 264, 265, 266, 267, 268, 269, 270, 271, 272]
                },
                brand: {
                    chroma: [0.004, 0.014, 0.045, 0.075, 0.1, 0.12, 0.115, 0.105, 0.09, 0.065, 0.035],
                    hue   : [262, 263, 264, 265, 266, 267, 268, 269, 270, 271, 272]
                },
                danger: {
                    chroma: [0.004, 0.014, 0.045, 0.075, 0.095, 0.11, 0.105, 0.095, 0.08, 0.055, 0.03],
                    hue   : [22, 23, 24, 25, 25.5, 26, 26.5, 27, 28, 29, 30]
                },
                warning: {
                    chroma: [0.004, 0.014, 0.045, 0.075, 0.09, 0.085, 0.075, 0.065, 0.05, 0.035, 0.02],
                    hue   : [68, 69, 69.5, 70, 70, 70.5, 71, 71.5, 72, 72.5, 73]
                },
                success: {
                    chroma: [0.004, 0.014, 0.045, 0.075, 0.09, 0.085, 0.075, 0.065, 0.05, 0.035, 0.02],
                    hue   : [146, 147, 148, 149, 149.5, 150, 150.5, 151, 152, 153, 154]
                },
                info: {
                    chroma: [0.004, 0.014, 0.045, 0.075, 0.09, 0.085, 0.075, 0.065, 0.05, 0.035, 0.02],
                    hue   : [236, 237, 238, 239, 239.5, 240, 240.5, 241, 242, 243, 244]
                }
            },
            paletteFile = path.join(root, 'ramps.json');

        write(paletteFile, JSON.stringify({lightness: ladder, slots}));

        const res = spawnSync(process.execPath, [
            createPath, '--name', 'theme-roundtrip', '--base', 'theme-neo', '--noquestions', '--palette', paletteFile
        ], {cwd: root, encoding: 'utf8', timeout: 10000});

        expect(res.status, res.stderr).toBe(0);

        const
            generatedCss     = read(path.join(cssRoot, 'theme-roundtrip/Global.css')),
            generatedEntries = verifySerializedPaletteGamut(generatedCss, LINEAR_SRGB_GAMUT_TOLERANCE).entries;

        expect(generatedEntries.size).toBe(77);

        for (const [slot, ramp] of Object.entries(slots)) {
            PALETTE_GRADES.forEach((grade, index) => {
                const actual = generatedEntries.get(`--neo-palette-${slot}-${grade}`);

                expect(actual.lightness).toBeCloseTo(ladder[index], 4);
                expect(actual.chroma).toBeCloseTo(ramp.chroma[index], 4);
                expect(actual.hue).toBeCloseTo(ramp.hue[index], 3);
            });
        }

        const before = snapshot(root);

        for (const [slot, prop, values] of [
            ['neutral', 'hue',    ladder.slice(0, 10).map(() => 250)],
            ['accent',  'chroma', ladder.concat([0.05]).map(() => 0.1)]
        ]) {
            const badFile = path.join(root, `bad-${slot}-${prop}.json`);

            write(badFile, JSON.stringify({
                ...slots,
                [slot]: {...slots[slot], [prop]: values}
            }));

            const snapWithInput = snapshot(root),
                  badRes        = spawnSync(process.execPath, [
                      createPath, '--name', 'theme-bad-ramp', '--base', 'theme-neo', '--noquestions', '--palette', badFile
                  ], {cwd: root, encoding: 'utf8', timeout: 5000});

            expect(badRes.status).toBeGreaterThan(0);
            expect(badRes.stderr).toContain(slot);
            expect(badRes.stderr).toContain(prop);
            expect(badRes.stderr).toContain('11');
            expect(snapshot(root)).toEqual(snapWithInput);
        }

        expect(before.length).toBeGreaterThan(0);
    });
});
