import {test, expect} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import fs             from 'node:fs';
import os             from 'node:os';
import path           from 'node:path';

// The Playwright unit runner executes with cwd = repo root, so resolve against it rather than
// __dirname arithmetic — the latter is brittle across nesting depth and git-worktree layouts.
const
    repoRoot   = process.cwd(),
    scriptPath = path.join(repoRoot, 'buildScripts/util/check-examples-body-only.mjs');

/**
 * @summary Writes throwaway files into an isolated `os.tmpdir()` workspace's `examples/` tree, runs
 * `check-examples-body-only.mjs` with `{cwd: tmpRoot}`, and removes the temp workspace in `finally`.
 * @param {Object<String,String>} files Map of path-relative-to-`examples/fixture/` -> file contents.
 * @returns {{exitCode: Number, output: String}}
 */
function runWithFixture(files) {
    const tmpRoot  = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-check-examples-body-only-'));
    let   exitCode = 0,
        output    = '';

    try {
        for (const [rel, content] of Object.entries(files)) {
            const abs = path.join(tmpRoot, 'examples', 'fixture', rel);
            fs.mkdirSync(path.dirname(abs), {recursive: true});
            fs.writeFileSync(abs, content);
        }

        output = execFileSync('node', [scriptPath], {cwd: tmpRoot, encoding: 'utf8'});
    } catch (err) {
        exitCode = err.status;
        output   = (err.stdout || '') + (err.stderr || '');
    } finally {
        fs.rmSync(tmpRoot, {recursive: true, force: true});
    }

    return {exitCode, output};
}

/**
 * @summary CI guard test for `buildScripts/util/check-examples-body-only.mjs`.
 *
 * Verifies the guard distinguishes the clean Body-only tree from each misplacement class `build-all`
 * chokes on: an `app.mjs` build target missing `neo-config.json` or `index.html`, and an example
 * importing from `ai/`. A conforming Body fixture (`app.mjs` + `neo-config.json` + `index.html`,
 * no `ai/` import) confirms no false positive. Throwaway fixtures live exclusively in `os.tmpdir()`
 * so parallel Playwright unit workers scanning the real `examples/` tree never race this spec.
 *
 * @see buildScripts/util/check-examples-body-only.mjs
 */
test.describe('check-examples-body-only CI guard', () => {
    test('exits 0 (PASS) on the current clean Body-only tree', () => {
        // The committed examples/ tree must be Body-only after the harness-benchmark relocation.
        const result = execFileSync('node', [scriptPath], {cwd: repoRoot, encoding: 'utf8'});
        expect(result).toContain('PASS');
    });

    test('exits 1 (FAIL) on an app.mjs build target missing neo-config.json', () => {
        const {exitCode, output} = runWithFixture({
            'vanillaComparator/app.mjs'   : 'document.body.innerHTML = "vanilla";\n',
            'vanillaComparator/index.html': '<!doctype html>\n'
        });

        expect(exitCode).toBe(1);
        expect(output).toContain('FAIL');
        expect(output).toContain('missing neo-config.json');
        expect(output).toContain('ai/examples/');
        expect(fs.existsSync(path.join(repoRoot, 'examples', '__check_examples_body_only_fixture__'))).toBe(false);
    });

    test('exits 1 (FAIL) on an app.mjs build target missing index.html', () => {
        // createStartingPoint reads index.html unconditionally too, so a build target with
        // neo-config.json but no index.html is still a build-all breakage class.
        const {exitCode, output} = runWithFixture({
            'noIndexApp/app.mjs'        : "import Viewport from '../../../src/container/Viewport.mjs';\nexport default Viewport;\n",
            'noIndexApp/neo-config.json': '{}\n'
        });

        expect(exitCode).toBe(1);
        expect(output).toContain('FAIL');
        expect(output).toContain('missing index.html');
    });

    test('exits 1 (FAIL) on an example importing from ai/', () => {
        const {exitCode, output} = runWithFixture({
            'harnessProbe/app.mjs'        : "import x from '../../../ai/services/Probe.mjs';\nexport default x;\n",
            'harnessProbe/neo-config.json': '{}\n',
            'harnessProbe/index.html'     : '<!doctype html>\n'
        });

        expect(exitCode).toBe(1);
        expect(output).toContain('FAIL');
        expect(output).toContain('importing from ai/');
    });

    test('exits 0 (PASS) for a conforming Body example fixture — no false positive', () => {
        const {exitCode, output} = runWithFixture({
            'goodBodyExample/app.mjs'        : "import Viewport from '../../../src/container/Viewport.mjs';\nexport default Viewport;\n",
            'goodBodyExample/neo-config.json': '{}\n',
            'goodBodyExample/index.html'     : '<!doctype html>\n'
        });

        expect(exitCode).toBe(0);
        expect(output).toContain('PASS');
    });
});
