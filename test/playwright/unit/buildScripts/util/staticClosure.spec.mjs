import {test, expect} from '@playwright/test';
import fs             from 'node:fs';
import os             from 'node:os';
import path           from 'node:path';

import {measureClosure} from '../../../../../buildScripts/util/static-closure.mjs';

/**
 * static-closure.mjs — the closure walker's path contract. The `files` and `dynamicTargets` lists are
 * repo-relative POSIX paths, so a consumer comparison written once (the dock import-direction spec,
 * the closure JSON a guard diffs) reads the same on every OS. The walker resolves with `path`, whose
 * separators follow the host OS; the emitted lists must not leak that platform detail.
 */
test.describe('static-closure.mjs — POSIX repo-relative output', () => {
    let tempDir;

    test.beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-static-closure-'));
        fs.mkdirSync(path.join(tempDir, 'lib'), {recursive: true});
        fs.mkdirSync(path.join(tempDir, 'lazy'), {recursive: true});
        fs.writeFileSync(path.join(tempDir, 'entry.mjs'), [
            "import {helper} from './lib/Helper.mjs';",
            "if (helper) { import('./lazy/Lazy.mjs') }"
        ].join('\n'), 'utf8');
        fs.writeFileSync(path.join(tempDir, 'lib', 'Helper.mjs'), "export const helper = 1;\n", 'utf8');
        fs.writeFileSync(path.join(tempDir, 'lazy', 'Lazy.mjs'), "export default 'lazy';\n", 'utf8');
    });

    test.afterEach(() => {
        fs.rmSync(tempDir, {recursive: true, force: true});
    });

    test('files are repo-relative POSIX paths on every OS', () => {
        const {files} = measureClosure(['entry.mjs'], tempDir);

        // The dynamic import is a lazy boundary, never followed: only the static closure is listed.
        expect(files).toEqual(['entry.mjs', 'lib/Helper.mjs'])
    });

    test('dynamicTargets are repo-relative POSIX paths on every OS', () => {
        const {dynamicTargets} = measureClosure(['entry.mjs'], tempDir);

        expect(dynamicTargets).toEqual(['lazy/Lazy.mjs'])
    })
});
