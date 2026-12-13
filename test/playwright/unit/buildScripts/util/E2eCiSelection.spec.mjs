import {test, expect} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import fs             from 'node:fs';
import os             from 'node:os';
import path           from 'node:path';
import * as yaml      from 'js-yaml';
import {
    ADAPTER_ELIGIBLE_SPECS,
    selectExternalBrainSpecs
} from '../../../externalBrainSelection.mjs';
import {
    assertSelectionFloor,
    balancedShard,
    balancedShards,
    buildNextTimingsTable,
    durationsFromPlaywrightReport,
    ENGINE_DURATIONS,
    enginePaths,
    engineSelection,
    EXCLUSIONS,
    formatShardTimingsSummary,
    fullPlanOutput,
    loadEngineDurations,
    LOCAL_ONLY,
    localOnlyAccount,
    MAX_SHARD_SECONDS,
    MAX_SHARDS,
    mergeShardTimings,
    populations,
    RUN_PATHS,
    selectionOutput,
    selectSpecs,
    shardCountFor,
    summary,
    TARGET_SHARD_SECONDS,
    tierSelection,
    TIMINGS_HISTORY_LIMIT
} from '../../../../../buildScripts/util/e2eCiSelection.mjs';
import {FOUNDATION, RUNTIME_LOADING, specReach} from '../../../../../buildScripts/util/e2eSpecReach.mjs';

/**
 * The e2e tier's coverage summary is an honesty guard: `testIgnore` DESELECTS the Brain-dependent
 * specs rather than skipping them, so no reporter can name them and a run missing part of the
 * tier still prints `Skipped: 0`. This summary is the only artifact that says what a green
 * check actually certifies.
 *
 * Which makes its arithmetic load-bearing rather than cosmetic. It shipped stating that
 * `${ignored + gpu}` files were excluded — a sum of two named classes that omitted a third — so the
 * sentence reported 89 while its own header two paragraphs above said 14 of 105. A guard whose one
 * job is accurate counting, contradicting itself in the paragraph a reader trusts most.
 *
 * The arms below assert the numbers RECONCILE rather than pinning any of them. A pinned `14` passes
 * today and rots on the next spec added, which is the failure mode a coverage guard can least
 * afford: it would go on being green while describing a tier that had moved.
 */
test.describe('e2e CI selection — the coverage summary must add up', () => {
    const root = path.resolve(import.meta.dirname, '../../../../..');

    test('selected plus excluded equals the total, in the prose as well as the header', () => {
        const {executed, total} = populations(root),
              text              = summary(root);

        expect(text).toContain(`**${executed} of ${total}**`);

        // The residual as the prose states it, read back rather than recomputed — the defect was
        // that these two sentences disagreed, so reading one and trusting the other proves nothing.
        const stated = Number(text.match(/while the (\d+) excluded files appear nowhere/)?.[1]);

        expect(stated, 'the prose must state a residual at all').not.toBeNaN();
        expect(stated, 'and it must be the header\'s own complement').toBe(total - executed);
    });

    test('the residual accounts for EVERY class, including any a named sum would omit', () => {
        // The identity the subtraction relies on, asserted directly rather than through today's
        // figures: the complement of the selected count equals the sum of every exclusion class
        // that exists. It holds when `EXCLUSIONS` is empty as readily as when it is not, so this
        // arm does not require the tree to currently carry a third class — a requirement that would
        // make the guard's own coverage depend on the defect still being present.
        const {brainFree, executed, gpu, ignored, total} = populations(root);

        expect(total - executed, 'the complement must account for every class')
            .toBe(ignored + gpu + EXCLUSIONS.length);

        expect(summary(root)).toContain(`${total - executed} excluded files`);

        // Pins the relationship `assertSelectionFloor` also depends on, so the two cannot drift.
        expect(executed).toBe(brainFree - gpu - EXCLUSIONS.length);
    });

    /**
     * Builds a minimal tree `populations()` can walk: every `RUN_PATHS` directory populated, plus the
     * `workstation` directory the GPU count reads. Returns the root and a helper that adds one more
     * engine-only spec anywhere beneath `e2e`.
     * @returns {Object} `{root, addSpec}`
     */
    const makeSelectionTree = () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-e2e-populations-')),
              e2e  = path.join(root, 'test/playwright/e2e'),
              add  = (relative, source='engine only') => {
                  const file = path.join(e2e, relative);

                  fs.mkdirSync(path.dirname(file), {recursive: true});
                  // The body must not name the Brain fixture. The selector greps file CONTENTS, so
                  // a descriptive string saying which fixture is absent marks the file as needing
                  // it — this fixture first read `no neuralLink fixture` and every spec in it was
                  // deselected, giving an executed count of zero.
                  fs.writeFileSync(file, source)
              };

        fs.mkdirSync(path.join(e2e, 'workstation'), {recursive: true});

        // One spec per entry: the named file itself, or one inside the named directory
        RUN_PATHS.forEach(runPath => {
            const relative = path.relative('test/playwright/e2e', runPath);

            add(relative.endsWith('.spec.mjs') ? relative : path.join(relative, 'Selected.spec.mjs'))
        });

        return {root, addSpec: add}
    };

    test('a NEW exclusion class moves the published complement, on a controlled tree', () => {
        // The discriminator that does not depend on the real tree's current contents. A spec placed
        // outside `RUN_PATHS` is an exclusion by construction — the same shape as a future class
        // nobody has invented yet — so this exercises the property directly rather than through
        // whichever classes happen to exist today.
        //
        // A summing implementation would enumerate the classes it knows and miss this one, leaving
        // the complement stale while the header moved. The subtraction cannot: both operands change
        // together, and the reporter prose is untouched.
        const {root, addSpec} = makeSelectionTree(),
              stated          = text => Number(text.match(/while the (\d+) excluded files appear nowhere/)?.[1]),
              before          = populations(root),
              beforeStated    = stated(summary(root));

        // One spec per `RUN_PATHS` entry, derived rather than a literal so the fixture does not have
        // to be hand-updated alongside it. It is a PRECONDITION for the complement arithmetic below,
        // not a guard on `RUN_PATHS` itself: `assertSelectionFloor` owns that, against the real tree,
        // and is what catches an entry added without a spec — this arm's tree is synthetic.
        expect(before.executed, 'the fixture selects every RUN_PATHS spec').toBe(RUN_PATHS.length);
        expect(beforeStated,    'and reports their complement').toBe(before.total - before.executed);

        addSpec('rendering/Outside.spec.mjs');

        const after = populations(root), afterStated = stated(summary(root));

        expect(after.total - before.total,       'the new spec joins the total').toBe(1);
        expect(after.executed,                   'and is NOT selected — it is outside RUN_PATHS').toBe(before.executed);
        expect(afterStated - beforeStated,       'so the published complement must move with it').toBe(1);
        expect(afterStated,                      'and still equal the header\'s complement').toBe(after.total - after.executed);

        fs.rmSync(root, {recursive: true, force: true})
    });

    test('a stale registration cannot hide a missing spec with the same population count', () => {
        const {root, addSpec} = makeSelectionTree(),
              e2e             = 'test/playwright/e2e/',
              stale           = RUN_PATHS.find(file => file.startsWith(e2e + 'rendering/') && file.endsWith('.spec.mjs')),
              missing         = e2e + 'rendering/LocalSelectionWitness.spec.mjs';

        try {
            EXCLUSIONS.forEach(({path: file}) => addSpec(file.slice(e2e.length)));
            LOCAL_ONLY.flatMap(({specs}) => specs).forEach(file => addSpec(file, 'import {neuralLink} from "./fixtures.mjs";'));
            addSpec('workstation/UnlistedGpu.spec.mjs');
            const before = assertSelectionFloor(root);

            addSpec(missing.slice(e2e.length));
            fs.rmSync(path.join(root, stale));

            expect(populations(root).executed).toBe(before);
            expect(() => assertSelectionFloor(root)).toThrow(expect.objectContaining({
                message: expect.stringMatching(new RegExp(`Missing[^\\n]*${missing}.*Stale[^\\n]*${stale}`, 's'))
            }))
        } finally {
            fs.rmSync(root, {recursive: true, force: true})
        }
    });

    test('a class beyond the first two is what a named sum drops — discriminating only when one exists', () => {
        // The conditional discriminator. `ignored + gpu` was correct when written and wrong the
        // moment a third class appeared, so the interesting comparison exists only while one does.
        // Asserted conditionally rather than unconditionally: an arm that REQUIRED the two-class sum
        // to be wrong would fail the day someone legitimately empties `EXCLUSIONS`, which is the
        // outcome this repository is working toward.
        const {executed, gpu, ignored, total} = populations(root);

        if (!EXCLUSIONS.length) {
            expect(ignored + gpu, 'with two classes the sum and the complement coincide')
                .toBe(total - executed);
            return
        }

        expect(ignored + gpu, 'a named two-class sum under-reports by the third')
            .toBe(total - executed - EXCLUSIONS.length);
        expect(summary(root), 'and the under-reporting sum must not be what got published')
            .not.toContain(`${ignored + gpu} excluded files`);
    });

    test('every individually excluded file names a cause and an owner', () => {
        // An exclusion without an owner is a quarantine wearing a different word: the spec stops
        // running and nobody is answerable for it. The summary renders these rows verbatim, so an
        // empty owner would print as a blank in the guard.
        for (const entry of EXCLUSIONS) {
            expect(entry.path, 'path').toMatch(/\.spec\.mjs$/);
            expect(entry.owner, `${entry.path} owner`).toBeTruthy();
            expect(entry.reason, `${entry.path} reason`).toBeTruthy();
            expect(['cause', 'observed', 'partial'], `${entry.path} kind`).toContain(entry.kind);
        }
    });
});

/**
 * The specs that need a Brain run only locally: no CI test job provisions one. What CI must still guarantee is
 * the engine tier's side of that line, so the adapter-eligible specs this file once checked against the Brain tier
 * are now checked against the engine tier that runs them.
 */
test.describe('e2e CI selection — the engine tier and the local-only specs', () => {
    const root = path.resolve(import.meta.dirname, '../../../../..');

    test('the engine tier runs what it declares: every adapter-eligible spec an exclusion does not name', () => {
        const engine   = enginePaths(root),
              excluded = new Set(EXCLUSIONS.map(entry => entry.path));

        expect(assertSelectionFloor(root)).toBe(populations(root).executed);
        expect(selectExternalBrainSpecs(path.join(root, 'test/playwright/e2e')).ignore, 'the local-only class')
            .toHaveLength(populations(root).ignored);

        for (const rel of ADAPTER_ELIGIBLE_SPECS) {
            const file = `test/playwright/e2e/${rel}`;

            if (excluded.has(file)) {
                expect(engine, `${rel} is declared out of the tier, so no shard runs it`).not.toContain(file);
                continue
            }

            expect(engine, `${rel} runs off-socket in the engine tier`).toContain(file);
            expect(RUN_PATHS.some(runPath => file === runPath || file.startsWith(`${runPath}/`)), `${rel} is covered by RUN_PATHS`).toBe(true)
        }
    });

    test('every deselected spec states why it stays local, and only those do', () => {
        expect(localOnlyAccount(root), 'LOCAL_ONLY names exactly the deselected specs').toEqual({undeclared: [], stale: []});

        for (const group of LOCAL_ONLY) {
            expect(group.specs.length, `${group.reason}: specs`).toBeGreaterThan(0);
            expect(['cause', 'observed', 'partial'], `${group.reason}: kind`).toContain(group.kind);

            // Debt rather than design: a ticket answers for it
            if (group.kind !== 'cause') {
                expect(group.owner, `${group.reason}: owner`).toMatch(/^#\d+$/)
            }
        }

        // On a controlled tree, a Neural Link spec nobody listed stops the run rather than leaving CI unseen
        const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-e2e-local-only-')),
              spec = path.join(tree, 'test/playwright/e2e/workstation/UnlistedNL.spec.mjs');

        fs.mkdirSync(path.dirname(spec), {recursive: true});
        fs.writeFileSync(spec, 'import {neuralLink} from "../../fixtures.mjs";');

        expect(localOnlyAccount(tree).undeclared).toEqual(['workstation/UnlistedNL.spec.mjs']);
        expect(() => assertSelectionFloor(tree)).toThrow(/Undeclared: workstation\/UnlistedNL\.spec\.mjs\./);

        fs.rmSync(tree, {recursive: true, force: true})
    });

    test('the shards split by measured time: every file once, the same split on every shard', () => {
        // By path order and count, two files a shard would run 110 s, 70 s and 30 s
        const durations = {'a.spec.mjs': 60, 'b.spec.mjs': 50, 'c.spec.mjs': 40, 'd.spec.mjs': 30, 'e.spec.mjs': 20, 'f.spec.mjs': 10},
              paths     = Object.keys(durations).toReversed(),
              split     = () => [1, 2, 3].map(index => balancedShard({paths, shard: `${index}/3`, durations}));

        expect(split()).toEqual([
            {paths: ['a.spec.mjs', 'f.spec.mjs'], seconds: 70},
            {paths: ['b.spec.mjs', 'e.spec.mjs'], seconds: 70},
            {paths: ['c.spec.mjs', 'd.spec.mjs'], seconds: 70}
        ]);
        expect(split(), 'every shard computes the same split').toEqual(split());
    });

    test('a file the table does not list yet plans at its 90th percentile, and a shard that is not N/M is refused', () => {
        // Twenty files of 5 s to 100 s: the median is 55 s, the 90th percentile 95 s, the maximum 100 s
        const durations = Object.fromEntries(Array.from({length: 20}, (_, index) => [`f${index}.spec.mjs`, (index + 1) * 5]));

        expect(balancedShard({paths: ['new.spec.mjs'], shard: '1/1', durations}).seconds).toBe(95);
        expect(balancedShard({paths: ['new.spec.mjs'], shard: '1/1', durations: {}}).seconds, 'an empty table plans nothing').toBe(0);

        for (const shard of ['0/10', '11/10', '1/0', '3', 'a/b', '']) {
            expect(() => balancedShard({paths: [], shard, durations})).toThrow(`Shard '${shard}' is not N/M`);
        }
    });

    test('unmeasured files are dealt first, so a wave of them cannot concentrate measured work on shard 1', () => {
        // One heavy measured outlier, smaller measured files (10-35 s), and K unmeasured files with K >= 2 * shards:
        // the shape of a batch of new specs landing between duration-table rebuilds. Priced at the table's 90th
        // percentile they all sort ahead of every measured file below it, so unless they are dealt before the measured
        // files, the greedy pass hands shard 1 — the shard that starts with the 160 s outlier — almost no fallback
        // headroom and piles the real measured seconds onto it, which is the shard that then runs into the ceiling.
        const heavy      = 'heavy.spec.mjs',
              durations  = Object.fromEntries(Array.from({length: 20}, (_, index) => [`m${String(index).padStart(2, '0')}.spec.mjs`, 10 + index])),
              unmeasured = Array.from({length: 12}, (_, index) => `new${String(index).padStart(2, '0')}.spec.mjs`),
              shards     = 5,
              paths      = [heavy, ...Object.keys(durations), ...unmeasured];

        durations[heavy] = 160;

        const split   = () => Array.from({length: shards}, (_, index) => balancedShard({paths, shard: `${index + 1}/${shards}`, durations})),
              sharded = split(),
              counts  = sharded.map(shard => shard.paths.filter(path => !(path in durations)).length),
              known   = sharded.map(shard => shard.paths.reduce((sum, path) => sum + (durations[path] ?? 0), 0));

        expect(sharded.flatMap(shard => shard.paths).toSorted(), 'every file runs in exactly one shard').toEqual(paths.toSorted());
        expect(split(), 'every shard computes the same split').toEqual(sharded);
        expect(Math.max(...counts) - Math.min(...counts), 'unmeasured files differ by at most 1 across shards').toBeLessThanOrEqual(1);
        expect(known[0], 'shard 1 does not carry a disproportionate share of the measured seconds')
            .toBeLessThanOrEqual(known.reduce((sum, value) => sum + value) / shards);
    });

});

/**
 * A selective run is only as safe as its fallbacks. Each arm below names one change the static map cannot follow and
 * pins that it runs the whole population, beside the leaf changes that may select.
 */
test.describe('e2e CI selection — what a pull request\'s change selects', () => {
    const demo  = 'test/playwright/e2e/demo/Demo.spec.mjs',
          other = 'test/playwright/e2e/demo/Other.spec.mjs',
          bare  = 'test/playwright/e2e/demo/Bare.spec.mjs';

    let root;

    test.beforeAll(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-e2e-select-'));

        const tree = {
            'buildScripts/tool.mjs'              : '',
            'examples/demo/app.mjs'              : "import './View.mjs';",
            'examples/demo/View.mjs'             : "import '../../src/button/Base.mjs';\nconst load = name => import(`../../src/plugin/${name}.mjs`);",
            'examples/demo/resources/data.json'  : '{}',
            'examples/lonely/app.mjs'            : '',
            'examples/lonely/resources/data.json': '{}',
            'examples/other/app.mjs'             : "import '../../src/form/Field.mjs';",
            'src/button/Base.mjs'                : '',
            'src/core/Base.mjs'                  : '',
            'src/data/table.json'                : '{}',
            'src/form/Field.mjs'                 : '',
            'src/loader/Lazy.mjs'                : "export default {importPath: './Late.mjs'};",
            'src/plugin/Computed.mjs'            : '',
            'src/unused/Orphan.mjs'              : '',
            'test/playwright/fixtures.mjs'       : '',
            'test/playwright/helpers/unused.mjs' : '',
            [bare]                               : '',
            [demo]                               : "import {test} from '../../fixtures.mjs';\nawait page.goto('/examples/demo/index.html');",
            [other]                              : "await page.goto('/examples/other/index.html');"
        };

        for (const [file, text] of Object.entries(tree)) {
            fs.mkdirSync(path.join(root, path.dirname(file)), {recursive: true});
            fs.writeFileSync(path.join(root, file), text)
        }

        execFileSync('git', ['init', '-q'], {cwd: root});
        execFileSync('git', ['add', '.'], {cwd: root})
    });

    test.afterAll(() => {
        fs.rmSync(root, {recursive: true, force: true})
    });

    test('a leaf change selects the specs that reach it and the specs the map cannot place', () => {
        const {full, specs} = selectSpecs({changed: ['src/button/Base.mjs'], root});

        expect(full).toBe(false);
        expect(specs.get(demo)).toBe('reaches src/button/Base.mjs');
        expect(specs.get(bare)).toBe('the map cannot place it');
        expect(specs.has(other)).toBe(false);
        expect(specs.size, 'nothing else rides along').toBe(2)
    });

    test('a file an app fetches selects that app\'s specs', () => {
        const {full, specs} = selectSpecs({changed: ['examples/demo/resources/data.json'], root});

        expect(full).toBe(false);
        expect(specs.get(demo)).toBe('its app fetches examples/demo/resources/data.json');
        expect(specs.has(other)).toBe(false)
    });

    test('a module no static edge names runs the whole population, even one only a computed import loads', () => {
        // `examples/demo/View.mjs` loads `src/plugin/${name}.mjs`, so the map has no edge to the module it loads
        expect(selectSpecs({changed: ['src/plugin/Computed.mjs'], root}))
            .toEqual({full: true, reasons: ['src/plugin/Computed.mjs: no static edge names it'], specs: new Map()});
        expect(selectSpecs({changed: ['src/unused/Orphan.mjs'], root}).reasons).toEqual(['src/unused/Orphan.mjs: no static edge names it'])
    });

    test('a selection no placed spec reaches still runs the specs the map cannot place', () => {
        // An app no spec navigates fetches the file, so no placed spec reaches it
        const {full, specs} = selectSpecs({changed: ['examples/lonely/resources/data.json'], root});

        expect(full).toBe(false);
        expect(specs.get(bare)).toBe('the map cannot place it');
        expect(specs.has(demo) || specs.has(other)).toBe(false)
    });

    test('a change the map cannot follow runs the whole population', () => {
        [
            ['src/core/Base.mjs',                  'src/core/Base.mjs: foundation'],
            ['src/loader/Lazy.mjs',                'src/loader/Lazy.mjs: loads modules at runtime'],
            ['src/gone/Deleted.mjs',               'src/gone/Deleted.mjs: not in the tree'],
            ['src/data/table.json',                'src/data/table.json: unmapped'],
            ['buildScripts/tool.mjs',              'buildScripts/tool.mjs: unmapped'],
            ['test/playwright/helpers/unused.mjs', 'test/playwright/helpers/unused.mjs: e2e support no spec imports']
        ].forEach(([file, reason]) => {
            // Beside a leaf file that would select on its own, so the full trigger has to win
            expect(selectSpecs({changed: ['src/button/Base.mjs', file], root}), file).toEqual({full: true, reasons: [reason], specs: new Map()})
        })
    });

    test('a change whose files are all e2e specs runs the whole population; a spec beside other files selects', () => {
        expect(selectSpecs({changed: [demo, other], root}).reasons).toEqual(['every changed file is an e2e spec']);

        const {full, specs} = selectSpecs({changed: [demo, 'src/form/Field.mjs'], root});

        expect(full).toBe(false);
        expect(specs.get(demo)).toBe('changed spec');
        expect(specs.get(other)).toBe('reaches src/form/Field.mjs')
    });
});

test.describe('e2e CI selection — verified example styles', () => {
    const stem          = 'examples/scheduler/demo/Viewport',
          css           = `resources/css/src/${stem}.css`,
          darkCss       = `resources/css/theme-neo-dark/${stem}.css`,
          namespace     = 'Neo.examples.scheduler.demo.Viewport',
          owner         = 'test/playwright/e2e/scheduler/Demo.spec.mjs',
          adjacent      = 'test/playwright/e2e/scheduler/Adjacent.spec.mjs',
          bare          = 'test/playwright/e2e/scheduler/Bare.spec.mjs',
          fixtureImport = "import {test} from '../../fixtures.mjs';\n",
          visit         = (body, prelude='') => fixtureImport + prelude + `test('example', async ({page}) => { ${body} });`;

    /**
     * @summary Builds a tracked tree whose owning spec goes through the actual Engine tier filter.
     * @param {Function} run The assertion to run against the fixture root.
     * @param {Object<String, String>} [extra={}] Source files or replacements for the fixture.
     * @param {String} [ownerSpec=owner] The spec that opens the styled example.
     * @returns {void}
     */
    function withTree(run, extra={}, ownerSpec=owner) {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-example-css-reach-')),
              tree = {
                  'examples/scheduler/demo/app.mjs'    : "import './Viewport.mjs';",
                  'examples/scheduler/demo/index.html' : '<!doctype html>',
                  [`${stem}.mjs`]                      : `class Viewport { static config = {className: '${namespace}'}; }\nexport default Neo.setupClass(Viewport);`,
                  'examples/scheduler/adjacent/app.mjs': "import '../../../src/form/Field.mjs';",
                  'src/form/Field.mjs'                 : '',
                  'test/playwright/fixtures.mjs'       : '',
                  [css]                                : '.row { color: blue }',
                  [darkCss]                            : '.row { color: white }',
                  [ownerSpec]                          : visit("await page.goto('/examples/scheduler/demo/index.html');"),
                  [adjacent]                           : visit("await page.goto('/examples/scheduler/adjacent/index.html');"),
                  [bare]                               : '',
                  ...extra
              };

        try {
            for (const runPath of RUN_PATHS) {
                fs.mkdirSync(path.join(root, runPath.endsWith('.mjs') ? path.dirname(runPath) : runPath), {recursive: true})
            }

            for (const [file, content] of Object.entries(tree)) {
                fs.mkdirSync(path.join(root, path.dirname(file)), {recursive: true});
                fs.writeFileSync(path.join(root, file), content)
            }

            execFileSync('git', ['init', '-q'], {cwd: root});
            execFileSync('git', ['add', '.'], {cwd: root});
            run(root)
        } finally {
            fs.rmSync(root, {recursive: true, force: true})
        }
    }

    test('local theme variants select the owner and unnamed controls while other edits retain their reach', () => {
        withTree(root => {
            const exampleCss = [css, darkCss],
                  selection  = selectSpecs({changed: exampleCss, exampleCss, root}),
                  mixed      = selectSpecs({changed: [...exampleCss, 'src/form/Field.mjs'], exampleCss, root});

            expect(selection.full).toBe(false);
            expect([...selection.specs.keys()]).toEqual([owner, bare]);
            expect(mixed.full).toBe(false);
            expect([...mixed.specs.keys()]).toEqual([owner, adjacent, bare]);
            expect(selectSpecs({changed: [css], root}).full, 'paths without PR status use the full tier').toBe(true);
        })
    });

    for (const viaHelper of [false, true]) {
        test(`a computed example route keeps a spec with a known app in the selection via ${viaHelper ? 'a helper' : 'the spec'}`, () => {
            const helper     = 'test/playwright/exampleNavigation.mjs',
                  literal    = "await page.goto('/examples/scheduler/adjacent/index.html');",
                  navigation = 'await page.goto(`/examples/${example}/index.html`);',
                  extra      = viaHelper
                      ? {[adjacent]: `import '../../exampleNavigation.mjs';\n${literal}`, [helper]: navigation}
                      : {[adjacent]: `${literal}\n${navigation}`};

            withTree(root => {
                const {full, specs} = selectSpecs({changed: [css], exampleCss: [css], root});

                expect(full).toBe(false);
                expect(specs.get(adjacent)).toBe('the map cannot place it')
            }, extra)
        });
    }

    test('ownership needs a deployed class and an executed owning spec', () => {
        const check = root => expect(selectSpecs({changed: [css], exampleCss: [css], root}).full).toBe(true);

        withTree(check, {}, 'test/playwright/e2e/demo/LocalOnly.spec.mjs');
        withTree(check, {[owner]: visit("await page.goto('/examples/scheduler/demo/index.html');\nawait neuralLink();")});
        withTree(check, {'examples/scheduler/demo/app.mjs': ''});
    });

    for (const [label, source] of [
        ['a computed route with a sibling-only value',
            visit("for (const example of ['adjacent']) await page.goto(`/examples/scheduler/${example}/index.html`);")],
        ['a literal reference outside navigation',
            visit("const examplePath = '/examples/scheduler/demo/index.html';\nawait page.goto('/examples/scheduler/adjacent/index.html');")],
        ['a shadowed route constant',
            visit("await open(page, '/examples/scheduler/adjacent/index.html');",
                "const EXAMPLE_URL = '/examples/scheduler/demo/index.html';\nconst open = async (page, EXAMPLE_URL) => {await page.goto(EXAMPLE_URL)};\n")],
        ['a missing nested page under the owner',
            visit("await page.goto('/examples/scheduler/demo/missing/index.html');")],
        ['an unreachable owner visit', visit("if (false) await page.goto('/examples/scheduler/demo/index.html'); await page.goto('/examples/scheduler/adjacent/index.html');")],
        ['a shadowed Playwright page',
            fixtureImport + "test('example', async () => {const page = {goto() {}}; await page.goto('/examples/scheduler/demo/index.html');});"]
    ]) {
        test(`${label} preserves full E2E for the apparent owner`, () => {
            withTree(root => {
                const map = specReach({root});

                expect(map.specs.get(owner).entries).toContain('examples/scheduler/demo/app.mjs');
                expect(selectSpecs({changed: [css], exampleCss: [css], map, root}).full).toBe(true);
            }, {[owner]: source})
        });
    }

    for (const [label, source] of [
        ['a module-level constant',
            visit('await page.goto(`${EXAMPLE_URL}?theme=${theme}`);', "const EXAMPLE_URL = '/examples/scheduler/demo/index.html';\n")],
        ['an awaited helper receiving the fixture',
            visit('const result = await open(page, theme);', 'const open = async (page, theme) => { await page.goto(`/examples/scheduler/demo/index.html${theme ? `?theme=${theme}` : \'\'}`); };\n')]
    ]) {
        test(`a fixed pathname qualifies with a dynamic query through ${label}`, () => {
            withTree(root => {
                const {full, specs} = selectSpecs({changed: [css], exampleCss: [css], root});

                expect(full).toBe(false);
                expect([...specs.keys()].toSorted()).toEqual([owner, adjacent, bare].toSorted())
            }, {
                [owner]   : source,
                [adjacent]: "await page.goto(`/examples/scheduler/${example}/index.html`);"
            })
        });
    }

    test('explicit theme consumers, foreign class imports and CSS imports keep the full tier', () => {
        const check = root => expect(selectSpecs({changed: [css], exampleCss: [css], root}).full).toBe(true);

        withTree(check, {'examples/scheduler/adjacent/app.mjs': `export default {additionalThemeFiles: ['${namespace}']};`});
        withTree(check, {
            'apps/other/Consumer.mjs'           : "import '../../examples/scheduler/demo/Helper.mjs';",
            'examples/scheduler/demo/Helper.mjs': "export {default} from './Viewport.mjs';"
        });
        withTree(check, {
            'apps/other/Consumer.mjs'               : "import {themeFiles} from '../../examples/scheduler/demo/ThemeFiles.mjs';\nexport default {additionalThemeFiles: themeFiles};",
            'examples/scheduler/demo/ThemeFiles.mjs': `export const themeFiles = ['${namespace}'];`
        });
        withTree(check, {'resources/css/src/Global.css': '@import "examples/scheduler/demo/Viewport.css";'});
    });
});

/**
 * The selection on this tree: how it splits into the tiers, what the classifier reads, and the historical reds it
 * replays.
 *
 * The replay fixture is the dry run's corpus: every red e2e run among the pull requests merged into `dev` from
 * 2026-10-13 to 2026-11-05, with its failing spec files and the changed files the E2E impact boundary admitted. A map
 * that narrows turns one of its caught or full rows into a miss, and the arm names that run.
 */
test.describe('e2e CI selection — the selection on this tree', () => {
    const root = path.resolve(import.meta.dirname, '../../../../..');

    test('the engine tier runs its selected files on a matrix sized to them, and a local-only spec in no job', () => {
        const engine    = enginePaths(root),
              fullCount = shardCountFor({paths: engine, durations: ENGINE_DURATIONS}),
              e2e       = path.join(root, 'test/playwright/e2e'),
              {ignore}  = selectExternalBrainSpecs(e2e),
              localOnly = fs.readdirSync(e2e, {recursive: true}).map(file => path.join('test/playwright/e2e', file))
                  .find(file => file.endsWith('.spec.mjs') && ignore.some(pattern => pattern.test(path.join(root, file))));

        expect(localOnly, 'control: the tree holds a local-only spec').toBeTruthy();
        expect(tierSelection({specs: new Set(engine), root}).engine.shards, 'the whole tier gets the full derived matrix').toBe(fullCount);
        expect(tierSelection({specs: new Set([engine[0], localOnly]), root})).toEqual({engine: {paths: [engine[0]], shards: 1}});
        expect(tierSelection({specs: new Set(), root})).toEqual({engine: {paths: [], shards: 0}});
        // Never more shards than files, even when nothing is measured
        expect(tierSelection({specs: new Set([engine[0]]), root, durations: {engine: {}}}).engine.shards).toBe(1)
    });

    test('shardCountFor derives shard counts <= 300 s, grows when totals grow, and keeps PR selections proportional', () => {
        const engine    = enginePaths(root),
              fullCount = shardCountFor({paths: engine, durations: ENGINE_DURATIONS}),
              buckets   = balancedShards({paths: engine, total: fullCount, durations: ENGINE_DURATIONS});

        expect(Math.max(...buckets.map(b => b.seconds)), 'no full-tier shard plans above 300 s').toBeLessThanOrEqual(MAX_SHARD_SECONDS);

        // Growing total seconds grows shard count automatically
        const doubled      = Object.fromEntries(Object.entries(ENGINE_DURATIONS).map(([k, v]) => [k, v * 2])),
              doubledCount = shardCountFor({paths: engine, durations: doubled});

        expect(doubledCount).toBeGreaterThan(fullCount);

        // Even when ceil(total / 285) would pack two 160 s specs into 320 s, shardCountFor bumps shards so max <= 300 s
        const skewed      = {'a.spec.mjs': 160, 'b.spec.mjs': 160, 'c.spec.mjs': 160},
              skewedPaths = Object.keys(skewed),
              skewedCount = shardCountFor({paths: skewedPaths, durations: skewed});

        expect(Math.ceil(480 / TARGET_SHARD_SECONDS), 'control: raw ceil(total/285) is 2').toBe(2);
        expect(skewedCount, 'bumped to 3 so no shard exceeds 300 s').toBe(3);
        expect(Math.max(...balancedShards({paths: skewedPaths, total: skewedCount, durations: skewed}).map(b => b.seconds))).toBeLessThanOrEqual(MAX_SHARD_SECONDS);

        // A single spec above 300 s sits alone on one shard and leaves the count where the other specs put it
        const outlierSpec  = 'test/playwright/e2e/portal/ExamplesCatalogTheme.spec.mjs',
              overCap      = {...ENGINE_DURATIONS, [outlierSpec]: MAX_SHARD_SECONDS + 1},
              overCapCount = shardCountFor({paths: engine, durations: overCap}),
              overBuckets  = balancedShards({paths: engine, total: overCapCount, durations: overCap}),
              multiBuckets = overBuckets.filter(bucket => bucket.paths.length > 1);

        expect(overCapCount, 'one spec above 300 s never explodes the matrix to paths.length').toBeLessThanOrEqual(fullCount + 2);
        expect(overCapCount, 'always stays within GitHub Actions matrix ceiling').toBeLessThanOrEqual(MAX_SHARDS);
        expect(Math.max(...multiBuckets.map(bucket => bucket.seconds)), 'every multi-spec shard stays <= 300 s').toBeLessThanOrEqual(MAX_SHARD_SECONDS);

        // Even an overloaded 300-spec fixture never exceeds MAX_SHARDS (256)
        const hugePaths     = Array.from({length: 300}, (_, index) => `huge-${index}.spec.mjs`),
              hugeDurations = Object.fromEntries(hugePaths.map(file => [file, 290]));

        expect(shardCountFor({paths: hugePaths, durations: hugeDurations})).toBe(MAX_SHARDS);

        // A selection gets proportionally fewer shards than the full tier, scaled by measured seconds
        const small = engine.slice(0, 12),
              heavy = Object.fromEntries(engine.map(file => [file, small.includes(file) ? 200 : 1]));

        expect(tierSelection({specs: new Set(small), root}).engine.shards).toBeLessThan(fullCount);
        expect(tierSelection({specs: new Set(small), root, durations: {engine: heavy}}).engine.shards).toBeGreaterThan(
            tierSelection({specs: new Set(small), root, durations: {engine: Object.fromEntries(engine.map(file => [file, 5]))}}).engine.shards
        )
    });

    test('the engine tier\'s shards run every file once, none heavier than another by more than its longest file', () => {
        const paths     = engineSelection({named: RUN_PATHS, root}),
              fullCount = shardCountFor({paths, durations: ENGINE_DURATIONS}),
              shards    = Array.from({length: fullCount}, (_, i) => balancedShard({paths, shard: `${i + 1}/${fullCount}`, durations: ENGINE_DURATIONS})),
              times     = shards.map(shard => shard.seconds),
              longest   = Math.max(...paths.map(file => ENGINE_DURATIONS[file] ?? 0));

        expect(paths, 'RUN_PATHS expands to the tier\'s files').toEqual(enginePaths(root));
        expect(shards.flatMap(shard => shard.paths).toSorted()).toEqual(paths);
        expect(Math.max(...times)).toBeLessThanOrEqual(MAX_SHARD_SECONDS);
        expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(Math.ceil(longest) + 1)
    });

    test('--engine-paths with SHARD prints that shard\'s files of TIER_PATHS, and the shards print them once', () => {
        const paths    = (named, shard) => execFileSync(process.execPath, ['buildScripts/util/e2eCiSelection.mjs', '--engine-paths'], {
                  cwd: root, env: {...process.env, SHARD: shard, TIER_PATHS: named.join(' ')}
              }).toString().split(' ').filter(Boolean),
              selected = enginePaths(root).filter(file => file.includes('/grid/')),
              sharded  = Array.from({length: 3}, (_, i) => paths(selected, `${i + 1}/3`));

        expect(paths(RUN_PATHS, ''), 'directories expand to the tier\'s files').toEqual(enginePaths(root));
        expect(sharded.every(files => files.length), 'no shard is empty').toBe(true);
        expect(sharded.flat().toSorted()).toEqual(selected)
    });

    test('the classifier reads a full selection as its reasons and derived matrix, and a selected one as the engine tier\'s files and matrix', () => {
        const full      = selectionOutput({changed: ['src/core/Base.mjs'], root}),
              selected  = selectionOutput({changed: ['src/calendar/view/month/Component.mjs'], root}),
              read      = (out, key) => new RegExp(`^${key}=(.*)$`, 'm').exec(out)?.[1],
              fullCount = shardCountFor({paths: enginePaths(root), durations: ENGINE_DURATIONS}),
              [shards]  = JSON.parse(read(selected, 'e2e_engine_shards')),
              [fullOut] = JSON.parse(read(full, 'e2e_engine_shards'));

        expect(read(full, 'e2e_selection')).toBe('full');
        expect(fullOut).toBe(fullCount);
        expect(JSON.parse(read(full, 'e2e_engine_matrix'))).toEqual(Array.from({length: fullCount}, (_, index) => index + 1));
        expect(full).toContain('src/core/Base.mjs: foundation');

        expect([read(selected, 'e2e_selection'), read(selected, 'run_e2e')]).toEqual(['selected', 'true']);
        expect(JSON.parse(read(selected, 'e2e_engine_matrix'))).toEqual(Array.from({length: shards}, (_, index) => index + 1));
        expect(read(selected, 'e2e_engine_paths').split(' ').length).toBeGreaterThanOrEqual(shards);
        expect(selected, 'no output names a Brain tier').not.toMatch(/^e2e_brain_/m)
    });

    test('Playwright JSON reports feed the merged stored timing table and missing/corrupt stored tables fall back cleanly', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-e2e-timings-'));

        try {
            const report = {
                stats : {duration: 24500, startTime: '2026-12-13T06:00:00.000Z'},
                suites: [{
                    file : 'grid/NewSpec.spec.mjs',
                    specs: [{
                        file : 'grid/NewSpec.spec.mjs',
                        tests: [{
                            results: [
                                {duration: 3000, startTime: '2026-12-13T06:00:05.000Z', status: 'passed'},
                                {duration: 4500, startTime: '2026-12-13T06:00:10.000Z', status: 'passed'},
                                {duration: 0,    startTime: '2026-12-13T06:00:15.000Z', status: 'skipped'}
                            ]
                        }]
                    }],
                    suites: []
                }]
            };

            const extracted = durationsFromPlaywrightReport(report);
            expect(extracted).toEqual({'test/playwright/e2e/grid/NewSpec.spec.mjs': 14.5});

            const merged = mergeShardTimings([
                {plannedSeconds: 180, realSeconds: 175.4, shard: '1/2', specs: extracted},
                {plannedSeconds: 190, realSeconds: 201.2, shard: '2/2', specs: {'test/playwright/e2e/core/Boot.spec.mjs': 12.3}}
            ]);
            expect(merged).toEqual({
                'test/playwright/e2e/core/Boot.spec.mjs'   : 12.3,
                'test/playwright/e2e/grid/NewSpec.spec.mjs': 14.5
            });

            // Stored envelope and flat map both drive the next plan without touching committed e2eEngineDurations.json
            const storedFile = path.join(dir, 'stored.json');
            fs.writeFileSync(storedFile, JSON.stringify(merged));
            expect(loadEngineDurations(storedFile)).toEqual({durations: merged, runs: [merged], source: 'stored'});

            // buildNextTimingsTable carries forward unmeasured heavy specs, prunes deleted specs, and keeps rolling max headroom
            const heavySpec   = 'test/playwright/e2e/portal/ExamplesCatalogTheme.spec.mjs',
                  newSpec     = 'test/playwright/e2e/grid/NewSpec.spec.mjs',
                  removedSpec = 'test/playwright/e2e/old/Removed.spec.mjs',
                  tierPaths   = [heavySpec, newSpec, 'test/playwright/e2e/core/Boot.spec.mjs'],
                  base        = {[heavySpec]: 250, [removedSpec]: 80, 'test/playwright/e2e/core/Boot.spec.mjs': 15};

            // A lost shard artifact omits heavySpec; it carries forward instead of dropping to P90, while removedSpec is pruned
            const afterLoss = buildNextTimingsTable({
                base,
                measured: {[newSpec]: 14.5, 'test/playwright/e2e/core/Boot.spec.mjs': 10},
                tierPaths
            });

            expect(afterLoss.durations).toEqual({
                'test/playwright/e2e/core/Boot.spec.mjs'                  : 15,
                'test/playwright/e2e/grid/NewSpec.spec.mjs'               : 14.5,
                'test/playwright/e2e/portal/ExamplesCatalogTheme.spec.mjs': 250
            });
            expect(afterLoss.durations[removedSpec]).toBeUndefined();

            // Envelope round-trips through loadEngineDurations and ages out old peaks after TIMINGS_HISTORY_LIMIT faster runs
            const envelopeFile = path.join(dir, 'envelope.json');
            fs.writeFileSync(envelopeFile, JSON.stringify(afterLoss));
            expect(loadEngineDurations(envelopeFile)).toEqual({durations: afterLoss.durations, runs: afterLoss.runs, source: 'stored'});

            let rolling = afterLoss;
            for (let i = 0; i < TIMINGS_HISTORY_LIMIT; i++) {
                rolling = buildNextTimingsTable({
                    base    : rolling.durations,
                    baseRuns: rolling.runs,
                    measured: {[heavySpec]: 120, [newSpec]: 12, 'test/playwright/e2e/core/Boot.spec.mjs': 9},
                    tierPaths
                })
            }

            expect(rolling.runs).toHaveLength(TIMINGS_HISTORY_LIMIT);
            expect(rolling.durations[heavySpec], 'old peak ages out after TIMINGS_HISTORY_LIMIT faster runs').toBe(120);
            expect(buildNextTimingsTable({base, measured: {}, tierPaths}), 'empty merge writes nothing').toBeNull();

            // Missing or malformed stored file falls back cleanly to committed table without throwing
            expect(loadEngineDurations(path.join(dir, 'missing.json'))).toEqual({durations: ENGINE_DURATIONS, runs: [], source: 'committed'});
            const corruptFile = path.join(dir, 'corrupt.json');
            fs.writeFileSync(corruptFile, '{not valid json');
            expect(loadEngineDurations(corruptFile)).toEqual({durations: ENGINE_DURATIONS, runs: [], source: 'committed'});

            // Planned-vs-real summary table lists shards in order with slowest shard callout
            const md = formatShardTimingsSummary([
                {plannedSeconds: 190, realSeconds: 201.2, shard: '2/2', specCount: 1},
                {plannedSeconds: 180, realSeconds: 175.4, shard: '1/2', specCount: 1}
            ]);
            expect(md).toContain('| 1/2 | 1 | 180.0 | 175.4 | -4.6 |');
            expect(md).toContain('| 2/2 | 1 | 190.0 | 201.2 | +11.2 |');
            expect(md).toContain('Slowest shard: **201.2 s**');

            // `--plan-full` emits a full dynamic matrix using the stored table
            const planOut = fullPlanOutput({durations: merged, root, source: 'stored'});
            expect(planOut).toContain('e2e_selection=full\n');
            expect(planOut).toContain('from stored timings')
        } finally {
            fs.rmSync(dir, {force: true, recursive: true})
        }
    });

    test('on this tree, a module no static edge names runs every spec', () => {
        const map     = specReach({root}),
              reached = new Set([...map.specs.values()].flatMap(({reach}) => [...reach])),
              orphan  = [...map.tracked].find(file => /^src\/.+\.mjs$/.test(file) && !reached.has(file) &&
                  !FOUNDATION.some(rule => rule.test(file)) && !RUNTIME_LOADING.test(fs.readFileSync(path.join(root, file), 'utf8'))),
              output  = selectionOutput({changed: [orphan], root});

        expect(orphan, 'control: this tree holds a module no static edge names').toBeTruthy();
        expect(output).toMatch(/^e2e_selection=full$/m);
        expect(output).toContain(`- ${orphan}: no static edge names it`);
        expect(output).not.toMatch(/^run_e2e=/m)
    });

    test('the engine workflow carries no static shard matrix and wires stored timings end-to-end', () => {
        const testWorkflowText = fs.readFileSync(path.join(root, '.github/workflows/test.yml'), 'utf8'),
              testWorkflow     = yaml.load(testWorkflowText),
              engineJob        = testWorkflow.jobs['e2e-engine'],
              gateJob          = testWorkflow.jobs['e2e-engine-gate'];

        expect(engineJob.strategy.matrix.shard).not.toContain('26');
        expect(engineJob.strategy.matrix.shards).not.toContain('[26]');
        const shardRestore = engineJob.steps.find(step => step.uses === 'actions/cache/restore@v6' && String(step.with?.key).includes('e2e_durations_cache_key'));
        expect(shardRestore?.with?.['fail-on-cache-miss']).toBe(true);
        expect(shardRestore?.['continue-on-error']).not.toBe(true);
        expect(engineJob.steps.some(step => String(step.run).includes('--write-shard-timings'))).toBe(true);
        const mergeStep = gateJob.steps.find(step => String(step.run).includes('--merge-timings'));
        expect(mergeStep?.run).toContain('--base-file');
        expect(mergeStep?.['continue-on-error']).toBe(true);
        expect(gateJob.steps.some(step => step.uses === 'actions/cache/restore@v6' && String(step.with?.key).includes('e2e_durations_cache_key'))).toBe(true);
        const saveStep = gateJob.steps.find(step => step.uses === 'actions/cache/save@v6');
        expect(saveStep?.if).toContain("github.event_name == 'push'");
        expect(saveStep?.if).toContain("github.ref == 'refs/heads/dev'");

        const guide = fs.readFileSync(path.join(root, 'learn/guides/testing/WhiteboxE2E.md'), 'utf8');
        expect(guide).not.toContain('--engine-durations');
        expect(guide).not.toContain('twenty-six shards');
        expect(guide).toContain('e2eEngineDurations.json')
    });

    test('the engine run step takes its shard\'s files from --engine-paths, never Playwright\'s count split', () => {
        // The components job in the same workflow does pass `--shard`, so only the engine job's steps are read
        const steps = yaml.load(fs.readFileSync(path.join(root, '.github/workflows/test.yml'), 'utf8')).jobs['e2e-engine'].steps,
              runs  = steps.map(step => `${step.run ?? ''}\n${JSON.stringify(step.env ?? {})}`).join('\n');

        expect(runs).toContain('paths=$(node buildScripts/util/e2eCiSelection.mjs --engine-paths)');
        expect(runs).not.toMatch(/--shard[= ]/)
    });

    test('every historical red in an engine-tier spec runs in full, runs its failing spec, or is a recorded miss', () => {
        const rows   = JSON.parse(fs.readFileSync(path.join(root, 'test/playwright/unit/buildScripts/fixtures/e2eSelectionReplay.json'), 'utf8')),
              map    = specReach({root}),
              engine = new Set(enginePaths(root)),
              // The misses the dry run's receipt records. The change reaches runtime code, but not the failing spec.
              misses = {
                  39582656813: 'DockTabOverflowNL, no cause on record; the change is portal data',
                  40202145032: 'HeaderMenuInteractionNL, no cause on record; the change is the calendar week view',
                  41666963270: 'IssuesShowcase, a read that raced the lazily loaded menu triggers; the change is Carousel',
                  // The map places this engine-tier spec, and its reach has no src/functional module
                  42042806935: 'DockCrossWindowWitnessNL, a harness red (target worker cw-win-a missing); the change is useMemo',
                  42058376779: 'DockCrossWindowWitnessNL, the same harness red on a rerun of that change'
              },
              // A red in a spec no CI job runs any more (a local-only one) is out of reach by decision. So is a
              // row the boundary left out, which could not run any spec, and a spec renamed since, which cannot be asked for
              replayed = rows.map(row => ({...row, failing: row.failing.filter(spec => engine.has(spec))}))
                  .filter(row => row.admitted.length && row.failing.length && row.failing.every(spec => map.specs.has(spec))),
              skipped  = replayed.filter(row => {
                  const {full, specs} = selectSpecs({changed: row.admitted, map, root});

                  return !full && !row.failing.every(spec => specs.has(spec))
              });

        expect(replayed.length, 'control: most rows still replay').toBeGreaterThan(rows.length / 2);
        expect(skipped.map(row => row.run).filter(run => !misses[run]), 'reds the selection now skips').toEqual([])
    });
});
