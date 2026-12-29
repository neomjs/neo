/* global EventSource */
import {spawn}                                                                                 from 'node:child_process';
import fs                                                                                      from 'node:fs';
import http                                                                                    from 'node:http';
import net                                                                                     from 'node:net';
import os                                                                                      from 'node:os';
import path                                                                                    from 'node:path';
import {pipeline}                                                                              from 'node:stream';
import {Command}                                                                               from 'commander';
import {getEngineReleaseNotesRoot}                                                             from './contentRoot.mjs';
import {createDevelopmentThemeFreshness}                                                       from './developmentThemeFreshness.mjs';
import {createDevWatcher, isCompiledDistributionPath}                                          from './devWatcher.mjs';
import isEntryModule                                                                           from './isEntryModule.mjs';
import {isManagedRoutePath, isNamedRoutePath, normalizeRoutePathname, STATIC_ASSET_EXTENSIONS} from '../../src/util/Route.mjs';
import {recordGestures}                                                                        from '../../test/playwright/gestureRecorder.mjs';

/**
 * @module buildScripts/util/fileServer
 * @summary The development server behind `npm run server-start`: it serves the working directory as
 * files, the way dev mode loads them, with no bundler in between.
 *
 * `.mjs` and `.wasm` go out with their MIME types, ranges are honored, a directory answers with its
 * `index.html` or else a listing, and the engine's release notes are served at their own dot-path
 * while every other dot-path stays closed (`.git`, `.env`). The development-theme freshness check
 * warns when served CSS trails its sources.
 * Pathname apps opt into shell fallback through their on-disk neo-config.json. An optional
 * package.json neo.spaRoot mounts an app at '/' in either router mode (deep paths stay pathname-only),
 * with --spa-root and --no-spa-root overriding it and a startup warning when its index.html lacks <base href>.
 * Static files and missing asset requests keep their normal file-server behavior. The opt-in reload
 * client is injected only into development HTML. Gesture recording uses its own opt-in injection.
 *
 * It listens on every interface, so a phone on the LAN reaches it by an IP the startup log lists, and
 * answers only a `Host` that is an IP literal, `localhost` or a `*.localhost` name, as the webpack dev
 * server's `allowedHosts: 'auto'` did: a page on any other name could rebind that name to this machine.
 *
 * `--record-gestures <file>` serves a phone session: every HTML page gets `recordGestures` inlined
 * first, and each trace a page finishes is appended to `<file>` as one JSON line, a replay fixture
 * candidate. The file must lie outside the served root, so a raw recording is never served or committed;
 * its missing directories are created.
 *
 * Port: `--port`, else `PORT` (how an agent seat's launcher tells the server its port), and a taken
 * one fails loudly. With neither, 8080 and up, as the webpack dev server did.
 */

export const DEFAULT_PORT = 8080;

// Where a recording page POSTs its traces, and the largest trace accepted:
// a 30 s two-contact gesture at 120 Hz is about 0.4 MB.
const GESTURE_TRACE_PATH  = '/__gesture-traces',
      GESTURE_TRACE_BYTES = 1024 * 1024;

export const DEV_RELOAD_PATH        = '/__neo-dev-reload',
             DEV_RELOAD_CLIENT_PATH = '/__neo-dev-reload/client.js';

const DEV_RELOAD_NOTICE_PATH = '/__neo-dev-reload/notice.css',
      DEV_RELOAD_NOTICE_CSS  = `#neo-dev-reload-notice {
    position: fixed;
    inset-inline: 1rem;
    inset-block-end: 1rem;
    z-index: 2147483647;
    max-width: 40rem;
    margin-inline: auto;
    padding: .75rem 1rem;
    color: CanvasText;
    background: Canvas;
    border: 1px solid CanvasText;
    border-radius: .375rem;
    font: 14px/1.4 system-ui, sans-serif;
    pointer-events: none;
}`;

/**
 * @summary In-browser live-reload client injected into served HTML pages when `autoRefresh` is enabled.
 * CSS commits refresh same-origin links in place. A Neo entry waits for its App Worker to authorize source reload.
 *
 * A browser opens six connections to one address at most, and a stream keeps one for good. So all windows share a
 * single stream: the one that gets the lock opens it and passes each event on, and once it is gone, the next one
 * takes over. Web Locks need a secure context. On a page without them, like a phone that opens the server over the
 * network, each window opens its own stream.
 * @param {Object} config
 * @param {String} config.endpoint SSE endpoint path.
 * @param {String} [config.noticeStyles] Same-origin stylesheet for the held-source notice.
 */
export function devReloadClient({endpoint, noticeStyles}) {
    if (typeof EventSource !== 'function') return;

    const {locks}            = navigator,
          windows            = locks && new BroadcastChannel(endpoint),
          pendingByCanonical = new Map();

    let revision  = 0,
        reloading = false;

    function reload() {
        if (reloading) return;

        reloading = true;
        window.location.reload()
    }

    function showNotice() {
        if (!document.body) {
            document.addEventListener('DOMContentLoaded', showNotice, {once: true});
            return
        }

        const id = 'neo-dev-reload-notice';

        if (document.getElementById(id)) return;

        const sheet  = document.createElement('link'),
              notice = document.createElement('div');

        sheet.rel = 'stylesheet';
        sheet.href = noticeStyles;
        document.head.append(sheet);
        notice.id = id;
        notice.setAttribute('role', 'status');
        document.body.append(notice);
        notice.textContent = 'Source changed. CSS updates continue. Save your work, close every window on this development worker, then reopen the app.'
    }

    const bridge = document.currentScript?.hasAttribute('data-neo-dev-app')
        ? (globalThis.neoDevRefresh = {reload, requestSourceReload: null})
        : null;

    const refreshStylesheets = () => {
        const baseUri = document.baseURI || window.location.href,
              seen    = new Set();

        for (const link of [...document.querySelectorAll('link[rel="stylesheet"]')]) {
            if (link.hasAttribute?.('data-neo-reload-pending')) continue;

            const rawHref = link.getAttribute('data-neo-canonical-href') || link.getAttribute('href');
            if (!rawHref) continue;

            let canonicalUrl;
            try {
                canonicalUrl = new URL(rawHref, baseUri)
            } catch {
                continue
            }
            if (canonicalUrl.origin !== window.location.origin) continue;

            canonicalUrl.searchParams.delete('_neo_reload');
            const canonical = canonicalUrl.href;

            if (seen.has(canonical)) continue;
            seen.add(canonical);

            const previousPending = pendingByCanonical.get(canonical);
            if (previousPending) {
                previousPending.remove()
            }

            const nextUrl = new URL(canonical);
            nextUrl.searchParams.set('_neo_reload', `${Date.now()}-${++revision}`);

            const next = link.cloneNode();
            next.setAttribute('data-neo-canonical-href', canonical);
            next.setAttribute('data-neo-reload-pending', '1');
            next.href = nextUrl.href;

            pendingByCanonical.set(canonical, next);

            next.addEventListener('load', () => {
                if (pendingByCanonical.get(canonical) !== next) {
                    next.remove();
                    return
                }
                pendingByCanonical.delete(canonical);
                next.removeAttribute('data-neo-reload-pending');
                link.remove()
            }, {once: true});

            next.addEventListener('error', () => {
                if (pendingByCanonical.get(canonical) === next) {
                    pendingByCanonical.delete(canonical)
                }
                next.remove()
            }, {once: true});

            link.after(next)
        }
    };

    async function refreshSource() {
        if (!bridge) return reload();

        try {
            if (await bridge.requestSourceReload?.() === true) return
        } catch { /* The Neo runtime may still be starting or a window may have disconnected. */ }

        showNotice()
    }

    const onSave = {css: refreshStylesheets, reload: refreshSource};

    // Settles when this window goes away, which gives the lock to the next one
    const openStream = () => new Promise(resolve => {
        const source = new EventSource(endpoint);

        Object.entries(onSave).forEach(([type, refresh]) => {
            source.addEventListener(type, () => {
                windows?.postMessage(type);
                refresh()
            })
        });

        window.addEventListener('pagehide', () => {
            source.close();
            resolve()
        }, {once: true})
    });

    if (locks) {
        windows.onmessage = ({data}) => onSave[data]();
        locks.request(endpoint, openStream)
    } else {
        openStream()
    }
}

const MIME_TYPES = {
    '.css'  : 'text/css; charset=utf-8',
    '.gif'  : 'image/gif',
    '.glb'  : 'model/gltf-binary',
    '.html' : 'text/html; charset=utf-8',
    '.ico'  : 'image/x-icon',
    '.jpeg' : 'image/jpeg',
    '.jpg'  : 'image/jpeg',
    '.js'   : 'text/javascript; charset=utf-8',
    '.json' : 'application/json; charset=utf-8',
    '.jsonl': 'application/x-ndjson; charset=utf-8',
    '.map'  : 'application/json; charset=utf-8',
    '.md'   : 'text/markdown; charset=utf-8',
    '.mjs'  : 'text/javascript; charset=utf-8',
    '.mp3'  : 'audio/mpeg',
    '.mp4'  : 'video/mp4',
    '.otf'  : 'font/otf',
    '.pdf'  : 'application/pdf',
    '.png'  : 'image/png',
    '.scss' : 'text/x-scss; charset=utf-8',
    '.svg'  : 'image/svg+xml',
    '.ttf'  : 'font/ttf',
    '.txt'  : 'text/plain; charset=utf-8',
    '.wasm' : 'application/wasm',
    '.webm' : 'video/webm',
    '.webp' : 'image/webp',
    '.woff' : 'font/woff',
    '.woff2': 'font/woff2',
    '.xml'  : 'application/xml; charset=utf-8',
    '.yaml' : 'text/yaml; charset=utf-8',
    '.yml'  : 'text/yaml; charset=utf-8'
};

/**
 * @summary The `Content-Type` a file is served with; `application/octet-stream` when its extension is unknown.
 * @param {String} file
 * @returns {String}
 */
export const contentType = file => MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';

/**
 * @summary Whether a `Host` header names this machine: an IP literal, `localhost` or a `*.localhost` name.
 * @param {String} [host] The header, with or without its port; an IPv6 literal in brackets.
 * @returns {Boolean}
 */
export function isAllowedHost(host = '') {
    const hostname = (host.startsWith('[') ? host.slice(1, host.indexOf(']')) : host.replace(/:\d*$/, '')).toLowerCase();

    return hostname === 'localhost' || hostname.endsWith('.localhost') || net.isIP(hostname) !== 0
}

/**
 * @summary The URLs a phone on the same network opens the server at: one per non-internal IPv4 address.
 * @param {Number} port
 * @param {Object} [interfaces] `os.networkInterfaces()` or a stand-in.
 * @returns {String[]}
 */
export function listLanUrls(port, interfaces = os.networkInterfaces()) {
    return Object.values(interfaces).flat()
        .filter(info => info?.family === 'IPv4' && !info.internal)
        .map(({address}) => `http://${address}:${port}/`)
}

/**
 * @summary Escapes text for HTML element content and attribute values.
 * @param {String} text
 * @returns {String}
 */
const escapeHtml = text => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

/**
 * @summary Returns whether `html` declares an uncommented `<base ... href=>` tag without mutating or sanitizing HTML.
 * @param {String} html
 * @returns {Boolean}
 */
function hasBaseHref(html) {
    let cursor = 0;

    while (cursor < html.length) {
        const comment = html.indexOf('<!--', cursor),
              slice   = html.slice(cursor, comment === -1 ? html.length : comment);

        if (/<base\b[^>]*\bhref\s*=/i.test(slice)) return true;
        if (comment === -1) return false;

        const end = html.indexOf('-->', comment + 4);
        if (end === -1) return false;

        cursor = end + 3
    }

    return false
}

/**
 * @summary Ends a response with a status and a body.
 * @param {http.ServerResponse} response
 * @param {Number} statusCode
 * @param {String} body
 * @param {String} [contentType]
 */
function send(response, statusCode, body, contentType = 'text/plain; charset=utf-8') {
    response.statusCode = statusCode;
    response.setHeader('Content-Type', contentType);
    response.end(body)
}

/**
 * @summary Whether an `If-None-Match` value names a tag. The comparison is weak (RFC 9110 §8.8.3.2):
 * `W/` counts on neither side, and `*` names any file that exists.
 * @param {String} header
 * @param {String} etag
 * @returns {Boolean}
 */
const matchesTag = (header, etag) => header.trim() === '*'
    || (header.match(/(?:W\/)?"[^"]*"/g) ?? []).some(tag => tag.replace(/^W\//, '') === etag.replace(/^W\//, ''));

/**
 * @summary Streams a file, answering conditional and single-range requests. Every response
 * revalidates (`no-cache`), so an edited file is never served stale.
 *
 * `If-None-Match` decides a revalidation alone, and `If-Modified-Since` counts only without it
 * (RFC 9110 §13.2.2). A range under `If-Range` answers the whole current file: a size and a time
 * can repeat across revisions, so both validators are weak, and only a strong one may resume
 * a download without joining two revisions (§13.1.5).
 * A client that leaves mid-transfer closes the file with its response. A client that has
 * already left opens no file at all.
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 * @param {String} file Absolute path.
 * @param {fs.Stats} stat
 */
function sendFile(request, response, file, stat) {
    // Nobody is left to answer. Opening the file here would leave its stream open with no owner.
    if (response.destroyed) return;

    const {'if-modified-since': since, 'if-none-match': tags, 'if-range': ifRange} = request.headers;

    const etag     = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`,
          modified = Math.floor(stat.mtimeMs / 1000) * 1000, // the precision of Last-Modified, and of a date sent back
          range    = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range?.trim() ?? '');

    let start = 0,
        end   = stat.size - 1;

    response.setHeader('Accept-Ranges', 'bytes');
    response.setHeader('Cache-Control', 'no-cache');
    response.setHeader('Content-Type', contentType(file));
    response.setHeader('ETag', etag);
    response.setHeader('Last-Modified', stat.mtime.toUTCString());

    if (tags ? matchesTag(tags, etag) : modified <= Date.parse(since)) {
        response.statusCode = 304;
        return response.end()
    }

    // A malformed or multi-part range is ignored: the whole file is a valid answer (RFC 9110 §14.2)
    if (!ifRange && range && (range[1] || range[2])) {
        if (range[1]) {
            start = Number(range[1]);
            end   = range[2] ? Math.min(Number(range[2]), end) : end
        } else {
            start = Math.max(stat.size - Number(range[2]), 0)
        }

        if (start > end) {
            response.setHeader('Content-Range', `bytes */${stat.size}`);
            return send(response, 416, 'Range Not Satisfiable')
        }

        response.statusCode = 206;
        response.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`)
    }

    response.setHeader('Content-Length', end - start + 1);

    if (request.method === 'HEAD' || stat.size === 0) return response.end();

    // An error or a client leaving during the transfer destroys both streams.
    pipeline(fs.createReadStream(file, {start, end}), response, () => {})
}

/**
 * @summary Sends an HTML page with a script inlined right after its doctype, so the script runs before any of the
 * page's own. The page differs from its file, so it is never cached, revalidated or ranged.
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 * @param {String} file Absolute path.
 * @param {String} script A complete `<script>` element.
 */
async function sendWithScript(request, response, file, script) {
    const html    = await fs.promises.readFile(file, 'utf8'),
          doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0].length ?? 0,
          body    = html.slice(0, doctype) + script + html.slice(doctype);

    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Length', Buffer.byteLength(body));
    response.setHeader('Content-Type', contentType(file));
    response.end(request.method === 'HEAD' ? undefined : body)
}

/**
 * @summary Resolves the gesture trace file through the filesystem and refuses one inside a served directory.
 * Both sides are canonical, so a symlink, an alias such as macOS's `/tmp`, or a served root of `/` cannot
 * place it inside unseen. Appends go to the path returned, the one that was checked.
 *
 * Missing directories resolve through their deepest existing ancestor, and are created only once the
 * canonical path has passed the check, so a link into a served root never gets a directory made inside it.
 * @param {String} file
 * @param {String[]} servedRoots Existing directories this server serves.
 * @returns {String}
 */
function resolveTraceFile(file, servedRoots) {
    const target = path.resolve(file),
          // POSIX answers a path below a file with ENOTDIR, Windows with ENOENT: both mean the entry is missing.
          exists = entry => {
              try {
                  return Boolean(fs.lstatSync(entry, {throwIfNoEntry: false}))
              } catch (error) {
                  if (error.code === 'ENOTDIR') return false;
                  throw error
              }
          };

    let existing = target;

    while (!exists(existing) && path.dirname(existing) !== existing) {
        existing = path.dirname(existing)
    }

    const resolved = path.join(fs.realpathSync(existing), path.relative(existing, target)),
          inside   = served => {
              const relative = path.relative(fs.realpathSync(served), resolved);
              return !(relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
          };

    if (servedRoots.some(inside)) {
        throw new Error('--record-gestures needs a file outside the served root, so a recording is never served or committed')
    }

    try {
        fs.mkdirSync(path.dirname(resolved), {recursive: true})
    } catch (error) {
        throw new Error(`--record-gestures cannot create the directory of ${resolved}: ${error.message}`)
    }

    return resolved
}

/**
 * @summary Answers a directory without an `index.html` with a plain listing of links. Dot-entries
 * are left out, as they are never served.
 * @param {http.ServerResponse} response
 * @param {String} directory Absolute path.
 * @param {String} pathname The directory's URL path, with its trailing slash.
 */
async function sendListing(response, directory, pathname) {
    const title   = escapeHtml(decodeURIComponent(pathname)),
          entries = (await fs.promises.readdir(directory, {withFileTypes: true}))
              .filter(entry => !entry.name.startsWith('.'))
              .sort((a, b) => a.name.localeCompare(b.name))
              .map(entry => {
                  const slash = entry.isDirectory() ? '/' : '';
                  return `<li><a href="${encodeURIComponent(entry.name)}${slash}">${escapeHtml(entry.name)}${slash}</a></li>`
              });

    if (pathname !== '/') entries.unshift('<li><a href="../">../</a></li>');

    response.setHeader('Cache-Control', 'no-cache');
    send(response, 200, `<!doctype html><meta charset="utf-8"><title>${title}</title><h1>${title}</h1><ul>${entries.join('')}</ul>`, 'text/html; charset=utf-8')
}

/**
 * @summary Creates the file server for a root. It is not listening yet: see {@link listen}.
 * @param {Object} [options]
 * @param {String} [options.root] The served directory.
 * @param {String|Boolean} [options.spaRoot] Overrides package.json neo.spaRoot; false disables the root mount.
 * @param {Object} [options.freshness] The development-theme check, `{onListening, onRequest}`.
 * @param {String} [options.gestureTraces] Records gestures: the file outside `root` that each served page's traces append to.
 * @param {Boolean|Object} [options.autoRefresh] Watch project CSS and app files and live-reload connected browsers (default `false`; opt-in via `--auto-refresh` in CLI).
 * @returns {http.Server}
 */
export function createFileServer({root = process.cwd(), freshness = createDevelopmentThemeFreshness({root}), gestureTraces, spaRoot, autoRefresh = false} = {}) {
    root = path.resolve(root);
    if (spaRoot === undefined) {
        const manifest = path.join(root, 'package.json');
        if (fs.existsSync(manifest)) spaRoot = JSON.parse(fs.readFileSync(manifest, 'utf8')).neo?.spaRoot
    }
    if (spaRoot !== undefined && spaRoot !== false && (typeof spaRoot !== 'string' || !spaRoot ||
        path.isAbsolute(spaRoot) || spaRoot.includes('\\') || spaRoot.split('/').some(part => part.startsWith('.')))) {
        throw new Error('neo.spaRoot must be a directory relative to the served root')
    }
    const cleanSpaRoot = spaRoot ? spaRoot.replace(/\/+$/, '') : null,
          rootMount    = cleanSpaRoot ? '/' + cleanSpaRoot : null,
          rootIndex    = cleanSpaRoot ? path.join(root, cleanSpaRoot, 'index.html') : null,
          configCache  = new Map();
    if (rootIndex && !fs.statSync(rootIndex).isFile()) {
        throw new Error('neo.spaRoot must contain index.html')
    }
    const releaseNotesRoot = getEngineReleaseNotesRoot(root),
          releaseNotesPath = fs.existsSync(releaseNotesRoot) ? '/' + path.relative(root, releaseNotesRoot).split(path.sep).join('/') : null,
          traceFile        = gestureTraces && resolveTraceFile(gestureTraces, releaseNotesPath ? [root, releaseNotesRoot] : [root]),
          recorder         = traceFile && `<script>(${recordGestures})(${JSON.stringify({sink: GESTURE_TRACE_PATH})})</script>`,
          reloadClients    = new Set();

    /** @summary Decorates eligible HTML, using the resolved shell path through SPA mounts. */
    async function sendPage(request, response, file, stat) {
        if ((recorder || autoRefresh) && path.extname(file).toLowerCase() === '.html') {
            let reloadScript = false;

            if (autoRefresh && !isCompiledDistributionPath(file)) {
                const config = await readConfig(path.dirname(file)).catch(() => undefined);

                if (!['production', 'dist/production', 'dist/esm'].includes(config?.environment)) {
                    const mark = config !== null ? ' data-neo-dev-app' : '';
                    reloadScript = `<script src="${DEV_RELOAD_CLIENT_PATH}"${mark}></script>`
                }
            }

            const scripts = [recorder, reloadScript].filter(Boolean).join('');

            if (scripts) return sendWithScript(request, response, file, scripts)
        }

        return sendFile(request, response, file, stat)
    }

    /**
     * @summary Maps a decoded URL path to a file path, or `null` when the path is not servable: it
     * crosses a dot-segment other than the release notes, or it leaves its base directory.
     * @param {String} decoded
     * @returns {String|null}
     */
    function resolveFile(decoded) {
        const notes = releaseNotesPath && (decoded === releaseNotesPath || decoded.startsWith(releaseNotesPath + '/')),
              base  = notes ? releaseNotesRoot : root,
              parts = (notes ? decoded.slice(releaseNotesPath.length) : decoded).split('/').filter(Boolean);

        if (decoded.includes('\0') || parts.some(part => part.startsWith('.'))) return null;

        const file = path.join(base, ...parts);

        return file === base || file.startsWith(base + path.sep) ? file : null
    }

    /**
     * @summary Reads a candidate mount's config only when its mtime or size changes. Discovery follows the
     * requested path's ancestors, so unrelated apps and installed packages are never recursively scanned.
     * @param {String} directory
     * @returns {Promise<Object|null>}
     */
    async function readConfig(directory) {
        const file = path.join(directory, 'neo-config.json');
        let stat;
        try {stat = await fs.promises.stat(file)} catch (error) {
            if (['ENOENT', 'ENOTDIR'].includes(error.code)) {configCache.delete(file); return null}
            throw error
        }
        const cached = configCache.get(file);
        if (cached?.mtime === stat.mtimeMs && cached.size === stat.size) return cached.value;
        const value = JSON.parse(await fs.promises.readFile(file, 'utf8'));
        configCache.set(file, {mtime: stat.mtimeMs, size: stat.size, value});
        return value
    }

    /**
     * @summary Finds the nearest on-disk app boundary, including hash apps so the root SPA cannot capture them.
     * A hash app directory owns its trailing-slash shell and sub-paths (`/docs/`, `/examples/tree/`, `/docs/...`),
     * while a slashless route (`/docs`, `/examples/tree`, `/examples/dialogs`) yields to `rootMount` only when
     * `rootClaimsPath` is true so non-catalog demos (`/examples/dialog`) keep their native `301` directory redirect.
     * A sub-path which the root app names as its route (`/docs/Neo.grid.Container`) never gets here.
     * @param {String} decoded
     * @param {Boolean} rootClaimsPath
     * @returns {Promise<Object|null>}
     */
    async function findMount(decoded, rootClaimsPath) {
        let mount = decoded.replace(/\/+$/, '') || '/';
        while (true) {
            const directory = resolveFile(mount), config = directory && await readConfig(directory);
            if (config && (config.routerMode === 'pathname' || !rootClaimsPath || mount === '/' || decoded.startsWith(mount + '/'))) {
                return {mount: mount === '/' ? '' : mount, directory, config}
            }
            if (mount === '/') return null;
            mount = path.posix.dirname(mount)
        }
    }

    /**
     * @summary Appends one trace a page of this server POSTed as a line of the trace file. `Origin` must name
     * the request's own host: a page of another origin cannot forge it.
     * @param {http.IncomingMessage} request
     * @param {http.ServerResponse} response
     */
    async function receiveTrace(request, response) {
        if (request.headers.origin !== `http://${request.headers.host}`) {
            return send(response, 403, 'Forbidden: a trace comes from a page of this server')
        }

        const chunks = [];
        let   size   = 0, trace;

        for await (const chunk of request) {
            size += chunk.length;
            if (size > GESTURE_TRACE_BYTES) return send(response, 413, 'Payload Too Large');
            chunks.push(chunk)
        }

        try {trace = JSON.parse(Buffer.concat(chunks).toString('utf8'))} catch {}

        if (typeof trace?.target !== 'string' || !Array.isArray(trace.frames)) {
            return send(response, 400, 'Bad Request: a trace has a target and frames')
        }

        await fs.promises.appendFile(traceFile, JSON.stringify(trace) + '\n');
        console.log(`[file-server] gesture trace on ${trace.target}, ${trace.frames.length} frames: ${traceFile}`);
        response.statusCode = 204;
        response.end()
    }

    /**
     * @param {http.IncomingMessage} request
     * @param {http.ServerResponse} response
     */
    async function serve(request, response) {
        const tracing = traceFile && request.method === 'POST' && request.url === GESTURE_TRACE_PATH;

        if (!tracing && request.method !== 'GET' && request.method !== 'HEAD') {
            response.setHeader('Allow', 'GET, HEAD');
            return send(response, 405, 'Method Not Allowed')
        }

        if (!isAllowedHost(request.headers.host)) {
            return send(response, 403, 'Forbidden: this server answers an IP, localhost or *.localhost')
        }

        if (tracing) return receiveTrace(request, response);

        const url = new URL(request.url, 'http://localhost');

        if (autoRefresh && url.pathname === DEV_RELOAD_CLIENT_PATH) {
            const body = `(${devReloadClient})(${JSON.stringify({endpoint: DEV_RELOAD_PATH, noticeStyles: DEV_RELOAD_NOTICE_PATH})});\n`;
            response.statusCode = 200;
            response.setHeader('Cache-Control', 'no-store');
            response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            response.setHeader('Content-Length', Buffer.byteLength(body));
            response.end(request.method === 'HEAD' ? undefined : body);
            return
        }

        if (autoRefresh && url.pathname === DEV_RELOAD_NOTICE_PATH) {
            response.writeHead(200, {'Cache-Control': 'no-store', 'Content-Type': 'text/css; charset=utf-8'});
            response.end(request.method === 'HEAD' ? undefined : DEV_RELOAD_NOTICE_CSS);
            return
        }

        if (autoRefresh && url.pathname === DEV_RELOAD_PATH) {
            response.writeHead(200, {
                'Cache-Control': 'no-cache',
                'Connection'   : 'keep-alive',
                'Content-Type' : 'text/event-stream; charset=utf-8'
            });
            if (request.method === 'HEAD') return response.end();
            response.write(': connected\n\n');
            reloadClients.add(response);

            const cleanup = () => reloadClients.delete(response);
            request.on('close', cleanup);
            response.on('close', cleanup);
            return
        }

        let file = null, decoded,
            stat;

        freshness.onRequest(url.pathname);

        try {
            decoded = decodeURIComponent(url.pathname);
            file = resolveFile(decoded);
            stat = file && await fs.promises.stat(file)
        } catch {}

        if (!file) return send(response, 404, 'Not Found');

        const rootAlias = rootMount && [rootMount, rootMount + '/', rootMount + '/index.html'].includes(decoded),
              redirect  = pathname => {
                  response.setHeader('Location', pathname + url.search);
                  return send(response, 307, 'Temporary Redirect')
              };

        // Physical files win, except the root app's own shell alias, which must canonicalize to '/'.
        if (!rootAlias && stat?.isFile()) return sendPage(request, response, file, stat);
        if (rootAlias) return redirect('/');

        const rootDirectory  = rootMount ? resolveFile(rootMount) : null,
              rootConfig     = rootDirectory ? await readConfig(rootDirectory) : null,
              isRootRouted   = rootConfig?.routerMode === 'pathname',
              rootClaimsPath = isRootRouted && isManagedRoutePath(url.pathname, rootConfig.routerIgnorePaths),
              rootNamesPath  = isRootRouted && isNamedRoutePath(url.pathname, rootConfig.routerIgnorePaths);

        let app = rootNamesPath ? null : await findMount(decoded, rootClaimsPath);
        if (!app && rootClaimsPath) {
            app = {mount: '', directory: rootDirectory, config: rootConfig}
        }
        if (app?.config.routerMode === 'pathname' && isManagedRoutePath(url.pathname, app.config.routerIgnorePaths, app.mount)) {
            const route = normalizeRoutePathname(url.pathname, app.mount), canonical = app.mount + (route === '/' && app.mount ? '' : route);
            if (canonical !== url.pathname) return redirect(canonical);
            const index = path.join(app.directory, 'index.html'), indexStat = await fs.promises.stat(index).catch(() => null);
            return indexStat?.isFile() ? sendPage(request, response, index, indexStat) : send(response, 404, 'Not Found')
        }
        if (STATIC_ASSET_EXTENSIONS.has(path.posix.extname(decoded).slice(1).toLowerCase())) {
            return send(response, 404, 'Not Found')
        }
        if (rootDirectory && decoded === '/' && !isRootRouted) {
            const index = path.join(rootDirectory, 'index.html'), indexStat = await fs.promises.stat(index).catch(() => null);
            return indexStat?.isFile() ? sendPage(request, response, index, indexStat) : send(response, 404, 'Not Found')
        }

        if (stat?.isDirectory()) {
            if (!url.pathname.endsWith('/')) {
                response.setHeader('Location', url.pathname + '/' + url.search);
                return send(response, 301, 'Moved Permanently')
            }

            const index     = path.join(file, 'index.html'),
                  indexStat = await fs.promises.stat(index).catch(() => null);

            return indexStat?.isFile() ? sendPage(request, response, index, indexStat) : sendListing(response, file, url.pathname)
        }

        return stat?.isFile() ? sendPage(request, response, file, stat) : send(response, 404, 'Not Found')
    }

    const server = http.createServer((request, response) => {
        serve(request, response).catch(() => response.headersSent ? response.destroy() : send(response, 500, 'Internal Server Error'))
    });

    let baseWarned = false,
        devWatcher = null;

    const broadcastReload = ({type, files}) => {
        const payload = `event: ${type}\ndata: ${JSON.stringify({files})}\n\n`;

        for (const client of reloadClients) {
            if (!client.writableEnded) client.write(payload)
        }
    };

    const cleanupAutoRefresh = () => {
        devWatcher?.close();
        devWatcher = null;

        for (const client of reloadClients) {
            if (!client.writableEnded) client.end()
        }

        reloadClients.clear()
    };

    const originalClose = server.close.bind(server);
    server.close = callback => {
        cleanupAutoRefresh();
        return originalClose(callback)
    };

    server.on('close', cleanupAutoRefresh);

    server.on('listening', () => {
        freshness.onListening();
        if (autoRefresh && !devWatcher) {
            devWatcher = createDevWatcher({
                root,
                spaRoot : cleanSpaRoot,
                onNotify: broadcastReload,
                ...(typeof autoRefresh === 'object' ? autoRefresh : {})
            })
        }
        if (rootMount) {
            console.log(`[file-server] spaRoot ${spaRoot} mounted at /`);
            if (!baseWarned) {
                baseWarned = true;
                try {
                    if (!hasBaseHref(fs.readFileSync(rootIndex, 'utf8'))) {
                        console.warn(
                            `[file-server] WARNING: ${cleanSpaRoot}/index.html has no <base href>; ` +
                            `add <base href="${rootMount}/"> so ./neo-config.json and relative assets resolve at /`
                        )
                    }
                } catch {}
            }
        }
    });

    return server
}

/**
 * @summary Starts listening and resolves the bound port. A taken port rejects when `strict`;
 * otherwise the next one is tried.
 * @param {http.Server} server
 * @param {Object} [options]
 * @param {Number} [options.port]
 * @param {Boolean} [options.strict] Whether the port was asked for explicitly.
 * @returns {Promise<Number>}
 */
export function listen(server, {port = DEFAULT_PORT, strict = false} = {}) {
    return new Promise((resolve, reject) => {
        const onError = error => {
            if (error.code === 'EADDRINUSE' && !strict && port < 65535) {
                server.listen(++port)
            } else {
                server.off('listening', onListening);
                reject(error)
            }
        };

        const onListening = () => {
            server.off('error', onError);
            resolve(server.address().port)
        };

        server.on('error', onError);
        server.once('listening', onListening);
        server.listen(port)
    })
}

/**
 * @summary Opens the default browser on a URL, without waiting for it.
 * @param {String} url
 * @param {Object} [options]
 * @param {String} [options.platform]
 * @param {Function} [options.run] `child_process.spawn` or a stand-in.
 */
export function openBrowser(url, {platform = process.platform, run = spawn} = {}) {
    const [command, args, options = {}] =
        platform === 'darwin' ? ['open', [url]] :
        platform === 'win32'  ? ['cmd', ['/c', 'start', '""', `"${url}"`], {windowsVerbatimArguments: true}] :
                                ['xdg-open', [url]];

    const child = run(command, args, {detached: true, stdio: 'ignore', ...options});

    child.on('error', () => console.warn(`[file-server] open ${url} in a browser`));
    child.unref()
}

/**
 * @summary Reads the command line: `--port <n>`, `--open [path]` and `--no-open`, the last flag
 * winning, so `npm run server-start -- --no-open` overrides the script's own `--open`.
 * @param {String[]} [argv]
 * @param {Object} [env]
 * @returns {{autoRefresh?: Boolean, open: (Boolean|String|undefined), port: Number, strict: Boolean, spaRoot?: String|Boolean, gestureTraces?: String}}
 */
export function parseOptions(argv = process.argv, env = process.env) {
    const options = new Command()
              .option('-p, --port <port>', 'the port to listen on; a taken port fails')
              .option('-o, --open [path]', 'open the browser on a path under the served root')
              .option('--no-open', 'do not open the browser')
              .option('--auto-refresh', 'dev refresh: update CSS in place, reload a ready single-window app on source saves')
              .option('--no-auto-refresh', 'turn dev refresh off: no CSS updates or source reloads')
              .option('--spa-root <dir>', 'mount an app directory at / instead of listing the root')
              .option('--no-spa-root', 'disable the package.json root app mount')
              .option('--record-gestures <file>', 'record each served page\'s touch gestures into <file>, outside the served root')
              .parse(argv)
              .opts(),
          explicit = options.port ?? (env.PORT || undefined),
          port     = explicit === undefined ? DEFAULT_PORT : Number(explicit);

    if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`invalid port: ${explicit}`)
    }

    return {open: options.open, port, strict: explicit !== undefined,
        ...(options.autoRefresh === undefined ? {} : {autoRefresh: options.autoRefresh}),
        ...(options.spaRoot === undefined ? {} : {spaRoot: options.spaRoot}),
        ...(options.recordGestures === undefined ? {} : {gestureTraces: options.recordGestures})}
}

/**
 * @summary Serves the working directory and opens the browser on the `--open` path, if any.
 * @param {Object} [options]
 * @param {String[]} [options.argv]
 * @param {Object} [options.env]
 * @param {String} [options.root]
 * @param {Function} [options.opener] {@link openBrowser} or a stand-in.
 * @returns {Promise<http.Server>} The listening server.
 */
export async function main({argv = process.argv, env = process.env, root = process.cwd(), opener = openBrowser} = {}) {
    const {autoRefresh = false, gestureTraces, open, port, strict, spaRoot} = parseOptions(argv, env),
          server                                                           = createFileServer({autoRefresh, gestureTraces, root, spaRoot}),
          bound                                                            = await listen(server, {port, strict}),
          url                                                              = `http://localhost:${bound}/`;
    let lanUrls = [];

    try {
        lanUrls = listLanUrls(bound);
    } catch {
        // LAN enumeration is best-effort; restricted hosts still serve localhost.
    }

    console.log(`[file-server] serving ${root} at ${url}`);
    if (lanUrls.length) console.log(`[file-server] on your network: ${lanUrls.join(', ')}`);
    if (autoRefresh) console.log('[file-server] watching project CSS and app files for live reload');
    if (gestureTraces) console.log(`[file-server] recording the gestures of every served page into ${path.resolve(gestureTraces)}`);

    if (open) opener(new URL(typeof open === 'string' ? open.replace(/^\.?\/+/, '') : '', url).href);

    return server
}

/**
 * @summary The command-line entry: {@link main}, ending the process with one line when the server cannot start.
 *
 * A workspace's own server script passes the app it opens as `open`, so the path stays data no shell parses,
 * and a later `--open <path>` or `--no-open` on the command line still wins.
 * @param {Object} [options]
 * @param {String[]} [options.argv]
 * @param {String} [options.open] The path to open unless the command line says otherwise.
 * @param {Function} [options.opener] {@link openBrowser} or a stand-in.
 * @returns {Promise<http.Server>}
 */
export function run({argv = process.argv, open, opener} = {}) {
    const [node, script, ...flags] = argv;

    return main({argv: open ? [node, script, '--open', open, ...flags] : argv, opener}).catch(error => {
        console.error(`[file-server] ${error.code === 'EADDRINUSE' ? `port ${error.port} is taken: pass --port <n> to use another, or omit --port and PORT to take the next free one` : error.message}`);
        process.exit(1)
    })
}

if (isEntryModule(import.meta.url)) run();
