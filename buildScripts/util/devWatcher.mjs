import fs                           from 'node:fs';
import path                         from 'node:path';
import {
    createThemeWatchListener,
    inspectThemeWatcherAssets
}                                   from '../helpers/watchThemes.mjs';

export const DEFAULT_DEBOUNCE_MS = 100;

const SOURCE_EXTENSIONS = new Set(['.css', '.html', '.js', '.json', '.mjs', '.scss']);
const CSS_EXTENSIONS    = new Set(['.css']);

/**
 * @summary Identifies a compiled distribution path, including a shell served through a root mount.
 * @param {String} file
 * @returns {Boolean}
 */
export function isCompiledDistributionPath(file) {
    return file.split(path.sep).some((part, index, parts) =>
        part === 'dist' && (parts[index + 1] === 'production' || parts[index + 1] === 'esm'))
}

/**
 * @summary Returns whether a relative path from `fs.watch` should be ignored (hidden/dot segments,
 * `node_modules`, editor swap/temp files, or non-source extensions).
 * @param {String|Buffer|null} filename
 * @returns {Boolean}
 */
export function shouldIgnoreWatchPath(filename) {
    if (!filename) return true;

    const normalized = path.normalize(String(filename));

    if (normalized.endsWith('~') || normalized.endsWith('.swp') || normalized.endsWith('.tmp')) {
        return true
    }

    const segments = normalized.split(path.sep).filter(Boolean);

    if (segments.some(segment => segment.startsWith('.') || segment === 'node_modules')) {
        return true
    }

    return !SOURCE_EXTENSIONS.has(path.extname(normalized).toLowerCase())
}

/**
 * @summary Resolves the unique, non-overlapping existing app/source directories to watch under `root`.
 * @param {String} root Served repository root.
 * @param {String|null} [spaRoot] Optional relative `spaRoot` directory.
 * @returns {String[]} Absolute directory paths.
 */
export function resolveAppWatchDirs(root, spaRoot = null) {
    const candidates = ['apps', 'examples', 'src'].map(directory => path.join(root, directory));

    if (spaRoot) {
        const mount = path.resolve(root, spaRoot);
        if (!isCompiledDistributionPath(mount)) candidates.push(mount)
    }

    const existing = [];

    for (const dir of candidates) {
        const resolved = path.resolve(dir);

        try {
            if (!fs.statSync(resolved).isDirectory()) continue
        } catch {
            continue
        }

        const covered = existing.some(parent =>
            resolved === parent || resolved.startsWith(parent + path.sep)
        );

        if (!covered) existing.push(resolved)
    }

    return existing
}

/**
 * @summary Watches app and example sources, project theme inputs, and generated development CSS.
 * Theme builds coalesce their output writes into a single CSS notification after completion.
 * @param {Object} [options]
 * @param {String} [options.root] Repository / served root.
 * @param {String|null} [options.spaRoot] Optional relative `spaRoot` directory.
 * @param {Number} [options.debounceMs] Debounce window for app/source file changes.
 * @param {Object} [options.logger] Console-compatible logger.
 * @param {Function} [options.onNotify] Called with `{type: 'css'|'reload', files: String[]}`.
 * @param {Function} [options.watch] Injectable `fs.watch` implementation.
 * @param {Function} [options.inspectThemes] Injectable theme readiness inspector.
 * @param {Function} [options.themeWatchListener] Injectable theme watch listener.
 * @returns {{close: Function, watchedDirs: String[]}}
 */
export function createDevWatcher({
    root = process.cwd(),
    spaRoot = null,
    debounceMs = DEFAULT_DEBOUNCE_MS,
    logger = console,
    onNotify,
    watch = fs.watch,
    inspectThemes = inspectThemeWatcherAssets,
    themeWatchListener
} = {}) {
    root = path.resolve(root);

    const watchers    = [],
          watchedDirs = [],
          pending     = {css: new Set(), reload: new Set()};

    let closed      = false,
        themeBuilds = 0,
        timer       = null;

    function flush() {
        timer = null;

        if (closed) return;

        for (const [type, paths] of Object.entries(pending)) {
            if (!paths.size) continue;

            const files = [...paths];
            paths.clear();
            onNotify?.({type, files})
        }
    }

    function scheduleNotify(type, files) {
        if (closed) return;

        // A source save can hold navigation while the CSS part of the same burst still paints.
        files.forEach(file => pending[type].add(file));
        armNotification()
    }

    /** @summary Waits for queued theme builds and a quiet file-event window before flushing. */
    function armNotification() {
        if (timer) clearTimeout(timer);
        timer = null;

        if (closed || themeBuilds || (!pending.css.size && !pending.reload.size)) return;

        timer = setTimeout(flush, debounceMs);
        timer.unref?.()
    }

    function registerWatcher(dir, listener) {
        try {
            const watcher = watch(dir, {recursive: true}, listener);

            watcher.on?.('error', error => {
                if (!closed) logger.warn?.(`[file-server] watcher error on ${dir}: ${error.message}`)
            });

            watchers.push(watcher);
            watchedDirs.push(dir)
        } catch (error) {
            logger.warn?.(`[file-server] could not watch ${dir}: ${error.message}`)
        }
    }

    const cssRoot = path.join(root, 'resources/css');

    let hasCssRoot = false;
    try {
        hasCssRoot = fs.statSync(cssRoot).isDirectory()
    } catch {}

    if (hasCssRoot) {
        let ready = false;
        try {
            ready = Boolean(themeWatchListener || inspectThemes({repoRoot: root})?.ready)
        } catch {}

        if (ready) {
            const listener = themeWatchListener ?? createThemeWatchListener({repoRoot: root, logger});

            registerWatcher(cssRoot, (eventType, filename) => {
                if (closed || !filename) return;

                themeBuilds++;
                armNotification();

                Promise.resolve()
                    .then(() => listener(eventType, filename))
                    .then(result => {
                        if (result?.action === 'built' || result?.action === 'removed') {
                            const files = result.built?.length ? result.built : [String(filename)];
                            scheduleNotify('css', files.map(file => path.join('dist/development/css', file)))
                        }
                    })
                    .catch(error => logger.warn?.(`[file-server] theme watch failed: ${error.message}`))
                    .finally(() => {
                        themeBuilds--;
                        armNotification()
                    })
            })
        } else {
            logger.warn?.('[file-server] Theme watching is unavailable. Build development themes, then restart the server.')
        }
    }

    const outputRoot = path.join(root, 'dist/development/css');

    let outputReady = false;
    try {
        outputReady = fs.statSync(outputRoot).isDirectory() &&
            fs.realpathSync(outputRoot) === path.join(fs.realpathSync(root), 'dist/development/css')
    } catch {} // No generated styles exist yet.

    if (outputReady) {
        registerWatcher(outputRoot, (_eventType, filename) => {
            if (closed || themeBuilds || shouldIgnoreWatchPath(filename)) return;

            if (CSS_EXTENSIONS.has(path.extname(String(filename)).toLowerCase())) {
                scheduleNotify('css', [path.relative(root, path.join(outputRoot, String(filename)))])
            }
        })
    }

    for (const dir of resolveAppWatchDirs(root, spaRoot)) {
        registerWatcher(dir, (_eventType, filename) => {
            if (closed || shouldIgnoreWatchPath(filename) || isCompiledDistributionPath(String(filename))) return;

            const ext  = path.extname(String(filename)).toLowerCase(),
                  type = CSS_EXTENSIONS.has(ext) ? 'css' : 'reload';

            scheduleNotify(type, [path.relative(root, path.join(dir, String(filename)))])
        })
    }

    return {
        watchedDirs,

        close() {
            if (closed) return;
            closed = true;

            if (timer) {
                clearTimeout(timer);
                timer = null
            }

            pending.css.clear();
            pending.reload.clear();

            for (const watcher of watchers) {
                try {
                    watcher.close()
                } catch {}
            }

            watchers.length = 0
        }
    }
}
