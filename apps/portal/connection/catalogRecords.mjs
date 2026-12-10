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
