/**
 * @summary Measures finish-to-start arrows against their rendered task bars, including the direction of arrival.
 * A link leaves the middle of its source's finish, or, beside a compact link, drops from inside the source bar's
 * edge that faces its target.
 * Runs in the browser so all points share one transformed coordinate space while the chart scrolls or animates.
 * @param {Object} [options] Optional required links, or a subset of the rendered paths to measure.
 * @returns {Object} Attachment errors, top/bottom entries and any required links missing from the current frame.
 */
export function measureFinishStartLinks({required=[], only=null}={}) {
    const missing = new Set(required), off = [], vertical = [];
    let   checked = 0, maxGap = 0;

    for (const path of document.querySelectorAll('path[data-dependency-id][data-type="FS"]')) {
        const {dependencyId, fromId, toId} = path.dataset;
        if (only && !only.includes(dependencyId)) continue;
        const rect   = id => document.querySelector(`.neo-timeline-bar[data-event-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
        const source = rect(fromId), target = rect(toId), matrix = path.getScreenCTM(), length = path.getTotalLength();
        if (!source || !target || !matrix || !length) continue;

        const point            = distance => path.getPointAtLength(distance).matrixTransform(matrix);
        const first            = point(0), last = point(length), previous = point(Math.max(0, length - 1));
        const entersVertically = Math.abs(previous.y - last.y) > 0.5;
        const expectedX        = entersVertically ? target.left + Math.min(12, target.width / 2) : target.left;
        const expectedY        = entersVertically
            ? (source.top < target.top ? target.top : target.bottom)
            : target.top + target.height / 2;
        const leavesVertically = Math.abs(point(Math.min(1, length)).y - first.y) > 0.5;
        const startGap         = leavesVertically
            ? Math.max(0, source.left - first.x, first.x - source.right)
            : Math.abs(first.x - source.right);
        const startY           = leavesVertically
            ? (source.top < target.top ? source.bottom : source.top)
            : source.top + source.height / 2;
        const dx = Math.max(startGap, Math.abs(last.x - expectedX));
        const dy = Math.max(Math.abs(first.y - startY), Math.abs(last.y - expectedY));
        if (entersVertically) vertical.push(dependencyId);
        if (dx > 2 || dy >= 0.25) off.push(dependencyId);
        maxGap = Math.max(maxGap, dx, dy);
        missing.delete(dependencyId);
        checked++
    }

    return {checked, maxGap, missing:[...missing], off, vertical}
}
