import {test, expect} from '@playwright/test';
import {spawnSync}    from 'node:child_process';
import fs             from 'node:fs';
import os             from 'node:os';
import path           from 'node:path';

const engineRoot  = path.resolve(import.meta.dirname, '../../../../..');
const registry    = 'buildScripts/util/e2eCiSelection.mjs';
const fixtureSpec = 'test/playwright/e2e/rendering/OriginalSelectionWitness.spec.mjs';
const renamedSpec = 'test/playwright/e2e/rendering/PushedRangeWitness.spec.mjs';
const ignoredSpec = 'test/playwright/e2e/rendering/UntrackedDifferentWitness.spec.mjs';

test('pre-push validates changed E2E registrations in the pushed commit', () => {
    const root   = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-e2e-pre-push-')),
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

        for (const rel of ['buildScripts/util', 'test/playwright/e2e', 'test/playwright/externalBrainSelection.mjs']) {
            const dest = path.join(repo, rel);

            fs.mkdirSync(path.dirname(dest), {recursive: true});
            fs.cpSync(path.join(engineRoot, rel), dest, {recursive: true})
        }

        const hook = fs.readFileSync(path.join(engineRoot, '.husky/pre-push'), 'utf8');

        fs.writeFileSync(path.join(hooks, 'pre-push'), '#!/bin/sh\n' + hook, {mode: 0o755});
        fs.symlinkSync(path.join(engineRoot, 'node_modules'), path.join(repo, 'node_modules'), 'junction');
        write('.gitignore', 'node_modules');
        write(fixtureSpec, '// Registered fixture spec\n');

        const selection = fs.readFileSync(path.join(repo, registry), 'utf8');

        write(registry, selection.replace('export const RUN_PATHS = [', `export const RUN_PATHS = [\n    '${fixtureSpec}',`));
        git(['add', '.']);
        commit('test(ci): establish push fixture (#23261)');
        git(['-c', `core.hooksPath=${empty}`, 'push', 'origin', 'dev:dev']);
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

        const original = fs.readFileSync(path.join(repo, registry), 'utf8');

        write(registry, original.replace(fixtureSpec, renamedSpec));
        git(['add', registry]);
        commit('test(ci): register the renamed fixture spec (#23261)');
        write(registry, original);

        for (const ref of ['selection-witness', 'selection-witness:new-branch']) {
            const accepted = push(ref);

            expect(accepted.status, accepted.stderr).toBe(0)
        }
    } finally {
        fs.rmSync(root, {recursive: true, force: true})
    }
});
