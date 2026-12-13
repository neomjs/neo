import {existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join}                                                             from 'node:path';
import policy                                                                      from '../../test/playwright/e2eSelectionPolicy.json' with {type: 'json'};
import {entryOf, FOUNDATION, RUNTIME_LOADING, SPEC_DIR, specReach}                 from './e2eSpecReach.mjs';
import {
    assertSelectionFloor as checkSelectionFloor,
    enginePaths as selectedEnginePaths,
    localOnlyAccount as selectionLocalOnlyAccount,
    populations as selectionPopulations
} from './e2eSelectionFloor.mjs';
import isEntryModule from './isEntryModule.mjs';

/**
 * @summary The one place that decides which e2e specs the CI tier runs, and the one place that
 * reports what that decision covered.
 *
 * @description Both halves live here on purpose. The workflow previously carried the spec paths in
 * its run step and re-derived the counts in a separate arithmetic reporter, so the two could drift
 * and the summary could describe a selection nobody ran. `--paths` and `--summary` now read the same
 * constants, and {@link assertSelectionFloor} fails the job if the executed population shrinks
 * below what this file declares — a new exclusion has to be written down here to take effect.
 *
 * Three populations are excluded, and they are not the same kind of thing:
 *
 * - **Brain-dependent** — removed by `testIgnore` in `playwright.config.e2e.mjs`, which deselects
 *   rather than skips: no reporter can name them, and a run missing part of the tier still
 *   prints `Skipped: 0`. That invisibility is why this file reports the fraction at all. They run
 *   only where `NEO_AGENTOS_RUNTIME_ROOT` names a Brain checkout, which no CI test job provisions,
 *   so {@link LOCAL_ONLY} states the reason for each.
 * - **GPU** — workstation specs that {@link RUN_PATHS} does not name: the app inherits animated
 *   OffscreenCanvas work no hosted runner can composite. The single-page Neural Link specs named
 *   there are the exception, because they run green hosted.
 * - **Observed failures** — arms that fail for reasons NOT established here. They carry an owner
 *   rather than a diagnosis, because naming an unverified cause is worse than admitting one is
 *   missing.
 *
 * An exclusion's `kind` is about the CAUSE, and it has three values because two were not enough.
 * `cause` and `observed` split "we know why" from "we do not", and both were honest — but an entry
 * marked `cause` was quietly claiming its reason covered EVERY failing arm in that file, and one of
 * them did not: it explained 8 of 11, while 3 arms needing nothing it mentioned failed anyway.
 * `partial` exists so a real-but-incomplete diagnosis cannot present itself as a complete one,
 * which is the same false reassurance as an undeclared exclusion wearing better clothes.
 */

/** @member {String[]} RUN_PATHS */
export const RUN_PATHS = policy.runPaths;

/** @member {Object[]} EXCLUSIONS */
export const EXCLUSIONS = policy.exclusions;

/** @member {Object[]} LOCAL_ONLY */
export const LOCAL_ONLY = policy.localOnly;

/**
 * What the summary prints before a reason, by its `kind`.
 * @member {Object<String, String>} CAUSE_NOTE
 */
const CAUSE_NOTE = {cause: '', observed: '**cause not established.** ', partial: '**cause covers only part of the failures.** '};

/**
 * Arms that ARE selected but skip themselves under `NEO_TEST_SKIP_CI`. Declared here as well as at
 * their call site so the job summary can name them: a quarantine that appears only as an anonymous
 * skip in a test log is the silent quarantine this file exists to prevent, and an owner is what
 * separates a debt marker from an abandonment.
 * @member {Object[]} QUARANTINES
 */
export const QUARANTINES = [];

/**
 * Target planned test seconds per engine shard. Dividing the tier total by this target keeps the
 * planned run near five minutes while leaving headroom below the step's six-minute timeout.
 * @member {Number} TARGET_SHARD_SECONDS
 */
export const TARGET_SHARD_SECONDS = 285;

/**
 * Planned upper bound per multi-spec engine shard in seconds. {@link shardCountFor} grows the shard
 * count whenever greedy bin-packing would otherwise place any multi-spec shard above this ceiling.
 * @member {Number} MAX_SHARD_SECONDS
 */
export const MAX_SHARD_SECONDS = 300;

/**
 * Hard ceiling on derived shards matching GitHub Actions' 256-job matrix cap.
 * @member {Number} MAX_SHARDS
 */
export const MAX_SHARDS = 256;

/**
 * Number of recent green full `dev` runs retained in the stored timing envelope so each spec plans
 * at its slowest run across the rolling window, preserving variance headroom while letting older
 * peaks age out automatically.
 * @member {Number} TIMINGS_HISTORY_LIMIT
 */
export const TIMINGS_HISTORY_LIMIT = 5;

/**
 * Maximum initial gap between Playwright's `stats.startTime` and the first test attempt charged to
 * the first spec file; larger gaps indicate runner startup skew rather than per-spec fixture cost.
 * @member {Number} MAX_INITIAL_STARTUP_GAP_MS
 */
const MAX_INITIAL_STARTUP_GAP_MS = 30_000;

/**
 * Committed fallback seconds per engine-tier spec file used when no stored `dev`-run timing table
 * is available. A file the table does not list yet plans at its 90th percentile.
 * @member {Object<String, Number>} ENGINE_DURATIONS
 */
export const ENGINE_DURATIONS = JSON.parse(readFileSync(new URL('./e2eEngineDurations.json', import.meta.url), 'utf8'));

/**
 * @summary Extracts valid finite non-negative spec durations from a raw object, optionally pruned
 * to an allowed path set, sorted by path and rounded to a tenth of a second.
 * @param {Object}      raw
 * @param {Set<String>} [allowed=null]
 * @returns {Object<String, Number>}
 */
function sanitizeDurationMap(raw, allowed = null) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return {}
    }

    const entries = Object.entries(raw)
        .filter(([key, value]) =>
            typeof key === 'string' && key.length > 0 &&
            (!allowed || allowed.has(key)) &&
            typeof value === 'number' && Number.isFinite(value) && value >= 0
        )
        .toSorted(([a], [b]) => a < b ? -1 : 1)
        .map(([key, value]) => [key, Math.round(value * 10) / 10]);

    return Object.fromEntries(entries)
}

/**
 * @summary Loads a stored per-spec timing envelope (`{durations, runs}`) or flat timing map from
 * disk, falling back to {@link ENGINE_DURATIONS} without failing when the file is absent,
 * unreadable, empty, or malformed.
 * @param {String} [file=process.env.E2E_DURATIONS_FILE] Path to a stored durations JSON file.
 * @returns {{durations: Object<String, Number>, runs: Array<Object<String, Number>>, source: 'stored'|'committed'}}
 */
export function loadEngineDurations(file = process.env.E2E_DURATIONS_FILE) {
    if (file && existsSync(file)) {
        try {
            const parsed = JSON.parse(readFileSync(file, 'utf8'));

            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const isEnvelope = parsed.durations && typeof parsed.durations === 'object' && !Array.isArray(parsed.durations),
                      durations  = sanitizeDurationMap(isEnvelope ? parsed.durations : parsed);

                if (Object.keys(durations).length > 0) {
                    const runs = isEnvelope && Array.isArray(parsed.runs)
                        ? parsed.runs.map(run => sanitizeDurationMap(run)).filter(run => Object.keys(run).length > 0)
                        : [durations];

                    return {durations, runs, source: 'stored'}
                }
            }
        } catch {
            // Fall back cleanly to the committed timing table
        }
    }

    return {durations: ENGINE_DURATIONS, runs: [], source: 'committed'}
}

/**
 * @summary The spec files the Engine tier executes using the shared selection manifest.
 * @param {String} [root=process.cwd()]
 * @returns {String[]}
 */
export function enginePaths(root = process.cwd()) {
    return selectedEnginePaths(root, policy)
}

/**
 * @summary The engine-tier files a run's paths name: a pull request's selected files, or {@link RUN_PATHS} with its
 * directories expanded, so a shard can be balanced file by file.
 * @param {Object}   options
 * @param {String[]} options.named The paths the job was handed, relative to the repository root.
 * @param {String}   [options.root=process.cwd()]
 * @returns {String[]} The engine-tier files they name, in path order.
 */
export function engineSelection({named, root = process.cwd()}) {
    return enginePaths(root).filter(file => named.some(path => file === path || file.startsWith(`${path}/`)))
}

/**
 * @summary Counts every class in the Engine E2E selection.
 * @param {String} [root=process.cwd()]
 * @returns {Object}
 */
export function populations(root = process.cwd()) {
    return selectionPopulations(root, policy)
}

/**
 * @summary Verifies the Engine floor for the configured CI spec inventory.
 * @param {String} [root=process.cwd()]
 * @returns {Number}
 */
export function assertSelectionFloor(root = process.cwd()) {
    return checkSelectionFloor(root, policy)
}

/**
 * @summary Compares the local-only manifest with the specs Playwright deselects.
 * @param {String} [root=process.cwd()]
 * @returns {Object}
 */
export function localOnlyAccount(root = process.cwd()) {
    return selectionLocalOnlyAccount(root, policy)
}

/**
 * @summary Renders the job-summary markdown.
 * @param {String} [root=process.cwd()]
 * @returns {String}
 */
export function summary(root = process.cwd()) {
    const {brainFree, executed, gpu, ignored, total} = populations(root);

    return [
        '### e2e (engine tier) coverage',
        '',
        `This job selected **${executed} of ${total}** e2e spec files.`,
        '',
        `- **${ignored}** need an external \`neo-agent-brain\` checkout, which no CI test job provisions, so they run only locally. \`testIgnore\` DESELECTS them, so they cannot appear as skips in any report — a run missing them still prints \`Skipped: 0\`:`,
        ...LOCAL_ONLY.map(group => `  - **${group.specs.length}** — ${CAUSE_NOTE[group.kind]}${group.reason}.` +
            `${group.owner ? ` Owner: ${group.owner}.` : ''} ${group.specs.map(spec => `\`${spec}\``).join(', ')}.`),
        `- **${gpu}** boot the workstation app, which inherits animated OffscreenCanvas work a hosted runner cannot composite.`,
        ...EXCLUSIONS.map(entry => `- \`${entry.path.replace('test/playwright/e2e/', '')}\` — ` +
            `${CAUSE_NOTE[entry.kind]}${entry.reason}. Owner: ${entry.owner}.`),
        '',
        // Rendered only when the list has entries. An empty heading reads as "nothing to declare
        // here", which is the same reassurance an undeclared quarantine would give.
        ...(QUARANTINES.length ? [
            'Selected but quarantined — these run in the tier and skip themselves, so they appear as skips rather than coverage:',
            ...QUARANTINES.map(entry => `- \`${entry.path.replace('test/playwright/e2e/', '')}\` — ${entry.reason}. Owner: ${entry.owner}.`),
            ''
        ] : ['No arm in this tier is quarantined. Skips still in the log come from `test.fixme` contracts — rows declared but not yet written — which are a spec\'s own debt rather than a failure this job suppressed.', '']),
        // `total - executed`, never a sum of the named classes. The sum was `ignored + gpu`, which
        // omitted EXCLUSIONS and reported 89 where the header two paragraphs above said 14 of 105 —
        // a guard whose only job is accurate counting, contradicting itself. A corrected sum would
        // have the same defect one exclusion class later; a subtraction from the selected count
        // cannot drift, because both operands are the ones the header already stands behind.
        `**Selected is not executed.** This line reports what the job SELECTED; whether those specs ran and passed is the job's own status, because a provisioning failure reaches this summary too. A green check certifies the ${executed} selected files only — any skip inside them is accounted for above, while the ${total - executed} excluded files appear nowhere in the run at all.`
    ].join('\n')
}

/**
 * @summary One line stating what the run covers, for the job LOG rather than the step summary.
 *
 * The summary is the complete account and lives where a reader has to go looking for it. This is the
 * same arithmetic in one line, printed beside the work, so the number a reader meets first is the
 * accurate one. Both come from {@link populations}, so they cannot disagree.
 * @param {String} [root=process.cwd()]
 * @returns {String}
 */
export function coverageLine(root = process.cwd()) {
    const {executed, total} = populations(root);

    return `e2e coverage: ${executed} of ${total} spec files selected, ${total - executed} excluded. ` +
        `Excluded files are DESELECTED, not skipped — no reporter below can name them. ` +
        `The job summary lists every exclusion class and its owner.`
}

/**
 * @summary Reads a shard as `N/M`.
 * @param {String} shard
 * @returns {Number[]} `[N, M]`
 * @throws {Error} Unless 1 ≤ N ≤ M.
 */
function parseShard(shard) {
    const [, index, total] = /^(\d+)\/(\d+)$/.exec(String(shard)) ?? [];

    if (!(Number(index) >= 1 && Number(index) <= Number(total))) {
        throw new Error(`Shard '${shard}' is not N/M with 1 ≤ N ≤ M.`)
    }

    return [Number(index), Number(total)]
}

/**
 * @summary Seconds per spec file, a file the table does not list yet planning at the table's 90th percentile.
 * @description A new spec costs more than the median often enough to matter. Planned too high, it leaves its own shard
 * light and spreads the excess thinly over the other shards; planned too low, the whole error lands on the one shard
 * that holds it, which then runs into the ceiling.
 * @param {Object<String, Number>} durations
 * @returns {Function} `path => seconds`
 */
function durationOf(durations) {
    const known    = Object.values(durations).toSorted((a, b) => a - b),
          fallback = known.length ? known[Math.floor(known.length * .9)] : 0;

    return path => durations[path] ?? fallback
}

/**
 * @summary Splits a spec list across `total` shards balanced by measured time rather than test count.
 * @description Playwright's own `--shard` gives each shard the same number of tests, and a test costs
 * anything from a few milliseconds to over a minute, so one shard can run past the ceiling while
 * another idles. Here each file joins the shard with the least time so far: equal times fall to the
 * lower shard and equal files to path order, so every shard of a run computes the same split and
 * every selected file runs in exactly one of them.
 *
 * Files the table does not list yet are dealt first, then the measured files longest-first on top.
 * The unlisted ones all plan at the same fallback ({@link durationOf}'s 90th percentile), so sorted
 * among the measured files they would land ahead of every file below it and leave the shard holding
 * the longest measured spec the least fallback headroom; dealt first, K of them split
 * `floor(K/M)..ceil(K/M)` per shard, and the measured load stays spread.
 * @param {Object}                 options
 * @param {String[]}               options.paths
 * @param {Number}                 options.total
 * @param {Object<String, Number>} options.durations
 * @returns {Array<{paths: String[], seconds: Number}>}
 */
export function balancedShards({paths, total, durations}) {
    const seconds = durationOf(durations),
          shards  = Array.from({length: total}, () => ({paths: [], seconds: 0}));

    // Unmeasured files (`!(path in durations)`) sort ahead of measured ones, so the pass deals them first
    for (const path of paths.toSorted((a, b) => (a in durations) - (b in durations) || seconds(b) - seconds(a) || (a < b ? -1 : 1))) {
        const lightest = shards.reduce((min, candidate) => candidate.seconds < min.seconds ? candidate : min);

        lightest.paths.push(path);
        lightest.seconds += seconds(path)
    }

    return shards.map(bucket => ({paths: bucket.paths.toSorted(), seconds: Math.round(bucket.seconds)}))
}

/**
 * @summary One shard of a tier's selection, balanced by measured time rather than by test count.
 * @param {Object}   options
 * @param {String[]} options.paths The selection to split, relative to the repository root.
 * @param {String}   options.shard `N/M`, the shard to return.
 * @param {Object}   options.durations Seconds per file, such as {@link ENGINE_DURATIONS}.
 * @returns {{paths: String[], seconds: Number}} The shard's files in path order, and their predicted seconds.
 * @throws {Error} For a shard that is not `N/M` with 1 ≤ N ≤ M.
 */
export function balancedShard({paths, shard, durations}) {
    const [index, total] = parseShard(shard);

    return balancedShards({paths, total, durations})[index - 1]
}

/**
 * @summary Derives the shard count for a set of engine specs from their planned total seconds.
 * @description Sizes both full and narrowed selections by measured seconds rather than file count:
 * a file count would hand a selection of heavy files the full run's files per shard and more time
 * per shard. Starts at `ceil(total / TARGET_SHARD_SECONDS)` (bounded by `1..min(paths.length, MAX_SHARDS)`)
 * and increments until every multi-spec shard stays at or below `MAX_SHARD_SECONDS` (300 s). A
 * single spec that alone exceeds `maxSeconds` occupies its own shard and never drives the count to
 * one shard per file.
 * @param {Object}                 options
 * @param {String[]}               options.paths
 * @param {Object<String, Number>} [options.durations=ENGINE_DURATIONS]
 * @param {Number}                 [options.targetSeconds=TARGET_SHARD_SECONDS]
 * @param {Number}                 [options.maxSeconds=MAX_SHARD_SECONDS]
 * @returns {Number}
 */
export function shardCountFor({
    paths,
    durations     = ENGINE_DURATIONS,
    targetSeconds = TARGET_SHARD_SECONDS,
    maxSeconds    = MAX_SHARD_SECONDS
}) {
    if (!paths.length) {
        return 0
    }

    const seconds   = durationOf(durations),
          total     = paths.reduce((sum, path) => sum + seconds(path), 0),
          maxShards = Math.min(paths.length, MAX_SHARDS);

    let shards = Math.max(1, Math.min(maxShards, Math.ceil(total / targetSeconds)));

    while (shards < maxShards) {
        const buckets      = balancedShards({paths, total: shards, durations}),
              multiSpecMax = Math.max(0, ...buckets.filter(bucket => bucket.paths.length > 1).map(bucket => bucket.seconds));

        if (multiSpecMax <= maxSeconds) {
            break
        }

        shards++
    }

    return shards
}

/**
 * @summary Extracts per-spec wall seconds from a Playwright JSON reporter payload for one serial shard.
 *
 * Includes every executed attempt (retries included) and charges inter-test hook/fixture gaps in
 * serial `--workers=1` execution to the test that incurred them so per-file seconds match the shard's
 * real clock cost.
 * @param {Object} report Parsed Playwright JSON reporter object (`test-results/e2e/results.json`).
 * @returns {Object<String, Number>} Seconds per spec file to a tenth, keyed by repo-relative path.
 */
export function durationsFromPlaywrightReport(report) {
    const attempts = [];

    const walk = (suite, inheritedFile = '') => {
        if (!suite || typeof suite !== 'object') {
            return
        }

        const file = suite.file || inheritedFile;

        for (const spec of suite.specs || []) {
            const specFile = spec.file || file;

            for (const item of spec.tests || []) {
                for (const result of item.results || []) {
                    const durationMs = Number(result.duration ?? 0);

                    if (result.status === 'skipped' && durationMs === 0) {
                        continue
                    }

                    const startMs = Date.parse(result.startTime);

                    attempts.push({
                        durationMs: Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0,
                        file      : specFile,
                        startMs   : Number.isFinite(startMs) ? startMs : null
                    })
                }
            }
        }

        for (const child of suite.suites || []) {
            walk(child, file)
        }
    };

    for (const suite of report?.suites || []) {
        walk(suite)
    }

    const withTimes = attempts.filter(a => a.startMs !== null).toSorted((a, b) => a.startMs - b.startMs),
          noTimes   = attempts.filter(a => a.startMs === null),
          costs     = {};

    const toRepoPath = file => {
        const clean = String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');

        if (!clean) {
            return ''
        }

        return clean.startsWith('test/playwright/e2e/') ? clean : `test/playwright/e2e/${clean}`
    };

    const reportStartMs = Date.parse(report?.stats?.startTime);
    let   prevEndMs     = null;

    if (
        withTimes.length > 0 &&
        Number.isFinite(reportStartMs) &&
        reportStartMs <= withTimes[0].startMs &&
        (withTimes[0].startMs - reportStartMs) <= MAX_INITIAL_STARTUP_GAP_MS
    ) {
        prevEndMs = reportStartMs
    }

    for (const attempt of withTimes) {
        const repoPath = toRepoPath(attempt.file),
              endMs    = attempt.startMs + attempt.durationMs;

        if (!repoPath) {
            continue
        }

        const wallMs = prevEndMs !== null && endMs >= prevEndMs
            ? Math.max(attempt.durationMs, endMs - prevEndMs)
            : attempt.durationMs;

        costs[repoPath] = (costs[repoPath] ?? 0) + wallMs / 1000;
        prevEndMs       = Math.max(prevEndMs ?? endMs, endMs)
    }

    for (const attempt of noTimes) {
        const repoPath = toRepoPath(attempt.file);

        if (!repoPath) {
            continue
        }

        costs[repoPath] = (costs[repoPath] ?? 0) + attempt.durationMs / 1000
    }

    return sanitizeDurationMap(costs)
}

/**
 * @summary Merges per-shard timing artifacts into a single sorted spec-duration map.
 * @param {Array<Object>} records Shard timing records (`{specs: {...}}` or raw `{[path]: seconds}`).
 * @returns {Object<String, Number>}
 */
export function mergeShardTimings(records) {
    const merged = {};

    for (const record of records || []) {
        const specs = record?.specs && typeof record.specs === 'object' ? record.specs : record;

        if (!specs || typeof specs !== 'object') {
            continue
        }

        for (const [file, seconds] of Object.entries(specs)) {
            if (typeof file !== 'string' || typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
                continue
            }

            merged[file] = Math.max(merged[file] ?? 0, seconds)
        }
    }

    return sanitizeDurationMap(merged)
}

/**
 * @summary Builds the next stored timing envelope from this run's measured shard timings layered onto
 * the table this run planned from.
 * @description Every file measured in this run updates the rolling `historyLimit`-run window; files
 * omitted because a shard artifact was lost carry forward their prior timing rather than dropping to
 * the P90 fallback, and deleted specs are pruned to `tierPaths`. Each spec's planned duration is its
 * maximum across the rolling window so runner-to-runner variance headroom survives without locking in
 * stale peaks forever. Returns `null` when no live tier file was measured so an empty merge never
 * overwrites a valid cache entry.
 * @param {Object}                        options
 * @param {Object<String, Number>}        [options.base=ENGINE_DURATIONS]
 * @param {Array<Object<String, Number>>} [options.baseRuns=[]]
 * @param {Object<String, Number>}        options.measured
 * @param {String[]}                      options.tierPaths
 * @param {Number}                        [options.historyLimit=TIMINGS_HISTORY_LIMIT]
 * @returns {{durations: Object<String, Number>, runs: Array<Object<String, Number>>}|null}
 */
export function buildNextTimingsTable({
    base         = ENGINE_DURATIONS,
    baseRuns     = [],
    measured,
    tierPaths,
    historyLimit = TIMINGS_HISTORY_LIMIT
}) {
    const allowed    = new Set(tierPaths || []),
          currentRun = sanitizeDurationMap(measured, allowed);

    if (!Object.keys(currentRun).length) {
        return null
    }

    const sanitizedBase = sanitizeDurationMap(base, allowed),
          seededPrior   = Array.isArray(baseRuns) && baseRuns.length > 0
              ? baseRuns.map(run => sanitizeDurationMap(run, allowed)).filter(run => Object.keys(run).length > 0)
              : (Object.keys(sanitizedBase).length > 0 ? [sanitizedBase] : []),
          limit         = Math.max(1, Number(historyLimit) || TIMINGS_HISTORY_LIMIT),
          runs          = [...seededPrior, currentRun].slice(-limit),
          durations     = {};

    for (const file of [...allowed].toSorted()) {
        let max = null;

        for (const run of runs) {
            if (file in run) {
                max = max === null ? run[file] : Math.max(max, run[file])
            }
        }

        if (max !== null) {
            durations[file] = Math.round(max * 10) / 10
        } else if (file in sanitizedBase) {
            durations[file] = sanitizedBase[file]
        }
    }

    return {durations, runs}
}

/**
 * @summary Formats a planned-vs-real shard timing summary table for CI logs and `$GITHUB_STEP_SUMMARY`.
 * @param {Array<{shard: String, specCount?: Number, plannedSeconds?: Number, realSeconds?: Number, specs?: Object}>} records
 * @returns {String}
 */
export function formatShardTimingsSummary(records) {
    const shardIndex = shard => Number(/^(\d+)\//.exec(String(shard || ''))?.[1] ?? 0),
          sorted     = [...(records || [])].toSorted((a, b) => shardIndex(a.shard) - shardIndex(b.shard));

    if (!sorted.length) {
        return ''
    }

    const rows = sorted.map(row => {
        const count   = row.specCount ?? Object.keys(row.specs || {}).length,
              planned = Number(row.plannedSeconds ?? 0),
              real    = Number(row.realSeconds ?? 0),
              delta   = Math.round((real - planned) * 10) / 10,
              sign    = delta > 0 ? '+' : '';

        return `| ${row.shard || '?'} | ${count} | ${planned.toFixed(1)} | ${real.toFixed(1)} | ${sign}${delta.toFixed(1)} |`
    });

    const slowest = Math.max(...sorted.map(row => Number(row.realSeconds ?? 0)));

    return [
        '### e2e-engine shard timings',
        '',
        '| Shard | Specs | Planned (s) | Real (s) | Delta (s) |',
        '|---:|---:|---:|---:|---:|',
        ...rows,
        '',
        `Slowest shard: **${slowest.toFixed(1)} s** (step limit 360 s).`
    ].join('\n') + '\n'
}

/**
 * @summary What a pull request's change selects from the e2e specs, and why each selected spec is in.
 *
 * @description The whole population runs when the change can reach code the static map cannot follow:
 * - a foundation path, or a file that loads modules at runtime;
 * - a module no static edge names, since a computed import can still load it;
 * - a file the map cannot place, or one the tree no longer holds;
 * - e2e support that no spec imports.
 *
 * It also runs when every changed file is an e2e spec. Specs that share an app share its heap, so a spec can leak
 * state into its neighbours, and only a full run rules that out.
 *
 * Otherwise the selection is:
 * - each spec whose reach holds a changed file, or whose app fetches it (its data, its `index.html`);
 * - the executed specs of a stylesheet's verified standalone example;
 * - each changed spec;
 * - the specs the map cannot place, which run with every selection.
 *
 * Only a pull request selects: a `dev` push runs every tier it admits in full.
 * @param {Object}   options
 * @param {String[]} options.changed The changed files the E2E impact boundary admits, relative to the repository root.
 * @param {String[]} [options.exampleCss=[]] Stylesheets with a verified added or modified PR file record.
 * @param {String}   [options.root=process.cwd()]
 * @param {Object}   [options.map] `specReach()`'s result for `root`, computed when omitted.
 * @returns {{full: Boolean, reasons: String[], specs: Map<String, String>}} Whether the whole population runs and why,
 *          or else each selected spec with its reason.
 */
export function selectSpecs({changed, exampleCss = [], root = process.cwd(), map = specReach({root})}) {
    const reasons       = [],
          specs         = new Map(),
          cssCandidates = new Set(Array.isArray(exampleCss) ? exampleCss : []),
          executed      = cssCandidates.size ? new Set(enginePaths(root)) : null,
          isSpec        = file => file.startsWith(SPEC_DIR) && file.endsWith('.spec.mjs'),
          select        = (spec, why) => specs.has(spec) || specs.set(spec, why);

    if (changed.length && changed.every(isSpec)) {
        return {full: true, reasons: ['every changed file is an e2e spec'], specs}
    }

    for (const file of changed) {
        const owner      = cssCandidates.has(file) ? map.exampleCssOwner?.(file) : null,
              ownerSpecs = owner ? [...map.specs].filter(([spec, {entries}]) => executed.has(spec) && entries.includes(owner)) : [],
              reached    = [...map.specs].filter(([, {reach}]) => reach.has(file)).map(([spec]) => spec),
              // The app that fetches a non-module file of its own, such as its data or its index.html
              app        = /^(apps|examples)\//.test(file) && !file.endsWith('.mjs') ? entryOf(file.replace(/\.[^/.]+$/, ''), map.tracked) : null;

        if (ownerSpecs.some(([spec]) => map.witnessesExample?.(spec, owner))) {
            ownerSpecs.forEach(([spec]) => select(spec, `owns example stylesheet ${file}`))
        } else if (FOUNDATION.some(rule => rule.test(file))) {
            reasons.push(`${file}: foundation`)
        } else if (!map.tracked.has(file)) {
            reasons.push(`${file}: not in the tree`)
        } else if (isSpec(file)) {
            select(file, 'changed spec')
        } else if (file.endsWith('.mjs') && existsSync(join(root, file)) && RUNTIME_LOADING.test(readFileSync(join(root, file), 'utf8'))) {
            // A file a sparse checkout left out is no module the map follows either, so it falls through to `unmapped`
            reasons.push(`${file}: loads modules at runtime`)
        } else if (reached.length) {
            reached.forEach(spec => select(spec, `reaches ${file}`))
        } else if (app) {
            map.specs.forEach(({entries}, spec) => entries.includes(app) && select(spec, `its app fetches ${file}`))
        } else {
            // Absence from every static closure proves nothing: a computed import (the docs app's examples tree,
            // `container.Base#loadItems`) can still load a module no literal path names, so the map cannot place it
            reasons.push(`${file}: ${file.startsWith('test/playwright/') ? 'e2e support no spec imports' :
                /^(apps|docs|examples|src)\/.*\.mjs$/.test(file) ? 'no static edge names it' : 'unmapped'}`)
        }
    }

    if (reasons.length) {
        return {full: true, reasons, specs: new Map()}
    }

    // A spec the map cannot place may reach any change the boundary admitted, even one no placed spec reaches
    if (changed.length) {
        map.unnamed.forEach(spec => select(spec, 'the map cannot place it'))
    }

    return {full: false, reasons, specs}
}

/**
 * @summary The engine tier's files in a selection, and a shard matrix sized to them.
 * @description Each shard of a selection keeps the test time a full run gives it, by measured seconds:
 * a file count would hand a selection of heavy files the full run's files per shard and more time per
 * shard.
 * @param {Object}                           options
 * @param {Map<String, String>|Set<String>}  options.specs The selected spec files.
 * @param {String}                           [options.root=process.cwd()]
 * @param {{engine: Object<String, Number>}} [options.durations] Seconds per file, {@link ENGINE_DURATIONS} by default.
 * @returns {{engine: {paths: String[], shards: Number}}} Zero shards when none of the tier's files is selected.
 */
export function tierSelection({specs, root = process.cwd(), durations = {engine: ENGINE_DURATIONS}}) {
    const all   = enginePaths(root),
          paths = all.filter(path => specs.has(path));

    return {engine: {paths, shards: shardCountFor({paths, durations: durations.engine})}}
}

/**
 * @summary Emits `GITHUB_OUTPUT` lines for a full-tier engine run (such as a `dev` push) with shard
 * count derived dynamically from the active durations table.
 * @param {Object}                 [options={}]
 * @param {String}                 [options.root=process.cwd()]
 * @param {Object<String, Number>} [options.durations=ENGINE_DURATIONS]
 * @param {String}                 [options.source='committed']
 * @returns {String}
 */
export function fullPlanOutput({root = process.cwd(), durations = ENGINE_DURATIONS, source = 'committed'} = {}) {
    const all    = enginePaths(root),
          shards = shardCountFor({paths: all, durations}),
          matrix = JSON.stringify(Array.from({length: shards}, (_, index) => index + 1)),
          report = [
              `### e2e selection: every spec (${all.length} specs)`,
              '',
              `Planned on ${shards} shards from ${source} timings (target ${TARGET_SHARD_SECONDS} s, ceiling ${MAX_SHARD_SECONDS} s).`
          ];

    return [
        'e2e_selection=full',
        `e2e_engine_matrix=${matrix}`,
        `e2e_engine_shards=[${shards}]`,
        'e2e_selection_report<<NEO_E2E_SELECTION',
        ...report,
        'NEO_E2E_SELECTION'
    ].join('\n') + '\n'
}

/**
 * @summary A pull request's selection as `GITHUB_OUTPUT` lines for `classify-test-scope.yml`.
 * @description Both full and narrowed selections emit a dynamically sized `e2e_engine_matrix` and
 * `e2e_engine_shards` derived from the active durations table so no static shard count lives in YAML.
 * @param {Object}                 options
 * @param {String[]}               options.changed The changed files the E2E impact boundary admits.
 * @param {String[]}               [options.exampleCss] Stylesheets with a verified added or modified PR file record.
 * @param {String}                 [options.root=process.cwd()]
 * @param {Object<String, Number>} [options.durations=ENGINE_DURATIONS]
 * @param {String}                 [options.source='committed']
 * @returns {String}
 */
export function selectionOutput({changed, exampleCss, root = process.cwd(), durations = ENGINE_DURATIONS, source = 'committed'}) {
    const {full, reasons, specs} = selectSpecs({changed, exampleCss, root}),
          short                  = path => `\`${path.replace(SPEC_DIR, '')}\``,
          matrix                 = shards => JSON.stringify(Array.from({length: shards}, (_, index) => index + 1)),
          fullShards             = shardCountFor({paths: enginePaths(root), durations}),
          lines                  = [`e2e_selection=${full ? 'full' : 'selected'}`];

    let report;

    if (full) {
        lines.push(
            `e2e_engine_matrix=${matrix(fullShards)}`,
            `e2e_engine_shards=[${fullShards}]`
        );
        report = [
            '### e2e selection: every spec',
            '',
            `Planned on ${fullShards} shards from ${source} timings. The change can reach code the static map cannot follow:`,
            '',
            ...reasons.map(reason => `- ${reason}`)
        ]
    } else {
        const {engine} = tierSelection({specs, root, durations: {engine: durations}});

        lines.push(
            `run_e2e=${engine.paths.length > 0}`,
            `e2e_engine_paths=${engine.paths.join(' ')}`,
            `e2e_engine_matrix=${matrix(engine.shards)}`,
            `e2e_engine_shards=[${engine.shards}]`
        );

        // Only a ruled-out tier prints it
        if (!engine.paths.length) {
            lines.push('skip_reason=no spec in this tier can reach the change; the `dev` push runs it in full')
        }

        // Only the files the tier runs: a selected spec outside it (a local-only one) runs in no job
        report = [`### e2e selection: ${engine.paths.length} specs`, '',
            `The engine tier runs them on ${engine.shards} of ${fullShards} shards (from ${source} timings). The \`dev\` push runs it in full.`, '',
            ...[...specs].filter(([spec]) => engine.paths.includes(spec)).map(([spec, why]) => `- ${short(spec)}: ${why}`)]
    }

    return [...lines, 'e2e_selection_report<<NEO_E2E_SELECTION', ...report, 'NEO_E2E_SELECTION'].join('\n') + '\n'
}

if (isEntryModule(import.meta.url)) {
    const mode = process.argv[2];

    if (mode === '--coverage-line') {
        console.log(coverageLine());
        process.exit(0)
    }

    if (mode === '--paths') {
        try {
            assertSelectionFloor()
        } catch (error) {
            console.error(error.message);
            process.exit(1)
        }
        process.stdout.write(RUN_PATHS.join(' '))
    } else if (mode === '--summary') {
        process.stdout.write(summary() + '\n')
    } else if (mode === '--engine-paths') {
        // The engine files `TIER_PATHS` names; with `SHARD` set, only that shard's
        const {SHARD, TIER_PATHS} = process.env,
              {durations}         = loadEngineDurations(),
              paths               = engineSelection({named: (TIER_PATHS || '').split(' ').filter(Boolean)});

        process.stdout.write((SHARD ? balancedShard({paths, shard: SHARD, durations}).paths : paths).join(' '))
    } else if (mode === '--plan-full') {
        const {durations, source} = loadEngineDurations();

        process.stdout.write(fullPlanOutput({durations, source}))
    } else if (mode === '--select') {
        // The changed files the E2E impact boundary admits, as JSON, because a path list is not shell-safe
        const {durations, source} = loadEngineDurations();

        process.stdout.write(selectionOutput({
            changed   : JSON.parse(process.env.E2E_FILES || '[]'),
            durations,
            exampleCss: JSON.parse(process.env.E2E_EXAMPLE_CSS || '[]'),
            source
        }))
    } else if (mode === '--write-shard-timings') {
        const reportFile = process.argv[3],
              outFile    = process.argv[4];

        if (!reportFile || !outFile) {
            console.error('usage: e2eCiSelection.mjs --write-shard-timings <report.json> <out.json>');
            process.exit(2)
        }

        const {SHARD, TIER_PATHS, REAL_SECONDS} = process.env,
              {durations}                       = loadEngineDurations(),
              report                            = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, 'utf8')) : {},
              specs                             = durationsFromPlaywrightReport(report),
              paths                             = engineSelection({named: (TIER_PATHS || '').split(' ').filter(Boolean)}),
              plannedSeconds                    = SHARD && paths.length ? balancedShard({paths, shard: SHARD, durations}).seconds : 0,
              parsedReal                        = Number(REAL_SECONDS),
              reportReal                        = Number(report?.stats?.duration ?? 0) / 1000,
              realSeconds                       = Math.round((Number.isFinite(parsedReal) && parsedReal > 0 ? parsedReal : reportReal) * 10) / 10;

        mkdirSync(dirname(outFile), {recursive: true});
        writeFileSync(outFile, JSON.stringify({
            plannedSeconds,
            realSeconds,
            shard    : SHARD || '1/1',
            specCount: Object.keys(specs).length,
            specs
        }, null, 2) + '\n')
    } else if (mode === '--merge-timings') {
        const args   = process.argv.slice(3),
              inputs = [];
        let   baseFile   = process.env.E2E_DURATIONS_FILE || null,
              outFile    = null,
              summaryOut = null;

        for (let i = 0; i < args.length; i++) {
            if (args[i] === '--out') {
                outFile = args[++i]
            } else if (args[i] === '--summary-out') {
                summaryOut = args[++i]
            } else if (args[i] === '--base-file') {
                baseFile = args[++i]
            } else {
                inputs.push(args[i])
            }
        }

        const files = [];

        for (const target of inputs) {
            if (!target || !existsSync(target)) {
                continue
            }

            if (statSync(target).isDirectory()) {
                for (const entry of readdirSync(target).filter(name => name.endsWith('.json')).toSorted()) {
                    files.push(join(target, entry))
                }
            } else {
                files.push(target)
            }
        }

        const records = [];

        for (const file of files) {
            try {
                records.push(JSON.parse(readFileSync(file, 'utf8')))
            } catch {
                // Skip unreadable shard timing artifacts
            }
        }

        const measured = mergeShardTimings(records),
              md       = formatShardTimingsSummary(records);

        if (summaryOut && md) {
            mkdirSync(dirname(summaryOut), {recursive: true});
            writeFileSync(summaryOut, md)
        }

        if (outFile) {
            const {durations: base, runs: baseRuns} = loadEngineDurations(baseFile),
                  next                              = buildNextTimingsTable({base, baseRuns, measured, tierPaths: enginePaths()});

            if (next) {
                mkdirSync(dirname(outFile), {recursive: true});
                writeFileSync(outFile, JSON.stringify(next, null, 2) + '\n')
            }
        }
    } else {
        console.error('usage: e2eCiSelection.mjs --coverage-line | --paths | --summary | --engine-paths | --plan-full | --select | --write-shard-timings <report> <out> | --merge-timings <dir> [--base-file <base.json>] --out <out>');
        process.exit(2)
    }
}
