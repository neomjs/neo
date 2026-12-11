import {execFileSync}                                                from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                      from 'node:os';
import {dirname, join}                                               from 'node:path';
import {pendingRanges}                                               from './check-spec-retirement.mjs';
import {assertSelectionFloor}                                        from './e2eSelectionFloor.mjs';
import {SPEC_DIR}                                                    from './e2eSpecReach.mjs';
import isEntryModule                                                 from './isEntryModule.mjs';

const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
      policyPath     = 'test/playwright/e2eSelectionPolicy.json',
      isSpec         = path => path.startsWith(SPEC_DIR) && path.endsWith('.spec.mjs'),
      relevant       = path => isSpec(path) || path === policyPath;

/**
 * @summary Resolves the comparison base for a pushed ref, falling back to Git's empty tree for orphan branches.
 * @param {String} base Base ref or commit SHA.
 * @param {String} head Pushed commit SHA.
 * @param {Function} git Git command runner.
 * @returns {String}
 * @private
 */
function resolveBefore(base, head, git) {
    if (base !== 'origin/dev') return base;

    try {
        return git(['merge-base', base, head]).trim()
    } catch (error) {
        if (error?.status === 1) return EMPTY_TREE_SHA;
        throw error
    }
}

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
              before       = resolveBefore(base, head, git),
              changed      = git(['diff', '--name-only', '--no-renames', '-z', before, head, '--', SPEC_DIR, policyPath]).split('\0');

        // Branches that predate the manifest still have their original hosted check.
        // Including the old tree keeps a deletion of the policy itself in scope.
        if (changed.some(relevant) && (git(['ls-tree', '--name-only', head, '--', policyPath]) ||
                                      git(['ls-tree', '--name-only', before, '--', policyPath]))) {
            candidates.add(head)
        }
    }

    return [...candidates]
}

/**
 * @summary Materializes raw spec blobs, without interpreting files or applying checkout filters.
 * @param {String} head
 * @param {String} tree
 * @param {Function} git
 * @private
 */
function writeCommittedSpecs(head, tree, git) {
    const specs = git(['ls-tree', '-r', '-z', head, '--', SPEC_DIR]).split('\0').flatMap(entry => {
        const boundary           = entry.indexOf('\t'),
              spec               = entry.slice(boundary + 1),
              [mode, type, hash] = entry.slice(0, boundary).split(' ');

        if (!isSpec(spec)) return [];

        if (!['100644', '100755'].includes(mode) || type !== 'blob') {
            throw new Error(`The E2E spec ${spec} must be a regular file in the pushed tree.`)
        }

        return [{hash, spec}]
    });

    if (!specs.length) return;

    const blobs = git(['cat-file', '--batch'], {
        encoding : null,
        input    : specs.map(({hash}) => hash + '\n').join(''),
        maxBuffer: 64 * 1024 * 1024
    });
    let offset = 0;

    for (const {hash, spec} of specs) {
        const headerEnd                = blobs.indexOf(10, offset),
              [actualHash, type, size] = blobs.toString('utf8', offset, headerEnd).split(' '),
              start                    = headerEnd + 1,
              sizeBytes                = Number(size),
              end                      = start + sizeBytes,
              file                     = join(tree, spec);

        if (actualHash !== hash || type !== 'blob' || !Number.isSafeInteger(sizeBytes) ||
            sizeBytes < 0 || blobs[end] !== 10) {
            throw new Error(`Could not read the committed content for ${spec}.`)
        }

        mkdirSync(dirname(file), {recursive: true});
        writeFileSync(file, blobs.subarray(start, end));
        offset = end + 1
    }
}

/**
 * @summary Checks the pushed commit's E2E selection without reading uncommitted changes or moving the checkout.
 * @param {String} head Committed Git object to validate.
 * @param {Function} git Git command runner.
 * @private
 */
function checkCandidate(head, git) {
    const tree = mkdtempSync(join(tmpdir(), 'neo-e2e-push-'));

    try {
        const policy = JSON.parse(git(['show', `${head}:${policyPath}`]));

        writeCommittedSpecs(head, tree, git);
        // The candidate supplies data only, and the same local validator powers CI.
        assertSelectionFloor(tree, policy)
    } catch (error) {
        throw new Error(`${head.slice(0, 12)}: ${error.message}`)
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
