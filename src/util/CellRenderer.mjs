const reported = new WeakMap();

/**
 * @summary Resolves a deferred column renderer, reporting a missing name once per column.
 * @param {Object} column
 * @returns {Function|null}
 */
export function resolveCellRenderer(column) {
    let name     = column.renderer,
        renderer = column.beforeSetRenderer(name);

    if (typeof renderer === 'function') {
        let callback = function(...args) { return renderer.apply(this, args) };
        callback.callbackName = name;
        column.renderer = callback;
        reported.delete(column);
        return column.renderer
    }

    if (reported.get(column) !== name) {
        console.error(`Renderer '${name}' for column '${column.dataField}' could not be resolved`);
        reported.set(column, name)
    }

    return null
}
