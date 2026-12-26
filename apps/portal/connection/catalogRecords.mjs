/**
 * @module Portal.connection.catalogRecords
 * @summary Catalog rules shared by the Portal's App Worker and the search-index build.
 */

/**
 * @summary Preserves authored order across group files, with unordered records at the end.
 * @param {Object[]} records
 * @returns {Object[]}
 */
export function orderCatalog(records) {
    const rank = record => record.order ?? Number.MAX_VALUE;

    return [...records].sort((a, b) => rank(a) - rank(b))
}
