import {execFileSync}                      from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir}                            from 'node:os';
import {join, sep}                         from 'node:path';
import {pendingRanges}                     from './check-spec-retirement.mjs';
import {SPEC_DIR}                          from './e2eSpecReach.mjs';
import isEntryModule                       from './isEntryModule.mjs';

const selector      = 'buildScripts/util/e2eCiSelection.mjs',
      eligibility   = 'test/playwright/externalBrainSelection.mjs',
      rulePaths     = [selector, eligibility, 'buildScripts/util/e2eSpecReach.mjs'],
      snapshotPaths = [...rulePaths, 'buildScripts/util/e2eEngineDurations.json', 'buildScripts/util/isEntryModule.mjs'],
      isSpec        = path => path.startsWith(SPEC_DIR) && path.endsWith('.spec.mjs'),
      relevant      = path => isSpec(path) || rulePaths.includes(path);

/**
 * @summary Returns branch candidates whose compared trees have an E2E inventory or policy change.
 * @param {String} payload Git's pre-push ref tuples.
 * @param {Function} git Git command runner.
 * @returns {String[]}
 * @private
 */
function candidatesForPush(payload, git) {
    const branchUpdates = payload.split('\n').filter(row => row.trim().split(/\s+/)[2]?.startsWith('refs/heads/')),
          candidates    = new Set();

    if (!branchUpdates.length) return [];

    for (const range of pendingRanges(branchUpdates.join('\n'))) {
        const [base, head] = range.split('..'),
              comparison   = base === 'origin/dev' ? `${base}...${head}` : range,
              changed      = git(['diff', '--name-only', '--no-renames', '-z', comparison, '--', SPEC_DIR, ...rulePaths]).split('\0');

        if (changed.some(relevant)) {
            candidates.add(head)
        }
    }

    return [...candidates]
}

/**
 * @summary Checks the pushed commit's E2E selection without reading uncommitted changes or moving the checkout.
 * @param {String} head Committed Git object to validate.
 * @param {Function} git Git command runner.
 * @private
 */
function checkCandidate(head, git) {
    const tree = mkdtempSync(join(tmpdir(), 'neo-e2e-push-')),
          env  = {...process.env, GIT_INDEX_FILE: join(tree, 'index')};

    try {
        const paths = git(['ls-tree', '-r', '-z', '--name-only', head, '--', SPEC_DIR, ...snapshotPaths])
            .split('\0').filter(path => isSpec(path) || snapshotPaths.includes(path));

        git(['read-tree', head], {env});
        git(['checkout-index', '--prefix=' + tree + sep, '-z', '--stdin'], {env, input: paths.join('\0') + '\0'});

        // The same CLI runs in GitHub Actions. Its imports and spec files here are all from this ref.
        try {
            execFileSync(process.execPath, [join(tree, selector), '--paths'], {cwd: tree, encoding: 'utf8'})
        } catch (error) {
            throw new Error(`${head.slice(0, 12)}: ${error.stderr?.trim() || error.message}`)
        }
    } finally {
        rmSync(tree, {recursive: true, force: true})
    }
}

/**
 * @summary Reuses the Engine selection floor for relevant commits Git is about to push.
 * @param {String} payload Git's pre-push ref tuples.
 * @param {String} [root=process.cwd()] Git working directory.
 * @returns {String[]} Checked commit IDs, once per commit.
 */
export function checkPushedSelection(payload, root = process.cwd()) {
    const git        = (args, options) => execFileSync('git', args, {cwd: root, encoding: 'utf8', ...options}),
          candidates = candidatesForPush(payload, git);

    for (const head of candidates) {
        checkCandidate(head, git)
    }

    return candidates
}

if (isEntryModule(import.meta.url)) {
    try {
        checkPushedSelection(readFileSync(0, 'utf8'))
    } catch (error) {
        console.error(`pre-push E2E selection: ${error.message}`);
        process.exitCode = 1
    }
}
