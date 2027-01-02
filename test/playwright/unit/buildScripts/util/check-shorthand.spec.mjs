import {test, expect}  from '@playwright/test';
import {execFileSync}  from 'node:child_process';
import fs              from 'node:fs';
import os              from 'node:os';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

const
    __filename = fileURLToPath(import.meta.url),
    __dirname  = path.dirname(__filename),
    scriptPath = path.resolve(__dirname, '../../../../../buildScripts/util/check-shorthand.mjs'),
    repoRoot   = path.resolve(__dirname, '../../../../..');

/**
 * check-shorthand.mjs — commit-time gate against verbose `key: key` object properties. It reads tracked
 * `.mjs` files through `git ls-files` so a default run works on a fresh clone without `ai/`, and
 * lint-staged passes staged files so each commit is judged by content rather than directory layout.
 */
test.describe('check-shorthand.mjs (#24703)', () => {
    let tempDir;

    test.beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-check-shorthand-'));
    });

    test.afterEach(() => {
        fs.rmSync(tempDir, {recursive: true, force: true});
    });

    const write = (name, content) => {
        const filePath = path.join(tempDir, name);
        fs.writeFileSync(filePath, content, 'utf8');
        return filePath;
    };

    // execFileSync (not execSync): node is spawned directly with an argv array — no shell, so the absolute
    // scriptPath + file args can never be interpolated into a shell command (CodeQL-clean).
    const run = (...args) => {
        try {
            return {status: 0, output: execFileSync('node', [scriptPath, ...args], {encoding: 'utf8', stdio: 'pipe', cwd: repoRoot})};
        } catch (error) {
            return {status: error.status, output: (error.stderr || '') + (error.stdout || '')};
        }
    };

    test('flags a file with verbose `key: key` and names its line (exit 1)', () => {
        const file             = write('verbose.mjs', 'const config = {\n    value: value,\n};\n');
        const {status, output} = run(file);

        expect(status).toBe(1);
        expect(output).toContain('verbose key:key form(s) found');
        expect(output).toContain(`${file}:2:`);
    });

    test('passes a file that already uses `{key}` shorthand (exit 0)', () => {
        const file             = write('short.mjs', 'const value = 1;\nconst config = {\n    value,\n    nested: {value}\n};\n');
        const {status, output} = run(file);

        expect(status).toBe(0);
        expect(output).toContain('0 violations');
    });

    test('a default run covers every tracked .mjs file and starts no find process', () => {
        const
            source  = fs.readFileSync(scriptPath, 'utf8'),
            tracked = execFileSync('git', ['ls-files', '-z', '--', '*.mjs'], {cwd: repoRoot, encoding: 'utf8'})
                .split('\0')
                .filter(Boolean).length,
            {status, output} = run();

        expect(status).toBe(0);
        expect(output).toContain(`${tracked} files scanned, 0 violations.`);
        expect(source).not.toMatch(/\bspawnSync\s*\(/);
        expect(source).not.toMatch(/['"]find['"]/);
    });
});
