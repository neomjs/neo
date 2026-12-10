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
    const candidates = [path.join(root, 'apps'), path.join(root, 'src')];

    if (spaRoot) {
        candidates.push(path.join(root, spaRoot))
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
 * @summary Watches project theme CSS (`resources/css`) and app/source files (`apps/`, `src/`, and
 * `spaRoot` if outside them). Theme CSS edits are rebuilt incrementally via `watchThemes` before
 * emitting a `'css'` notification; direct `.css` edits under app directories emit `'css'` after a
 * short debounce, and source/HTML/JSON edits emit `'reload'`.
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
          watchedDirs = [];

    let closed       = false,
        pendingFiles = new Set(),
        pendingType  = null,
        timer        = null;

    function flush() {
        timer = null;

        if (closed || !pendingType) return;

        const type  = pendingType,
              files = [...pendingFiles];

        pendingType = null;
        pendingFiles.clear();

        onNotify?.({type, files})
    }

    function scheduleNotify(type, file) {
        if (closed) return;

        // A full reload supersedes a CSS-only refresh in the same debounce window.
        pendingType = pendingType === 'reload' || type === 'reload' ? 'reload' : 'css';
        pendingFiles.add(file);

        if (timer) clearTimeout(timer);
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

                Promise.resolve(listener(eventType, filename)).then(result => {
                    if (closed) return;

                    if (result && (result.action === 'built' || result.action === 'removed')) {
                        onNotify?.({
                            type : 'css',
                            files: result.built?.length ? result.built : [String(filename)]
                        })
                    }
                }).catch(error => {
                    logger.warn?.(`[file-server] theme watch failed: ${error.message}`)
                })
            })
        }
    }

    for (const dir of resolveAppWatchDirs(root, spaRoot)) {
        registerWatcher(dir, (_eventType, filename) => {
            if (closed || shouldIgnoreWatchPath(filename)) return;

            const ext  = path.extname(String(filename)).toLowerCase(),
                  type = CSS_EXTENSIONS.has(ext) ? 'css' : 'reload';

            scheduleNotify(type, path.relative(root, path.join(dir, String(filename))))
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

            pendingFiles.clear();
            pendingType = null;

            for (const watcher of watchers) {
                try {
                    watcher.close()
                } catch {}
            }

            watchers.length = 0
        }
    }
}
