import {readdirSync, readFileSync}  from 'node:fs';
import {join, posix, relative, sep} from 'node:path';
import {SPEC_DIR}                   from './e2eSpecReach.mjs';

/**
 * @summary Identifies specs that use the external Brain fixture.
 * @param {String} relativePath
 * @param {String} source
 * @param {Set<String>} eligible
 * @returns {Boolean}
 */
export function requiresBrain(relativePath, source, eligible) {
    const adapterPath = typeof relativePath === 'string' && relativePath.replace(/\\/g, '/');

    return /\bneuralLink\b/.test(source) && !eligible.has(adapterPath)
}

/**
 * @summary Splits an e2e spec tree into the specs that need an external neo-agent-brain checkout and
 * everything an Engine-only seat can run, in a single walk.
 *
 * Why the split exists: a `neuralLink` spec outside the adapter allowlist drives a live Brain
 * through the fixture, which throws unless `NEO_AGENTOS_RUNTIME_ROOT` names an absolute checkout root.
 * The listed specs dispatch to the page's own App Worker, dedicated or shared, without a Bridge, and
 * stay in the Engine-only selection.
 *
 * Why the total is returned alongside the matchers: Playwright's `testIgnore` removes files from
 * SELECTION rather than skipping them, so no reporter, summary line or `--list` output can ever
 * mention them — a run missing part of the tier prints `Skipped: 0`. This walk is the only
 * place both numbers exist, and returning one without the other is what made the gap inaudible.
 *
 * @param {String} root Absolute directory to walk; recursion passes subdirectories.
 * @param {Iterable<String>} adapterEligibleSpecs Engine-only adapter allowlist.
 * @param {String} [base=root] Absolute directory the emitted matchers are relative to. Held constant
 *        across the recursion so a nested spec still matches by its full path from the e2e root.
 * @returns {{ignore: RegExp[], total: Number}} Exact-file matchers for the Engine-only project's
 *          ignore set, and every `*.spec.mjs` seen — excluded or not.
 */
export function selectBrainSpecs(root, adapterEligibleSpecs, base = root) {
    const ignore   = [],
          eligible = adapterEligibleSpecs instanceof Set ? adapterEligibleSpecs : new Set(adapterEligibleSpecs);

    let total = 0;

    for (const entry of readdirSync(root, {withFileTypes: true})) {
        const file = join(root, entry.name);

        if (entry.isDirectory()) {
            const nested = selectBrainSpecs(file, eligible, base);

            ignore.push(...nested.ignore);
            total += nested.total
        } else if (entry.name.endsWith('.spec.mjs')) {
            total++;

            const relativePath = relative(base, file).split(sep).join('/'),
                  source       = readFileSync(file, 'utf8');

            if (requiresBrain(relativePath, source, eligible)) {
                const escaped = relativePath
                    .split('/')
                    .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
                    .join('[\\\\/]');

                ignore.push(new RegExp(`[\\\\/]${escaped}$`))
            }
        }
    }

    return {ignore, total}
}

/**
 * @summary Walks a directory for spec files.
 * @param {String} dir
 * @returns {String[]}
 */
function walk(dir) {
    return readdirSync(dir, {withFileTypes: true}).flatMap(entry => entry.isDirectory()
        ? walk(join(dir, entry.name))
        : entry.name.endsWith('.spec.mjs') ? [join(dir, entry.name)] : [])
}

/**
 * @summary The spec files the engine tier executes, relative to the repository root.
 * @description Resolved through the SAME ignore set Playwright applies, because a directory in RUN_PATHS names
 * Brain-dependent specs the config will deselect. Counting what the paths name rather than what the run selects
 * reported 52 against an expected 14 — two different notions of "selected", which is the defect this file exists to
 * remove.
 * @param {String} root
 * @param {Object} policy
 * @returns {String[]}
 */
export function enginePaths(root, policy) {
    const {ignore} = selectBrainSpecs(join(root, SPEC_DIR), policy.adapterEligibleSpecs);

    return policy.runPaths.flatMap(path => path.endsWith('.spec.mjs') ? [join(root, path)] : walk(join(root, path)))
        .filter(file => !ignore.some(pattern => pattern.test(file)))
        .map(file => relative(root, file))
        .sort()
}

/**
 * @summary Resolves the selected paths and the expected Engine population from the same exclusions.
 * @param {String} root
 * @param {Object} policy
 * @returns {Object}
 * @private
 */
function selectionInventory(root, policy) {
    const e2e             = join(root, SPEC_DIR),
          {ignore, total} = selectBrainSpecs(e2e, policy.adapterEligibleSpecs),
          relativePath    = file => relative(root, file).split(sep).join('/'),
          files           = walk(e2e),
          brainFree       = files.filter(file => !ignore.some(pattern => pattern.test(file))).map(relativePath),
          named           = new Set(policy.runPaths.filter(path => path.endsWith('.spec.mjs'))),
          excluded        = new Set(policy.exclusions.map(entry => entry.path)),
          gpu             = new Set(brainFree.filter(file => file.startsWith(`${SPEC_DIR}workstation/`) &&
                                                           !named.has(file) && !excluded.has(file))),
          expected        = new Set(brainFree.filter(file => !gpu.has(file) && !excluded.has(file))),
          selected        = enginePaths(root, policy).map(file => file.split(sep).join('/'));

    return {
        counts: {brainFree: total - ignore.length, executed: selected.length, gpu: gpu.size, ignored: ignore.length, total},
        expected,
        files : new Set(files.map(relativePath)),
        selected
    }
}

/**
 * @summary Counts every population the reader needs to tell a partial green from a whole one.
 * @param {String} root
 * @param {Object} policy
 * @returns {{brainFree: Number, executed: Number, gpu: Number, ignored: Number, total: Number}}
 */
export function populations(root, policy) {
    return selectionInventory(root, policy).counts
}

/**
 * @summary Refuses a run whose selected paths differ from the declared Engine population.
 * @description Without it, a path typo or a directory rename shrinks coverage silently and the job
 * still reports green — the failure mode a coverage line alone cannot catch, because it would
 * faithfully report the smaller number. A Brain-gated spec missing from the local-only account is the
 * same loss one step earlier: no CI job would ever run it, and nothing would say so.
 * @param {String} root
 * @param {Object} policy
 * @returns {Number} The executed spec-file count.
 * @throws {Error} When the local-only account or Engine selection disagrees with the specs on disk.
 */
export function assertSelectionFloor(root, policy) {
    for (const key of ['runPaths', 'exclusions', 'localOnly', 'adapterEligibleSpecs']) {
        if (!Array.isArray(policy?.[key])) {
            throw new Error(`e2e selection policy: expected an array for ${key}.`)
        }
    }

    for (const entry of policy.runPaths) {
        if (typeof entry !== 'string' || !entry.startsWith(SPEC_DIR) || entry.includes('\\') || posix.normalize(entry) !== entry) {
            throw new Error(`e2e selection policy: RUN_PATHS must stay under ${SPEC_DIR} (${JSON.stringify(entry)}).`)
        }
    }

    const {undeclared, stale} = localOnlyAccount(root, policy);

    if (undeclared.length || stale.length) {
        throw new Error('e2e CI selection: LOCAL_ONLY must name exactly the specs testIgnore deselects. ' +
            `Undeclared: ${undeclared.join(', ') || 'none'}. Declared but not deselected: ${stale.join(', ') || 'none'}. ` +
            'No CI job runs a deselected spec, so each joins ADAPTER_ELIGIBLE_SPECS or states why it stays local.')
    }

    const {counts, expected, files, selected} = selectionInventory(root, policy),
          {brainFree, executed, gpu}          = counts,
          expectedCount                       = brainFree - gpu - policy.exclusions.length,
          selectedSet                         = new Set(selected),
          missing                             = [...expected].filter(file => !selectedSet.has(file)).sort(),
          stalePaths                          = selected.filter(file => !files.has(file)),
          unexpected                          = selected.filter(file => files.has(file) && !expected.has(file));

    if (executed !== expectedCount || missing.length || stalePaths.length || unexpected.length) {
        const details = [
            missing.length && `Missing from RUN_PATHS: ${missing.join(', ')}.`,
            stalePaths.length && `Stale RUN_PATHS entries: ${stalePaths.join(', ')}.`,
            unexpected.length && `Excluded specs selected by RUN_PATHS: ${unexpected.join(', ')}.`
        ].filter(Boolean);

        throw new Error(`e2e CI selection: expected ${expectedCount} spec files (${brainFree} Brain-free ` +
            `− ${gpu} GPU − ${policy.exclusions.length} excluded) but RUN_PATHS resolves ${executed}. ` +
            (details.join(' ') || 'Check for duplicate paths or stale exclusion entries.'))
    }

    return executed
}

/**
 * @summary Holds the local-only account against the specs `testIgnore` deselects, both ways.
 * @param {String} root
 * @param {Object} policy
 * @returns {{undeclared: String[], stale: String[]}} Deselected specs no entry names, and named specs the selection
 * does not deselect, relative to `test/playwright/e2e`.
 */
export function localOnlyAccount(root, policy) {
    const e2e      = join(root, 'test/playwright/e2e'),
          {ignore} = selectBrainSpecs(e2e, policy.adapterEligibleSpecs),
          gated    = walk(e2e).filter(file => ignore.some(pattern => pattern.test(file))).map(file => relative(e2e, file).split(sep).join('/')),
          declared = policy.localOnly.flatMap(group => group.specs);

    return {
        undeclared: gated.filter(spec => !declared.includes(spec)).sort(),
        stale     : declared.filter(spec => !gated.includes(spec)).sort()
    }
}
