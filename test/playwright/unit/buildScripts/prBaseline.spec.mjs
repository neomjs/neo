import {test, expect}                       from '@playwright/test';
import {spawnSync}                          from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                             from 'node:os';
import path                                 from 'node:path';
import url                                  from 'node:url';
import {
    localGuardEnv,
    localGuardRun,
    parseGuardEntries,
    readSharedBaselineGuards
} from '../../../../buildScripts/util/sharedBaselineGuards.mjs';

const
    __filename = url.fileURLToPath(import.meta.url),
    REPO_ROOT  = path.resolve(path.dirname(__filename), '../../../..'),
    RUNNER     = path.join(REPO_ROOT, 'buildScripts/util/pr-baseline.mjs'),
    GUARDS     = [
        '{"name": "first", "run": "echo first"}',
        '{"name": "red", "run": "echo red-output; exit 1"}',
        '{"name": "third", "run": "echo third"}'
    ],
    RETIREMENT = 'git fetch --no-tags origin "+${GITHUB_REF}:refs/remotes/origin/pr" ' +
        '+refs/heads/dev:refs/remotes/origin/dev && ' +
        'node ./buildScripts/util/check-spec-retirement.mjs < /dev/null';
/**
 * @summary Writes a fixture workflow that calls the shared PR baseline.
 *
 * @param {String} dir temp directory
 * @param {String[]} guards JSON guard entries
 * @returns {String} workflow path
 */
function fixtureWorkflow(dir, guards) {
    const file = path.join(dir, 'pr-baseline.yml');
    writeFileSync(file, [
        'on:',
        '  pull_request:',
        '    types: [opened]',
        'jobs:',
        '  baseline:',
        '    uses: neomjs/neo-agent-skills/.github/workflows/reusable-pr-baseline.yml@v2.13.0',
        '    with:',
        '      guards: |',
        `        [${guards.join(',')}]`
    ].join('\n') + '\n');
    return file
}

test.describe('pr-baseline — local guard runner', () => {
    let dir;
    test.beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), 'pr-baseline-'))
    });
    test.afterEach(() => {
        rmSync(dir, {recursive: true, force: true})
    });
    test('AC-1 the guard list is read from the fixture workflow in order', () => {
        const file = fixtureWorkflow(dir, GUARDS);
        expect(readSharedBaselineGuards(file).map(entry => entry.name)).
            toEqual(['first', 'red', 'third'])
    });
    test('AC-2 a red guard does not keep the next one from running', () => {
        const file = fixtureWorkflow(dir, GUARDS),
              run  = spawnSync(process.execPath, [RUNNER, '--workflow', file], {
                  cwd      : REPO_ROOT,
                  env      : {...process.env, NEO_PR_BASELINE_BASE_SHA: 'fixture-base'},
                  encoding : 'utf8',
                  maxBuffer: 16 * 1024 * 1024
              }),
              trace = `${run.stdout || ''}${run.stderr || ''}`;
        expect(run.status).toBe(1);
        expect(trace).toContain('PASS first');
        expect(trace).toContain('FAIL red');
        expect(trace).toContain('PASS third');
        expect(trace).toContain('red-output')
    });
    test('AC-3 the spec-retirement local form carries no GITHUB_REF', () => {
        const file = fixtureWorkflow(dir, [
                  JSON.stringify({name: 'spec retirement', run: RETIREMENT})
              ]),
              [entry] = readSharedBaselineGuards(file),
              run     = localGuardRun(entry),
              env     = localGuardEnv({baseSha: 'fixture-base'});
        expect(parseGuardEntries(JSON.stringify([{name: 'x', run: 'echo x'}]))).
            toHaveLength(1);
        expect(run).toContain('check-spec-retirement.mjs');
        expect(run).not.toContain('GITHUB_REF');
        expect(run).not.toContain('git fetch');
        expect(env.GITHUB_REF).toBeUndefined();
        expect(env.BASE_SHA).toBe('fixture-base')
    });
});
