import { test, expect }                                                               from '@playwright/test';
import { execFileSync, spawnSync }                                                    from 'node:child_process';
import fs                                                                             from 'node:fs';
import path                                                                           from 'node:path';
import { fileURLToPath }                                                              from 'node:url';
import * as yaml                                                                      from 'js-yaml';
import { ENGINE_DURATIONS, enginePaths, selectSpecs, selectionOutput, shardCountFor } from '../../../../../buildScripts/util/e2eCiSelection.mjs';

/**
 * The scope classifier decides whether this repository's test suites run at all.
 *
 * `.github/workflows/classify-test-scope.yml` holds one inline `actions/github-script` step whose
 * outputs gate every expensive job downstream. `neomjs/neo` CI is three projects — `unit`,
 * `components` and the `e2e` engine tier — so a classifier that answers `false`
 * too eagerly does not turn anything red. It produces a green run with nothing behind it — a
 * coverage loss indistinguishable from success, which is the one class of regression a test suite
 * cannot report about itself.
 *
 * **One classifier, one run per push.** A workflow cannot read another workflow's job outputs, which
 * is why the e2e tier once ran on every pull request and push from a workflow of its own, and why
 * that tier now lives in `test.yml` beside the others: one classification serves all three. The
 * classifier stays a reusable workflow, so the arms below assert one predicate in one place.
 *
 * **Why the subject is reached through YAML rather than imported.** The classifier is not a module.
 * It is a string inside a workflow file, evaluated by `actions/github-script` with `github`,
 * `context` and `core` in scope. The only honest way to test it is to read that exact string from
 * the committed workflow and evaluate it against mocks with those three names — which is what
 * {@link executeScript} does. Re-typing the logic here would test a copy, and a copy cannot drift
 * with its original.
 *
 * ---
 *
 * **Restored from `c623b2f63c^`, and NOT verbatim — the drift is named rather than trimmed.**
 *
 * This file was deleted by `c623b2f63c` at
 * `test/playwright/unit/ai/buildScripts/util/WorkflowScopeClassifier.spec.mjs`, as one of 804 unit
 * specs swept on the `ai/` path prefix. Its subject stayed. It is restored here, beside the
 * surviving sibling tree, because the `ai/` prefix is exactly what marked it as extracted substrate
 * and would re-arm the same deletion at the next boundary change.
 *
 * Seven of the nine deleted arms asserted `run_integration` and `run_parity`. **Those outputs no
 * longer exist**: the classifier declares `run_unit`, `run_components`, `run_e2e` and
 * `skip_reason`, because the integration and parity suites left with the extraction. That is a legitimate topology change
 * in the subject, not a defect in it, so those keys are dropped rather than repaired — and said out
 * loud here, since a restored spec that quietly sheds assertions is indistinguishable from one
 * trimmed to make the suite green.
 *
 * Four arms are NEW, covering the half of the classifier the deleted spec never asserted: the
 * stale-head guard, and the `run_unit` docs/content classification. Both are load-bearing and both
 * were uncovered — `requiresUnitForContent` exists precisely so the corpus gate is not skipped on
 * the PRs it exists to catch, and nothing tested that it fires.
 */

const __dirname     = path.dirname(fileURLToPath(import.meta.url)),
      repoRoot      = path.resolve(__dirname, '../../../../..'),
      workflowsDir  = path.join(repoRoot, '.github/workflows'),
      AsyncFunction = Object.getPrototypeOf(async function() {}).constructor;

const readWorkflow = name => yaml.load(fs.readFileSync(path.join(workflowsDir, name), 'utf8'));

/**
 * @summary A minimal `package-lock.json` (v3 shape) whose root depends on the given packages.
 * @param {Object} deps Package name to resolved version.
 * @param {String} [rootVersion] Optional root package version stamp (`lock.version` and `packages[''].version`).
 * @returns {Object}
 */
const lockWith = (deps, rootVersion) => ({
    name           : 'neo.mjs',
    ...(rootVersion ? {version: rootVersion} : {}),
    lockfileVersion: 3,
    packages       : {
        ''   : {name: 'neo.mjs', ...(rootVersion ? {version: rootVersion} : {}), devDependencies: {...deps}},
        ...Object.fromEntries(Object.entries(deps).map(([name, version]) => [`node_modules/${name}`, {
            version,
            resolved : `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
            integrity: `sha512-${name}-${version}`
        }]))
    }
});

const committedDefaultConfig = fs.readFileSync(path.join(repoRoot, 'src/DefaultConfig.mjs'), 'utf8');

/**
 * @summary Produces `src/DefaultConfig.mjs` text stamped to `version` on both `@default` and `version:`.
 * @param {String} version
 * @param {Object} [options={}]
 * @param {String} [options.defaultTagVersion=version] Overrides `@default` independently to test mismatched stamps.
 * @returns {String}
 */
const defaultConfigWith = (version, {defaultTagVersion = version} = {}) => committedDefaultConfig.replace(
    /(\/\*\*(?:(?!\*\/)[\s\S])*?\*\s+@default\s+')([^'\r\n]+)('(?:(?!\*\/)[\s\S])*?\*\s+@name\s+config\.version\b(?:(?!\*\/)[\s\S])*?\*\/\r?\n[ \t]*version:\s*')([^'\r\n]+)(')/,
    `$1${defaultTagVersion}$3${version}$5`
);

/**
 * The reusable workflow that owns the predicate. Named once so an arm asserting the classifier's
 * SHAPE and an arm executing its SCRIPT cannot end up reading two different files.
 * @type {String}
 */
const CLASSIFIER = 'classify-test-scope.yml';

/**
 * Every test workflow and the job in it that calls {@link CLASSIFIER}.
 * @type {String[][]}
 */
const CALLERS = [['test.yml', 'changes']];

/**
 * @summary The committed classifier source, read from the workflow on every call.
 *
 * Deliberately re-read rather than cached at module scope: the assertion is about what
 * `classify-test-scope.yml` contains right now, and a cached string would keep passing against a
 * workflow the repository no longer has.
 * @returns {String} The inline script body of the `scope` step.
 */
const scopeScript = () =>
    readWorkflow(CLASSIFIER).jobs.classify.steps.find(step => step.id === 'scope').with.script;

/**
 * @summary A mocked `actions/github-script` environment for one classifier run.
 *
 * Serves `package.json` content at the base and head refs through `repos.getContent`, keyed by
 * REPOSITORY as well as ref — because a fork PR's head SHA exists only in the fork, and a base-repo
 * fetch of it genuinely throws. A mock that ignored the owner would let a fork-blind classifier pass.
 *
 * @param {Object}  [config={}]
 * @param {Array<String|Object>} [config.files] Changed paths the PR reports, or GitHub file records
 * (`{filename, status, previous_filename}`) where removals and renames matter.
 * @param {Object}  [config.basePkg] `package.json` content at the base ref.
 * @param {Object}  [config.headPkg] `package.json` content at the head ref.
 * @param {String}  [config.headPkgRaw] Raw head content, to serve unparseable bytes.
 * @param {String}  [config.baseSha] Base ref; an all-zero value is git's "no such ref".
 * @param {String}  [config.getContentError] When set, every content read throws this message.
 * @param {String}  [config.forkOwner] When set, the PR head is a fork owned by this login.
 * @param {Boolean} [config.forkUnreadable] Deleted or private fork — even its own coordinates refuse.
 * @param {String}  [config.liveHead] The head SHA `pulls.get` reports, to drive the stale-head guard.
 * @param {Object}  [config.baseLock] `package-lock.json` content at the base ref.
 * @param {Object}  [config.headLock] `package-lock.json` content at the head ref; defaults to the base lock.
 * @returns {Object} `{calls, context, core, github, info, outputs}`
 */
const createRuntime = ({
    files             = ['package.json'],
    basePkg           = {dependencies: {leftpad: '1.0.0'}, scripts: {'build:all': 'a'}},
    headPkg           = {dependencies: {leftpad: '1.0.0'}, scripts: {'build:all': 'a', 'ai:new-script': 'b'}},
    headPkgRaw        = null,
    baseLock          = lockWith({'neo-agent-skills': '0.1.86', leftpad: '1.0.0'}),
    headLock          = baseLock,
    baseDefaultConfig = defaultConfigWith('13.4.0'),
    headDefaultConfig = defaultConfigWith('14.0.0'),
    baseSha           = 'base-sha',
    getContentError   = null,
    forkOwner         = null,
    forkUnreadable    = false,
    liveHead          = 'head-sha',
    eventName         = 'pull_request',
    // This workflow's completed push runs, newest first, as `listWorkflowRuns` returns them
    runs              = [{ id: 1, conclusion: 'success', head_sha: 'before-sha' }],
    runsError         = null
} = {}) => {
    const records = files.map(file => typeof file === 'string' ? {filename: file} : file),
          outputs = new Map(),
          info    = [],
          notices = [],
          summary = [],
          calls   = {basehead: null, getContent: 0, listFiles: 0, pullsGet: 0, contentCalls: []},
          core    = {
              info     : value => info.push(value),
              notice   : value => notices.push(value),
              setOutput: (name, value) => outputs.set(name, value),
              summary  : {
                  addHeading(text)   { summary.push(text); return this; },
                  addRaw(text)       { summary.push(text); return this; },
                  addCodeBlock(text) { summary.push(text); return this; },
                  async write() {}
              }
          },
          github  = {
              paginate: async() => {
                  calls.listFiles++;
                  return records;
              },
              rest: {
                  pulls: {
                      get: async() => {
                          calls.pullsGet++;
                          return { data: { head: { sha: liveHead } } };
                      }
                  },
                  actions: {
                      getWorkflowRun  : async() => ({ data: { workflow_id: 42, head_branch: 'dev' } }),
                      listWorkflowRuns: async() => {
                          if (runsError) throw new Error(runsError);
                          return { data: { workflow_runs: runs } };
                      }
                  },
                  repos: {
                      // A push compares its two commits rather than listing a pull request's files
                      compareCommitsWithBasehead: async({ basehead }) => {
                          calls.basehead = basehead;
                          return { data: { files: records } };
                      },
                      getContent                : async({ owner, repo, path: filePath, ref }) => {
                          const isLock          = filePath === 'package-lock.json',
                                isDefaultConfig = filePath === 'src/DefaultConfig.mjs',
                                suffix          = isLock ? ':lock' : isDefaultConfig ? ':default-config' : '';

                          calls.getContent++;
                          calls.contentCalls.push(`${owner}/${repo}@${ref}${suffix}`);
                          if (getContentError) throw new Error(getContentError);
                          if (ref === baseSha) {
                              const raw = isDefaultConfig ? baseDefaultConfig : JSON.stringify(isLock ? baseLock : basePkg);
                              return { data: { content: Buffer.from(raw).toString('base64') } };
                          }
                          // A fork head SHA is absent from the base repo; a deleted or private
                          // fork refuses the read even at its own coordinates.
                          if (forkOwner && owner !== forkOwner) throw new Error(`Not Found: ${ref}`);
                          if (forkUnreadable) throw new Error(`Not Found: ${owner}/${repo}`);
                          const raw = isDefaultConfig ? headDefaultConfig : isLock ? JSON.stringify(headLock) : headPkgRaw ?? JSON.stringify(headPkg);
                          return { data: { content: Buffer.from(raw).toString('base64') } };
                      }
                  }
              }
          },
          context = {
              eventName,
              runId    : 7,
              payload  : {
                  after       : 'after-sha',
                  before      : 'before-sha',
                  pull_request: {
                      base: { sha: baseSha },
                      head: forkOwner
                          ? { sha: 'head-sha', repo: { fork: true, name: 'neo', owner: { login: forkOwner } } }
                          : { sha: 'head-sha' },
                      number: 16248
                  }
              },
              repo: { owner: 'neomjs', repo: 'neo' }
          };

    return { calls, context, core, github, info, notices, outputs, summary };
};

const executeScript = async(script, runtime) => {
    await new AsyncFunction('github', 'context', 'core', script)(
        runtime.github,
        runtime.context,
        runtime.core
    );
};

const outputsOf = runtime => Object.fromEntries(runtime.outputs);

/** @summary Keeps the exclusion tripwire while allowing only the complete move CLI reference executed by E2E. */
const reachesExcludedBuildScript = code => /buildScripts\/(create|helpers|release)\//.test(
    code.replace(/(['"`])buildScripts\/create\/move\.mjs\1/g, '')
);

test.describe('Tests scope classifier — the outputs the changes job actually declares', () => {

    test('the job declares exactly the suites this repository runs', () => {
        // Pins the contract this whole file is written against. `neomjs/neo` CI is `unit` +
        // `components` + the `e2e` engine tier; the integration and parity outputs the pre-split
        // spec asserted are gone. If a suite is ever added back, this arm reds FIRST and points at
        // the missing coverage, rather than the arms below silently classifying for a surface
        // nobody asserted.
        const outputs = readWorkflow(CLASSIFIER).jobs.classify.outputs;

        expect(Object.keys(outputs).sort()).toEqual(['e2e_boundary_report', 'e2e_durations_cache_key', 'e2e_engine_matrix', 'e2e_engine_paths', 'e2e_engine_shards',
            'e2e_selection', 'e2e_selection_report', 'e2e_skip_reason', 'run_components', 'run_e2e', 'run_red_on_base', 'run_unit', 'skip_reason']);
    });

    test('the e2e planner runs only for a caller that asks, restores stored timings, and its tier verdicts win', async () => {
        const classifier = readWorkflow(CLASSIFIER),
              call       = classifier.on?.workflow_call ?? classifier[true].workflow_call,
              {outputs}  = classifier.jobs.classify,
              guarded    = classifier.jobs.classify.steps.filter(step => String(step.if).includes('inputs.select_e2e'));

        expect(call.inputs.select_e2e).toEqual(expect.objectContaining({type: 'boolean', default: false}));
        expect(guarded.map(step => step.id ?? step.uses)).toEqual(['actions/checkout@v7', 'actions/setup-node@v7', 'timings-cache', 'route-parser', 'select']);
        const parser = guarded.find(step => step.id === 'route-parser');
        const cache  = guarded.find(step => step.id === 'timings-cache');

        expect(cache.uses).toBe('actions/cache/restore@v6');
        expect(cache['continue-on-error']).toBe(true);
        expect(parser.if).toContain("github.event_name == 'pull_request'");
        expect(parser.if).toContain("contains(steps.scope.outputs.e2e_example_css, '/examples/')");
        expect(parser.run).toContain('npm ci --ignore-scripts');
        expect(parser['continue-on-error']).toBe(true);
        expect(guarded.at(-1).env).toEqual({
            E2E_DURATIONS_FILE: '${{ runner.temp }}/e2e-engine-durations.json',
            E2E_EXAMPLE_CSS   : '${{ steps.scope.outputs.e2e_example_css }}',
            E2E_FILES         : '${{ steps.scope.outputs.e2e_files }}',
            EVENT_NAME        : '${{ github.event_name }}'
        });
        expect(guarded.at(-1).run).toContain('node buildScripts/util/e2eCiSelection.mjs --select | tee -a "$GITHUB_OUTPUT"');
        expect(guarded.at(-1).run).toContain('node buildScripts/util/e2eCiSelection.mjs --plan-full | tee -a "$GITHUB_OUTPUT"');
        expect(guarded.at(-1).run, 'a failed selection fails the step, although tee succeeds').toContain('set -o pipefail');

        expect(outputs.run_e2e).toBe('${{ steps.select.outputs.run_e2e || steps.scope.outputs.run_e2e }}');
        // The selection's reason is the e2e tier's alone; the other tiers' gates print the scope's
        expect(outputs.e2e_skip_reason).toBe('${{ steps.select.outputs.skip_reason || steps.scope.outputs.skip_reason }}');
        expect(outputs.skip_reason).toBe('${{ steps.scope.outputs.skip_reason }}');

        const runtime = createRuntime({ files: ['src/grid/Body.mjs', 'learn/blog/post.md', 'test/playwright/unit/grid/Body.spec.mjs'] });

        await executeScript(scopeScript(), runtime);

        const files = JSON.parse(outputsOf(runtime).e2e_files);

        expect(files).toEqual(['src/grid/Body.mjs']);
        expect(JSON.parse(outputsOf(runtime).e2e_example_css)).toEqual([]);
        expect(readWorkflow('test.yml').jobs.changes.with).toEqual({select_e2e: true});
    });

    test('a PR exposes only normalized added or modified stylesheet paths as candidates for CSS narrowing', async () => {
        const added    = 'resources/css/src/examples/scheduler/zoom/Viewport.css',
              modified = 'resources/css/theme-neo-dark/examples/scheduler/zoom/Viewport.css',
              removed  = 'resources/css/src/examples/scheduler/zoom/Old.css',
              unknown  = 'resources/css/src/examples/scheduler/zoom/Unknown.css',
              copied   = 'resources/css/src/examples/scheduler/zoom/Copy.css',
              previous = 'resources/css/src/examples/scheduler/zoom/Prior.css',
              source   = 'examples/scheduler/zoom/Viewport.mjs',
              runtime  = createRuntime({files: [
                  {filename: added, status: 'added'},
                  {filename: modified.replaceAll('/', '\\'), status: 'modified'},
                  {filename: removed, status: 'removed'},
                  {filename: unknown},
                  {filename: copied, status: 'copied'},
                  {filename: previous, status: 'modified', previous_filename: null},
                  {filename: source, status: 'modified'}
              ]});

        await executeScript(scopeScript(), runtime);

        expect(JSON.parse(outputsOf(runtime).e2e_files)).toEqual([added, modified, removed, unknown, copied, previous, source]);
        expect(JSON.parse(outputsOf(runtime).e2e_example_css)).toEqual([added, modified]);
    });

    test('renames retain the CSS side of an E2E boundary crossing without permitting narrowing', async () => {
        const css  = 'resources/css/src/examples/scheduler/zoom/Viewport.css',
              docs = 'README.md';

        for (const [filename, previous] of [[docs, css], [css, docs]]) {
            const runtime = createRuntime({files: [{filename, status: 'renamed', previous_filename: previous.replaceAll('/', '\\')}]});

            await executeScript(scopeScript(), runtime);

            expect(outputsOf(runtime).run_e2e, filename).toBe('true');
            expect(JSON.parse(outputsOf(runtime).e2e_files), filename).toEqual([css]);
            expect(JSON.parse(outputsOf(runtime).e2e_example_css), filename).toEqual([]);
            expect(outputsOf(runtime).e2e_boundary_report, filename).toContain(`${css}: in`);
        }
    });

    test('every job output is re-declared to callers', () => {
        // The failure mode the extraction introduced, and the reason it gets its own arm: a
        // reusable workflow's job outputs are INTERNAL. A caller reads `needs.<job>.outputs.x`
        // only if `on.workflow_call.outputs` re-declares it, and an undeclared one resolves to
        // the empty string rather than erroring. `run_e2e` missing here would gate the e2e tier
        // on `'' == 'true'` — permanently false, permanently green, permanently running nothing.
        const workflow = readWorkflow(CLASSIFIER);

        expect(Object.keys(workflow.on.workflow_call.outputs).sort())
            .toEqual(Object.keys(workflow.jobs.classify.outputs).sort());
    });

    test('every test workflow gates on this classifier rather than its own copy', () => {
        // A second copy of the predicate is the outcome this extraction exists to prevent, and it
        // would be invisible to every other arm in this file: they all read ONE workflow, so a
        // caller that reverted to an inline classifier — or dropped the gate entirely, which is
        // the state the e2e tier was in before it consumed this one — would keep them green.
        for (const [name, job] of CALLERS) {
            expect(readWorkflow(name).jobs[job].uses, name).toBe(`./.github/workflows/${CLASSIFIER}`);
        }
    });

    test('a caller that narrows its token still lets the classifier read the pull request', () => {
        // The classifier lists the pull request's files and reads its live head. A `permissions` block
        // drops every scope it does not name, and a classify job that cannot read fails every pull request.
        for (const [name, job] of CALLERS) {
            const workflow    = readWorkflow(name),
                  permissions = workflow.jobs[job].permissions ?? workflow.permissions;

            if (permissions && typeof permissions === 'object') {
                expect(permissions['pull-requests'], name).toMatch(/^(read|write)$/);
                expect(permissions.contents, name).toMatch(/^(read|write)$/)
            }
        }
    });

    test('a custom-selection probe does not claim the tier\'s coverage, and the gate still does', () => {
        // `e2eCiSelection --summary` prints "selected 14 of 105" — true of the TIER, false of a run
        // that executed one named spec. Emitted beside a probe it would manufacture a
        // coverage-that-was-not-run claim inside the honesty guard itself, which is the one place
        // it would be believed. Discriminating on purpose: the gate must still emit it, so a
        // condition that silenced the summary everywhere would pass a one-sided assertion.
        const steps    = readWorkflow('test.yml').jobs['e2e-engine'].steps,
              coverage = steps.find(step => step.name === 'Report tier coverage'),
              probe    = steps.find(step => step.name === 'Report probe rate');

        expect(coverage, 'the tier coverage step must exist to be conditioned').toBeTruthy();
        expect(probe,    'and the probe reports its own population').toBeTruthy();

        // Suppressed only when a dispatch named its own specs — never for `pull_request` / `push`.
        expect(coverage.if).toContain("github.event_name != 'workflow_dispatch' || inputs.specs == ''");
        expect(probe.if).toContain("github.event_name == 'workflow_dispatch'");
    });

    test('a probe refuses to measure less than it was asked to', () => {
        // `testIgnore` deselects the Brain-gated specs, and naming one on the command line does not
        // override it — so a selector mixing a gated spec with a reachable one runs only the
        // reachable half and exits 0. Measured on this tree: two files requested, one selected,
        // "3 passed". A rate whose denominator was silently reduced, dressed as a clean pass.
        //
        // A gated spec named ALONE already fails with "No tests found"; the mixed selector is the
        // one that lies, so the guard compares requested spec FILES against what Playwright selects.
        const run = readWorkflow('test.yml').jobs['e2e-engine'].steps
            .find(step => step.name === 'Run e2e (engine tier)').run;

        expect(run, 'the guard must compare requested against selected').toContain('probe selection mismatch');
        expect(run, 'and it must exit non-zero rather than warn').toMatch(/probe selection mismatch[\s\S]*exit 1/);
        // Scoped to named files: an ordinary tier run passes directories, whose file count is not a
        // caller assertion, and a guard that compared against those would fail every gate run.
        expect(run).toContain('if [ -n "${PROBE_SPECS}" ]');

        // By NAME, never by count. A cardinality check is defeated by mixing a file with a
        // directory — one gated spec plus `e2e/colors` requests one `.spec.mjs` token and selects
        // one file, a different one, so one equals one and the probe measures something nobody
        // asked for. The guard must therefore search the listing for each named spec.
        expect(run, 'each named spec must be sought in the listing').toContain('grep -qF');
        expect(run, 'and the failure must name what was missing').toContain('were not selected');
        expect(run, 'a bare cardinality comparison is the defeated form')
            .not.toMatch(/-ne\s+"\$\{requested\}"/);
    });

    test('a dispatch is not silently capped by the job bound', () => {
        // A job `timeout-minutes` CAPS a step's: the dispatch test step asks for 30, and under the
        // gate's 12-minute job it would have received 12 — a probe killed by a limit nothing in the
        // log names, reporting a rate that is an artifact of the bound. The job allowance must
        // exceed the step's, and the gate's own numbers must be untouched.
        const job  = readWorkflow('test.yml').jobs['e2e-engine'],
              step = job.steps.find(s => s.name === 'Run e2e (engine tier)');

        const nums = String(job['timeout-minutes']).match(/\d+/g).map(Number),
              sNum = String(step['timeout-minutes']).match(/\d+/g).map(Number);

        expect(Math.max(...nums), 'the dispatch job allowance').toBeGreaterThan(Math.max(...sNum));
        expect(Math.min(...nums), 'the gate job bound is unchanged').toBe(12);
        expect(Math.min(...sNum), 'the gate test-step ceiling is six minutes').toBe(6);
    });

    /**
     * Every sharded tier, with the names its gate is held to. A matrix skipped by a job-level `if:`
     * reports one check under its unexpanded name, never one per shard. So a sharded tier can start no
     * runner when it is ruled out only if a gate reports the tier's one required context.
     * @type {Object[]}
     */
    const SHARDED_TIERS = [{
        workflow: 'test.yml',
        job     : 'e2e-engine',
        gate    : 'e2e-engine-gate',
        context : 'e2e-engine',
        output  : 'run_e2e',
        reason  : 'e2e_skip_reason',
        verdict : 'RUN_E2E',
        skipStep: 'Skip e2e (engine tier)',
        // A dispatch runs the tier only when it names it
        jobIf   : "${{ needs.changes.outputs.run_e2e == 'true' && (github.event_name != 'workflow_dispatch' || inputs.suite == 'e2e') }}"
    }, {
        workflow: 'test.yml',
        job     : 'components',
        gate    : 'components-gate',
        context : 'components',
        output  : 'run_components',
        reason  : 'skip_reason',
        verdict : 'RUN_COMPONENTS',
        skipStep: 'Skip components tests',
        // A dispatch probe of another suite rules the tier out as well.
        jobIf   : "${{ needs.changes.outputs.run_components == 'true' && (github.event_name != 'workflow_dispatch' || inputs.suite == '' || inputs.suite == 'components') }}"
    }];

    for (const tier of SHARDED_TIERS) {
        test(`a ruled-out ${tier.context} tier starts no shard, and a moved head spends nothing on a rerun`, () => {
            // Two gates at two levels. The classifier's verdict gates the JOB, so an irrelevant diff
            // never provisions a runner. The head check gates every costly STEP, because re-running a
            // failed job replays the classifier's output instead of recomputing it, so without a
            // job-local head check a rerun could certify a tree the PR has already moved past.
            const job   = readWorkflow(tier.workflow).jobs[tier.job],
                  steps = job.steps,
                  // The head probe computes the answer, so it cannot depend on it; the skip step is
                  // gated on the inverse and reports the reason. Every OTHER step spends the runner.
                  exempt    = ['Verify current pull-request head', tier.skipStep],
                  expensive = steps.filter(step => !exempt.includes(step.name)),
                  ungated   = expensive.filter(step => !String(step.if || '').includes('steps.head.outputs.current'));

            expect(String(job.if)).toBe(tier.jobIf);
            expect(ungated.map(step => step.name)).toEqual([]);

            // The filters above pass vacuously on an empty job, and `exempt` names steps by string:
            // a rename would silently exempt nothing and shrink `expensive` to zero.
            expect(expensive.length).toBeGreaterThan(10);
            expect(steps.map(step => step.name)).toEqual(expect.arrayContaining(exempt));
        });

        test(`the required ${tier.context} context passes a skipped tier only when the classifier ruled it out`, () => {
            // Skipped shards are what a ruled-out tier looks like, and also what a FAILED classifier
            // leaves behind. The gate must tell them apart, or a broken classifier reads as an
            // irrelevant diff and the required context goes green on a run that tested nothing.
            const gate = readWorkflow(tier.workflow).jobs[tier.gate],
                  step = gate.steps[0];

            expect(gate.name).toBe(tier.context);
            expect(gate.needs).toEqual(['changes', tier.job]);
            expect(String(gate.if)).toBe("${{ always() && !cancelled() && github.event_name != 'workflow_dispatch' }}");
            expect(step.env).toEqual({
                CLASSIFIER    : '${{ needs.changes.result }}',
                [tier.verdict]: `\${{ needs.changes.outputs.${tier.output} }}`,
                SHARDS        : `\${{ needs.${tier.job}.result }}`,
                REASON        : `\${{ needs.changes.outputs.${tier.reason} }}`
            });

            // Executed, not pattern-matched: the script runs under `bash -e`, as GitHub runs it. Only an
            // explicit `false` from a successful classifier may pass skipped shards; an empty or
            // unknown verdict is a missing answer, and must fail like a failed classifier does.
            const gateExit = (CLASSIFIER, verdict, SHARDS) => spawnSync('bash', ['-e', '-c', step.run], {
                env: {...process.env, CLASSIFIER, [tier.verdict]: verdict, SHARDS, REASON: 'docs only', GITHUB_STEP_SUMMARY: '/dev/null'}
            }).status;

            expect(gateExit('success',   'false',  'skipped'), 'ruled out').toBe(0);
            expect(gateExit('success',   'true',   'success'), 'ran green').toBe(0);
            expect(gateExit('failure',   'false',  'skipped'), 'classifier failed').toBe(1);
            expect(gateExit('cancelled', '',       'skipped'), 'classifier cancelled').toBe(1);
            expect(gateExit('success',   'true',   'failure'), 'a shard failed').toBe(1);
            expect(gateExit('success',   'true',   'skipped'), 'admitted, yet nothing ran').toBe(1);
            expect(gateExit('success',   'false',  'success'), 'ruled out, yet shards ran').toBe(1);
            expect(gateExit('success',   '',       'skipped'), 'empty verdict').toBe(1);
            expect(gateExit('success',   'maybe',  'skipped'), 'unknown verdict').toBe(1);
        });
    }

});

test.describe('Tests scope classifier — the dev push range', () => {

    test('a dev push diffs from its workflow\'s last completed, non-cancelled run, not from before', async () => {
        // A newer push cancels the older run, so `before` would leave the cancelled push's commits
        // in no classified range. A cancelled run classified nothing, so it is skipped as a base.
        const runtime = createRuntime({
            eventName: 'push',
            files    : [{filename: 'resources/css/src/examples/scheduler/zoom/Viewport.css', status: 'modified'}],
            runs     : [
                { id: 3, conclusion: 'cancelled', head_sha: 'cancelled-sha' },
                { id: 2, conclusion: 'failure',   head_sha: 'completed-sha' }
            ]
        });

        await executeScript(scopeScript(), runtime);

        expect(runtime.calls.basehead).toBe('completed-sha...after-sha');
        expect(outputsOf(runtime).run_e2e).toBe('true');
        expect(JSON.parse(outputsOf(runtime).e2e_example_css)).toEqual([]);
    });

    test('a push reads package.json at the base its files were diffed from, not at before', async () => {
        // The cancelled push bumped a dependency; the surviving push touched nothing in package.json.
        // Read at `before`, both sides would match and the bump would be listed but never compared.
        const runtime = createRuntime({
            eventName: 'push',
            baseSha  : 'completed-sha',
            headPkg  : {dependencies: {leftpad: '1.0.1'}, scripts: {'build:all': 'a'}},
            runs     : [
                { id: 3, conclusion: 'cancelled', head_sha: 'cancelled-sha' },
                { id: 2, conclusion: 'success',   head_sha: 'completed-sha' }
            ]
        });

        await executeScript(scopeScript(), runtime);

        expect(runtime.calls.contentCalls).toContain('neomjs/neo@completed-sha');
        expect(runtime.calls.contentCalls).not.toContain('neomjs/neo@before-sha');
        expect(outputsOf(runtime)).toMatchObject({ run_components: 'true', run_e2e: 'true' });
    });

    test('a push never diffs from its own head', async () => {
        const runtime = createRuntime({
            eventName: 'push',
            files    : ['src/grid/Body.mjs'],
            runs     : [
                { id: 5, conclusion: 'success', head_sha: 'after-sha' },
                { id: 4, conclusion: 'success', head_sha: 'previous-sha' }
            ]
        });

        await executeScript(scopeScript(), runtime);

        expect(runtime.calls.basehead).toBe('previous-sha...after-sha');
    });

    test('no completed run, or a failed lookup, runs every tier and says why', async () => {
        const none   = createRuntime({eventName: 'push', files: ['learn/guides/x.md'], runs: [{ id: 9, conclusion: 'cancelled', head_sha: 'x' }]}),
              failed = createRuntime({eventName: 'push', files: ['learn/guides/x.md'], runsError: 'HTTP 403'}),
              full   = {run_unit: 'true', run_components: 'true', run_e2e: 'true'};

        await executeScript(scopeScript(), none);
        await executeScript(scopeScript(), failed);

        expect(outputsOf(none)).toEqual(expect.objectContaining(full));
        expect(outputsOf(none).skip_reason).toContain('no completed, non-cancelled push run');
        expect(outputsOf(failed)).toEqual(expect.objectContaining(full));
        expect(outputsOf(failed).skip_reason).toContain('could not be read: HTTP 403');
        // Fail toward running: no comparison against a guessed base
        expect(none.calls.basehead).toBeNull();
        expect(failed.calls.basehead).toBeNull();
    });

    test('every caller grants its classifier job actions: read alongside what it already read', () => {
        for (const [file] of CALLERS) {
            expect(readWorkflow(file).jobs.changes.permissions, file).toEqual({
                actions         : 'read',
                contents        : 'read',
                'pull-requests' : 'read'
            });
        }
    });

});

test.describe('Tests scope classifier — stale-head guard', () => {

    test('a superseded workflow attempt skips both suites and never lists files', async () => {
        // A rerun of an attempt whose PR has since moved would classify against a diff that is no
        // longer the head's. The guard must short-circuit BEFORE the listFiles call, or the
        // classification is both wrong and paid for.
        const runtime = createRuntime({ liveHead: 'moved-on-sha' });

        await executeScript(scopeScript(), runtime);

        expect(runtime.calls.listFiles).toBe(0);
        expect(runtime.calls.getContent).toBe(0);
        expect(outputsOf(runtime)).toMatchObject({
            run_components : 'false',
            run_e2e        : 'false',
            run_red_on_base: 'false',
            run_unit       : 'false'
        });
        expect(outputsOf(runtime).skip_reason).toContain('stale workflow head');
        expect(runtime.notices.join(' ')).toContain('Skipping expensive test suites');
    });

    test('the live head proceeds to classification', async () => {
        const runtime = createRuntime({ files: ['src/Neo.mjs'] });

        await executeScript(scopeScript(), runtime);

        expect(runtime.calls.pullsGet).toBe(1);
        expect(runtime.calls.listFiles).toBe(1);
        expect(outputsOf(runtime)).toMatchObject({ run_components: 'true', run_e2e: 'true', run_unit: 'true' });
    });

});

test.describe('Tests scope classifier — package.json change-kind split', () => {

    test('a scripts/metadata-only package.json edit skips the components suite', async () => {
        // The surfacing incident's shape: one added npm script, no dependency-kind change.
        // The browser suite cannot be affected by a script entry, so spending a run on it is pure
        // false-positive surface (runner minutes + flake lottery), never signal.
        const runtime = createRuntime();

        await executeScript(scopeScript(), runtime);

        expect(runtime.calls.getContent).toBe(2); // base + head, exactly once each
        expect(outputsOf(runtime)).toMatchObject({
            run_components: 'false',
            run_unit      : 'true' // a non-docs path still admits unit; the split does not touch it
        });
        expect(runtime.info.join(' ')).toContain('package.json');
    });

    test('dependency-kind package.json edits still run the components suite', async () => {
        const variants = [
            ['dependencies version bump', {dependencies: {leftpad: '1.0.1'}, scripts: {'build:all': 'a'}}],
            ['devDependencies addition',  {dependencies: {leftpad: '1.0.0'}, devDependencies: {chalk: '5.0.0'}, scripts: {'build:all': 'a'}}],
            // Resolution-affecting like a dependency edit; classified as dependency-kind by design.
            ['overrides change',          {dependencies: {leftpad: '1.0.0'}, overrides: {leftpad: '1.0.1'}, scripts: {'build:all': 'a'}}]
        ];

        for (const [label, headPkg] of variants) {
            const runtime = createRuntime({ headPkg });

            await executeScript(scopeScript(), runtime);

            expect(outputsOf(runtime), label).toMatchObject({ run_components: 'true' });
        }
    });

    // The lock gets the same both-refs read as package.json: a change confined to the
    // browser-unreachable packages admits neither browser tier, and anything else, including an
    // unreadable lock, admits both. Its path alone no longer decides.
    test('a lock change beyond the browser-unreachable packages runs components and e2e', async () => {
        const runtime = createRuntime({
            files   : ['package-lock.json'],
            headLock: lockWith({'neo-agent-skills': '0.1.86', leftpad: '1.0.1'})
        });

        await executeScript(scopeScript(), runtime);

        expect(runtime.calls.contentCalls).toEqual(['neomjs/neo@base-sha:lock', 'neomjs/neo@head-sha:lock']);
        expect(outputsOf(runtime)).toMatchObject({ run_components: 'true', run_e2e: 'true' });
    });

    test('a neo-agent-skills bump alone runs neither browser tier, and still runs unit', async () => {
        // A skills bump's whole diff: the package.json specifier, the lock root's specifier and the
        // lock's own `node_modules/neo-agent-skills` entry, nothing else.
        const runtime = createRuntime({
            files   : ['package.json', 'package-lock.json'],
            basePkg : {devDependencies: {'neo-agent-skills': '0.1.84', leftpad: '1.0.0'}},
            headPkg : {devDependencies: {'neo-agent-skills': '0.1.86', leftpad: '1.0.0'}},
            baseLock: lockWith({'neo-agent-skills': '0.1.84', leftpad: '1.0.0'}),
            headLock: lockWith({'neo-agent-skills': '0.1.86', leftpad: '1.0.0'})
        });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'false', run_e2e: 'false', run_unit: 'true' });
    });

    test('a neo-agent-skills bump that also moves a shared dependency runs both browser tiers', async () => {
        // The discriminating case: the skills package depends on `acorn` and `semver`, which the
        // build chain shares. A bump that moves one of them changes what the tiers install.
        const runtime = createRuntime({
            files   : ['package.json', 'package-lock.json'],
            basePkg : {devDependencies: {'neo-agent-skills': '0.1.84'}},
            headPkg : {devDependencies: {'neo-agent-skills': '0.1.86'}},
            baseLock: lockWith({'neo-agent-skills': '0.1.84', acorn: '8.18.0'}),
            headLock: lockWith({'neo-agent-skills': '0.1.86', acorn: '8.19.0'})
        });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'true', run_e2e: 'true' });
    });

    test('an unreadable package-lock.json fails TOWARD running', async () => {
        const runtime = createRuntime({ files: ['package-lock.json'], getContentError: 'getContent unavailable' });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'true', run_e2e: 'true' });
    });

    test('an undeterminable package.json diff fails TOWARD running (fetch failure)', async () => {
        // The completeness rule outranks the optimization: a skipped suite is a false negative
        // that ships regressions; a wasted run costs minutes. This arm reds if the fallback is
        // ever flipped to skip.
        const runtime = createRuntime({ getContentError: 'getContent unavailable' });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'true' });
    });

    test('an undeterminable package.json diff fails TOWARD running (unparseable content)', async () => {
        const runtime = createRuntime({ headPkgRaw: 'not-json{' });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'true' });
    });

    test('an undeterminable package.json diff fails TOWARD running (missing base ref)', async () => {
        const runtime = createRuntime({ baseSha: '0'.repeat(40) });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'true' });
    });

    test('PRs without package.json pay zero extra API calls', async () => {
        const runtime = createRuntime({ files: ['src/Neo.mjs', 'learn/guides/README.md'] });

        await executeScript(scopeScript(), runtime);

        expect(runtime.calls.getContent).toBe(0);
        expect(outputsOf(runtime)).toMatchObject({
            run_components: 'true', // src/ trips components via its own whitelist entry
            run_unit      : 'true'
        });
    });

    test('a fork PR with a metadata-only package.json edit resolves head content from the fork', async () => {
        // Fork heads exist only in the fork repo: the head-content read must follow
        // `pull_request.head.repo`, or every fork PR fails open into full suites forever
        // (the mock throws for a base-repo fetch of the fork SHA, exactly like the API).
        const runtime = createRuntime({ forkOwner: 'contributor' });

        await executeScript(scopeScript(), runtime);

        expect(runtime.calls.getContent).toBe(2);
        expect(runtime.calls.contentCalls).toEqual(['neomjs/neo@base-sha', 'contributor/neo@head-sha']);
        expect(outputsOf(runtime)).toMatchObject({ run_components: 'false', run_unit: 'true' });
        expect(runtime.info.join(' ')).toContain('contributor/neo'); // the resolved head repo stays legible
    });

    test('a fork PR whose head repo is unreadable fails TOWARD running', async () => {
        // Same completeness rule as the same-repo fallbacks above. Deleted forks also arrive as
        // head.repo === null, which takes the same-repo path and fails open on the unknown-SHA
        // fetch identically.
        const runtime = createRuntime({ forkOwner: 'contributor', forkUnreadable: true });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'true' });
    });

});

test.describe('Tests scope classifier — unit admission on docs and content paths', () => {

    test('a genuinely docs-only change skips both suites', async () => {
        const runtime = createRuntime({ files: ['README.md', 'CONTRIBUTING.md'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'false', run_e2e: 'false', run_unit: 'false' });
        expect(outputsOf(runtime).skip_reason).toContain('does not touch relevant paths');
    });

    test('learn/ is docs-only by path but still admits unit', async () => {
        // Guide links are checked against learn/tree.json, so a guide-only edit can introduce a
        // route resolving to no record. Without this exception the corpus gate is skipped on
        // exactly the PRs it exists to catch.
        const runtime = createRuntime({ files: ['learn/guides/Introduction.md'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'false', run_unit: 'true' });
    });

    test('the committed-content families that unit guards each admit it', async () => {
        // Each of these is docs-only by path and would be skipped without its own exception.
        // Asserted per-family rather than as one union so a dropped family names itself.
        const families = [
            '.github/RELEASE_NOTES/v13.0.0.md',
            'apps/portal/resources/data/index.json'
        ];

        for (const file of families) {
            const runtime = createRuntime({ files: [file] });

            await executeScript(scopeScript(), runtime);

            expect(outputsOf(runtime), file).toMatchObject({ run_unit: 'true' });
        }
    });

    test('a blog post and its portal registration run unit and no browser tier', async () => {
        // A blog post's whole diff: the post and its registration in portal data. That data is
        // unit-guarded content which no e2e spec, fixture or config reads.
        const runtime = createRuntime({ files: ['learn/blog/persistent-memory-for-ai-coding-agents.md', 'apps/portal/resources/data/blog.json'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({
            run_components: 'false',
            run_e2e       : 'false',
            run_unit      : 'true'
        });
    });

    test('a content path outside the guarded families stays docs-only', async () => {
        // The discriminator for the arm above: `.github/` markdown is docs-only, and only the
        // release notes lift it. Without this, a `requiresUnitForContent` that returned true for
        // every `.github/` markdown file would pass the family arm and be wrong.
        const runtime = createRuntime({ files: ['.github/ISSUE_TEMPLATE/bug_report.md'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'false', run_unit: 'false' });
    });

    test('the workflow classifies edits to itself into every suite it runs', async () => {
        // A change to the runner must run the suites it invokes, or a scoping regression ships on
        // the one PR guaranteed not to exercise it. `test.yml` runs all three tiers, so it admits all three.
        const runtime = createRuntime({ files: ['.github/workflows/test.yml'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'true', run_e2e: 'true', run_unit: 'true' });
    });

    test('an edit to the shared classifier admits every suite it gates', async () => {
        // The predicate now lives in a file of its own, and that file decides for all three
        // suites. If it were absent from its own whitelists, the one PR that changes scoping
        // would be the one PR that runs nothing — the same shape as the arm above, with a wider
        // blast radius since a single edit here can silence every suite at once.
        const runtime = createRuntime({ files: [`.github/workflows/${CLASSIFIER}`] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'true', run_e2e: 'true', run_unit: 'true' });
    });

});

test.describe('Tests scope classifier — unavailable diffs', () => {

    test('a workflow_dispatch admits every suite, and does so on purpose', async () => {
        // The e2e tier is dispatchable as a measuring instrument, and a dispatch has no diff to
        // classify: `getChangedFiles` returns null for any event that is not a pull request or a
        // push, which lands on the unavailable branch and admits everything. That is the right
        // answer — a probe naming its own specs must not be gated on paths nobody changed — but it
        // arrives by falling through rather than by decision, and an untested fall-through is one
        // refactor from becoming a dispatch that silently runs nothing.
        const runtime = createRuntime({ eventName: 'workflow_dispatch' });

        await executeScript(scopeScript(), runtime);

        expect(runtime.calls.listFiles, 'a dispatch has no diff to list').toBe(0);
        expect(runtime.calls.pullsGet,  'and no head to compare').toBe(0);
        expect(outputsOf(runtime)).toMatchObject({
            run_components : 'true',
            run_e2e        : 'true',
            run_red_on_base: 'true',
            run_unit       : 'true',
            skip_reason    : 'changed files unavailable'
        });
    });

    test('an empty changed-file set runs both suites', async () => {
        const runtime = createRuntime({ files: [] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({
            run_components : 'true',
            run_e2e        : 'true',
            run_red_on_base: 'true',
            run_unit       : 'true',
            skip_reason    : 'changed files unavailable'
        });
    });

});

test.describe('Tests scope classifier — the red-on-base falsifier', () => {

    // red-on-base re-runs a pull request's changed unit specs against the merge parent's source, so
    // it has a comparison only when the change holds both. Its runner starts on this verdict alone;
    // `runRedOnBase.mjs` keeps the exact check on the merge commit.
    const UNIT_SPEC = 'test/playwright/unit/grid/Body.spec.mjs';

    test('a pull request that changes no unit spec starts no red-on-base runner', async () => {
        const runtime = createRuntime({ files: ['src/grid/Body.mjs', 'test/playwright/component/grid/Body.spec.mjs'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime).run_red_on_base).toBe('false');
    });

    test('a changed unit spec with a source change still runs it', async () => {
        const runtime = createRuntime({ files: ['src/grid/Body.mjs', UNIT_SPEC] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime).run_red_on_base).toBe('true');
    });

    test('a unit-spec and unit-fixture change leaves no base source to compare', async () => {
        const runtime = createRuntime({ files: [UNIT_SPEC, 'test/playwright/unit/buildScripts/fixtures/childProcessStub.mjs', 'test/playwright/component/grid/Body.spec.mjs'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime).run_red_on_base).toBe('false');
    });

    test('a non-spec test harness module beside a unit spec is base source and runs it', async () => {
        const runtime = createRuntime({ files: [UNIT_SPEC, 'test/playwright/playwright.config.unit.mjs'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime).run_red_on_base).toBe('true');
    });

    test('a change to the runner itself is not base source', async () => {
        const runtime = createRuntime({ files: [UNIT_SPEC, 'test/playwright/runRedOnBase.mjs', 'test/playwright/compareRedOnBase.mjs'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime).run_red_on_base).toBe('false');
    });

    test('a removed unit spec is nothing to run, beside a source edit too', async () => {
        const runtime = createRuntime({ files: ['src/grid/Body.mjs', {filename: UNIT_SPEC, status: 'removed'}] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime).run_red_on_base).toBe('false');
    });

    test('a rename from outside test/ into the unit suite still runs it', async () => {
        // The comparison diffs without rename detection, so the old path counts as a source change
        const runtime = createRuntime({ files: [{filename: UNIT_SPEC, status: 'renamed', previous_filename: 'src/grid/Probe.mjs'}] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime).run_red_on_base).toBe('true');
    });

    test('the job starts on the classifier\'s verdict and keeps no copy of its predicate', () => {
        // A deleted selection step leaves its `if:` conditions reading an empty output, and every
        // step after the checkout would then skip on a green job.
        const job = readWorkflow('test.yml').jobs['red-on-base'];

        expect(job.needs).toBe('changes');
        expect(job.if).toBe("${{ github.event_name == 'pull_request' && needs.changes.outputs.run_red_on_base == 'true' }}");
        expect(job.steps.filter(step => String(step.run).includes('git diff')), 'no step re-derives the changed files').toEqual([]);
        expect(job.steps.filter(step => String(step.if).includes('steps.selection')), 'no step waits on one').toEqual([]);
    });

});

test.describe('Tests scope classifier — a ruled-out e2e tier shows why', () => {

    /** @summary Runs the committed classifier and returns its outputs. @param {Object} options @returns {Promise<Object>} */
    const classify = async options => {
        const runtime = createRuntime(options);

        await executeScript(scopeScript(), runtime);

        return outputsOf(runtime)
    };

    test('the boundary report names each changed file and the rule that left it out', async () => {
        // A misclassified pull request runs no engine shard. The report the classifier prints makes the
        // misclassification visible on the PR that carries it.
        const outputs = await classify({
            files   : ['learn/blog/post.md', 'apps/portal/resources/data/blog.json', 'buildScripts/create/class.mjs',
                       'test/playwright/unit/core/Base.spec.mjs', 'package-lock.json'],
            baseLock: lockWith({'neo-agent-skills': '0.1.84'}),
            headLock: lockWith({'neo-agent-skills': '0.1.86'})
        });

        expect(outputs.run_e2e).toBe('false');
        expect(outputs.e2e_boundary_report.split('\n')).toEqual([
            'learn/blog/post.md: out (docs or content)',
            'apps/portal/resources/data/blog.json: out (portal blog registry, read only on the news route)',
            'buildScripts/create/class.mjs: out (buildScripts outside the e2e launch chain)',
            'test/playwright/unit/core/Base.spec.mjs: out (no e2e rule matches)',
            'package-lock.json: out (unchanged beyond browser-unreachable packages)'
        ]);
        expect((await classify({ files: ['src/grid/Body.mjs'] })).e2e_boundary_report).toBe('src/grid/Body.mjs: in');
    });

    test('a ruled-out tier writes its reason and each file\'s boundary rule to the classifier summary', async () => {
        // No shard runs to print it, so the classifier is where a misclassification must show.
        const runtime  = createRuntime({files: ['learn/blog/post.md', 'apps/portal/resources/data/blog.json']}),
              admitted = createRuntime({files: ['src/grid/Body.mjs']});

        await executeScript(scopeScript(), runtime);
        await executeScript(scopeScript(), admitted);

        expect(outputsOf(runtime).run_e2e).toBe('false');
        expect(runtime.summary).toContain('E2E tier ruled out');
        expect(runtime.summary.join('\n')).toContain('apps/portal/resources/data/blog.json: out (portal blog registry');
        expect(admitted.summary).not.toContain('E2E tier ruled out');
    });

    test('no classifier output, input or step names a Brain tier any more', () => {
        // No CI test job provisions a Brain: the specs that need one run only locally
        const source = fs.readFileSync(path.join(workflowsDir, CLASSIFIER), 'utf8');

        expect(source, 'control: the source was read').toContain('run_e2e');
        expect(source).not.toMatch(/e2e_brain|brain_sha|resolve_brain_tip|neo-agent-brain/)
    });

});

test.describe('Tests scope classifier — the e2e engine tier predicate', () => {

    /**
     * The tier's relevant paths, MEASURED against its own runnable selection rather than inferred
     * from where the specs live. Each entry names the spec surface that establishes it, because a
     * predicate atom without a witness is a guess that reads like a decision.
     *
     * Three of these are the ones an `examples/`-plus-config-chain reading omits, which is the
     * reading the tier's own layout invites. Gated on that shorter list it would go quiet on a
     * change to the workstation app, to a component harness app, or to the module that DECIDES
     * which specs the job invokes — and going quiet behind a green check is the failure this
     * whole predicate exists to prevent.
     * @type {Object[]}
     */
    const e2eRelevant = [
        {file: 'src/dashboard/dock/model/Operations.mjs',            why: 'the engine under test; imported by the dock specs directly'},
        {file: 'examples/dashboard/dock/index.html',                 why: 'navigated by the dock specs'},
        {file: 'apps/workstation/index.html',                        why: 'navigated by the workstation specs'},
        {file: 'docs/app/view/MainContainer.mjs',                    why: 'navigated by the Docs e2e specs (standalone and Portal)'},
        {file: 'test/playwright/component/apps/dock-lock/app.mjs',   why: 'a harness app the e2e specs navigate to'},
        {file: 'test/playwright/e2e/grid/RowPinning.spec.mjs',       why: 'the specs themselves'},
        {file: 'test/playwright/fixtures.mjs',                       why: 'imported by the specs'},
        {file: 'test/playwright/playwright.config.e2e.mjs',          why: 'selection and projects'},
        {file: '.github/workflows/test.yml',                         why: 'the runner that invokes the tier'},
        {file: 'buildScripts/util/e2eCiSelection.mjs',               why: 'decides WHICH specs the job runs'},
        // Every row below is a measured FALSE NEGATIVE of the first version of this predicate,
        // found by executing the committed script against real inputs rather than re-reading it.
        // They are the reason the boundary is now stated as rules over the job's launch chain: each
        // one is consumed by the run, and none of them is a spec, an engine file or a nav target —
        // the three shapes a location list notices.
        {file: 'resources/css/src/dashboard/Container.css',          why: 'builds into the theme the dock paint and geometry arms measure'},
        {file: 'test/playwright/externalBrainSelection.mjs',         why: 'imported by playwright.config.e2e.mjs — it decides the ignored population'},
        {file: 'test/playwright/e2eSelectionPolicy.json',            why: 'declares the selected and intentionally excluded E2E paths'},
        {file: 'test/playwright/resolveFreePort.mjs',                why: 'imported by playwright.config.e2e.mjs — it picks the server port'},
        {file: 'test/playwright/util/RmaHelpers.mjs',                why: 'imported by the shared fixtures every spec builds on'},
        {file: 'test/playwright/e2e/globalSetup.mjs',                why: 'the first half of the tier\'s own webServer.command'},
        {file: 'buildScripts/util/fileServer.mjs',                   why: 'the server `server-start` launches for the tier to drive'},
        {file: 'buildScripts/util/developmentThemeAssets.mjs',       why: 'builds the theme assets the run serves'},
        // Runtime reach, which no import scan sees: the Portal Videos store fetches videos.json on
        // #/news/videos (VideosNL.spec.mjs), and a Docs spec's browser setup executes the docs generator
        {file: 'apps/portal/resources/data/videos.json',             why: 'fetched by the Portal Videos store on #/news/videos (VideosNL.spec.mjs)'},
        {file: 'buildScripts/docs/generateDocsJson.mjs',             why: 'executed by a Docs e2e spec\'s browser setup'}
    ];

    for (const {file, why} of e2eRelevant) {
        test(`admits the tier on ${file}`, async () => {
            const runtime = createRuntime({ files: [file] });

            await executeScript(scopeScript(), runtime);

            expect(outputsOf(runtime), why).toMatchObject({ run_e2e: 'true' });
        });
    }

    test('the move CLI admits the e2e tier through the shared boundary', async () => {
        for (const file of ['buildScripts/create/move.mjs', 'buildScripts\\create\\move.mjs']) {
            const runtime = createRuntime({files: [file]});

            await executeScript(scopeScript(), runtime);

            expect(outputsOf(runtime), 'SourceMoveWorkspaceNL executes this entry').toMatchObject({
                run_e2e            : 'true', run_components: 'false', run_unit: 'true',
                e2e_boundary_report: 'buildScripts/create/move.mjs: in'
            });
        }
    });

    test('the move CLI exception does not admit sibling names, suffixes or directory prefixes', async () => {
        for (const file of ['buildScripts/create/move-other.mjs', 'buildScripts/create/move.mjs.bak',
            'buildScripts/create/move.mjs/child.mjs', 'buildScripts/helpers/move.mjs', 'buildScripts/release/move.mjs']) {
            const runtime = createRuntime({files: [file]});

            await executeScript(scopeScript(), runtime);

            expect(outputsOf(runtime), file).toMatchObject({run_e2e: 'false'});
        }
    });

    test('the script reachability tripwire exempts only a complete quoted move entry', () => {
        for (const quote of ["'", '"', '`']) {
            expect(reachesExcludedBuildScript(`path.join(engineRoot, ${quote}buildScripts/create/move.mjs${quote})`)).toBe(false);
        }
        for (const script of ['buildScripts/create/move-other.mjs', 'buildScripts/create/move.mjs.bak',
            'buildScripts/create/move.mjs/child.mjs', 'buildScripts/create/move.mjs${suffix}',
            'buildScripts/create/class.mjs', 'buildScripts/helpers/watchThemes.mjs', 'buildScripts/release/publish.mjs']) {
            expect(reachesExcludedBuildScript(`path.join(engineRoot, '${script}')`), script).toBe(true);
        }
        expect(reachesExcludedBuildScript("const allowed = 'buildScripts/create/move.mjs'; const excluded = 'buildScripts/create/class.mjs';"))
            .toBe(true);
    });

    test('paths outside the launch chain do NOT run the tier; a new buildScripts directory does', async () => {
        // Deny-listed rather than allow-listed: the portal's blog registry (read only on a route no
        // e2e spec opens), server/SSG-only SEO JSON tables, and the `buildScripts/`
        // directories no e2e code imports or executes. Every other portal data file and a directory
        // that does not exist yet must still admit the tier.
        for (const file of [
            'apps/portal/resources/data/blog.json',
            'apps/portal/resources/data/seo.json',
            'apps/portal/resources/data/ssg-archive-routes.json',
            'buildScripts/create/class.mjs',
            'buildScripts/helpers/watchThemes.mjs',
            'buildScripts/release/publish.mjs'
        ]) {
            const runtime = createRuntime({ files: [file] });

            await executeScript(scopeScript(), runtime);
            expect(outputsOf(runtime), file).toMatchObject({ run_e2e: 'false' });
        }

        for (const file of ['apps/portal/view/Viewport.mjs', 'buildScripts/build/themes.mjs', 'buildScripts/newtool/index.mjs']) {
            const runtime = createRuntime({ files: [file] });

            await executeScript(scopeScript(), runtime);
            expect(outputsOf(runtime), file).toMatchObject({ run_e2e: 'true' });
        }
    });

    test('a contributor claim change runs units; a mixed change still runs browser tests', async () => {
        const claimHelpers = [
                  'buildScripts/util/claimResponse.mjs',
                  'buildScripts/util/claimExpiry.mjs',
                  'buildScripts/util/claimGuidance.mjs',
                  'buildScripts/util/contributorStanding.mjs',
                  'buildScripts/util/contributorPolicy.mjs',
                  'buildScripts/util/contributorThroughput.mjs',
                  'buildScripts/util/heldPullRequest.mjs',
                  'buildScripts/util/releaseHeldRuns.mjs'
              ],
              files        = ['.github/workflows/claim-responder.yml', '.github/workflows/release-held-runs.yml', 'CONTRIBUTING.md', ...claimHelpers,
                  'test/playwright/unit/buildScripts/util/claimResponse.spec.mjs'],
              claimOnly    = createRuntime({files});

        await executeScript(scopeScript(), claimOnly);
        expect(outputsOf(claimOnly)).toMatchObject({run_unit: 'true', run_e2e: 'false'});
        for (const helper of claimHelpers) {
            expect(outputsOf(claimOnly).e2e_boundary_report).toContain(`${helper}: out (buildScripts outside the e2e launch chain)`);
        }

        for (const extra of ['src/grid/View.mjs', 'test/playwright/e2e/grid/New.spec.mjs', 'buildScripts/util/newHelper.mjs']) {
            const mixed = createRuntime({files: [...files, extra]});
            await executeScript(scopeScript(), mixed);
            expect(outputsOf(mixed), extra).toMatchObject({run_unit: 'true', run_e2e: 'true'});
        }
    });

    test('a new reader of the contributor helpers requires a browser reachability check', () => {
        // Include every helper so a future browser consumer reopens this boundary.
        const readers = execFileSync('git', ['grep', '--untracked', '-Il', '-E', 'claimResponse|contributorStanding|claimGuidance|claimExpiry|contributorPolicy|contributorThroughput|heldPullRequest|releaseHeldRuns', '--',
            '*.mjs', '*.cjs', '*.js', '*.ts', '*.html', 'package.json', '*.sh', '.github/actions', '.github/workflows/test.yml',
            ':!test/playwright/unit'], {cwd: repoRoot, encoding: 'utf8'}).trim().split('\n');

        expect(readers).toContain('buildScripts/util/contributorStanding.mjs');
        expect(readers).toContain('buildScripts/util/claimGuidance.mjs');
        expect(readers).toContain('buildScripts/util/claimExpiry.mjs');
        expect(readers).toContain('buildScripts/util/contributorPolicy.mjs');
        expect(readers).toContain('buildScripts/util/contributorThroughput.mjs');
        expect(readers.filter(file => !['buildScripts/util/claimResponse.mjs', 'buildScripts/util/contributorStanding.mjs',
            'buildScripts/util/claimGuidance.mjs', 'buildScripts/util/claimExpiry.mjs', 'buildScripts/util/contributorPolicy.mjs',
            'buildScripts/util/contributorThroughput.mjs', 'buildScripts/util/heldPullRequest.mjs', 'buildScripts/util/releaseHeldRuns.mjs'].includes(file)),
            'check the new reader against the Engine browser launch chain').toEqual([]);
    });

    test('the exclusions hold only while no e2e code reaches what they exclude', () => {
        // Each exclusion rests on a reachability fact, and a fact can stop being true without anyone
        // touching the classifier. These reds name the exclusion to revisit when that happens.
        // `blog.json` is read only by the lazily loaded news/blog view, which another news tab never
        // instantiates (`#/news/videos` holds only the Videos store); `seo.json` and
        // `ssg-archive-routes.json` are consumed exclusively by Node SSR/SSG tooling; the
        // excluded `buildScripts/` directories are neither imported nor executed, except the exact
        // move CLI entry exercised by SourceMoveWorkspaceNL. Removing that literal must not hide
        // other references in its file.
        // The e2e side of `test/playwright/`, by the classifier's own support rule: not the unit or
        // component spec trees, except the component harness apps the e2e specs navigate
        const e2eCode = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'test/playwright'], {cwd: repoRoot, encoding: 'utf8'})
                  .trim().split('\n')
                  .filter(file => file.endsWith('.mjs') && (file.startsWith('test/playwright/component/apps/') ||
                      (!file.startsWith('test/playwright/unit/') && !file.startsWith('test/playwright/component/')))),
              componentSpecs = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'test/playwright/component'], {cwd: repoRoot, encoding: 'utf8'})
                  .trim().split('\n')
                  .filter(file => file.endsWith('.mjs')),
              portalCode = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'apps/portal'], {cwd: repoRoot, encoding: 'utf8'})
                  .trim().split('\n')
                  .filter(file => file.endsWith('.mjs')),
              read    = file => fs.readFileSync(path.join(repoRoot, file), 'utf8'),
              stripComments = source => source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''),
              opensBlog     = e2eCode.filter(file => /#\/news\/blog/.test(read(file))),
              reachesSeoData = [...portalCode, ...e2eCode].filter(file => /\b(?:seo|ssg-archive-routes)\.json\b/.test(stripComments(read(file)))),
              reachesScript = e2eCode.filter(file => reachesExcludedBuildScript(read(file))),
              reachesVersion = [...new Set([...e2eCode, ...componentSpecs])].filter(file => /\bconfig\.version\b/.test(stripComments(read(file))));

        expect(e2eCode.length, 'the scan found the e2e tree').toBeGreaterThan(100);
        expect(portalCode.length, 'the scan found the portal app tree').toBeGreaterThan(20);
        expect(opensBlog, 'an e2e spec opens the portal news/blog route: blog.json is reachable, admit it').toEqual([]);
        expect(reachesSeoData, 'browser Portal or e2e code references seo.json / ssg-archive-routes.json: admit it').toEqual([]);
        expect(reachesScript, 'e2e code reaches an excluded buildScripts directory: admit it').toEqual([]);
        expect(reachesVersion, 'browser test code reads Neo.config.version: revisit DefaultConfig version-stamp exclusion').toEqual([]);
    });

    test('a baseline-pin-only change does NOT run the tier', async () => {
        // The witnessed regression, preserved as an executable arm: a pull request whose entire
        // diff was one `uses:` SHA in `pr-baseline.yml` provisioned a browser and ran the full
        // engine suite. This is the negative the predicate exists to produce.
        const runtime = createRuntime({ files: ['.github/workflows/pr-baseline.yml'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_e2e: 'false' });
        expect(outputsOf(runtime).skip_reason).toContain('does not touch relevant paths');
    });

    test('a unit-only spec change does NOT run the tier', async () => {
        // The discriminating negative. `test/playwright/` is not one surface: the e2e predicate
        // admits the e2e tree and the component HARNESS APPS the e2e specs navigate to, and
        // nothing else under it. Whitelisting the directory wholesale would pass every arm above
        // while making this one red, which is why it is here.
        const runtime = createRuntime({ files: ['test/playwright/unit/core/Base.spec.mjs'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_e2e: 'false', run_unit: 'true' });
    });

    test('an examples-only change runs the tier and NOT the components suite', async () => {
        // The AC's own verification, stated as the classifier sees it: `examples/` is absent from
        // the components whitelist and present in the e2e one, so this diff separates the two
        // predicates rather than merely exercising both at once.
        const runtime = createRuntime({ files: ['examples/grid/bigData/app.mjs'] });

        await executeScript(scopeScript(), runtime);

        expect(outputsOf(runtime)).toMatchObject({ run_components: 'false', run_e2e: 'true' });
    });

    test('a component spec is NOT e2e-relevant, though its harness app is', async () => {
        // The second counted exclusion under `test/playwright/`. The rule admits that directory
        // broadly — that is what stopped the helper false-negatives — so the two sibling suites'
        // spec trees have to be excluded explicitly, and `component/apps/` re-admitted inside one
        // of them. This arm pins the seam: the spec is out, the harness app it mounts is in.
        const spec = createRuntime({ files: ['test/playwright/component/dock/Rail.spec.mjs'] });

        await executeScript(scopeScript(), spec);
        expect(outputsOf(spec), 'a component spec').toMatchObject({ run_components: 'true', run_e2e: 'false' });

        const harness = createRuntime({ files: ['test/playwright/component/apps/dock-first-mount/app.mjs'] });

        await executeScript(scopeScript(), harness);
        expect(outputsOf(harness), 'the harness app beneath it').toMatchObject({ run_e2e: 'true' });
    });

    test('package.json admits the tier on a dependency move or an INVOKED script, not on an unrelated one', async () => {
        // Three-way, because two of these look identical as a path atom. The tier boots the
        // installed tree, so a dependency move is relevant; it also RUNS named scripts —
        // `bundle-browser-deps` and its children from the workflow, `server-start` from the
        // config's own `webServer.command` — so editing one of those changes what executes just as
        // surely as editing the server config it points at. An unrelated script cannot.
        const dependency = createRuntime({ files: ['package.json'], headPkg: { dependencies: { leftpad: '2.0.0' } } });

        await executeScript(scopeScript(), dependency);
        expect(outputsOf(dependency), 'dependency-kind edit').toMatchObject({ run_e2e: 'true' });

        // Absent at base, present at head: the tier's own webServer command line changing.
        const invoked = createRuntime({
            files  : ['package.json'],
            headPkg: { dependencies: { leftpad: '1.0.0' }, scripts: { 'build:all': 'a', 'server-start': 'node ./buildScripts/util/fileServer.mjs --port 9000' } }
        });

        await executeScript(scopeScript(), invoked);
        expect(outputsOf(invoked), 'an invoked script changing').toMatchObject({ run_e2e: 'true' });

        // The default head adds `ai:new-script` and moves no dependency — the discriminating
        // negative, and the reason the script comparison is keyed rather than wholesale.
        const unrelated = createRuntime({ files: ['package.json'] });

        await executeScript(scopeScript(), unrelated);
        expect(outputsOf(unrelated), 'an unrelated script').toMatchObject({ run_components: 'false', run_e2e: 'false' });
    });

});

test.describe('Tests scope classifier — version-only release stamps vs foundation and lockfile changes', () => {

    const v14ReleaseFiles = [
        '.github/RELEASE_NOTES/v13.4.0.md',
        '.github/RELEASE_NOTES/v14.0.0.md',
        'ServiceWorker.mjs',
        'apps/portal/resources/data/labels.json',
        'apps/portal/resources/data/releases.json',
        'apps/portal/resources/data/seo.json',
        'apps/portal/view/home/FooterContainer.mjs',
        'package-lock.json',
        'package.json',
        'src/DefaultConfig.mjs',
        'test/playwright/unit/buildScripts/docs/RebuildContentIndexesAndSeo.spec.mjs'
    ];

    test('replaying the v14 release PR keeps Portal E2E selection on its reachable shards instead of the full matrix, logs per-file decisions, and preserves unit and build rules', async () => {
        const runtime = createRuntime({
            files            : v14ReleaseFiles,
            basePkg          : {name: 'neo.mjs', version: '13.4.0', dependencies: {leftpad: '1.0.0'}, scripts: {'build:all': 'a'}},
            headPkg          : {name: 'neo.mjs', version: '14.0.0', dependencies: {leftpad: '1.0.0'}, scripts: {'build:all': 'a'}},
            baseLock         : lockWith({'neo-agent-skills': '2.4.0', leftpad: '1.0.0'}, '13.4.0'),
            headLock         : lockWith({'neo-agent-skills': '2.4.0', leftpad: '1.0.0'}, '14.0.0'),
            baseDefaultConfig: defaultConfigWith('13.4.0'),
            headDefaultConfig: defaultConfigWith('14.0.0')
        });

        await executeScript(scopeScript(), runtime);

        const outputs  = outputsOf(runtime),
              e2eFiles = JSON.parse(outputs.e2e_files);

        expect(e2eFiles).toEqual([
            'apps/portal/resources/data/labels.json',
            'apps/portal/resources/data/releases.json',
            'apps/portal/view/home/FooterContainer.mjs'
        ]);
        expect(outputs).toMatchObject({
            run_components : 'false',
            run_e2e        : 'true',
            run_red_on_base: 'true',
            run_unit       : 'true'
        });

        // Feed the classifier's admitted e2e_files straight into the selector step (`e2eCiSelection.mjs --select`)
        const selected  = selectSpecs({changed: e2eFiles, exampleCss: JSON.parse(outputs.e2e_example_css), root: repoRoot}),
              selectOut = selectionOutput({changed: e2eFiles, exampleCss: JSON.parse(outputs.e2e_example_css), root: repoRoot});

        expect(selected.full).toBe(false);
        expect(selected.reasons).toEqual([]);
        expect(selectOut).toContain('e2e_selection=selected\n');
        expect(selectOut).toContain('run_e2e=true\n');
        // The count follows the live inventory and durations; E2eCiSelection.spec.mjs pins the sizing rule on fixtures
        const fullShards = shardCountFor({paths: enginePaths(repoRoot), durations: ENGINE_DURATIONS}),
              [shards]   = JSON.parse(/^e2e_engine_shards=(.+)$/m.exec(selectOut)?.[1] || '[0]');
        expect(shards).toBeGreaterThanOrEqual(1);
        expect(shards).toBeLessThan(fullShards);
        expect(JSON.parse(/^e2e_engine_matrix=(.+)$/m.exec(selectOut)?.[1] || '[]')).toEqual(Array.from({length: shards}, (_, index) => index + 1));
        expect(selectOut).not.toContain(`e2e_engine_shards=[${fullShards}]`);

        const selectedPaths = (/^e2e_engine_paths=(.+)$/m.exec(selectOut)?.[1] || '').split(' ').filter(Boolean);
        expect(selectedPaths.length).toBeGreaterThanOrEqual(29);
        expect(selectedPaths.every(spec => spec.startsWith('test/playwright/e2e/portal/') || spec.startsWith('test/playwright/e2e/'))).toBe(true);

        // Verify the required `e2e-engine` gate job reports the selected shard result faithfully
        const gateStep = readWorkflow('test.yml').jobs['e2e-engine-gate'].steps[0],
              gateExit = shardsResult => spawnSync('bash', ['-e', '-c', gateStep.run], {
                  env: {...process.env, CLASSIFIER: 'success', RUN_E2E: 'true', SHARDS: shardsResult, REASON: outputs.skip_reason, GITHUB_STEP_SUMMARY: '/dev/null'}
              }).status;

        expect(gateExit('success')).toBe(0);
        expect(gateExit('failure')).toBe(1);

        // Every one of the 11 files has its decision logged into `core.info` for the CI log
        const logText = runtime.info.join('\n');
        expect(logText).toContain('package-lock.json change beyond root version stamp and browser-unreachable packages: false');
        expect(logText).toContain('src/DefaultConfig.mjs change beyond version stamp: false');
        expect(logText).toContain([
            'E2E boundary decisions:',
            '.github/RELEASE_NOTES/v13.4.0.md: out (docs or content)',
            '.github/RELEASE_NOTES/v14.0.0.md: out (docs or content)',
            'ServiceWorker.mjs: out (no e2e rule matches)',
            'apps/portal/resources/data/labels.json: in',
            'apps/portal/resources/data/releases.json: in',
            'apps/portal/resources/data/seo.json: out (portal SSR/SSG SEO metadata, never fetched by the browser SPA)',
            'apps/portal/view/home/FooterContainer.mjs: in',
            'package-lock.json: out (root version stamp only)',
            'package.json: out (no dependency-kind or invoked-script change)',
            'src/DefaultConfig.mjs: out (DefaultConfig version stamp only)',
            'test/playwright/unit/buildScripts/docs/RebuildContentIndexesAndSeo.spec.mjs: out (no e2e rule matches)'
        ].join('\n'));

        // Release-build coverage (`build.yml` + `consumer-runtime-build.yml`) continues on its existing PR triggers
        const buildWorkflow = readWorkflow('build.yml'),
              buildTriggers = buildWorkflow.on ?? buildWorkflow[true];
        expect(buildTriggers.pull_request.branches).toContain('dev');
    });

    test('real dependency or integrity mutations, other DefaultConfig edits, mismatched @default stamps, unreadable bases, and mixed foundation diffs retain full coverage', async () => {
        const baseLock = lockWith({'neo-agent-skills': '2.4.0', leftpad: '1.0.0'}, '13.4.0');

        // 1. Lockfile integrity change alongside a release version stamp
        const tamperedIntegrityLock = structuredClone(lockWith({'neo-agent-skills': '2.4.0', leftpad: '1.0.0'}, '14.0.0'));
        tamperedIntegrityLock.packages['node_modules/leftpad'].integrity = 'sha512-different-integrity';

        const integrityRuntime = createRuntime({
            files   : ['package-lock.json'],
            baseLock,
            headLock: tamperedIntegrityLock
        });
        await executeScript(scopeScript(), integrityRuntime);
        expect(outputsOf(integrityRuntime)).toMatchObject({run_components: 'true', run_e2e: 'true'});
        expect(selectSpecs({changed: JSON.parse(outputsOf(integrityRuntime).e2e_files), root: repoRoot})).toMatchObject({
            full   : true,
            reasons: ['package-lock.json: unmapped']
        });

        // 2. Edit to another DefaultConfig setting alongside a release version stamp
        const configSettingRuntime = createRuntime({
            files            : ['src/DefaultConfig.mjs', 'apps/portal/view/home/FooterContainer.mjs'],
            baseDefaultConfig: defaultConfigWith('13.4.0'),
            headDefaultConfig: defaultConfigWith('14.0.0').replace('useVdomWorker: false,', 'useVdomWorker: true,')
        });
        await executeScript(scopeScript(), configSettingRuntime);
        expect(outputsOf(configSettingRuntime)).toMatchObject({run_components: 'true', run_e2e: 'true'});
        expect(selectSpecs({changed: JSON.parse(outputsOf(configSettingRuntime).e2e_files), root: repoRoot})).toMatchObject({
            full   : true,
            reasons: ['src/DefaultConfig.mjs: foundation']
        });

        // 3. Mismatched DefaultConfig @default vs version property
        const mismatchedStampRuntime = createRuntime({
            files            : ['src/DefaultConfig.mjs'],
            baseDefaultConfig: defaultConfigWith('13.4.0'),
            headDefaultConfig: defaultConfigWith('14.0.0', {defaultTagVersion: '13.4.0'})
        });
        await executeScript(scopeScript(), mismatchedStampRuntime);
        expect(outputsOf(mismatchedStampRuntime)).toMatchObject({run_components: 'true', run_e2e: 'true'});
        expect(selectSpecs({changed: JSON.parse(outputsOf(mismatchedStampRuntime).e2e_files), root: repoRoot}).full).toBe(true);

        // 4. Unreadable base ref fails toward full coverage on both stamp files
        for (const failure of [{baseSha: '0'.repeat(40)}, {getContentError: 'HTTP 502'}]) {
            const unreadableRuntime = createRuntime({
                files: v14ReleaseFiles,
                ...failure
            });
            await executeScript(scopeScript(), unreadableRuntime);
            const unreadableOutputs = outputsOf(unreadableRuntime),
                  unreadableSelect  = selectSpecs({changed: JSON.parse(unreadableOutputs.e2e_files), root: repoRoot});

            expect(unreadableOutputs).toMatchObject({run_components: 'true', run_e2e: 'true', run_unit: 'true'});
            expect(unreadableSelect.full).toBe(true);
            expect(unreadableSelect.reasons).toEqual(expect.arrayContaining([
                'package-lock.json: unmapped',
                'src/DefaultConfig.mjs: foundation'
            ]));
        }

        // 5. Mixed diff (release stamps + Portal files + foundation engine module) retains strongest (full) coverage
        const mixedFoundationRuntime = createRuntime({
            files            : [...v14ReleaseFiles, 'src/Neo.mjs'],
            basePkg          : {version: '13.4.0'},
            headPkg          : {version: '14.0.0'},
            baseLock,
            headLock         : lockWith({'neo-agent-skills': '2.4.0', leftpad: '1.0.0'}, '14.0.0'),
            baseDefaultConfig: defaultConfigWith('13.4.0'),
            headDefaultConfig: defaultConfigWith('14.0.0')
        });
        await executeScript(scopeScript(), mixedFoundationRuntime);
        expect(outputsOf(mixedFoundationRuntime)).toMatchObject({run_components: 'true', run_e2e: 'true', run_unit: 'true'});
        expect(selectSpecs({changed: JSON.parse(outputsOf(mixedFoundationRuntime).e2e_files), root: repoRoot})).toMatchObject({
            full   : true,
            reasons: ['src/Neo.mjs: foundation']
        });
    });

});
