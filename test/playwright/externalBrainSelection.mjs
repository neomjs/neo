import {requiresBrain, selectBrainSpecs} from '../../buildScripts/util/e2eSelectionFloor.mjs';
import policy                            from './e2eSelectionPolicy.json' with {type: 'json'};

/**
 * @summary Whitebox e2e specs (relative to `test/playwright/e2e`, POSIX-normalized) that run through
 * the off-socket Neural Link test adapter, on the page's own App Worker, without an external
 * `neo-agent-brain` checkout or WebSocket Bridge.
 *
 * A spec is listed once a hosted engine-tier run has it green, and only while three structural
 * properties hold:
 * 1. **The page's own App Worker** — a dedicated App Worker through `runDedicatedWorkerNeuralLink`,
 *    or, for an app whose `neo-config.json` sets `useSharedWorkers: true`, the page's own SharedWorker
 *    reached through `attachPageSharedAppWorker`. The app's popups, pop-outs and tear-outs share that
 *    SharedWorker, so the spec may drive windows (`open_component_window`, `close_window`,
 *    `position_window`, `focus_window`, `get_window_topology`). The worker kind lives in the target
 *    app's config, not in the spec text, so eligibility is declared here instead of inferred.
 * 2. **No WebSocket Bridge** — the spec does not test the Bridge itself: its sessions
 *    (`waitForSession`), a child app's connect, or writer arbitration across sessions (`bridgePort`).
 * 3. **No Brain service** — the spec does not import Brain modules (`loadNeuralLinkModules`) or
 *    persist and replay Memory Core transaction archives (`save_transaction`, `replay_transaction`,
 *    `NEO_MCP_REMOTE_TOKEN`).
 *
 * Every other spec requesting the `neuralLink` fixture runs only where a Brain checkout is present,
 * and `LOCAL_ONLY` in `buildScripts/util/e2eCiSelection.mjs` states why for each one.
 *
 * @type {ReadonlySet<String>}
 */
export const ADAPTER_ELIGIBLE_SPECS = new Set(policy.adapterEligibleSpecs);

/**
 * @summary Whether a spec (identified by its path relative to the e2e root) is explicitly marked
 * eligible to run through the dedicated App Worker Neural Link test adapter without an external
 * `neo-agent-brain` checkout.
 * @param {String} relativePath Path relative to the e2e spec root (POSIX or platform separators).
 * @returns {Boolean}
 */
export function isAdapterEligibleSpec(relativePath) {
    if (typeof relativePath !== 'string' || !relativePath) {
        return false
    }

    return ADAPTER_ELIGIBLE_SPECS.has(relativePath.replace(/\\/g, '/'))
}

/**
 * @summary Whether a spec requires an external `neo-agent-brain` checkout (`NEO_AGENTOS_RUNTIME_ROOT`).
 * A spec is Brain-gated when it references `neuralLink` and is not explicitly adapter-eligible
 * ({@link isAdapterEligibleSpec}).
 * @param {String} relativePath Path relative to the e2e spec root.
 * @param {String} source       UTF-8 contents of the spec file.
 * @returns {Boolean}
 */
export function needsExternalBrain(relativePath, source) {
    return requiresBrain(relativePath, source, ADAPTER_ELIGIBLE_SPECS)
}

/**
 * @summary Splits an e2e spec tree into the specs that need an external neo-agent-brain checkout and
 * everything an Engine-only seat can run, in a single walk.
 *
 * Why the split exists: a `neuralLink` spec outside {@link ADAPTER_ELIGIBLE_SPECS} drives a live Brain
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
 * @param {String} [base=root] Absolute directory the emitted matchers are relative to. Held constant
 *        across the recursion so a nested spec still matches by its full path from the e2e root.
 * @returns {{ignore: RegExp[], total: Number}} Exact-file matchers for the Engine-only project's
 *          ignore set, and every `*.spec.mjs` seen — excluded or not.
 */
export function selectExternalBrainSpecs(root, base = root) {
    return selectBrainSpecs(root, ADAPTER_ELIGIBLE_SPECS, base)
}

/**
 * @summary States how much of the tier a run will not select, for the one moment the count is knowable.
 *
 * Emitted at config-evaluation time rather than from the reporter, because that is the only seam every
 * entry point crosses: a reporter never learns about unselected files, and `--list` constructs no
 * reporter at all — a bare `--list` matching almost nothing looks identical to a tier that ran and
 * found nothing wrong.
 *
 * @param {{ignore: RegExp[], total: Number}} selection From {@link selectExternalBrainSpecs}.
 * @returns {String|null} The notice, or `null` when the run selects the whole tier and has nothing to
 *          disclose — a caller printing unconditionally would otherwise announce an exclusion of zero.
 */
export function excludedSpecNotice({ignore, total}) {
    if (!ignore.length) {
        return null
    }

    // States this module's own exclusion class and no coverage figure. It sees only the Brain-gated
    // specs; other classes are applied downstream, so any residual computed here would be arithmetic
    // on incomplete information. A module that cannot see every class publishes its own subtrahend
    // and never the remainder.
    //
    // Restoring the variable makes these files ELIGIBLE, which is not the same as selected — the
    // later classes still apply — so the wording promises eligibility rather than a count.
    return `e2e: NEO_AGENTOS_RUNTIME_ROOT is unset — ${ignore.length} of ${total} spec files are ` +
        `EXCLUDED from selection, not skipped, so nothing below this line reports them. This counts ` +
        `the Brain-gated class only; further exclusions are applied downstream, so no coverage ` +
        `figure is stated here. Set NEO_AGENTOS_RUNTIME_ROOT to an absolute neo-agent-brain ` +
        `checkout root to make these ${ignore.length} eligible again.`
}
