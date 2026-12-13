/**
 * @module Portal.connection.catalogRecords
 * @summary Catalog rules shared by the Portal's App Worker and the search-index build.
 */
export const editionId       = 'preview-01',
             editionFamily   = 'new-in-' + editionId,
             editionResource = 'gallery-books/' + editionId + '/edition.json';

/**
 * @summary Preserves authored order across group files, with unordered records at the end.
 * @param {Object[]} records
 * @returns {Object[]}
 */
export function orderCatalog(records) {
    const rank = record => record.order ?? Number.MAX_VALUE;

    return [...records].sort((a, b) => rank(a) - rank(b))
}

/**
 * @summary Orders records for display. The input holds authored order and the result keeps it inside every tier.
 * Featured records lead. The newest release follows and a record without `since` counts as newer than every
 * release. The release before it comes next and the rest close the list. A catalog without any `since` keeps the
 * order given. Versions compare by number.
 * @param {Object[]} records Records in authored order
 * @returns {Object[]} A new array
 */
export function displayOrder(records) {
    const versions = [...new Set(records.map(record => record.since).filter(Boolean))];

    if (!versions.length) return [...records];

    const parts   = version => version.split('.').map(part => parseInt(part, 10) || 0),
          compare = (a, b) => {
              const left = parts(a), right = parts(b);

              for (let index = 0; index < Math.max(left.length, right.length); index++) {
                  if ((left[index] || 0) !== (right[index] || 0)) return (left[index] || 0) - (right[index] || 0)
              }

              return 0
          },
          newest  = versions.sort(compare).at(-1),
          before  = versions.at(-2),
          tier    = record => record.featured ? 0
              : !record.since || record.since === newest ? 1
              : record.since === before ? 2
              : 3;

    return [...records].sort((a, b) => tier(a) - tier(b))
}

/**
 * @summary Lends existing catalog records to the current edition without altering their home or featured status.
 * A missing edition, an unrecognized example ID or two pages picturing the same example add no extra cards.
 * @param {Object[]} records
 * @param {Object|null} edition
 * @returns {Object[]}
 */
export function withEditionMembership(records, edition) {
    if (edition?.id !== editionId || !Array.isArray(edition.exampleIds) || !edition.exampleIds.length) return records;

    const members = new Set(edition.exampleIds);

    return records.map(record => members.has(record.id) && record.family !== editionFamily && !record.alsoIn?.includes(editionFamily)
        ? {...record, alsoIn: [...(record.alsoIn || []), editionFamily]}
        : record)
}
