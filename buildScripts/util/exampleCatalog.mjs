import fs                  from 'node:fs/promises';
import {parseExpressionAt} from 'acorn';
import path                from 'node:path';
import {orderCatalog}      from '../../apps/portal/connection/catalogRecords.mjs';

export {orderCatalog};

/**
 * The examples catalog lives in one folder: `index.json` names the groups, and each `<group>.json` beside it holds that
 * group's records, so an examples PR for one group edits only that group's file. A record takes its place in the
 * catalog from `order`, because the catalog interleaves the groups: the overview's featured cards and the cards a page
 * borrows through `alsoIn` keep their positions. `Portal.store.Examples#load()` reads the same files in the browser.
 * A record may carry `since` with the release that first shipped it. An example pull request never writes `since`
 * by hand. The Portal reads it for display order and this reader keeps authored order.
 */

/**
 * Workspace-relative path of the catalog folder.
 * @type {String}
 */
export const EXAMPLES_DIR = 'apps/portal/resources/data/examples';

/**
 * @summary Reads the catalog: the records of the groups `index.json` names, in catalog order.
 * @param {String} dir The catalog folder
 * @returns {Promise<{bytes: Buffer, records: Object[]}>} The records, and the bytes of every file read, for an input
 * hash
 */
export async function readExampleCatalog(dir) {
    const index  = await fs.readFile(path.join(dir, 'index.json')),
          groups = await Promise.all(JSON.parse(index).map(group => fs.readFile(path.join(dir, `${group}.json`))));

    return {
        bytes  : Buffer.concat([index, ...groups]),
        records: orderCatalog(groups.flatMap(bytes => JSON.parse(bytes)))
    }
}

/**
 * @summary Inserts a release stamp into each selected, previously unstamped catalog record.
 * Parses the JSON before using syntax offsets so nested properties and strings cannot be mistaken for record fields.
 * An unexpected compact formatting shape fails before a file is written; never re-serialize the catalog.
 * @param {String} source The authored group file
 * @param {String} version The version being released
 * @param {Set<String>|null} [ids=null] Restrict a historical backfill to IDs proven by a shipped catalog
 * @returns {String} The original source with only the new lines inserted
 */
export function stampCatalogSource(source, version, ids=null) {
    const records = JSON.parse(source),
          ast     = parseExpressionAt(source, 0, {ecmaVersion: 'latest'}),
          newline = source.includes('\r\n') ? '\r\n' : '\n';

    let result = source;

    for (let i = records.length - 1; i >= 0; i--) {
        const record = records[i];

        if (Object.hasOwn(record, 'since') || (ids && !ids.has(record.id))) continue;

        const properties = ast.elements[i].properties,
              orderIndex = properties.findIndex(property => property.key.value === 'order'),
              next       = properties[orderIndex + 1] ?? properties[0],
              lineStart  = source.lastIndexOf('\n', next.start - 1) + 1,
              indent     = source.slice(lineStart, next.start);

        if (!/^[ \t]+$/.test(indent)) throw new Error(`Catalog record ${record.id} needs a separate property line for its release stamp`);

        result = `${result.slice(0, lineStart)}${indent}"since": ${JSON.stringify(version)},${newline}${result.slice(lineStart)}`
    }

    JSON.parse(result);

    return result
}

/**
 * @summary Stamps the indexed catalog groups; untouched groups are not written.
 * Validates every replacement before writing any file. The release preparation uses all unstamped records;
 * an explicit historical backfill may instead name the IDs present in a shipped tag.
 * @param {String} dir The catalog folder
 * @param {String} version The version being released
 * @param {Set<String>|null} [ids=null] IDs to stamp, or all unstamped records
 * @returns {Promise<Number>} Number of group files changed
 */
export async function stampExampleCatalog(dir, version, ids=null) {
    const index   = JSON.parse(await fs.readFile(path.join(dir, 'index.json'), 'utf8')),
          changes = await Promise.all(index.map(async group => {
              const file   = path.join(dir, `${group}.json`),
                    source = await fs.readFile(file, 'utf8'),
                    result = stampCatalogSource(source, version, ids);

              return result === source ? null : {file, result}
          })),
          changed = changes.filter(Boolean);

    for (const {file, result} of changed) await fs.writeFile(file, result);

    return changed.length
}
