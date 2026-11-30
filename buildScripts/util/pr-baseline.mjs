#!/usr/bin/env node
/**
 * @summary Runs every guard of the shared PR baseline locally, from the workflow file.
 *
 * The guard list is read from `.github/workflows/pr-baseline.yml` at run time through
 * `sharedBaselineGuards.mjs` — there is no second copy here. Each entry runs from the
 * repository root under `bash -e -o pipefail`, in workflow order, and every guard runs
 * even after a red. The exit code is non-zero if any guard was red.
 *
 * Prerequisite: an `origin/dev` remote-tracking ref, so `BASE_SHA` can default to
 * `git merge-base origin/dev HEAD`. `NEO_PR_BASELINE_BASE_SHA` overrides that default,
 * which is how a detached checkout or a test fixture supplies the base.
 */
import {execFileSync, spawnSync} from 'node:child_process';
import path                      from 'node:path';
import url                       from 'node:url';
import {
    localGuardEnv,
    localGuardRun,
    readSharedBaselineGuards
} from './sharedBaselineGuards.mjs';

const
    __filename = url.fileURLToPath(import.meta.url),
    __dirname  = path.dirname(__filename),
    REPO_ROOT  = process.env.NEO_PR_BASELINE_REPO_ROOT
        ? path.resolve(process.env.NEO_PR_BASELINE_REPO_ROOT)
        : path.resolve(__dirname, '../..'),
    DEFAULT_WORKFLOW = path.join(REPO_ROOT, '.github/workflows/pr-baseline.yml'),
    TAIL_LINES       = 20;
/**
 * @summary Parses the runner's command line.
 *
 * @param {String[]} argv
 * @returns {Object} `{only, skip, bodyFile, workflow}` filters and workflow path
 */
function parseArgs(argv) {
    const result = {
        only    : new Set(),
        skip    : new Set(),
        bodyFile: null,
        workflow: DEFAULT_WORKFLOW
    };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (!['--only', '--skip', '--body-file', '--workflow'].includes(arg)) {
            throw new Error(`Unknown argument: ${arg}`)
        }
        const value = argv[++i];
        if (!value) {
            throw new Error(`${arg} needs a value`)
        }
        if (arg === '--only') {
            result.only.add(value)
        } else if (arg === '--skip') {
            result.skip.add(value)
        } else if (arg === '--body-file') {
            result.bodyFile = value
        } else {
            result.workflow = path.resolve(REPO_ROOT, value)
        }
    }
    return result
}
/**
 * @summary Resolves the base commit the file-size guard compares against.
 *
 * @returns {String} a commit id
 */
function resolveBaseSha() {
    if (process.env.NEO_PR_BASELINE_BASE_SHA) {
        return process.env.NEO_PR_BASELINE_BASE_SHA
    }
    return execFileSync('git', ['merge-base', 'origin/dev', 'HEAD'], {
        cwd     : REPO_ROOT,
        encoding: 'utf8'
    }).trim()
}
/**
 * @summary Runs all selected guards and reports each one on its own line.
 *
 * @param {String[]} argv
 * @returns {Number} 0 when every selected guard passed, 1 otherwise
 */
function main(argv = process.argv.slice(2)) {
    const args   = parseArgs(argv);
    const guards = readSharedBaselineGuards(args.workflow).filter(entry =>
        (!args.only.size || args.only.has(entry.name)) && !args.skip.has(entry.name));
    if (!guards.length) {
        console.error(`[pr-baseline] no guards found in ${args.workflow}`);
        return 1
    }
    const
        baseSha = resolveBaseSha(),
        env     = localGuardEnv({baseSha, bodyFile: args.bodyFile});
    let failed = 0;
    guards.forEach(entry => {
        const run = localGuardRun(entry, {bodyFile: args.bodyFile});
        console.log(`[pr-baseline] ${entry.name}: ${run}`);
        const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', run], {
            cwd      : REPO_ROOT,
            env,
            encoding : 'utf8',
            maxBuffer: 16 * 1024 * 1024
        });
        if (!result.error && result.status === 0) {
            console.log(`[pr-baseline] PASS ${entry.name}`);
            return
        }
        failed++;
        const reason = result.error ? result.error.message : `exit ${result.status}`;
        console.error(`[pr-baseline] FAIL ${entry.name} (${reason})`);
        const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
        if (output) {
            console.error(output.split('\n').slice(-TAIL_LINES).join('\n'))
        }
    });
    console.log(`[pr-baseline] ${guards.length - failed}/${guards.length} guards passed`);
    return failed ? 1 : 0
}

process.exitCode = main();
