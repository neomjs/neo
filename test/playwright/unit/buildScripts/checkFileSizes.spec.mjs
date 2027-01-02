import {test, expect}                                                from '@playwright/test';
import {spawnSync}                                                   from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os                                                            from 'node:os';
import path                                                          from 'node:path';

import {
    DEFAULT_THRESHOLDS,
    evaluateMeasurements,
    isInScopePath,
    measureSource,
    parseGrowthDeclarations,
    parseScanRoots,
    reconcileBaseline
} from '../../../../buildScripts/util/check-file-sizes.mjs';

const measured = codeLines => ({
    codeLines,
    docLines  : 0,
    docPercent: 0,
    status    : 'measured',
    totalLines: codeLines
});

const evaluate = ({
    current,
    base = {},
    head = {},
    body = '',
    changed = null,
    compareBase = true
}) => evaluateMeasurements({
    measurements: Object.fromEntries(
        Object.entries(current).map(([file, codeLines]) => [file, measured(codeLines)])
    ),
    baseBaseline: base,
    changedFiles: changed && new Set(changed),
    headBaseline: head,
    declarations: parseGrowthDeclarations(body),
    compareBase,
    thresholds  : DEFAULT_THRESHOLDS
});

test.describe('check-file-sizes', () => {
    test('scope admits the four guarded roots and rejects adjacent trees', () => {
        expect([
            'src/a.mjs',
            'apps/a.mjs',
            'examples/a.mjs',
            'buildScripts/a.mjs'
        ].every(file => isInScopePath(file))).toBe(true);
        expect(isInScopePath('test/a.mjs')).toBe(false);
        expect(isInScopePath('src/a.js')).toBe(false);
    });

    test.describe('parser-owned measurement', () => {
        test('counts token-bearing lines while excluding comments and blanks', () => {
            const source = [
                '/**',
                ' * Documentation, not code.',
                ' */',
                '',
                'const value = 1; // trailing documentation',
                'const url = "https://example.test/a//b";',
                'const marker = "/* still a string */";',
                '',
                'export default value;'
            ].join('\n');

            const result = measureSource(source, 'src/example.mjs');

            expect(result).toMatchObject({
                codeLines : 4,
                docLines  : 4,
                status    : 'measured',
                totalLines: 9
            });
        });

        test('counts each nonblank line spanned by a multiline token', () => {
            const result = measureSource('const text = `one\n\ntwo`;\nexport default text;', 'src/template.mjs');

            expect(result.codeLines).toBe(3);
        });

        test('returns not-measured on parse failure, never a clean zero', () => {
            const result = measureSource('export const broken = ;', 'src/broken.mjs');

            expect(result.status).toBe('not-measured');
            expect(result.codeLines).toBeNull();
            expect(result.error).toContain('Unexpected token');

            const evaluation = evaluateMeasurements({
                measurements: {'src/broken.mjs': result},
                baseBaseline: {},
                headBaseline: {},
                declarations: parseGrowthDeclarations(''),
                compareBase : true,
                thresholds  : DEFAULT_THRESHOLDS
            });

            expect(evaluation.rows[0]).toMatchObject({band: 'not-measured', verdict: 'fail'});
            expect(evaluation.violations[0].reason).toContain('not-measured');
        });
    });

    test.describe('three thresholds, one gate', () => {
        test('labels admitted files yellow and red without changing their verdict', () => {
            const result = evaluate({
                current: {
                    'src/yellow.mjs': 1_500,
                    'src/red.mjs'   : 2_000
                },
                base: {
                    'src/yellow.mjs': 1_500,
                    'src/red.mjs'   : 2_000
                },
                head: {
                    'src/yellow.mjs': 1_500,
                    'src/red.mjs'   : 2_000
                }
            });

            expect(result.violations).toEqual([]);
            expect(result.rows.map(row => [row.file, row.band, row.verdict])).toEqual([
                ['src/red.mjs', 'red', 'pass'],
                ['src/yellow.mjs', 'yellow', 'pass']
            ]);
        });

        test('an unbaselined file fails at 1001 and passes at 1000', () => {
            const result = evaluate({
                current: {
                    'src/at-target.mjs'  : 1_000,
                    'src/over-target.mjs': 1_001
                }
            });

            expect([...new Set(result.violations.map(item => item.file))]).toEqual(['src/over-target.mjs']);
            expect(result.violations.map(item => item.reason).join('\n')).toMatch(/enroll[\s\S]*size-guard-growth/u);
            expect(result.rows.find(row => row.file === 'src/at-target.mjs').verdict).toBe('pass');
        });

        test('doc percentage is reported but cannot change the verdict', () => {
            const measurements = {
                'src/doc-heavy.mjs': {
                    ...measured(1_000),
                    docLines  : 9_000,
                    docPercent: 90,
                    totalLines: 10_000
                }
            };

            const result = evaluateMeasurements({
                measurements,
                baseBaseline: {},
                headBaseline: {},
                declarations: parseGrowthDeclarations(''),
                compareBase : true,
                thresholds  : DEFAULT_THRESHOLDS
            });

            expect(result.violations).toEqual([]);
            expect(result.rows[0]).toMatchObject({docPercent: 90, verdict: 'pass'});
        });
    });

    test.describe('row demands are scoped to the changed set (#18345)', () => {
        const
            mine   = 'src/large.mjs',
            theirs = 'src/other.mjs';

        test('a stale row on a path this change did not touch is reported, not gated', () => {
            // The defect, twice in ninety minutes: a baseline row goes stale on the base branch and
            // every unrelated pull request — a dependency bot's included — is told to lower a number
            // its diff never touched, and cannot justify.
            const result = evaluate({
                changed: [mine],
                current: {[mine]: 1_100, [theirs]: 1_415},
                base   : {[mine]: 1_100, [theirs]: 1_419},
                head   : {[mine]: 1_100, [theirs]: 1_419}
            });

            expect(result.violations).toEqual([]);
            expect(result.rows.find(row => row.file === theirs).verdict).toBe('pass');
            // Reported, not silenced — the row still carries its measurement.
            expect(result.rows.find(row => row.file === theirs).codeLines).toBe(1_415);
        });

        test('NON-VACUITY: the same stale row on a path this change DID touch still fails', () => {
            // Without this, the arm above passes on a guard that stopped checking anything at all.
            const result = evaluate({
                changed: [mine, theirs],
                current: {[mine]: 1_100, [theirs]: 1_415},
                base   : {[mine]: 1_100, [theirs]: 1_419},
                head   : {[mine]: 1_100, [theirs]: 1_419}
            });

            expect(result.violations[0].reason).toContain('lower the HEAD baseline');
        });

        test('the GROWTH gate is untouched by the scoping', () => {
            // The one that must never be scoped away. Growth is why the ratchet exists, and a future
            // refactor that applies the changed-set filter to the declaration branch would disarm it
            // while leaving every other arm green.
            const result = evaluate({
                changed: [mine],
                current: {[mine]: 1_201},
                base   : {[mine]: 1_200},
                head   : {[mine]: 1_201}
            });

            expect(result.violations[0].reason).toContain('size-guard-growth');
        });

        test('enrollment of a newly added offender still needs declaration and row', () => {
            const result = evaluate({changed: [mine], current: {[mine]: 1_201}, base: {}, head: {}});

            expect(result.violations.map(violation => violation.reason).join(' ')).toContain('enroll');
        });

        test('RA-1: a baseline-only change cannot raise an untouched row unchecked', () => {
            // The two-step ratchet bypass @neo-gpt executed against the first revision of this fix.
            // `changedFilesAtRef` collects in-scope `.mjs` paths only, so a change touching just the
            // baseline JSON presents an EMPTY source set. Waiving on source membership alone let it
            // inflate any ceiling; a later change could then grow that source under the raised limit
            // and read as a *shrink*, requiring no growth declaration at all.
            const raised = evaluate({
                changed: [],
                current: {[theirs]: 1_200},
                base   : {[theirs]: 1_200},
                head   : {[theirs]: 9_000}
            });

            expect(raised.violations[0].reason).toContain('HEAD baseline must equal the measured count');
        });

        test('RA-1: ordinary growth on a touched file still needs a declaration', () => {
            // The bypass is stopped at step ONE — the arm above prevents an inflated base from being
            // created — so this is not "step two". Named for what it actually is: the control that
            // the waiver did not weaken ordinary growth against a normal base.
            //
            // Stated because the arm's name previously overclaimed it (@neo-gpt, R2): an ALREADY
            // inflated base is NOT retroactively rejected. `base 9000 / current 1500 / head 1500`
            // returns zero violations, because against that base 1500 is a shrink. Nothing here
            // reaches back to undo a ceiling; the guarantee is that this waiver cannot mint one.
            const grown = evaluate({
                changed: [theirs],
                current: {[theirs]: 1_500},
                base   : {[theirs]: 1_200},
                head   : {[theirs]: 1_500}
            });

            expect(grown.violations[0].reason).toContain('size-guard-growth');
        });

        test('RA-1: a legitimate baseline-only correction still passes', () => {
            // The positive that keeps the arm above from being a blanket refusal: lowering a row to
            // a measurement that already shrank on the base branch is exactly the repair we want.
            const corrected = evaluate({
                changed: [],
                current: {[theirs]: 1_199},
                base   : {[theirs]: 1_200},
                head   : {[theirs]: 1_199}
            });

            expect(corrected.violations).toEqual([]);
        });

        test('RA-1: an untouched unparsable file still fails, never a green with FAIL printed', () => {
            // The exemption is decided AFTER the measurement branch. Before that, an untouched
            // `not-measured` row printed `FAIL` while the process exited 0 — a green that means
            // nothing, which is the defect class this guard exists to prevent.
            const result = evaluateMeasurements({
                measurements: {[theirs]: {status: 'not-measured', codeLines: null, docLines: 0, docPercent: 0}},
                baseBaseline: {[theirs]: 1_200},
                changedFiles: new Set(),
                headBaseline: {[theirs]: 1_200},
                declarations: parseGrowthDeclarations(''),
                compareBase : true,
                thresholds  : DEFAULT_THRESHOLDS
            });

            expect(result.violations[0].reason).toContain('not-measured');
        });

        test('whole-tree mode has no diff to be outside of, so every path stays in scope', () => {
            // `changed: null` is the on-demand audit. Exempting everything there would make the
            // whole-tree run structurally incapable of reporting the very drift it exists to find.
            const result = evaluate({
                current: {[theirs]: 1_415},
                base   : {[theirs]: 1_419},
                head   : {[theirs]: 1_419}
            });

            expect(result.violations[0].reason).toContain('lower the HEAD baseline');
        })
    });

    test.describe('base-to-HEAD ratchet', () => {
        const file = 'src/large.mjs';

        test('equality passes only with the ceiling preserved', () => {
            expect(evaluate({current: {[file]: 1_200}, base: {[file]: 1_200}, head: {[file]: 1_200}}).violations)
                .toEqual([]);

            const raised = evaluate({current: {[file]: 1_200}, base: {[file]: 1_200}, head: {[file]: 1_300}});

            expect(raised.violations[0].reason).toContain('HEAD baseline must equal the measured count');
        });

        test('a shrink fails with a stale ceiling and passes when the HEAD entry turns', () => {
            const stale   = evaluate({current: {[file]: 1_199}, base: {[file]: 1_200}, head: {[file]: 1_200}}),
                  lowered = evaluate({current: {[file]: 1_199}, base: {[file]: 1_200}, head: {[file]: 1_199}});

            expect(stale.violations[0].reason).toContain('lower the HEAD baseline');
            expect(lowered.violations).toEqual([]);
        });

        test('raising only the JSON cannot disguise code growth', () => {
            const result = evaluate({current: {[file]: 1_201}, base: {[file]: 1_200}, head: {[file]: 1_201}});

            expect(result.violations[0].reason).toContain('size-guard-growth');
        });

        test('declared growth passes only when the HEAD entry equals the measured count', () => {
            const body = `size-guard-growth: ${file} — the destination owner lands in the next leaf`;

            expect(evaluate({current: {[file]: 1_201}, base: {[file]: 1_200}, head: {[file]: 1_201}, body}).violations)
                .toEqual([]);

            const staleHead = evaluate({current: {[file]: 1_201}, base: {[file]: 1_200}, head: {[file]: 1_200}, body});

            expect(staleHead.violations[0].reason).toContain('HEAD baseline must equal the measured count');
        });

        test('a new offender requires both exact declaration and enrollment', () => {
            const body = `size-guard-growth: ${file} — temporarily owns the new parser seam`;

            expect(evaluate({current: {[file]: 1_001}, head: {[file]: 1_001}, body}).violations).toEqual([]);

            expect(evaluate({current: {[file]: 1_001}, head: {[file]: 1_001}}).violations[0].reason)
                .toContain('size-guard-growth');

            expect(evaluate({current: {[file]: 1_001}, body}).violations[0].reason)
                .toContain('enroll');
        });

        test('at-target and deleted paths cannot retain baseline entries', () => {
            const atTarget = evaluate({current: {[file]: 1_000}, base: {[file]: 1_200}, head: {[file]: 1_200}}),
                  deleted  = evaluate({current: {}, base: {[file]: 1_200}, head: {[file]: 1_200}});

            expect(atTarget.violations[0].reason).toContain('remove');
            expect(deleted.violations[0].reason).toContain('remove');

            expect(evaluate({current: {[file]: 1_000}, base: {[file]: 1_200}}).violations).toEqual([]);
            expect(evaluate({current: {}, base: {[file]: 1_200}}).violations).toEqual([]);
        });

        test('on-demand mode verifies HEAD alignment and declares that history was not evaluated', () => {
            const result = evaluate({
                current    : {[file]: 1_200},
                head       : {[file]: 1_200},
                compareBase: false
            });

            expect(result.violations).toEqual([]);
            expect(result.monotonicityEvaluated).toBe(false);
        });
    });

    test.describe('growth declaration grammar', () => {
        test('accepts the exact anchored grammar and records the reason', () => {
            const parsed = parseGrowthDeclarations('size-guard-growth: src/large.mjs — the owner does not exist yet');

            expect(parsed.declarations.get('src/large.mjs')).toBe('the owner does not exist yet');
            expect(parsed.malformed).toEqual([]);
        });

        test('ignores prose that merely names the marker', () => {
            const parsed = parseGrowthDeclarations('Use `size-guard-growth:` only when a measured path grew.');

            expect([...parsed.declarations]).toEqual([]);
            expect(parsed.malformed).toEqual([]);
        });

        test('rejects malformed, wrong-dash, unsafe, and duplicate lines', () => {
            const parsed = parseGrowthDeclarations([
                'size-guard-growth: src/no-reason.mjs —',
                'size-guard-growth: src/ascii.mjs - reason',
                'size-guard-growth: ../outside.mjs — reason',
                'size-guard-growth: src/dup.mjs — first',
                'size-guard-growth: src/dup.mjs — second'
            ].join('\n'));

            expect(parsed.declarations.has('src/dup.mjs')).toBe(false);
            expect(parsed.malformed).toHaveLength(4);
            expect(parsed.duplicates).toEqual(['src/dup.mjs']);
        });

        test('a declaration for another path does not admit growth', () => {
            const result = evaluate({
                current: {'src/large.mjs': 1_201},
                base   : {'src/large.mjs': 1_200},
                head   : {'src/large.mjs': 1_201},
                body   : 'size-guard-growth: src/other.mjs — unrelated'
            });

            expect(result.violations[0].reason).toContain('src/large.mjs');
            expect(result.unusedDeclarations).toEqual(['src/other.mjs']);
        });
    });

    test('reconcileBaseline writes measured offenders only and removes target/deleted entries', () => {
        const next = reconcileBaseline({
            measurements: {
                'src/b.mjs' : measured(1_200),
                'src/a.mjs' : measured(1_100),
                'src/ok.mjs': measured(1_000)
            },
            thresholds: DEFAULT_THRESHOLDS
        });

        expect(next).toEqual({
            'src/a.mjs': 1_100,
            'src/b.mjs': 1_200
        });
    });

    test('the guards job runs the ratchet against the base commit and the live PR body', () => {
        // The shared baseline fetches the live body and the full history from v2.9.0 on, and its own contract test pins both
        const workflow = readFileSync('.github/workflows/pr-baseline.yml', 'utf8'),
              guard    = workflow.split('\n').find(line => line.includes('"name": "file sizes"')) || '',
              version  = workflow.match(/reusable-pr-baseline\.yml@v(\d+)\.(\d+)\.\d+/) || [];

        expect(guard).toContain('npm run check-file-sizes');
        expect(guard).toContain('--base \\"$BASE_SHA\\"');
        expect(guard).toContain('--pr-body-file \\"$BODY_FILE\\"');
        expect(Number(version[1]) * 1000 + Number(version[2])).toBeGreaterThanOrEqual(2009);
    });

    test.describe('external repo-root and custom scan-roots parameterization', () => {
        const scriptPath = path.resolve(import.meta.dirname, '../../../../buildScripts/util/check-file-sizes.mjs');

        const makeCode = lines => Array.from({length: lines}, (_, i) => `export const line${i} = ${i};`).join('\n') + '\n';

        const git = (cwd, args) => {
            const result = spawnSync('git', args, {
                cwd,
                encoding: 'utf8',
                env     : {
                    ...process.env,
                    GIT_AUTHOR_EMAIL   : 'test@example.test',
                    GIT_AUTHOR_NAME    : 'Test',
                    GIT_COMMITTER_EMAIL: 'test@example.test',
                    GIT_COMMITTER_NAME : 'Test'
                }
            });

            if (result.status !== 0) {
                throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
            }

            return result.stdout.trim()
        };

        test('parseScanRoots normalizes valid lists and rejects empty or traversal roots', () => {
            expect(parseScanRoots('ai/, src, ai')).toEqual(['ai', 'src']);
            expect(parseScanRoots(['ai/services', 'src'])).toEqual(['ai/services', 'src']);

            for (const bad of ['', '   ', 'ai,,src', '/ai', '../ai', 'ai/../src', 'ai\\sub', '.', []]) {
                expect(() => parseScanRoots(bad)).toThrow()
            }
        });

        test('parseGrowthDeclarations and evaluateMeasurements honor caller roots and baselinePath', () => {
            const roots        = ['ai', 'src'],
                  baselinePath = 'ai/scripts/lint/file-size-baseline.json',
                  parsed       = parseGrowthDeclarations([
                      'size-guard-growth: ai/services/large.mjs — extraction in next leaf',
                      'size-guard-growth: apps/ignored.mjs — outside caller roots'
                  ].join('\n'), roots);

            expect(parsed.declarations.get('ai/services/large.mjs')).toBe('extraction in next leaf');
            expect(parsed.declarations.has('apps/ignored.mjs')).toBe(false);
            expect(parsed.malformed).toEqual(['size-guard-growth: apps/ignored.mjs — outside caller roots']);

            const ok = evaluateMeasurements({
                measurements: {'ai/services/large.mjs': measured(1_201)},
                baseBaseline: {'ai/services/large.mjs': 1_200},
                baselinePath,
                headBaseline: {'ai/services/large.mjs': 1_201},
                declarations: parsed,
                compareBase : true,
                roots,
                thresholds  : DEFAULT_THRESHOLDS
            });

            expect(ok.violations).toEqual([]);

            const badBaseline = evaluateMeasurements({
                measurements: {'ai/services/large.mjs': measured(1_100)},
                baseBaseline: {},
                baselinePath,
                headBaseline: {'apps/out.mjs': 1_100},
                declarations: parseGrowthDeclarations('', roots),
                compareBase : false,
                roots,
                thresholds  : DEFAULT_THRESHOLDS
            });

            expect(badBaseline.violations[0]).toEqual({
                file  : baselinePath,
                reason: 'HEAD baseline contains out-of-scope path apps/out.mjs.'
            });
        });

        test('CLI enforces bootstrap, shrink, and growth declarations in an external git repository', () => {
            const tempRepo = mkdtempSync(path.join(os.tmpdir(), 'neo-check-file-sizes-')),
                  baseline = 'ai/scripts/lint/file-size-baseline.json',
                  runCli   = args => spawnSync(process.execPath, [scriptPath, ...args], {encoding: 'utf8'});

            try {
                mkdirSync(path.join(tempRepo, 'ai/services'), {recursive: true});
                mkdirSync(path.join(tempRepo, 'test'), {recursive: true});
                writeFileSync(path.join(tempRepo, 'ai/services/large.mjs'), makeCode(7));
                writeFileSync(path.join(tempRepo, 'test/ignored.mjs'), makeCode(12));

                git(tempRepo, ['init', '-b', 'dev']);
                git(tempRepo, ['add', '.']);
                git(tempRepo, ['commit', '-m', 'seed external repo']);
                const initialSha = git(tempRepo, ['rev-parse', 'HEAD']);

                // Missing baseline without --fix fails closed
                const missing = runCli([
                    '--repo-root', tempRepo,
                    '--roots', 'ai,src',
                    '--baseline', baseline,
                    '--target', '5', '--yellow', '8', '--red', '10'
                ]);
                expect(missing.status).toBe(1);
                expect(missing.stderr).toContain('Could not read HEAD baseline');

                // Invalid --roots fails closed
                const badRoots = runCli([
                    '--repo-root', tempRepo,
                    '--roots', '../ai',
                    '--baseline', baseline
                ]);
                expect(badRoots.status).toBe(1);
                expect(badRoots.stderr).toContain('invalid scan root');

                // Bootstrap with --fix creates the baseline JSON for caller roots only
                const bootstrap = runCli([
                    '--repo-root', tempRepo,
                    '--roots', 'ai,src',
                    '--baseline', baseline,
                    '--target', '5', '--yellow', '8', '--red', '10',
                    '--fix'
                ]);
                expect(bootstrap.status).toBe(0);
                expect(JSON.parse(readFileSync(path.join(tempRepo, baseline), 'utf8'))).toEqual({
                    'ai/services/large.mjs': 7
                });

                git(tempRepo, ['add', baseline]);
                git(tempRepo, ['commit', '-m', 'commit baseline']);
                const baseSha = git(tempRepo, ['rev-parse', 'HEAD']);

                // First-time bootstrap PR against a base ref that lacks the baseline passes whole-tree audit
                const bootstrapAgainstBase = runCli([
                    '--repo-root', tempRepo,
                    '--roots', 'ai,src',
                    '--baseline', baseline,
                    '--base', initialSha,
                    '--target', '5', '--yellow', '8', '--red', '10'
                ]);
                expect(bootstrapAgainstBase.status).toBe(0);
                expect(bootstrapAgainstBase.stdout).toContain('one-time baseline bootstrap');

                // Shrink 7 -> 6 with stale baseline fails; lowered baseline passes
                writeFileSync(path.join(tempRepo, 'ai/services/large.mjs'), makeCode(6));
                git(tempRepo, ['add', 'ai/services/large.mjs']);
                git(tempRepo, ['commit', '-m', 'shrink file without lowering baseline']);

                const staleShrink = runCli([
                    '--repo-root', tempRepo,
                    '--roots', 'ai,src',
                    '--baseline', baseline,
                    '--base', baseSha,
                    '--target', '5', '--yellow', '8', '--red', '10'
                ]);
                expect(staleShrink.status).toBe(1);
                expect(staleShrink.stderr).toContain('lower the HEAD baseline for ai/services/large.mjs from 7 to the measured count 6');

                writeFileSync(path.join(tempRepo, baseline), JSON.stringify({'ai/services/large.mjs': 6}, null, 4) + '\n');
                const cleanShrink = runCli([
                    '--repo-root', tempRepo,
                    '--roots', 'ai,src',
                    '--baseline', baseline,
                    '--base', baseSha,
                    '--target', '5', '--yellow', '8', '--red', '10'
                ]);
                expect(cleanShrink.status).toBe(0);

                // Growth 7 -> 8 without declaration fails; exact ai/ declaration passes
                writeFileSync(path.join(tempRepo, 'ai/services/large.mjs'), makeCode(8));
                writeFileSync(path.join(tempRepo, baseline), JSON.stringify({'ai/services/large.mjs': 8}, null, 4) + '\n');
                git(tempRepo, ['add', 'ai/services/large.mjs', baseline]);
                git(tempRepo, ['commit', '-m', 'grow file']);

                const undeclaredGrowth = runCli([
                    '--repo-root', tempRepo,
                    '--roots', 'ai,src',
                    '--baseline', baseline,
                    '--base', baseSha,
                    '--target', '5', '--yellow', '8', '--red', '10'
                ]);
                expect(undeclaredGrowth.status).toBe(1);
                expect(undeclaredGrowth.stderr).toContain('size-guard-growth: ai/services/large.mjs — <reason>');

                const bodyFile = path.join(tempRepo, 'pr-body.md');
                writeFileSync(bodyFile, 'size-guard-growth: ai/services/large.mjs — temporary extraction seam\n');

                const declaredGrowth = runCli([
                    '--repo-root', tempRepo,
                    '--roots', 'ai,src',
                    '--baseline', baseline,
                    '--base', baseSha,
                    '--pr-body-file', bodyFile,
                    '--target', '5', '--yellow', '8', '--red', '10'
                ]);
                expect(declaredGrowth.status).toBe(0);

                // Literal scan roots containing glob metacharacters must not enroll matching sibling directories
                const literalBaseline = 'ai/scripts/lint/literal-root-baseline.json';
                mkdirSync(path.join(tempRepo, 'ai/service[ab]'), {recursive: true});
                mkdirSync(path.join(tempRepo, 'ai/serviceb'), {recursive: true});
                writeFileSync(path.join(tempRepo, 'ai/service[ab]/large.mjs'), makeCode(7));
                writeFileSync(path.join(tempRepo, 'ai/serviceb/large.mjs'), makeCode(7));

                const literalBootstrap = runCli([
                    '--repo-root', tempRepo,
                    '--roots', 'ai/service[ab]',
                    '--baseline', literalBaseline,
                    '--target', '5', '--yellow', '8', '--red', '10',
                    '--fix'
                ]);
                expect(literalBootstrap.status).toBe(0);
                expect(JSON.parse(readFileSync(path.join(tempRepo, literalBaseline), 'utf8'))).toEqual({
                    'ai/service[ab]/large.mjs': 7
                });

                const literalBaseBootstrap = runCli([
                    '--repo-root', tempRepo,
                    '--roots', 'ai/service[ab]',
                    '--baseline', literalBaseline,
                    '--base', baseSha,
                    '--target', '5', '--yellow', '8', '--red', '10'
                ]);
                expect(literalBaseBootstrap.status).toBe(0);
            } finally {
                rmSync(tempRepo, {force: true, recursive: true})
            }
        });

        test('two branches that shrink neighbouring files merge without a conflict', () => {
            const baseline = 'ai/baseline.json',
                  tempRepo = mkdtempSync(path.join(os.tmpdir(), 'check-file-sizes-neighbours-')),
                  commit   = message => {
                      git(tempRepo, ['add', '--all']);
                      git(tempRepo, ['commit', '-m', message])
                  },
                  resize   = (name, codeLines) => {
                      writeFileSync(path.join(tempRepo, `ai/${name}.mjs`), makeCode(codeLines));

                      expect(spawnSync(process.execPath, [scriptPath, '--repo-root', tempRepo, '--roots', 'ai',
                          '--baseline', baseline, '--target', '5', '--yellow', '8', '--red', '10', '--fix'
                      ]).status).toBe(0)
                  };

            try {
                git(tempRepo, ['init', '--initial-branch=dev']);
                mkdirSync(path.join(tempRepo, 'ai'));

                ['a', 'b', 'c'].forEach(name => resize(name, 9));
                commit('three files over the target');

                git(tempRepo, ['checkout', '-b', 'one']);
                resize('a', 7);
                commit('shrink a');

                git(tempRepo, ['checkout', '-b', 'two', 'dev']);
                resize('b', 8);
                commit('shrink b');

                git(tempRepo, ['merge', 'one']);

                expect(JSON.parse(readFileSync(path.join(tempRepo, baseline), 'utf8'))).toEqual({
                    'ai/a.mjs': 7,
                    'ai/b.mjs': 8,
                    'ai/c.mjs': 9
                })
            } finally {
                rmSync(tempRepo, {force: true, recursive: true})
            }
        });
    });
});
