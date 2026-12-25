import {test, expect}            from '@playwright/test';
import {execFileSync, spawnSync} from 'node:child_process';
import fs                        from 'node:fs';
import os                        from 'node:os';
import path                      from 'node:path';
import {fileURLToPath}           from 'node:url';

/**
 * What is asserted is the RULE — a function binding at module scope in a file that declares a class —
 * and the fact that the baseline ratchet fails both ways. Message text is not asserted.
 *
 * Two arms exist specifically because the census this guard replaced used a line-anchored grep and
 * this guard does not: `export function f() {}` has no `function` at line start, and
 * `const html = (strings, ...values) => {}` defeats a character-class param matcher. Both are real
 * shapes in `src/` today, and both were invisible to that census. If this guard is ever "simplified"
 * back to a regex, these two go red first, which is the point of naming them.
 */
test.describe('check-class-module-scope — logic stays where an override can reach it', () => {
    let findModuleScopeFunctions, diffAgainstBaseline, describeAddedHelpers;

    test.beforeAll(async () => {
        ({findModuleScopeFunctions, diffAgainstBaseline, describeAddedHelpers} =
            await import('../../../../../buildScripts/util/check-class-module-scope.mjs'));
    });

    test('reports classes beside the primary class at their declaration lines', () => {
        const file = 'src/Switcher.mjs';

        for (const [source, name, line] of [
            ['class HelperMenu {}\nexport default class Switcher {}', 'HelperMenu', 1],
            ['class Primary {}\nclass Helper {}\nexport default Neo.setupClass(Primary)', 'Helper', 2],
            ['export class Helper {}\nclass Primary {}\nexport default Primary', 'Helper', 1],
            ['class First {}\nclass Second {}', 'Second', 2]
        ]) {
            const findings = findModuleScopeFunctions(source, file),
                  {added}  = diffAgainstBaseline(findings, []);

            expect(findings).toEqual([{file, name: `class:${name}`, line}]);
            expect(describeAddedHelpers(added, findings)).toEqual([
                `  ${file}:${line} declares extra class ${name}. Move it to its own file.`
            ]);
            expect(diffAgainstBaseline([], added).burnedDown).toEqual(added)
        }
    });

    test('FIRES: a function declaration beside a class', () => {
        const findings = findModuleScopeFunctions(
            `import Base from '../core/Base.mjs';

function byWeight(a, b) {
    return a.weight - b.weight
}

class Container extends Base {}
`,
            'src/container/Base.mjs'
        );

        expect(findings).toHaveLength(1);
        expect(findings[0].name).toBe('byWeight');
        expect(findings[0].line).toBe(3)
    });

    test('FIRES: an arrow bound to a module-scope const beside a class', () => {
        const findings = findModuleScopeFunctions(
            `const toFlexFactor = value => value / 100;

class SortZone {}
`,
            'src/draggable/dashboard/SortZone.mjs'
        );

        expect(findings).toHaveLength(1);
        expect(findings[0].name).toBe('toFlexFactor')
    });

    test('FIRES: `export function`, which a line-anchored grep cannot see', () => {
        // The shape in the six src/ai/client/*Service.mjs files. An exported helper beside a class is
        // exactly as unreachable from a subclass as a private one — the rule is about override reach,
        // not visibility — so exporting it must not be an escape hatch.
        const findings = findModuleScopeFunctions(
            `export function registerDataServiceMethods(serviceMap, service) {}

class DataService {}
`,
            'src/ai/client/DataService.mjs'
        );

        expect(findings).toHaveLength(1);
        expect(findings[0].name).toBe('registerDataServiceMethods')
    });

    test('FIRES: an arrow whose rest parameter defeats a character-class matcher', () => {
        // `const html = (strings, ...values) => {…}` in src/functional/util/html.mjs. The census regex
        // required params matching [A-Za-z_, ]*, and `...` is neither.
        const findings = findModuleScopeFunctions(
            `class HtmlTemplate {}

const html = (strings, ...values) => new HtmlTemplate(strings, values);
`,
            'src/functional/util/html.mjs'
        );

        expect(findings).toHaveLength(1);
        expect(findings[0].name).toBe('html')
    });

    test('FIRES: destructuring a class into module-scope method bindings', () => {
        // Static methods re-bound at module scope through an ObjectPattern are detached function
        // references, one rename away from plain module-scope functions.
        const findings = findModuleScopeFunctions(
            `class Views extends Base {
    static e(config) { return config }
    static d(config) { return config }
    static btn(options) { return options }
}

export const {e, d, btn} = Views;
`,
            'src/view/Views.mjs'
        );

        expect(findings).toEqual([
            {file: 'src/view/Views.mjs', name: 'e', line: 7},
            {file: 'src/view/Views.mjs', name: 'd', line: 7},
            {file: 'src/view/Views.mjs', name: 'btn', line: 7}
        ])
    });

    test('FIRES: aliased and defaulted destructuring off a class', () => {
        const findings = findModuleScopeFunctions(
            `class Views {}

const {btn: makeBtn} = Views;
export const {e = fallback} = Views;
`,
            'src/view/Views.mjs'
        );

        expect(findings).toEqual([
            {file: 'src/view/Views.mjs', name: 'makeBtn', line: 3},
            {file: 'src/view/Views.mjs', name: 'e', line: 4}
        ])
    });

    test('FIRES: a single-member class alias, dotted and string-literal computed', () => {
        const findings = findModuleScopeFunctions(
            `import Base from '../core/Base.mjs';

class Views extends Base {}

const btn = Views.btn;
export const makeBtn = Views['btn'];
`,
            'src/view/Views.mjs'
        );

        expect(findings).toEqual([
            {file: 'src/view/Views.mjs', name: 'btn', line: 5},
            {file: 'src/view/Views.mjs', name: 'makeBtn', line: 6}
        ])
    });

    test('PASSES: aliasing the whole class keeps the method reachable through the class', () => {
        // `Alias.btn()` looks the method up on the class at call time, so the alias detaches nothing
        // — a subclass override, `Neo.overwrites` entry or old-name re-export keeps working through
        // it. Only bindings of the member itself are cut off from the class.
        expect(findModuleScopeFunctions(
            `import Base from '../core/Base.mjs';

class Views extends Base {}

const Alias = Views;
export const OldName = Views;
`,
            'src/view/Views.mjs'
        )).toEqual([])
    });

    test('PASSES: destructuring or member reads that do not name a same-file class', () => {
        // A plain config object and an imported helper are not class logic — neither can be
        // overridden through a subclass seam in the first place, so aliasing them stays legal.
        expect(findModuleScopeFunctions(
            `import ImportedHelper from './ImportedHelper.mjs';

const config = {foo: () => {}, bar: 1};

const {foo} = config;
const bar = ImportedHelper.bar;

class Manager {}
`,
            'src/manager/Base.mjs'
        )).toEqual([])
    });

    test('PASSES: constants and lookup tables at module scope', () => {
        // Nobody overrides data. This is the exemption the rule depends on staying narrow: if data at
        // module scope were convicted, every class file in the tree would be a violation.
        expect(findModuleScopeFunctions(
            `const livenessPollDefault = 15000;
const terminalStates = new Set(['Completed', 'Failed']);
const routes = {home: '/', learn: '/learn'};

class Manager {}
`,
            'src/manager/Base.mjs'
        )).toEqual([])
    });

    test('PASSES: a classless function module under src/util/, src/functional/, or src/ai/', () => {
        const source = `export function createTimelineRelays(owner) { return owner }
const helper = () => {};
export default () => true;
`;

        expect(findModuleScopeFunctions(source, 'src/util/TimelineRelays.mjs')).toEqual([]);
        expect(findModuleScopeFunctions(source, 'src/functional/useHelper.mjs')).toEqual([]);
        expect(findModuleScopeFunctions(source, 'src/ai/parseEnvelope.mjs')).toEqual([]);
        expect(findModuleScopeFunctions(source, 'src\\util\\TimelineRelays.mjs')).toEqual([])
    });

    test('FIRES: a classless function module under src/<pkg>/ (including nested src/<pkg>/util/)', () => {
        const source = `export function createTimelineRelays(owner) {
    return owner
}

const helper = () => true;
export default () => false;
`;

        const findings = findModuleScopeFunctions(source, 'src/gantt/TimelineRelays.mjs');

        expect(findings).toEqual([
            {file: 'src/gantt/TimelineRelays.mjs', name: 'createTimelineRelays', line: 1},
            {file: 'src/gantt/TimelineRelays.mjs', name: 'helper',               line: 5},
            {file: 'src/gantt/TimelineRelays.mjs', name: 'default',              line: 6}
        ]);

        // Nested package util folders must not bypass the top-level src/util/ rule.
        expect(findModuleScopeFunctions(source, 'src/gantt/util/TimelineRelays.mjs')).toHaveLength(3);
        expect(findModuleScopeFunctions(source, 'src\\gantt\\TimelineRelays.mjs')).toHaveLength(3)
    });

    test('FIRES: a classless function module under apps/ or examples/', () => {
        const source = `import PhysicsEngine from './PhysicsEngine.mjs';

const maxSteps = 8;

export function traceOrbit(body, path) {
    return maxSteps
}
`;

        expect(findModuleScopeFunctions(source, 'examples/worker/gravityDesk/canvas/trail.mjs'))
            .toEqual([{file: 'examples/worker/gravityDesk/canvas/trail.mjs', name: 'traceOrbit', line: 5}]);
        expect(findModuleScopeFunctions(`export const format = value => value;\n`, 'apps/portal/Util.mjs'))
            .toEqual([{file: 'apps/portal/Util.mjs', name: 'format', line: 1}]);

        for (const shape of ['function helper() {}', 'const helper = () => {};', 'export function helper() {}', 'export const helper = () => {};']) {
            expect(findModuleScopeFunctions(`${shape}\n`, 'examples/worker/canvas/helper.mjs'), shape)
                .toEqual([{file: 'examples/worker/canvas/helper.mjs', name: 'helper', line: 1}])
        }

        // HTML-loaded page scripts under resources/ are scanned like any module: a helper fires, a bare listener binds nothing.
        expect(findModuleScopeFunctions(`export function helper() {}\n`, 'examples/worker/gravityDesk/resources/helper.mjs'))
            .toEqual([{file: 'examples/worker/gravityDesk/resources/helper.mjs', name: 'helper', line: 1}]);
        expect(findModuleScopeFunctions(`window.addEventListener('pagehide', () => {});\n`, 'examples/worker/gravityDesk/resources/deskHost.mjs'))
            .toEqual([])
    });

    test('PASSES: the exported onStart of a classless entry module, and nothing else in it', () => {
        expect(findModuleScopeFunctions(`export const onStart = () => Neo.app({mainView: Viewport});\n`, 'examples/gantt/basic/app.mjs')).toEqual([]);
        expect(findModuleScopeFunctions(`export function onStart() {}\n`, 'apps/portal/canvas.mjs')).toEqual([]);

        // A helper beside the hook is still a helper.
        expect(findModuleScopeFunctions(
            `const resolveCompanionOwnerApp = () => null;\nexport const onStart = () => {};\n`,
            'examples/stateProvider/advanced/app.mjs'
        )).toEqual([{file: 'examples/stateProvider/advanced/app.mjs', name: 'resolveCompanionOwnerApp', line: 1}]);

        // The loader reads the named export only: an unexported or default hook, or one beside a class, is a helper.
        expect(findModuleScopeFunctions(`const onStart = () => {};\n`, 'examples/gantt/basic/app.mjs')).toHaveLength(1);
        expect(findModuleScopeFunctions(`export default function onStart() {}\n`, 'examples/gantt/basic/app.mjs')).toHaveLength(1);
        expect(findModuleScopeFunctions(
            `class Viewport {}\nexport const onStart = () => {};\nexport default Viewport;\n`,
            'examples/gantt/basic/Viewport.mjs'
        )).toEqual([{file: 'examples/gantt/basic/Viewport.mjs', name: 'onStart', line: 2}]);

        // Only apps/ and examples/ have entry modules: the src/ guard keeps catching an onStart helper.
        expect(findModuleScopeFunctions(`export const onStart = () => 1;\n`, 'src/gantt/helper.mjs'))
            .toEqual([{file: 'src/gantt/helper.mjs', name: 'onStart', line: 1}])
    });

    test('PASSES: an onStart exported through a local specifier, and nothing else in the module', () => {
        expect(findModuleScopeFunctions(`const onStart = () => 1;\nconst helper = () => 2;\nexport {onStart};\n`, 'apps/demo/worker.mjs'))
            .toEqual([{file: 'apps/demo/worker.mjs', name: 'helper', line: 2}]);
        expect(findModuleScopeFunctions(`function activate() {}\nconst helper = () => 2;\nexport {activate as onStart};\n`, 'apps/demo/worker.mjs'))
            .toEqual([{file: 'apps/demo/worker.mjs', name: 'helper', line: 2}]);

        // A local onStart exported under another name, or a re-export from another module, exempts nothing here.
        expect(findModuleScopeFunctions(`const onStart = () => 1;\nexport {onStart as start};\n`, 'apps/demo/worker.mjs'))
            .toEqual([{file: 'apps/demo/worker.mjs', name: 'onStart', line: 1}]);
        expect(findModuleScopeFunctions(`const helper = () => 2;\nexport {onStart} from './entry.mjs';\n`, 'apps/demo/worker.mjs'))
            .toEqual([{file: 'apps/demo/worker.mjs', name: 'helper', line: 1}])
    });

    test('PASSES: barrels, bootstrap modules, and constant/symbol tables', () => {
        expect(findModuleScopeFunctions(
            `export {default as Container} from './Container.mjs';\nexport * from './column/_export.mjs';\n`,
            'src/gantt/_export.mjs'
        )).toEqual([]);
        expect(findModuleScopeFunctions(
            `export function sneaky() {}\n`,
            'src/gantt/_export.mjs'
        )).toEqual([{file: 'src/gantt/_export.mjs', name: 'sneaky', line: 1}]);

        expect(findModuleScopeFunctions(
            `export const isDescriptor = Symbol.for('Neo.isDescriptor');\nexport const DEFAULTS = Object.freeze({size: 1});\n`,
            'src/core/ConfigSymbols.mjs'
        )).toEqual([]);

        for (const bootstrap of ['src/Neo.mjs', 'src/MicroLoader.mjs', 'src/DefaultConfig.mjs']) {
            expect(findModuleScopeFunctions(`export function boot() {}\nconst resolve = () => true;\n`, bootstrap)).toEqual([])
        }

        expect(findModuleScopeFunctions(
            `export const deskRoles = {star: {label: 'Star', slot: -1, mass: 3600}};\n`,
            'examples/worker/gravityDesk/deskRoles.mjs'
        )).toEqual([])
    });

    test('PASSES: methods on the class, which is the whole prescription', () => {
        expect(findModuleScopeFunctions(
            `class Base {
    static sort(a, b) { return a - b }

    onResize() {}

    get size() { return this._size }
}
`,
            'src/component/Base.mjs'
        )).toEqual([])
    });

    test('PASSES: a function nested inside another function', () => {
        // Module scope is the defect. A callback inside a method is reachable through whatever calls
        // it and is not an override seam anyone lost.
        expect(findModuleScopeFunctions(
            `class Base {
    run() {
        const inner = () => 1;

        return [1, 2].map(function double(n) { return n * 2 }).concat(inner())
    }
}
`,
            'src/core/Base.mjs'
        )).toEqual([])
    });

    test('FIRES: `export default function`, one keyword away from the named form', () => {
        // An earlier version unwrapped only `ExportNamedDeclaration`, so this shape was a silent escape
        // hatch — it reaches a subclass exactly as little as the named form does.
        const findings = findModuleScopeFunctions(
            `class Base {}\n\nexport default function helper() {}\n`,
            'src/component/Base.mjs'
        );

        expect(findings).toHaveLength(1);
        expect(findings[0].name).toBe('helper')
    });

    test('FIRES: an anonymous default-exported function, keyed as `default`', () => {
        // Both shapes bind a function at module scope. The key has to be stable for the baseline, so
        // an anonymous one is recorded as `default` rather than skipped for lacking an id.
        expect(findModuleScopeFunctions(`class Base {}\nexport default function () {}\n`, 'src/a.mjs')[0]?.name).toBe('default');
        expect(findModuleScopeFunctions(`class Base {}\nexport default () => {};\n`,      'src/b.mjs')[0]?.name).toBe('default')
    });

    test('PASSES: `export default class`, which is a class and not a helper', () => {
        // Non-vacuity for the two arms above: widening to ExportDefaultDeclaration must not convict
        // every default export.
        expect(findModuleScopeFunctions(`export default class Base {}\n`, 'src/util/Rectangle.mjs')).toEqual([])
    });

    test('PASSES: the Neo.setupClass export', () => {
        expect(findModuleScopeFunctions(
            `class Base {}

export default Neo.setupClass(Base);
`,
            'src/core/Base.mjs'
        )).toEqual([])
    });

    test('PASSES: unparseable source, which check-parse owns', () => {
        expect(findModuleScopeFunctions('class {{{', 'src/broken.mjs')).toEqual([])
    });

    test('the ratchet fails UP: a helper the baseline does not cover', () => {
        const findings = findModuleScopeFunctions(
            `function fresh() {}

class Base {}
`,
            'src/component/Base.mjs'
        );

        const {added, burnedDown} = diffAgainstBaseline(findings, []);

        expect(added).toHaveLength(1);
        expect(added[0].name).toBe('fresh');
        expect(burnedDown).toEqual([])
    });

    test('the ratchet fails DOWN: a baselined helper that is gone', () => {
        // The interesting failure mode. A burndown that only fails upward drifts above the real count
        // and becomes a record of things that used to be true — exactly what the hand census did with
        // TopologyReconciler.mjs, which it listed at ten helpers the file no longer had.
        const {added, burnedDown} = diffAgainstBaseline(
            [],
            [{file: 'src/dashboard/dock/model/TopologyReconciler.mjs', name: 'reconcile', count: 1}]
        );

        expect(added).toEqual([]);
        expect(burnedDown).toHaveLength(1);
        expect(burnedDown[0].name).toBe('reconcile')
    });

    test('CLI: the REAL guard, in a real checkout whose path contains a space', async () => {
        // The previous version of this arm wrote a standalone probe containing COPIES of the two
        // predicate expressions. It asserted a transcription, not the guard: reverting the real
        // entry condition would not have failed it. This runs `check-class-module-scope.mjs` itself,
        // from a git checkout whose directory name contains a space, and asserts its exit status.
        const {spawnSync}     = await import('node:child_process'),
              fsMod           = await import('node:fs'),
              osMod           = await import('node:os'),
              pathMod         = await import('node:path'),
              {fileURLToPath} = await import('node:url');

        // realpath the tmpdir: on macOS `/tmp` is a symlink to `/private/tmp`, and a symlinked path
        // fails the entry predicate for a DIFFERENT reason than a space does — which would make this
        // arm green for the wrong cause.
        const base     = fsMod.mkdtempSync(pathMod.join(fsMod.realpathSync(osMod.tmpdir()), 'neo-cli-')),
              repoRoot = pathMod.resolve(fileURLToPath(import.meta.url), '../../../../../..'),
              fixture  = pathMod.join(base, 'has space', 'repo'),
              guardDir = pathMod.join(fixture, 'buildScripts', 'util'),
              baseline = pathMod.join(guardDir, 'check-class-module-scope-baseline.json'),
              guard    = pathMod.join(guardDir, 'check-class-module-scope.mjs');

        const run = () => spawnSync(process.execPath, [guard], {cwd: fixture, encoding: 'utf8'});

        try {
            fsMod.mkdirSync(guardDir, {recursive: true});
            fsMod.mkdirSync(pathMod.join(fixture, 'src'), {recursive: true});

            // The guard under test, byte-for-byte — not a reimplementation — with the entry helper it imports.
            fsMod.copyFileSync(pathMod.join(repoRoot, 'buildScripts/util/check-class-module-scope.mjs'), guard);
            fsMod.copyFileSync(pathMod.join(repoRoot, 'buildScripts/util/isEntryModule.mjs'), pathMod.join(guardDir, 'isEntryModule.mjs'));
            fsMod.writeFileSync(baseline, '[]\n');
            fsMod.writeFileSync(
                pathMod.join(fixture, 'src', 'Probe.mjs'),
                'class Probe {}\nfunction plantedHelper() { return 1 }\n\nexport default plantedHelper;\n'
            );
            // acorn, resolved from the real install rather than vendored into the fixture.
            fsMod.symlinkSync(pathMod.join(repoRoot, 'node_modules'), pathMod.join(fixture, 'node_modules'));

            // The guard discovers through `git ls-files`, so the fixture must be a real index. No
            // commit is needed — `git add` populates it.
            spawnSync('git', ['init', '-q', '.'], {cwd: fixture, encoding: 'utf8'});
            spawnSync('git', ['add', '-A'],       {cwd: fixture, encoding: 'utf8'});

            const violation = run();

            expect(violation.status, 'a planted helper fails from a space-containing path').toBe(1);
            expect(violation.stderr).toContain('src/Probe.mjs');
            expect(violation.stderr).toContain('plantedHelper');

            // Clean control: the same guard, same path, with the helper baselined.
            fsMod.writeFileSync(baseline, JSON.stringify([{file: 'src/Probe.mjs', name: 'plantedHelper', count: 1}]) + '\n');

            const clean = run();

            expect(clean.status, 'a baselined helper passes from the same path').toBe(0);
            expect(clean.stdout).toContain('OK');

            fsMod.appendFileSync(pathMod.join(fixture, 'src', 'Probe.mjs'), 'class Extra {}\n');

            const extraClass = run();

            expect(extraClass.status).toBe(1);
            expect(extraClass.stderr).toContain('src/Probe.mjs:5 declares extra class Extra');

            // Classless function module under src/<pkg>/ fails the real CLI; moving it to src/util/ passes.
            fsMod.rmSync(pathMod.join(fixture, 'src', 'Probe.mjs'));
            fsMod.writeFileSync(baseline, '[]\n');
            fsMod.mkdirSync(pathMod.join(fixture, 'src', 'gantt'), {recursive: true});
            fsMod.writeFileSync(
                pathMod.join(fixture, 'src', 'gantt', 'TimelineRelays.mjs'),
                'export function createTimelineRelays() { return {} }\n'
            );
            spawnSync('git', ['add', '-A'], {cwd: fixture, encoding: 'utf8'});

            const classlessFail = run();

            expect(classlessFail.status, 'classless src/gantt/ helper fails').toBe(1);
            expect(classlessFail.stderr).toContain('src/gantt/TimelineRelays.mjs:1 declares createTimelineRelays() at module scope');

            fsMod.mkdirSync(pathMod.join(fixture, 'src', 'util'), {recursive: true});
            fsMod.renameSync(
                pathMod.join(fixture, 'src', 'gantt', 'TimelineRelays.mjs'),
                pathMod.join(fixture, 'src', 'util', 'TimelineRelays.mjs')
            );
            spawnSync('git', ['add', '-A'], {cwd: fixture, encoding: 'utf8'});

            const classlessUtilPass = run();

            expect(classlessUtilPass.status, 'same classless helper under src/util/ passes').toBe(0);
            expect(classlessUtilPass.stdout).toContain('OK');

            // Restore Probe.mjs for the entry-predicate negative control below.
            fsMod.writeFileSync(
                pathMod.join(fixture, 'src', 'Probe.mjs'),
                'class Probe {}\nfunction plantedHelper() { return 1 }\n\nexport default plantedHelper;\n'
            );
            spawnSync('git', ['add', '-A'], {cwd: fixture, encoding: 'utf8'});

            // NEGATIVE control, and the reason this arm exists: revert the entry predicate to the
            // `file://` string form and the guard stops running at all — exit 0, no output, nothing
            // checked. This is what the previous copied-expression arm could not detect.
            fsMod.writeFileSync(baseline, '[]\n');
            fsMod.writeFileSync(guard, fsMod.readFileSync(guard, 'utf8').replace(
                'if (isEntryModule(import.meta.url)) {',
                'if (import.meta.url === `file://${process.argv[1]}`) {'
            ));

            const reverted = run();

            expect(reverted.status, 'the fragile predicate exits 0').toBe(0);
            expect(reverted.stdout.trim(), 'and prints nothing — the guard never ran').toBe('');
            expect(reverted.stderr.trim()).toBe('')
        } finally {
            fsMod.rmSync(base, {recursive: true, force: true})
        }
    });

    test('the CLI entry predicate survives a checkout path containing a space', async () => {
        // The worst failure direction there is: the guard exits 0 having checked nothing.
        // `import.meta.url` percent-encodes and resolves symlinks;
        // `process.argv[1]` does neither, so the string comparison is false and the main block never
        // runs. Executed rather than asserted about, in a real directory whose name has a space.
        const {execFileSync}                 = await import('node:child_process'),
              fsMod                          = await import('node:fs'),
              osMod                          = await import('node:os'),
              pathMod                        = await import('node:path'),
              {fileURLToPath, pathToFileURL} = await import('node:url'),
              helper                         = pathMod.resolve(fileURLToPath(import.meta.url), '../../../../../../buildScripts/util/isEntryModule.mjs');

        // realpath the tmpdir first: on macOS `/tmp` is a symlink to `/private/tmp`, which would fail the string form
        // for a different reason than the space this arm isolates.
        const base   = fsMod.mkdtempSync(pathMod.join(fsMod.realpathSync(osMod.tmpdir()), 'neo-entry-')),
              spaced = pathMod.join(base, 'has space'),
              probe  = pathMod.join(spaced, 'probe.mjs');

        fsMod.mkdirSync(spaced);
        fsMod.writeFileSync(probe, [
            `import isEntryModule from ${JSON.stringify(pathToFileURL(helper).href)};`,
            `const fragile = import.meta.url === \`file://\${process.argv[1]}\`;`,
            'const robust  = isEntryModule(import.meta.url);',
            `console.log(JSON.stringify({fragile, robust}));`
        ].join('\n'));

        try {
            const observed = JSON.parse(execFileSync(process.execPath, [probe], {encoding: 'utf8'}).trim());

            // NEGATIVE control: the form this guard originally copied does not fire here.
            expect(observed.fragile, 'the `file://` string form misses a space-containing path').toBe(false);

            // POSITIVE control: the helper this guard now calls does.
            expect(observed.robust, 'isEntryModule() fires').toBe(true)
        } finally {
            fsMod.rmSync(base, {recursive: true, force: true})
        }
    });

    test('the report names a file, a line and the helper', () => {
        // describeAddedHelpers reads the RAW findings, because the tally drops `line` — the sibling
        // guard shipped `:undefined` where the location belongs for exactly that reason.
        const findings = findModuleScopeFunctions(
            `const helper = () => {};

class Base {}
`,
            'src/component/Base.mjs'
        );

        const {added} = diffAgainstBaseline(findings, []),
              lines   = describeAddedHelpers(added, findings);

        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('src/component/Base.mjs:1');
        expect(lines[0]).toContain('helper')
    })
});

/**
 * The guard as a workspace runs it: the real script, pointed at a throwaway git repository. The exit code is the
 * contract, 1 for a rule violation and 2 for a wrong invocation.
 */
test.describe('check-class-module-scope — the CLI on a tree outside the engine', () => {
    const script = fileURLToPath(new URL('../../../../../buildScripts/util/check-class-module-scope.mjs', import.meta.url)),
          flags  = ['--root', '.', '--baseline', 'guard-baseline.json'];

    let tempDirs = [],
        workspace;

    /**
     * @summary A temp directory which the teardown removes.
     * @returns {String}
     */
    const tempDir = () => {
        const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'neo-scope-'));

        tempDirs.push(dir);

        return dir
    };

    /**
     * @summary Writes files into a root and stages them, making the root a git repository first.
     * @param {String} root
     * @param {Object} files Relative path to content.
     * @returns {void}
     */
    const track = (root, files) => {
        Object.entries(files).forEach(([file, content]) => {
            fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
            fs.writeFileSync(path.join(root, file), content)
        });

        execFileSync('git', ['init', '-q'], {cwd: root, stdio: 'pipe'});
        execFileSync('git', ['add', '-A'],  {cwd: root, stdio: 'pipe'})
    };

    /**
     * @summary Runs the real guard from the workspace.
     * @param {...String} args
     * @returns {{status: Number, stdout: String, stderr: String}}
     */
    const run = (...args) => {
        const {status, stdout, stderr} = spawnSync(process.execPath, [script, ...args], {cwd: workspace, encoding: 'utf8'});

        return {status, stdout, stderr}
    };

    /**
     * @summary Asserts the misuse contract: exit 2 and a single stderr line which names the culprit.
     * @param {{status: Number, stderr: String}} result
     * @param {String} culprit The path or flag.
     * @returns {void}
     */
    const expectMisuse = ({status, stderr}, culprit) => {
        expect(status, stderr).toBe(2);
        expect(stderr.trimEnd().split('\n'), stderr).toHaveLength(1);
        expect(stderr).toContain(culprit)
    };

    test.beforeEach(() => {
        workspace = tempDir();

        track(workspace, {
            '.gitignore'                       : 'node_modules\n',
            'apps/demo/app.mjs'                : `export const onStart = () => Neo.app({name: 'Demo'});\n`,
            'apps/demo/Helper.mjs'             : 'export function helper() {}\n',
            'apps/demo/view/Main.mjs'          : 'function format() {}\n\nclass Main {}\n\nexport default Main;\n',
            'node_modules/neo.mjs/src/Fake.mjs': 'function escaped() {}\n\nclass Fake {}\n\nexport default Fake;\n',
            'src/util/format.mjs'              : 'export function format() {}\n'
        })
    });

    test.afterEach(() => {
        tempDirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true}));
        tempDirs = []
    });

    test('writing a baseline records the two findings of the tree and nothing from node_modules', () => {
        const {status, stdout, stderr} = run(...flags, '--write-baseline');

        expect(status, stderr).toBe(0);
        expect(stdout).toContain('2 entr(ies)');
        expect(stdout).toContain('4 file(s) scanned');
        expect(fs.readFileSync(path.join(workspace, 'guard-baseline.json'), 'utf8')).toBe(JSON.stringify([
            {file: 'apps/demo/Helper.mjs',    name: 'helper', count: 1},
            {file: 'apps/demo/view/Main.mjs', name: 'format', count: 1}
        ], null, 4) + '\n')
    });

    test('a second run against the written baseline passes', () => {
        run(...flags, '--write-baseline');

        const {status, stdout, stderr} = run(...flags);

        expect(status, stderr).toBe(0);
        expect(stdout).toContain('OK')
    });

    test('a new tracked helper fails the run and is named with its file and line', () => {
        run(...flags, '--write-baseline');
        track(workspace, {'apps/demo/view/Other.mjs': 'class Other {}\n\nfunction planted() {}\n\nexport default Other;\n'});

        const {status, stderr} = run(...flags);

        expect(status, stderr).toBe(1);
        expect(stderr).toContain('apps/demo/view/Other.mjs:3 declares planted()')
    });

    test('a baselined helper that is gone fails the run and names the given baseline', () => {
        run(...flags, '--write-baseline');
        track(workspace, {'apps/demo/Helper.mjs': 'export const size = 1;\n'});

        const {status, stderr} = run(...flags);

        expect(status, stderr).toBe(1);
        expect(stderr).toContain('apps/demo/Helper.mjs no longer declares helper()');
        expect(stderr).toContain('remove them from guard-baseline.json')
    });

    test('file paths appended as lint-staged does change neither the output nor the exit code', () => {
        const staged = ['apps/demo/app.mjs', 'src/util/format.mjs'].map(file => path.join(workspace, file));

        run(...flags, '--write-baseline');

        const passing = run(...flags, ...staged);

        expect(passing.status, passing.stderr).toBe(0);
        expect(passing).toEqual(run(...flags));

        // A violation in a file which was not passed still fails: the whole tree is scanned.
        track(workspace, {'apps/demo/Extra.mjs': 'export function extra() {}\n'});

        const failing = run(...flags, ...staged);

        expect(failing.status, failing.stderr).toBe(1);
        expect(failing).toEqual(run(...flags))
    });

    test('a root outside a git work tree is a misuse', () => {
        const outside = tempDir();

        expectMisuse(run('--root', outside, '--baseline', 'guard-baseline.json'), outside);
        expectMisuse(run('--root', path.join(outside, 'absent'), '--baseline', 'guard-baseline.json'), 'absent')
    });

    test('a missing baseline file is a misuse unless it is being written', () => {
        expectMisuse(run('--root', '.', '--baseline', 'missing.json'), 'missing.json')
    });

    test('writing a baseline without naming its file is a misuse', () => {
        expectMisuse(run('--root', '.', '--write-baseline'), '--write-baseline')
    });

    test('a repository without a tracked module under the scan roots is a misuse', () => {
        const empty = tempDir();

        track(empty, {'src/readme.md': 'nothing to scan\n', 'tool.mjs': 'export const size = 1;\n'});

        expectMisuse(run('--root', empty, '--baseline', 'guard-baseline.json'), empty)
    });

    test('an unknown flag, or a flag without its value, is a misuse', () => {
        for (const [args, flag] of [
            [['--fix'],                      '--fix'],
            [['--root'],                     '--root'],
            [['--root', '.'],                '--baseline'],
            [['--baseline='],                '--baseline'],
            [['--root', '--write-baseline'], '--root']
        ]) {
            expectMisuse(run(...args), flag)
        }
    })
});
