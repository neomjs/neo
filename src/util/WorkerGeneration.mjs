import Base from '../core/Base.mjs';

/**
 * @summary The query a worker script URL carries, so generations of a worker stay apart.
 *
 * A browser keys a `SharedWorker` by its script URL and name, and the worker keeps its module graph in memory for as
 * long as one tab still holds it. A build gets that separation for free: `buildId` is part of the URL, so a page of a
 * new build starts its own workers instead of joining the ones an older tab still runs.
 *
 * `development` (source) mode has no build, so an edited module is served by the dev server while the shared worker
 * another tab keeps alive still runs the earlier code. Rotating `workerGeneration` in the app's `neo-config.json` and
 * reloading one window gives that window a fresh worker generation, without closing the other tabs.
 *
 * The `buildId` branch is unchanged on purpose: built modes keep the exact URL they had before this key existed, so
 * their behavior does not move.
 * @param {Object} config The relevant `Neo.config` entries
 * @param {String|null} [config.buildId] The build run an app's files come from
 * @param {String} [config.environment] `development`, `dist/development` or `dist/production`
 * @param {String|null} [config.workerGeneration] Development-only generation token
 * @returns {String} The URL query, empty when no generation applies
 */
export function getWorkerGenerationQuery({buildId, environment, workerGeneration} = {}) {
    if (buildId) {
        return `?buildId=${encodeURIComponent(buildId)}`
    }

    // Exactly `development`: a dist build that happens to carry a generation token still reports its build
    if (environment === 'development' && workerGeneration) {
        return `?workerGeneration=${encodeURIComponent(workerGeneration)}`
    }

    return ''
}
