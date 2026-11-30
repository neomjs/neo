#!/usr/bin/env node
/**
 * @summary Shared reader for the `guards` input of the reusable PR baseline, and the
 * local forms of the guards that need CI context.
 *
 * This is the one parser: `check-guard-ci-parity.mjs` uses it to learn which `node`
 * scripts CI executes, and `pr-baseline.mjs` uses it to learn what to run locally. A
 * guard added to the workflow changes both without a second copy of the list.
 */
import fs        from 'node:fs';
import * as yaml from 'js-yaml';

const
    /**
     * The shared PR baseline, the one reusable workflow whose `guards` input runs a
     * caller's commands. Another workflow's input of the same name runs nothing here.
     */
    SHARED_BASELINE = /^neomjs\/neo-agent-skills\/\.github\/workflows\/reusable-pr-baseline\.yml@/;

export {SHARED_BASELINE};
/**
 * @summary Validates a shared-baseline `guards` input and returns its entries in order.
 *
 * The baseline refuses the whole list before running anything: one malformed entry
 * (keys other than `name` and `run`, a bad or repeated name, an empty command) yields
 * no entries at all. That is the same contract `check-guard-ci-parity.mjs` enforces.
 *
 * @param {*} guards the caller's `with.guards` value
 * @returns {Object[]} `{name, run}` entries, or none
 */
export function parseGuardEntries(guards) {
    let entries;
    try {
        entries = JSON.parse(guards)
    } catch {
        return []
    }
    const
        names    = new Set(),
        accepted = Array.isArray(entries) && entries.length > 0 && entries.every(entry => {
            const valid = entry !== null && typeof entry === 'object' && !Array.isArray(entry) &&
                Object.keys(entry).sort().join() === 'name,run' &&
                typeof entry.name === 'string' && /^[A-Za-z0-9][\w .\/-]*$/.test(entry.name) &&
                !names.has(entry.name) &&
                typeof entry.run === 'string' && entry.run.trim() !== '';
            names.add(entry?.name);
            return valid
        });
    return accepted ? entries : []
}
/**
 * @summary Reads the guard entries of a workflow that calls the shared PR baseline.
 *
 * @param {String} workflowPath absolute path to a workflow file
 * @returns {Object[]} `{name, run}` entries, in workflow order
 */
export function readSharedBaselineGuards(workflowPath) {
    let workflow;
    try {
        workflow = yaml.load(fs.readFileSync(workflowPath, 'utf8')) || {}
    } catch {
        return []
    }
    const entries = [];
    Object.values(workflow.jobs || {}).forEach(job => {
        if (job && typeof job.uses === 'string' && SHARED_BASELINE.test(job.uses)) {
            entries.push(...parseGuardEntries(job.with?.guards))
        }
    });
    return entries
}
/**
 * @summary Derives a local command from a CI guard command.
 *
 * Only two CI-only shapes are rewritten, and both rewrites are made from the command
 * itself rather than from a hand-kept copy:
 *  - `spec retirement`: the leading `git fetch` needs `GITHUB_REF` and writes
 *    `refs/remotes/origin/pr`, which collides with clones that fetch PR refs.
 *  - `file sizes`: without `--body-file` the PR-body argument is dropped entirely;
 *    an empty body path would make the check stricter than a local run asks for.
 * `BASE_SHA` and `BODY_FILE` are supplied by the runner through the environment.
 *
 * @param {Object} entry a `{name, run}` guard entry
 * @param {Object} [options]
 * @param {String|null} [options.bodyFile=null] local PR body file, if any
 * @returns {String} the command to execute locally
 */
export function localGuardRun(entry, {bodyFile = null} = {}) {
    const run = `${entry?.run || ''}`;
    if (!bodyFile && /--pr-body-file\s+"?\$BODY_FILE"?/.test(run)) {
        return run.replace(/\s*--pr-body-file\s+"?\$BODY_FILE"?/g, '')
    }
    const fetchPrefix = run.match(/^git fetch\s+[^\n]*?&&\s*/);
    if (fetchPrefix) {
        return run.slice(fetchPrefix[0].length)
    }
    return run
}
/**
 * @summary Builds the child environment for a local guard run.
 *
 * `GITHUB_REF` is removed so no guard can read CI-only context by accident.
 *
 * @param {Object} [options]
 * @param {String} [options.baseSha] the PR's base commit
 * @param {String|null} [options.bodyFile=null] local PR body file, if any
 * @returns {Object} the child environment
 */
export function localGuardEnv({baseSha, bodyFile = null} = {}) {
    const env = {...process.env};
    delete env.GITHUB_REF;
    delete env.BODY_FILE;
    if (baseSha) {
        env.BASE_SHA = baseSha
    }
    if (bodyFile) {
        env.BODY_FILE = bodyFile
    }
    return env
}
