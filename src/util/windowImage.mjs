/**
 * @summary Resolves image directories against the window that renders them rather than the first App window.
 * @param {Number|String|null} windowId
 * @returns {String}
 */
export function resourcePath(windowId) {
    return (Neo.windowConfigs?.[windowId] || Neo.config).resourcesPath
}

/**
 * @summary Rebases one already projected image without rebuilding its layout or touching a custom source.
 * @param {Object} image VDOM node at the component's image slot
 * @param {String} from Previous window's asset directory
 * @param {String} to Destination window's asset directory
 */
export function moveImage(image, from, to) {
    if (image?.tag === 'img' && image.src?.startsWith(from)) {
        image.src = to + image.src.slice(from.length)
    }
}
