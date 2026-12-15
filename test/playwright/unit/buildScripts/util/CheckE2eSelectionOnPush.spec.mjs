import {test, expect}         from '@playwright/test';
import {spawnSync}            from 'node:child_process';
import fs                     from 'node:fs';
import os                     from 'node:os';
import path                   from 'node:path';
import {checkPushedSelection} from '../../../../../buildScripts/util/check-e2e-selection-on-push.mjs';

const engineRoot  = path.resolve(import.meta.dirname, '../../../../..');
const registry    = 'test/playwright/e2eSelectionPolicy.json';
const fixtureSpec = 'test/playwright/e2e/rendering/OriginalSelectionWitness.spec.mjs';
const renamedSpec = 'test/playwright/e2e/rendering/PushedRangeWitness.spec.mjs';
const ignoredSpec = 'test/playwright/e2e/rendering/UntrackedDifferentWitness.spec.mjs';

test('pre-push validates changed E2E registrations in the pushed commit', () => {
    const root   = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'neo-e2e-pre-push-'))),
          repo   = path.join(root, 'repo'),
          remote = path.join(root, 'remote.git'),
          hooks  = path.join(repo, '.husky'),
          empty  = path.join(root, 'empty-hooks'),
          env    = {...process.env};

    delete env.GIT_DIR;
    delete env.GIT_INDEX_FILE;
    delete env.GIT_WORK_TREE;

    const run = (args, cwd=repo) => spawnSync('git', args, {cwd, encoding: 'utf8', env}),
          git = (args, cwd) => {
              const result = run(args, cwd);

              expect(result.status, result.stderr).toBe(0);
              return result.stdout.trim()
          },
          commit = subject => git(['commit', '-m', subject]),
          push   = (...refs) => run(['push', '--dry-run', 'origin', ...refs]),
          write  = (rel, text) => fs.writeFileSync(path.join(repo, rel), text);

    try {
        fs.mkdirSync(repo);
        fs.mkdirSync(hooks);
        fs.mkdirSync(empty);
        git(['init', '-b', 'dev']);
        git(['init', '--bare', remote], root);
        git(['config', 'user.name', 'Selection Fixture']);
        git(['config', 'user.email', 'fixture@example.invalid']);
        git(['config', 'core.hooksPath', hooks]);
        git(['remote', 'add', 'origin', remote]);

        for (const rel of ['buildScripts/util', 'test/playwright/e2e', registry]) {
            const dest = path.join(repo, rel);

            fs.mkdirSync(path.dirname(dest), {recursive: true});
            fs.cpSync(path.join(engineRoot, rel), dest, {recursive: true})
        }

        const hook = fs.readFileSync(path.join(engineRoot, '.husky/pre-push'), 'utf8');

        fs.writeFileSync(path.join(hooks, 'pre-push'), '#!/bin/sh\n' + hook, {mode: 0o755});
        fs.symlinkSync(path.join(engineRoot, 'node_modules'), path.join(repo, 'node_modules'), 'junction');
        write('.gitignore', 'node_modules');
        write(fixtureSpec, '// Registered fixture spec\n');

        const selection = JSON.parse(fs.readFileSync(path.join(repo, registry), 'utf8'));

        fs.rmSync(path.join(repo, registry));
        git(['add', '.']);
        commit('test(ci): establish pre-manifest fixture (#23261)');
        const legacy = git(['rev-parse', 'HEAD']);

        selection.runPaths.push(fixtureSpec);
        write(registry, JSON.stringify(selection));
        git(['add', registry]);
        commit('test(ci): establish push fixture (#23261)');
        git(['-c', `core.hooksPath=${empty}`, 'push', 'origin', 'dev:dev']);

        git(['switch', '-c', 'legacy-selection', legacy]);
        const legacySpec = 'test/playwright/e2e/rendering/LegacySelectionWitness.spec.mjs';

        write(legacySpec, '// A branch that predates the local policy\n');
        git(['add', legacySpec]);
        commit('test(ci): change a pre-manifest branch (#23261)');
        const legacyPush = push('legacy-selection');

        expect(legacyPush.status, legacyPush.stderr).toBe(0);
        git(['switch', 'dev']);
        git(['switch', '-c', 'selection-witness']);

        write('README.md', 'Unrelated source change\n');
        git(['add', 'README.md']);
        commit('test(ci): change an unrelated path (#23261)');
        write(ignoredSpec, '// File outside the pushed commit\n');
        expect(push('selection-witness').status).toBe(0);
        // Establish an existing remote ref using the same real hook.
        git(['push', 'origin', 'selection-witness']);

        git(['mv', fixtureSpec, renamedSpec]);
        commit('test(ci): move an E2E fixture spec (#23261)');

        for (const ref of ['selection-witness', 'selection-witness:new-branch']) {
            const rejected = push(ref);

            expect(rejected.status).not.toBe(0);
            expect(rejected.stderr).toContain(`Missing from RUN_PATHS: ${renamedSpec}.`);
            expect(rejected.stderr).toContain(`Stale RUN_PATHS entries: ${fixtureSpec}.`)
        }

        const selector = 'buildScripts/util/e2eCiSelection.mjs',
              original = fs.readFileSync(path.join(repo, registry), 'utf8');

        write(registry, original.replace(fixtureSpec, renamedSpec));
        write(selector, 'throw new Error("The pushed selector must not execute");\n');
        git(['add', registry, selector]);
        commit('test(ci): register the renamed fixture spec (#23261)');
        write(registry, original);

        for (const ref of ['selection-witness', 'selection-witness:new-branch']) {
            if (ref.includes(':')) write(registry, '{unfinished local edit');

            const accepted = push(ref);

            expect(accepted.status, accepted.stderr).toBe(0)
        }

        git(['rm', '-f', registry]);
        commit('test(ci): remove the committed selection policy (#23261)');
        const missingPolicy = push('selection-witness');

        expect(missingPolicy.status).not.toBe(0);
        expect(missingPolicy.stderr).toContain(registry);

        // AC-1: orphan branch without E2E files or policy passes pre-push.
        git(['checkout', '--orphan', 'evidence/23843-frames']);
        git(['rm', '-rf', '.']);
        fs.mkdirSync(path.join(repo, 'evidence'), {recursive: true});
        write('evidence/frame.png', 'fake-png-bytes');
        git(['add', 'evidence/frame.png']);
        commit('test(ci): add orphan evidence frame (#23843)');

        // AC-2: orphan branch carrying policy + unregistered E2E spec still fails closed.
        git(['switch', 'dev']);
        git(['checkout', '--orphan', 'orphan-invalid-e2e']);
        write(renamedSpec, '// Unregistered E2E spec on orphan branch\n');
        git(['add', renamedSpec]);
        commit('test(ci): add orphan branch with unregistered E2E spec (#23843)');

        // Return to dev so .husky/pre-push has buildScripts/util in the working tree.
        git(['switch', 'dev']);
        const orphanAssetsPush = push('evidence/23843-frames');

        expect(orphanAssetsPush.status, orphanAssetsPush.stderr).toBe(0);

        const orphanInvalidPush = push('orphan-invalid-e2e');

        expect(orphanInvalidPush.status).not.toBe(0);
        expect(orphanInvalidPush.stderr).toContain(`Missing from RUN_PATHS: ${renamedSpec}.`);

        // AC-3: missing origin/dev (git exit 128) still throws and fails closed.
        const assetsHead = git(['rev-parse', 'evidence/23843-frames']);

        git(['update-ref', '-d', 'refs/remotes/origin/dev']);
        expect(() => checkPushedSelection(
            `refs/heads/evidence/23843-frames ${assetsHead} refs/heads/evidence/23843-frames ${'0'.repeat(40)}\n`,
            repo
        )).toThrow(/origin\/dev/)
    } finally {
        fs.rmSync(root, {recursive: true, force: true})
    }
});
