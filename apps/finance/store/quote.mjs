/**
 * @summary Seeds one simulated equity in USD, with day change measured from the prior close.
 * @param {String} symbol
 * @param {Number} index
 * @returns {Object} Opening quote fields, including cumulative share volume.
 */
export function openingQuote(symbol, index) {
    let hash = 17 + index * 31;
    for (const char of symbol) hash = (hash * 33 + char.charCodeAt(0)) % 100000;

    const value      = (4500 + hash % 83500) / 100,
          priorClose = Number(Math.max(1, value - (hash % 137 - 65) / 10).toFixed(2)),
          change     = Number((value - priorClose).toFixed(2));

    return {value, priorClose, change, changePercent: Number((100 * change / priorClose).toFixed(2)),
        tickDelta: change, volume: 2_400_000 + (hash % 656) * 100_000}
}

/**
 * @summary Applies a simulated price move in dollars. The price floor bounds both the tick and its share volume.
 * @param {Object} quote Previous quote.
 * @param {Number} delta Proposed price change in USD.
 * @returns {Object} Updated price, day change, tick change and cumulative volume.
 */
export function nextQuote(quote, delta) {
    const value      = Math.max(5, Number((quote.value + delta).toFixed(2))),
          tickDelta  = Number((value - quote.value).toFixed(2)),
          priorClose = quote.priorClose,
          change     = Number((value - priorClose).toFixed(2));

    return {value, priorClose, tickDelta, change, changePercent: Number((100 * change / priorClose).toFixed(2)),
        volume: quote.volume + Math.round(Math.abs(tickDelta) * 12500)}
}
