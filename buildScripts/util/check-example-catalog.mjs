import fs                                 from 'node:fs';
import path                               from 'node:path';
import process                            from 'node:process';
import {fileURLToPath}                    from 'node:url';
import {parseArgs}                        from 'node:util';
import isEntryModule                      from './isEntryModule.mjs';
import {EXAMPLES_DIR, readExampleCatalog} from './exampleCatalog.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);
const ROOT       = path.resolve(__dirname, '../..');
const BASELINE   = path.join(__dirname, 'check-example-catalog-baseline.json');
const DIR_SKIP   = new Set(['node_modules', 'dist', '.git']);

/**
 * @module buildScripts/util/check-example-catalog
 * @summary Fails when an example page has no record in the Portal's catalogue and no baseline entry
 * explaining why it is not listed.
 *
 * The Portal only shows examples that have a record in `apps/portal/resources/data/examples/<group>.json`.
 * A new example page added without one is invisible to visitors, and nothing else notices: the page
 * builds and its tests pass. This guard makes the missing record a red check on the pull request.
 *
 * A page that only opens as a second window of another example, or that is not meant for the catalogue,
 * stands in `check-example-catalog-baseline.json` with a short reason. The list ratchets both ways: a
 * baselined page that gains a record must leave the list, and a name in the list without a page is red.
 */

/**
 * @summary Walks `examples/` and returns the repo-relative POSIX path of every directory holding an `index.html`.
 * @param {String} examplesRoot Absolute path to the top-level `examples/` directory.
 * @returns {String[]} Sorted paths such as `examples/button/base`.
 */
export function findExamplePages(examplesRoot) {
    const pages = [];

    const visit = dir => {
        let entries;
        try {
            entries = fs.readdirSync(dir, {withFileTypes: true});
        } catch {
            return
        }

        if (entries.some(entry => entry.isFile() && entry.name === 'index.html')) {
            pages.push(path.relative(path.dirname(examplesRoot), dir).split(path.sep).join('/'))
        }

        for (const entry of entries) {
            if (entry.isDirectory() && !DIR_SKIP.has(entry.name)) {
                visit(path.join(dir, entry.name))
            }
        }
    };

    visit(examplesRoot);
    return pages.sort()
}

/**
 * @summary Normalizes a catalogue record's `sourceUrl` to the page path the guard compares.
 * @param {*} sourceUrl
 * @returns {String|null} `examples/...` without a trailing slash or `/index.html`, or null when not an example path.
 */
export function normalizeSourceUrl(sourceUrl) {
    if (typeof sourceUrl !== 'string') {
        return null
    }

    const normalized = sourceUrl.trim().replace(/\/+$/, '').replace(/\/index\.html$/, '');

    return normalized.startsWith('examples/') ? normalized : null
}

/**
 * @summary Compares the example pages against the catalogue records and the baseline, in both directions.
 * @param {Object} options
 * @param {String[]} options.pages Repo-relative example page paths.
 * @param {Object[]} options.records Catalogue records.
 * @param {Array<{path: String, why: String}>} options.baseline Tolerated unlisted pages.
 * @returns {{missing: String[], staleListed: String[], staleMissing: String[], missingReason: String[]}}
 */
export function findCatalogViolations({pages, records, baseline}) {
    const listed = new Set();

    for (const record of records) {
        const url = normalizeSourceUrl(record.sourceUrl);
        url && listed.add(url)
    }

    const baselineByPath = new Map(baseline.map(entry => [entry.path, entry])),
          pageSet        = new Set(pages);

    return {
        missing      : pages.filter(page => !listed.has(page) && !baselineByPath.has(page)),
        staleListed  : baseline.filter(entry => listed.has(entry.path)).map(entry => entry.path),
        staleMissing : baseline.filter(entry => !pageSet.has(entry.path)).map(entry => entry.path),
        missingReason: baseline.filter(entry => !entry.why || !entry.why.trim()).map(entry => entry.path)
    }
}

/**
 * @summary Reads the CLI flags.
 * @returns {{root: String, baselineFile: String}}
 */
function readOptions() {
    let values;

    try {
        values = parseArgs({
            allowPositionals: true,
            options         : {baseline: {type: 'string'}, root: {type: 'string'}},
            strict          : true
        }).values
    } catch (error) {
        console.error(`check-example-catalog: ${error.message.split('\n')[0]}`);
        process.exit(2)
    }

    return {
        root        : path.resolve(values.root ?? ROOT),
        baselineFile: path.resolve(values.baseline ?? BASELINE)
    }
}

if (isEntryModule(import.meta.url)) {
    const {root, baselineFile}                                = readOptions(),
          examplesRoot                                        = path.join(root, 'examples'),
          catalogDir                                          = path.join(root, EXAMPLES_DIR),
          pages                                               = findExamplePages(examplesRoot),
          {records}                                           = await readExampleCatalog(catalogDir),
          baseline                                            = JSON.parse(fs.readFileSync(baselineFile, 'utf8')),
          {missing, staleListed, staleMissing, missingReason} = findCatalogViolations({pages, records, baseline});

    if (missing.length) {
        console.error(`\x1b[31mcheck-example-catalog: ${missing.length} example page(s) have no catalogue record:\x1b[0m`);
        missing.forEach(page => console.error(`  ${page}`));
        console.error(`
Add a record in ${EXAMPLES_DIR}/<group>.json with "sourceUrl": "<page>", then capture its covers:
  node buildScripts/docs/captureExamples.mjs --record <id>
Or add the page to check-example-catalog-baseline.json with a reason why it is not listed.`)
    }

    if (staleListed.length) {
        console.error(`\x1b[31mcheck-example-catalog: ${staleListed.length} baselined page(s) now have a catalogue record:\x1b[0m`);
        staleListed.forEach(page => console.error(`  ${page}`));
        console.error(`
Remove them from check-example-catalog-baseline.json in the same commit that added the record.`)
    }

    if (staleMissing.length) {
        console.error(`\x1b[31mcheck-example-catalog: ${staleMissing.length} baselined page(s) no longer exist:\x1b[0m`);
        staleMissing.forEach(page => console.error(`  ${page}`));
        console.error(`
Remove them from check-example-catalog-baseline.json.`)
    }

    if (missingReason.length) {
        console.error(`\x1b[31mcheck-example-catalog: ${missingReason.length} baseline entr(ies) have no reason:\x1b[0m`);
        missingReason.forEach(page => console.error(`  ${page}`));
        console.error(`
Every baselined page needs a short "why" saying why it is not in the catalogue.`)
    }

    if (missing.length || staleListed.length || staleMissing.length || missingReason.length) {
        process.exit(1)
    }

    console.log(`check-example-catalog: OK — ${pages.length} example page(s), ${baseline.length} baselined.`)
}
