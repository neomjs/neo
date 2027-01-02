import {test, expect}  from '@playwright/test';
import {spawnSync}     from 'node:child_process';
import fs              from 'node:fs';
import os              from 'node:os';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

import {
    findCatalogViolations,
    findExamplePages,
    normalizeSourceUrl
} from '../../../../../buildScripts/util/check-example-catalog.mjs';

const
    __dirname = path.dirname(fileURLToPath(import.meta.url)),
    REPO_ROOT = path.resolve(__dirname, '../../../../..'),
    GUARD     = path.join(REPO_ROOT, 'buildScripts/util/check-example-catalog.mjs');

/**
 * @summary Builds a throwaway repo root with an `examples/` tree, a catalogue and a baseline.
 * @param {Object} options
 * @param {String[]} options.pages Example page paths (without `/index.html`).
 * @param {Array<{id: String, sourceUrl: String}>} options.records Catalogue records.
 * @param {Array<{path: String, why: String}>} options.baseline Baseline entries.
 * @returns {String} The fixture root.
 */
function makeFixture({pages, records, baseline}) {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'neo-example-catalog-'));

    pages.forEach(page => {
        const dir = path.join(root, page);
        fs.mkdirSync(dir, {recursive: true});
        fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html>\n')
    });

    const catalogDir = path.join(root, 'apps/portal/resources/data/examples');
    fs.mkdirSync(catalogDir, {recursive: true});
    fs.writeFileSync(path.join(catalogDir, 'index.json'), JSON.stringify(['buttons']));
    fs.writeFileSync(path.join(catalogDir, 'buttons.json'), JSON.stringify(records));

    fs.writeFileSync(path.join(root, 'baseline.json'), JSON.stringify(baseline));

    return root
}

/**
 * @summary Runs the guard against a fixture root.
 * @param {String} root
 * @returns {{status: Number, output: String}}
 */
function runGuard(root) {
    const result = spawnSync(process.execPath, [GUARD, '--root', root, '--baseline', path.join(root, 'baseline.json')], {
        cwd     : REPO_ROOT,
        encoding: 'utf8'
    });

    return {status: result.status, output: `${result.stdout || ''}${result.stderr || ''}`}
}

test.describe('check-example-catalog — every example page has a catalogue record or a reason', () => {
    test('findExamplePages lists directories holding index.html', () => {
        const root = makeFixture({
            pages   : ['examples/button/base', 'examples/button/effect'],
            records : [],
            baseline: []
        });

        try {
            expect(findExamplePages(path.join(root, 'examples'))).toEqual([
                'examples/button/base',
                'examples/button/effect'
            ])
        } finally {
            fs.rmSync(root, {recursive: true, force: true})
        }
    });

    test('normalizeSourceUrl strips trailing slash and index.html, ignores non-example URLs', () => {
        expect(normalizeSourceUrl('examples/button/base/')).toBe('examples/button/base');
        expect(normalizeSourceUrl('examples/button/base/index.html')).toBe('examples/button/base');
        expect(normalizeSourceUrl('apps/portal')).toBeNull();
        expect(normalizeSourceUrl('https://github.com/neomjs/devindex')).toBeNull();
        expect(normalizeSourceUrl(null)).toBeNull()
    });

    test('AC-1: a page without a record is reported missing', () => {
        const root = makeFixture({
            pages   : ['examples/button/base', 'examples/button/effect'],
            records : [{id: 'base', sourceUrl: 'examples/button/base'}],
            baseline: []
        });

        try {
            const {status, output} = runGuard(root);

            expect(status).toBe(1);
            expect(output).toContain('examples/button/effect');
            expect(output).toContain('apps/portal/resources/data/examples');
            expect(output).toContain('node buildScripts/docs/captureExamples.mjs --record')
        } finally {
            fs.rmSync(root, {recursive: true, force: true})
        }
    });

    test('AC-2: a baselined page with a reason passes', () => {
        const root = makeFixture({
            pages   : ['examples/button/base', 'examples/button/effect'],
            records : [{id: 'base', sourceUrl: 'examples/button/base'}],
            baseline: [{path: 'examples/button/effect', why: 'listed before the check'}]
        });

        try {
            const {status, output} = runGuard(root);

            expect(status).toBe(0);
            expect(output).toContain('OK')
        } finally {
            fs.rmSync(root, {recursive: true, force: true})
        }
    });

    test('AC-3: a baselined page that gained a record is stale', () => {
        const root = makeFixture({
            pages   : ['examples/button/base'],
            records : [{id: 'base', sourceUrl: 'examples/button/base'}],
            baseline: [{path: 'examples/button/base', why: 'listed before the check'}]
        });

        try {
            const {status, output} = runGuard(root);

            expect(status).toBe(1);
            expect(output).toContain('now have a catalogue record')
        } finally {
            fs.rmSync(root, {recursive: true, force: true})
        }
    });

    test('AC-3: a baseline name without a page is stale', () => {
        const root = makeFixture({
            pages   : ['examples/button/base'],
            records : [{id: 'base', sourceUrl: 'examples/button/base'}],
            baseline: [{path: 'examples/button/gone', why: 'listed before the check'}]
        });

        try {
            const {status, output} = runGuard(root);

            expect(status).toBe(1);
            expect(output).toContain('no longer exist')
        } finally {
            fs.rmSync(root, {recursive: true, force: true})
        }
    });

    test('a baseline entry without a reason is rejected', () => {
        const root = makeFixture({
            pages   : ['examples/button/effect'],
            records : [],
            baseline: [{path: 'examples/button/effect', why: ''}]
        });

        try {
            const {status, output} = runGuard(root);

            expect(status).toBe(1);
            expect(output).toContain('have no reason')
        } finally {
            fs.rmSync(root, {recursive: true, force: true})
        }
    });

    test('findCatalogViolations compares pages, records and baseline in both directions', () => {
        const result = findCatalogViolations({
            pages   : ['examples/a', 'examples/b', 'examples/c'],
            records : [{sourceUrl: 'examples/a'}, {sourceUrl: 'examples/b'}],
            baseline: [{path: 'examples/b', why: 'reason'}, {path: 'examples/gone', why: 'reason'}]
        });

        expect(result.missing).toEqual(['examples/c']);
        expect(result.staleListed).toEqual(['examples/b']);
        expect(result.staleMissing).toEqual(['examples/gone']);
        expect(result.missingReason).toEqual([])
    })
});
