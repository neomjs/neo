import {test, expect}          from '@playwright/test';
import fs                      from 'node:fs';
import os                      from 'node:os';
import path                    from 'node:path';
import {unitBrowserDepsNotice} from '../../playwright.config.unit.mjs';

/**
 * @summary A temporary Engine or installed-package root, independent of the actual checkout's build status.
 * @param {Boolean} [checkout=true] Whether npm's checkout-only lockfile exists
 * @returns {String} The new fixture directory
 */
function fixture(checkout = true) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-unit-bundles-'));

    if (checkout) {
        fs.writeFileSync(path.join(root, 'package-lock.json'), '{}')
    }

    return root
}

test.describe('Engine unit-test browser dependency notice', () => {
    let root;

    test.afterEach(() => {
        root && fs.rmSync(root, {force: true, recursive: true})
    });

    test('a checkout missing all static bundles gets their paths and the exact recovery command', () => {
        root = fixture();

        expect(unitBrowserDepsNotice(root)).toContain('missing dist/marked.mjs, dist/parse5.mjs, dist/highlight/highlight.custom.min.js');
        expect(unitBrowserDepsNotice(root)).toContain('Run `npm run bundle-browser-deps`');
        expect(unitBrowserDepsNotice(root)).toContain('Focused specs that do not import these files can still run')
    });

    test('a partial build names only the absent file and a directory does not mask it', () => {
        root = fixture();

        fs.mkdirSync(path.join(root, 'dist/highlight'), {recursive: true});
        fs.writeFileSync(path.join(root, 'dist/marked.mjs'), '');
        fs.writeFileSync(path.join(root, 'dist/highlight/highlight.custom.min.js'), '');

        expect(unitBrowserDepsNotice(root)).toContain('missing dist/parse5.mjs');
        expect(unitBrowserDepsNotice(root)).not.toContain('dist/marked.mjs');

        fs.mkdirSync(path.join(root, 'dist/parse5.mjs'));
        expect(unitBrowserDepsNotice(root)).toContain('missing dist/parse5.mjs')
    });

    test('the static bundles suffice without lazy browser bundles', () => {
        root = fixture();

        fs.mkdirSync(path.join(root, 'dist/highlight'), {recursive: true});
        fs.writeFileSync(path.join(root, 'dist/marked.mjs'), '');
        fs.writeFileSync(path.join(root, 'dist/highlight/highlight.custom.min.js'), '');
        fs.writeFileSync(path.join(root, 'dist/parse5.mjs'), '');

        expect(unitBrowserDepsNotice(root)).toBeNull()
    });

    test('the direct highlight.js unit import is reported when it alone is missing', () => {
        root = fixture();

        fs.mkdirSync(path.join(root, 'dist'));
        fs.writeFileSync(path.join(root, 'dist/marked.mjs'), '');
        fs.writeFileSync(path.join(root, 'dist/parse5.mjs'), '');

        expect(unitBrowserDepsNotice(root)).toContain('missing dist/highlight/highlight.custom.min.js');
        expect(unitBrowserDepsNotice(root)).not.toContain('dist/marked.mjs');
        expect(unitBrowserDepsNotice(root)).not.toContain('dist/parse5.mjs')
    });

    test('a published package without the Engine lockfile issues no checkout-specific advice', () => {
        root = fixture(false);

        expect(unitBrowserDepsNotice(root)).toBeNull()
    });
});
