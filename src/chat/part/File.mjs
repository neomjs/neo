import Button                    from '../../button/Base.mjs';
import Catalog                   from '../../localization/Catalog.mjs';
import Component                 from '../../component/Base.mjs';
import Container                 from '../../container/Base.mjs';
import Dialog                    from '../../dialog/Base.mjs';
import DomEventManager           from '../../manager/DomEvent.mjs';
import Format                    from '../../util/Format.mjs';
import Image                     from '../../component/Image.mjs';
import {isDescriptor, mergeFrom} from '../../core/ConfigSymbols.mjs';

const
    imageExtensions = new Set(['avif', 'bmp', 'gif', 'ico', 'jpeg', 'jpg', 'png', 'svg', 'webp']),
    maxPreviewLines = 20,
    sizeUnits       = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'],
    textExtensions  = new Set([
        'c', 'cc', 'cjs', 'conf', 'cpp', 'css', 'csv', 'env', 'go', 'h', 'hpp', 'htm', 'html',
        'ini', 'java', 'js', 'json', 'jsx', 'kt', 'less', 'log', 'md', 'mjs', 'py', 'rb', 'rs',
        'scss', 'sh', 'sql', 'toml', 'ts', 'tsx', 'tsv', 'txt', 'xhtml', 'xml', 'yaml', 'yml'
    ]),
    textMimeTypes = new Set([
        'application/ecmascript',
        'application/javascript',
        'application/json',
        'application/ld+json',
        'application/sql',
        'application/toml',
        'application/typescript',
        'application/x-javascript',
        'application/x-ndjson',
        'application/x-sh',
        'application/x-yaml',
        'application/xhtml+xml',
        'application/xml'
    ]);

/**
 * @summary Renders a chat message `file` part with safe inline previews, large modal inspection, and downloads.
 *
 * Composes keyed `preview` and `details` children via `[mergeFrom]` slots without overriding `createItems()`,
 * and exposes a deep-merged {@link #viewers} map plus {@link #getViewerConfig} subclass seam so applications
 * can override or extend per-type viewers declaratively.
 *
 * Every built-in viewer enforces content safety regardless of claimed `mimeType`:
 * - Images (including SVG) render solely inside `<img>` elements inside a fixed-height reserved box so list
 *   layout never shifts on load; broken images show the file name and a localized "Not available" fallback.
 * - Text, code, and HTML render solely as escaped plain text (`vdom.text`, never `html`), capped at 20 lines
 *   inline with full viewing inside a modal {@link Neo.dialog.Base} that closes on Escape and returns focus.
 * - PDFs open via an external `rel="noopener noreferrer"` link rather than an embedded frame, falling back to
 *   download when no safe external address exists.
 * - Component-owned `blob:` URLs are created in the App worker (accessible across every window) and revoked
 *   automatically on part change or destruction.
 *
 * @class Neo.chat.part.File
 * @extends Neo.container.Base
 */
class File extends Container {
    /**
     * @member {Object} i18n English defaults and translator context for chat file part labels and actions.
     */
    static i18n = {
        'neo.chat.part.file.close': {
            context: 'Accessible label for closing the large file preview modal',
            default: 'Close'
        },
        'neo.chat.part.file.download': {
            context: 'Action button or link label that downloads a chat file attachment',
            default: 'Download'
        },
        'neo.chat.part.file.imageCounter': {
            context: 'Position indicator in the large image viewer; {index} is 1-based current image, {total} is image count',
            default: '{index} / {total}',
            params : ['index', 'total']
        },
        'neo.chat.part.file.loading': {
            context: 'Status label shown inside the reserved image box before an image finishes loading',
            default: 'Loading preview…'
        },
        'neo.chat.part.file.nextImage': {
            context: 'Accessible button label advancing to the next image in the same message',
            default: 'Next image'
        },
        'neo.chat.part.file.notAvailable': {
            context: 'Fallback status shown when an image attachment cannot be loaded',
            default: 'Not available'
        },
        'neo.chat.part.file.open': {
            context: 'Action button or link label that opens a file preview or external PDF viewer',
            default: 'Open'
        },
        'neo.chat.part.file.openPreview': {
            context: 'Accessible label on the clickable file preview trigger; {name} is the file name',
            default: 'Open {name}',
            params : ['name']
        },
        'neo.chat.part.file.previousImage': {
            context: 'Accessible button label stepping back to the previous image in the same message',
            default: 'Previous image'
        },
        'neo.chat.part.file.truncatedLines': {
            context: 'Caption below a truncated text snippet; {shown} is visible line count, {total} is total line count',
            default: 'Showing first {shown} of {total} lines',
            params : ['shown', 'total']
        },
        'neo.chat.part.file.unnamed': {
            context: 'Fallback display name when a chat file part provides no file name',
            default: 'Untitled file'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.part.File'
         * @protected
         */
        className: 'Neo.chat.part.File',
        /**
         * @member {String} ntype='chat-part-file'
         * @protected
         */
        ntype: 'chat-part-file',
        /**
         * @member {String[]} baseCls=['neo-chat-part-file','neo-container']
         */
        baseCls: ['neo-chat-part-file', 'neo-container'],
        /**
         * Deep-merged configuration overrides applied to the `details` component slot via `[mergeFrom]`.
         * Not reactive; read when children are created.
         * @member {Object|null} detailsConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        detailsConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Keyed composite layout (`preview`, `details`) merged declaratively via `[mergeFrom]`.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                preview: {
                    module     : Container,
                    [mergeFrom]: 'previewConfig',
                    baseCls    : ['neo-chat-part-file-preview', 'neo-container'],
                    hidden     : true,
                    layout     : 'base',
                    weight     : 10
                },
                details: {
                    module     : Component,
                    [mergeFrom]: 'detailsConfig',
                    baseCls    : ['neo-chat-part-file-details'],
                    weight     : 20
                }
            }
        },
        /**
         * Uses base layout so `preview` and `details` size intrinsically via CSS flexbox.
         * @member {Object|String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Opts into locale-provider notifications so sizes and labels update on live locale changes.
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * File message part rendered by this component (`{id, type: 'file', name, mimeType, size, url}`).
         * Uses reference equality without cloning so untouched parts skip redraws cleanly.
         * @member {Object|null} part_={[isDescriptor]: true, blueprint: false, clone: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        part_: {
            [isDescriptor]: true,
            blueprint     : false,
            clone         : 'none',
            isEqual       : (a, b) => a === b,
            value         : null
        },
        /**
         * Deep-merged configuration overrides applied to the `preview` container slot via `[mergeFrom]`.
         * Not reactive; read when children are created.
         * @member {Object|null} previewConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        previewConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Owning message record reference, used to navigate sibling images in the same message.
         * @member {Object|null} record={[isDescriptor]: true, blueprint: false, value: null}
         */
        record: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * Per-type custom viewer configs keyed by exact MIME type (e.g. `'image/png'`) or category
         * (`'image'`, `'text'`, `'pdf'`, `'generic'`). Deep-merged so apps add one viewer and keep the rest.
         * @member {Object} viewers_={[isDescriptor]: true, merge: 'deep', value: {}}
         * @reactive
         */
        viewers_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {}
        }
    }

    /**
     * Currently active large-view modal dialog instance, if open.
     * @member {Neo.dialog.Base|null} #dialog=null
     * @private
     */
    #dialog = null
    /**
     * Active gallery list and index while the image lightbox dialog is open.
     * @member {Object|null} #dialogGallery=null
     * @private
     */
    #dialogGallery = null
    /**
     * Element id that should receive focus when the large-view dialog closes.
     * @member {String|null} #dialogReturnFocusId=null
     * @private
     */
    #dialogReturnFocusId = null
    /**
     * Active image preview component inside `preview` when rendering a built-in image card.
     * @member {Neo.component.Image|null} #imageCmp=null
     * @private
     */
    #imageCmp = null
    /**
     * Load state for the built-in image preview (`'idle'`, `'loading'`, `'loaded'`, `'error'`).
     * @member {String} #imageState='idle'
     * @private
     */
    #imageState = 'idle'
    /**
     * Monotonic generation counter invalidating stale async text fetches across part swaps.
     * @member {Number} #loadGeneration=0
     * @private
     */
    #loadGeneration = 0
    /**
     * Set of App-worker `blob:` URLs allocated by this instance, revoked on part swap or destroy.
     * @member {Set<String>} #ownedBlobUrls=new Set()
     * @private
     */
    #ownedBlobUrls = new Set()
    /**
     * Pending image source deferred until `preview` mounts its capture `load`/`error` listeners.
     * @member {String|null} #pendingImageSrc=null
     * @private
     */
    #pendingImageSrc = null
    /**
     * Resolved display URL for the current part (caller-supplied safe URL or component-owned `blob:` URL).
     * @member {String|null} #resolvedUrl=null
     * @private
     */
    #resolvedUrl = null
    /**
     * Resolved decoded text payload for the current text/code part, or `null` when unavailable/binary.
     * @member {String|null} #textContent=null
     * @private
     */
    #textContent = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {click: me.onOpenClick,     delegate: '.neo-chat-part-file-open',     scope: me},
            {click: me.onDownloadClick, delegate: '.neo-chat-part-file-download', scope: me}
        ])
    }

    /**
     * @summary Revokes prior owned blob URLs, closes any stale modal, and re-renders when {@link #part} changes.
     * @param {Object|null} value    Incoming file part
     * @param {Object|null} oldValue Previous file part
     * @protected
     */
    afterSetPart(value, oldValue) {
        let me = this;

        me.#loadGeneration++;
        me.closeLargeView(false);
        me.revokeOwnedBlobUrls();
        me.#imageState      = 'idle';
        me.#pendingImageSrc = null;
        me.#resolvedUrl     = null;
        me.#textContent     = null;

        if (me.isConstructed) {
            me.syncAll()
        }
    }

    /**
     * @summary Re-reconciles the preview viewer when {@link #viewers} changes at runtime.
     * @param {Object} value    New viewer map
     * @param {Object} oldValue Previous viewer map
     * @protected
     */
    afterSetViewers(value, oldValue) {
        if (oldValue !== undefined && this.isConstructed) {
            this.syncAll()
        }
    }

    /**
     * @summary Closes any open large-view dialog and optionally restores focus to the initiating trigger.
     * @param {Boolean} [restoreFocus=true] True restores DOM focus to the file trigger element
     * @protected
     */
    closeLargeView(restoreFocus=true) {
        let me       = this,
            dialog   = me.#dialog,
            returnId = me.#dialogReturnFocusId;

        me.#dialog              = null;
        me.#dialogGallery       = null;
        me.#dialogReturnFocusId = null;

        if (dialog && !dialog.isDestroying && !dialog.isDestroyed) {
            dialog.close(false)
        }

        if (restoreFocus && returnId) {
            me.focusElement(returnId)
        }
    }

    /**
     * @summary Allocates an App-worker `blob:` URL and registers it for deterministic revocation.
     * @param {Blob} blob Blob payload
     * @returns {String|null}
     * @protected
     */
    createObjectUrl(blob) {
        if (typeof URL?.createObjectURL !== 'function' || !(blob instanceof Blob)) {
            return null
        }

        let url = URL.createObjectURL(blob);

        this.#ownedBlobUrls.add(url);
        return url
    }

    /**
     * @summary Decodes inline `data:` URL payloads into text when safe, returning `null` for binary or non-data URLs.
     * @param {String} url Candidate `data:` URL
     * @returns {String|null}
     * @protected
     */
    decodeDataUrlText(url) {
        if (typeof url !== 'string' || !url.startsWith('data:')) {
            return null
        }

        let commaIndex = url.indexOf(',');

        if (commaIndex === -1) {
            return null
        }

        let meta = url.slice(5, commaIndex).toLowerCase(),
            body = url.slice(commaIndex + 1);

        try {
            if (meta.includes(';base64')) {
                let binary = atob(body),
                    bytes  = new Uint8Array(binary.length),
                    i;

                for (i = 0; i < binary.length; i++) {
                    bytes[i] = binary.charCodeAt(i)
                }

                return new TextDecoder('utf-8', {fatal: false}).decode(bytes)
            }

            return decodeURIComponent(body)
        } catch {
            return null
        }
    }

    /**
     * @summary Closes any active dialog and revokes all component-owned `blob:` URLs before destroying.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        me.#loadGeneration++;
        me.closeLargeView(false);
        me.revokeOwnedBlobUrls();
        me.#imageCmp = null;

        super.destroy(...args)
    }

    /**
     * @summary Loads remote or blob text content asynchronously for text-classified parts without inline text.
     * @param {String} url        Safe URL to fetch
     * @param {Number} generation Expected load generation guarding against stale swaps
     * @returns {Promise<void>}
     * @protected
     */
    async fetchTextPreview(url, generation) {
        let me = this;

        if (typeof fetch !== 'function') {
            return
        }

        try {
            let response = await fetch(url);

            if (!response.ok || me.#loadGeneration !== generation || me.isDestroying || me.isDestroyed) {
                return
            }

            let buffer = await response.arrayBuffer();

            if (me.#loadGeneration !== generation || me.isDestroying || me.isDestroyed) {
                return
            }

            let bytes = new Uint8Array(buffer);

            if (me.isBinaryBytes(bytes)) {
                me.#textContent = null;
                me.syncPreview();
                me.syncDetails();
                return
            }

            let text = new TextDecoder('utf-8', {fatal: false}).decode(bytes);

            if (me.isBinaryContent(text)) {
                me.#textContent = null
            } else {
                me.#textContent = text
            }

            me.syncPreview();
            me.syncDetails()
        } catch {
            // Leave generic details visible when text preview fetch is blocked or unavailable
        }
    }

    /**
     * @summary Mounts direct `load`/`error` listeners on the `<img>` node before applying deferred `src` so
     * instant loads and 404 errors cannot race listener registration.
     * @returns {Promise<void>}
     * @protected
     */
    async flushPendingImageLoad() {
        let me         = this,
            imgCmp     = me.#imageCmp,
            src        = me.#pendingImageSrc,
            generation = me.#loadGeneration;

        if (!imgCmp || imgCmp.isDestroying || imgCmp.isDestroyed || !src || !imgCmp.mounted) {
            return
        }

        me.#pendingImageSrc = null;

        DomEventManager.mountDomListeners(imgCmp);

        // One FIFO Main-thread round-trip guarantees `addDomListener` attached before `img.src` lands
        if (typeof imgCmp.getDomRect === 'function') {
            try {
                await imgCmp.getDomRect(imgCmp.id)
            } catch {
                // Ignore teardown race if window closed mid-mount
            }
        }

        if (
            me.#loadGeneration !== generation
            || me.isDestroying
            || me.isDestroyed
            || me.#imageCmp !== imgCmp
            || imgCmp.isDestroying
            || imgCmp.isDestroyed
        ) {
            return
        }

        imgCmp.src = src
    }

    /**
     * @summary Moves DOM focus back to an element in this component's active window.
     * @param {String} id Target DOM node id
     * @protected
     */
    focusElement(id) {
        if (!id || !Neo.main?.DomAccess?.focus) {
            return
        }

        Neo.main.DomAccess.focus({
            id,
            windowId: this.windowId
        })
    }

    /**
     * @summary Formats a byte count using {@link Neo.util.Format} (`name: 'unit'`) in the component's active locale.
     * @param {Number|null|undefined} bytes Byte size
     * @returns {String}
     * @protected
     */
    formatSize(bytes) {
        if (bytes === null || bytes === undefined || bytes === '') {
            return ''
        }

        let value = Number(bytes);

        if (!Number.isFinite(value) || value < 0) {
            return ''
        }

        let unitIndex = 0;

        while (value >= 1000 && unitIndex < sizeUnits.length - 1) {
            value /= 1000;
            unitIndex++
        }

        return Format.format({
            args     : [sizeUnits[unitIndex], {maximumFractionDigits: unitIndex === 0 ? 0 : 1, unitDisplay: 'short'}],
            component: this,
            name     : 'unit',
            value
        })
    }

    /**
     * @summary Omits internally composed preview/details children from authored blueprints.
     * @returns {undefined}
     * @protected
     */
    getAuthoredItems() {
        return undefined
    }

    /**
     * @summary Classifies a file part into `'image'`, `'text'`, `'pdf'`, or `'generic'`, routing HTML safely to `'text'`.
     * @param {Object|null} part File part object
     * @returns {String}
     * @protected
     */
    getCategory(part) {
        if (!part) {
            return 'generic'
        }

        let me   = this,
            mime = me.getNormalizedMimeType(part),
            ext  = me.getExtension(part.name || part.url || '');

        // HTML is never rendered inside the document; route strictly to escaped plain-text inspection
        if (mime === 'text/html' || mime === 'application/xhtml+xml' || ext === 'html' || ext === 'htm' || ext === 'xhtml') {
            return 'text'
        }

        if (mime === 'image/svg+xml' || ext === 'svg') {
            return me.hasImageSource(part) ? 'image' : 'text'
        }

        if (mime.startsWith('image/') || imageExtensions.has(ext)) {
            return 'image'
        }

        if (mime === 'application/pdf' || ext === 'pdf') {
            return 'pdf'
        }

        if (mime.startsWith('text/') || textMimeTypes.has(mime) || textExtensions.has(ext)) {
            return 'text'
        }

        return 'generic'
    }

    /**
     * @summary Extracts the display file name for a part with localized fallback.
     * @param {Object|null} part File part object
     * @returns {String}
     * @protected
     */
    getDisplayName(part) {
        let name = typeof part?.name === 'string' ? part.name.trim() : '';

        return name.length > 0 ? name : this.t('neo.chat.part.file.unnamed')
    }

    /**
     * @summary Extracts a lowercase file extension (without leading dot) from a file name or URL path.
     * @param {String} input File name or URL
     * @returns {String}
     * @protected
     */
    getExtension(input) {
        if (typeof input !== 'string' || input.length === 0 || input.startsWith('data:') || input.startsWith('blob:')) {
            return ''
        }

        let clean = input.split(/[?#]/)[0],
            dot   = clean.lastIndexOf('.');

        if (dot === -1 || dot === clean.length - 1) {
            return ''
        }

        return clean.slice(dot + 1).toLowerCase()
    }

    /**
     * @summary Returns all image file parts belonging to the owning message record for lightbox arrow navigation.
     * @returns {Object[]}
     * @protected
     */
    getMessageImageParts() {
        let me    = this,
            parts = me.record?.parts;

        if (!Array.isArray(parts)) {
            return me.part ? [me.part] : []
        }

        let images = parts.filter(item => item?.type === 'file' && me.getCategory(item) === 'image');

        return images.length > 0 ? images : (me.part ? [me.part] : [])
    }

    /**
     * @summary Extracts the normalized lowercase media type from `part.mimeType` or a `data:` URL header.
     * @param {Object|null} part File part object
     * @returns {String}
     * @protected
     */
    getNormalizedMimeType(part) {
        let raw = typeof part?.mimeType === 'string' ? part.mimeType.split(';')[0].trim().toLowerCase() : '';

        if (raw) {
            return raw
        }

        if (typeof part?.url === 'string' && part.url.startsWith('data:')) {
            let match = /^data:([^;,]+)/i.exec(part.url);

            if (match) {
                return match[1].trim().toLowerCase()
            }
        }

        return ''
    }

    /**
     * @summary Returns the number of currently active component-owned `blob:` URLs (diagnostic/testing seam).
     * @returns {Number}
     */
    getOwnedBlobUrlCount() {
        return this.#ownedBlobUrls.size
    }

    /**
     * @summary Validates a URL against the safe allowlist, blocking `javascript:`, `vbscript:`, and `file:` schemes.
     * @param {String|null|undefined} url Candidate URL
     * @returns {String|null}
     * @protected
     */
    getSafeUrl(url) {
        if (typeof url !== 'string') {
            return null
        }

        let trimmed = url.trim();

        if (trimmed.length === 0) {
            return null
        }

        if (
            trimmed.startsWith('/')
            || trimmed.startsWith('./')
            || trimmed.startsWith('../')
            || /^https?:\/\//i.test(trimmed)
            || /^blob:/i.test(trimmed)
            || /^data:/i.test(trimmed)
        ) {
            return trimmed
        }

        return null
    }

    /**
     * @summary Resolves the DOM id of the interactive element that opens the large preview and receives focus on close.
     * @returns {String}
     * @protected
     */
    getTriggerId() {
        return `${this.id}__open-trigger`
    }

    /**
     * @summary Resolves a custom viewer component config from {@link #viewers} for `part`, or `null` for built-in previews.
     * Subclasses may override this seam without copying methods.
     * @param {Object|null} part File part object
     * @returns {Object|null}
     * @protected
     */
    getViewerConfig(part) {
        let me      = this,
            viewers = me.viewers;

        if (!part || !Neo.isObject(viewers)) {
            return null
        }

        let mime     = me.getNormalizedMimeType(part),
            category = me.getCategory(part),
            entry    = (mime && viewers[mime]) || viewers[category] || null,
            config;

        if (!entry) {
            return null
        }

        if (Neo.typeOf(entry) === 'NeoClass') {
            config = {module: entry}
        } else if (Neo.isObject(entry)) {
            config = Neo.clone(entry, true, true)
        } else {
            return null
        }

        delete config.id;
        delete config.reference;

        return config
    }

    /**
     * @summary Checks whether a file part carries a usable image source (URL, Blob, bytes, or inline SVG string).
     * @param {Object|null} part File part object
     * @returns {Boolean}
     * @protected
     */
    hasImageSource(part) {
        if (!part) {
            return false
        }

        if (this.getSafeUrl(part.url)) {
            return true
        }

        return part.blob instanceof Blob
            || part.bytes instanceof Uint8Array
            || part.bytes instanceof ArrayBuffer
            || (typeof part.content === 'string' && part.content.length > 0)
    }

    /**
     * @summary Checks whether a raw byte buffer appears to contain non-text binary data.
     * @param {Uint8Array} bytes Raw bytes
     * @returns {Boolean}
     * @protected
     */
    isBinaryBytes(bytes) {
        let sampleLen = Math.min(bytes.length, 4096),
            control   = 0,
            byte, i;

        for (i = 0; i < sampleLen; i++) {
            byte = bytes[i];

            if (byte === 0) {
                return true
            }

            if (byte < 7 || (byte > 14 && byte < 32)) {
                control++
            }
        }

        return sampleLen > 0 && (control / sampleLen) > 0.1
    }

    /**
     * @summary Checks whether a decoded string contains NUL bytes or excessive non-printable control characters.
     * @param {String} text Candidate text content
     * @returns {Boolean}
     * @protected
     */
    isBinaryContent(text) {
        if (typeof text !== 'string') {
            return true
        }

        let sampleLen = Math.min(text.length, 4096),
            control   = 0,
            code, i;

        for (i = 0; i < sampleLen; i++) {
            code = text.charCodeAt(i);

            if (code === 0) {
                return true
            }

            if (code < 7 || (code > 14 && code < 32)) {
                control++
            }
        }

        return sampleLen > 0 && (control / sampleLen) > 0.1
    }

    /**
     * @summary Returns true when a URL is safe to open externally in the browser's PDF viewer (`http:`, `https:`, or relative).
     * Never permits `javascript:`, `data:text/html`, or `data:image/svg+xml` external tab navigation.
     * @param {String|null} url Safe URL
     * @returns {Boolean}
     * @protected
     */
    isSafeExternalPdfUrl(url) {
        if (typeof url !== 'string' || url.length === 0) {
            return false
        }

        if (/^https?:\/\//i.test(url) || url.startsWith('/') || url.startsWith('./') || url.startsWith('../')) {
            return true
        }

        return /^blob:/i.test(url) && this.getNormalizedMimeType(this.part) === 'application/pdf'
    }

    /**
     * @summary Steps to the previous or next sibling image while the large image dialog is open.
     * @param {Number} delta Step offset (`-1` or `+1`)
     * @protected
     */
    navigateDialogImage(delta) {
        let me      = this,
            gallery = me.#dialogGallery,
            dialog  = me.#dialog;

        if (!gallery || !dialog || dialog.isDestroying || dialog.isDestroyed || gallery.items.length <= 1) {
            return
        }

        let len = gallery.items.length;

        gallery.index = (gallery.index + delta + len) % len;
        me.syncDialogImage()
    }

    /**
     * @summary Synchronizes initial preview and details once construction configs settle.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        this.syncAll()
    }

    /**
     * @summary Handles Escape/Arrow navigation keys inside the open large-view modal dialog.
     * @param {Object} data Keydown payload
     * @protected
     */
    onDialogKeyDown(data) {
        if (data.key === 'ArrowRight') {
            this.navigateDialogImage(1)
        } else if (data.key === 'ArrowLeft') {
            this.navigateDialogImage(-1)
        }
    }

    /**
     * @summary Downloads held content through {@link Neo.main.addon.FileDownload} in the component's current window.
     * @param {Object} data Click event payload
     * @returns {Promise<Boolean>}
     * @protected
     */
    async onDownloadClick(data) {
        let me   = this,
            part = me.part;

        if (!part) {
            return false
        }

        let content = me.resolveDownloadContent(part);

        if (content === null) {
            return false
        }

        let addon = await Neo.currentWorker?.getAddon?.('FileDownload', me.windowId);

        if (!addon || typeof addon.saveText !== 'function') {
            return false
        }

        let mimeType = me.getNormalizedMimeType(part) || 'application/octet-stream';

        await addon.saveText({
            content,
            fileName: me.getDisplayName(part),
            mimeType,
            windowId: me.windowId
        });

        return true
    }

    /**
     * @summary Transitions the image preview into its broken-image fallback ("Not available") on `error`.
     * @protected
     */
    onImageError() {
        let me = this;

        if (me.isDestroying || me.isDestroyed || me.#imageState === 'error') {
            return
        }

        me.#imageState = 'error';
        me.toggleCls('neo-loading', false);
        me.toggleCls('neo-broken', true);
        me.syncPreview()
    }

    /**
     * @summary Marks the image preview loaded when the underlying `<img>` finishes decoding.
     * @protected
     */
    onImageLoad() {
        let me = this;

        if (me.isDestroying || me.isDestroyed || me.#imageState === 'loaded') {
            return
        }

        me.#imageState = 'loaded';
        me.toggleCls('neo-loading', false);
        me.toggleCls('neo-broken', false)
    }

    /**
     * @summary Re-renders localized labels and formatted file sizes on live locale switches.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncPreview();
            me.syncDetails();
            me.syncDialogImage()
        }
    }

    /**
     * @summary Opens the large modal preview for image or text/code parts.
     * @protected
     */
    onOpenClick() {
        this.openLargeView()
    }

    /**
     * @summary Opens a modal {@link Neo.dialog.Base} in the current window showing the full image gallery or full text.
     * @protected
     */
    openLargeView() {
        let me       = this,
            part     = me.part,
            category = me.getCategory(part);

        if (!part || (category !== 'image' && category !== 'text')) {
            return
        }

        if (category === 'image' && me.#imageState === 'error') {
            return
        }

        if (category === 'text' && typeof me.#textContent !== 'string') {
            return
        }

        me.closeLargeView(false);

        let returnFocusId = me.getTriggerId();

        me.#dialogReturnFocusId = returnFocusId;

        if (category === 'image') {
            let items = me.getMessageImageParts(),
                index = items.findIndex(item => item === part || (part.id && item.id === part.id));

            me.#dialogGallery = {
                index: index >= 0 ? index : 0,
                items
            };

            let currentUrl = me.resolvePartUrl(items[me.#dialogGallery.index], true),
                multi      = items.length > 1,
                counter    = me.t('neo.chat.part.file.imageCounter', {
                    index: me.#dialogGallery.index + 1,
                    total: items.length
                });

            me.#dialog = Neo.create(Dialog, {
                appName    : me.appName,
                closeAction: 'close',
                cls        : ['neo-chat-part-file-dialog', 'neo-chat-part-file-dialog-image'],
                draggable  : false,
                modal      : true,
                resizable  : false,
                title      : me.getDisplayName(items[me.#dialogGallery.index]),
                trapFocus  : true,
                windowId   : me.windowId,

                domListeners: [{
                    keydown: me.onDialogKeyDown,
                    scope  : me
                }],

                listeners: {
                    close: () => {
                        let targetId = me.#dialogReturnFocusId;

                        me.#dialog              = null;
                        me.#dialogGallery       = null;
                        me.#dialogReturnFocusId = null;
                        me.focusElement(targetId)
                    }
                },

                items: [{
                    module : Container,
                    baseCls: ['neo-chat-part-file-lightbox-stage', 'neo-container'],
                    layout : 'base',
                    items  : [{
                        module   : Image,
                        alt      : me.getDisplayName(items[me.#dialogGallery.index]),
                        cls      : ['neo-chat-part-file-lightbox-image'],
                        reference: 'lightbox-image',
                        src      : currentUrl
                    }]
                }, ...(multi ? [{
                    module : Container,
                    baseCls: ['neo-chat-part-file-lightbox-nav', 'neo-container'],
                    layout : {align: 'center', ntype: 'hbox', pack: 'center'},
                    items  : [{
                        module   : Button,
                        ariaLabel: me.t('neo.chat.part.file.previousImage'),
                        cls      : ['neo-chat-part-file-nav-prev'],
                        handler  : () => me.navigateDialogImage(-1),
                        text     : me.t('neo.chat.part.file.previousImage'),
                        ui       : 'secondary'
                    }, {
                        module   : Component,
                        baseCls  : ['neo-chat-part-file-nav-counter'],
                        reference: 'lightbox-counter',
                        text     : counter
                    }, {
                        module   : Button,
                        ariaLabel: me.t('neo.chat.part.file.nextImage'),
                        cls      : ['neo-chat-part-file-nav-next'],
                        handler  : () => me.navigateDialogImage(1),
                        text     : me.t('neo.chat.part.file.nextImage'),
                        ui       : 'secondary'
                    }]
                }] : [])]
            });

            return
        }

        me.#dialog = Neo.create(Dialog, {
            appName    : me.appName,
            closeAction: 'close',
            cls        : ['neo-chat-part-file-dialog', 'neo-chat-part-file-dialog-text'],
            draggable  : false,
            modal      : true,
            resizable  : false,
            title      : me.getDisplayName(part),
            trapFocus  : true,
            windowId   : me.windowId,

            listeners: {
                close: () => {
                    let targetId = me.#dialogReturnFocusId;

                    me.#dialog              = null;
                    me.#dialogReturnFocusId = null;
                    me.focusElement(targetId)
                }
            },

            items: [{
                module : Component,
                baseCls: ['neo-chat-part-file-dialog-code'],
                vdom   : {
                    tag: 'pre',
                    cn : [{
                        tag : 'code',
                        text: me.#textContent
                    }]
                }
            }]
        })
    }

    /**
     * @summary Resolves in-memory content suitable for {@link Neo.main.addon.FileDownload#saveText}, or `null` when URL-only.
     * @param {Object|null} part File part object
     * @returns {Blob|Uint8Array|ArrayBuffer|String|null}
     * @protected
     */
    resolveDownloadContent(part) {
        if (!part) {
            return null
        }

        if (part.blob instanceof Blob || part.bytes instanceof Uint8Array || part.bytes instanceof ArrayBuffer) {
            return part.blob || part.bytes
        }

        if (typeof part.content === 'string') {
            return part.content
        }

        if (typeof part.text === 'string') {
            return part.text
        }

        return null
    }

    /**
     * @summary Resolves inline or data-URL text synchronously, flagging binary payloads as non-text.
     * @param {Object|null} part File part object
     * @returns {String|null}
     * @protected
     */
    resolveInlineText(part) {
        if (!part) {
            return null
        }

        let raw = typeof part.content === 'string'
            ? part.content
            : typeof part.text === 'string'
                ? part.text
                : this.decodeDataUrlText(part.url);

        if (typeof raw !== 'string') {
            return null
        }

        return this.isBinaryContent(raw) ? null : raw
    }

    /**
     * @summary Resolves a safe display URL for `part`, allocating a tracked App-worker `blob:` URL when needed.
     * @param {Object|null} part                File part object
     * @param {Boolean}     [allowBlobCreate=true] True permits creating a tracked `blob:` URL from inline binary/Blob data
     * @returns {String|null}
     * @protected
     */
    resolvePartUrl(part, allowBlobCreate=true) {
        if (!part) {
            return null
        }

        let me      = this,
            safeUrl = me.getSafeUrl(part.url);

        if (safeUrl) {
            return safeUrl
        }

        if (!allowBlobCreate) {
            return null
        }

        let mime = me.getNormalizedMimeType(part) || 'application/octet-stream';

        if (part.blob instanceof Blob) {
            return me.createObjectUrl(part.blob)
        }

        if (part.bytes instanceof Uint8Array || part.bytes instanceof ArrayBuffer) {
            return me.createObjectUrl(new Blob([part.bytes], {type: mime}))
        }

        if (typeof part.content === 'string' && part.content.length > 0 && (mime === 'image/svg+xml' || me.getExtension(part.name || '') === 'svg')) {
            return me.createObjectUrl(new Blob([part.content], {type: 'image/svg+xml'}))
        }

        return null
    }

    /**
     * @summary Revokes a single `blob:` URL via `URL.revokeObjectURL`. Subclasses/tests may override this seam.
     * @param {String} url Blob URL to revoke
     * @protected
     */
    revokeObjectUrl(url) {
        if (typeof URL?.revokeObjectURL === 'function') {
            URL.revokeObjectURL(url)
        }
    }

    /**
     * @summary Revokes every `blob:` URL created by this instance and clears the ownership ledger.
     * @protected
     */
    revokeOwnedBlobUrls() {
        let me = this;

        if (me.#ownedBlobUrls.size === 0) {
            return
        }

        for (let url of me.#ownedBlobUrls) {
            me.revokeObjectUrl(url)
        }

        me.#ownedBlobUrls.clear()
    }

    /**
     * @summary Reconciles resolved payload, preview content, and metadata/actions for the current {@link #part}.
     * @protected
     */
    syncAll() {
        let me       = this,
            part     = me.part,
            category = me.getCategory(part);

        me.#resolvedUrl = me.resolvePartUrl(part, true);
        me.#textContent = category === 'text' ? me.resolveInlineText(part) : null;

        me.toggleCls('neo-broken', false);
        me.toggleCls('neo-loading', false);

        me.syncPreview();
        me.syncDetails();

        if (
            category === 'text'
            && me.#textContent === null
            && me.#resolvedUrl
            && !me.#resolvedUrl.startsWith('data:')
            && !me.getViewerConfig(part)
        ) {
            me.fetchTextPreview(me.#resolvedUrl, me.#loadGeneration)
        }
    }

    /**
     * @summary Synchronizes the metadata row (file name, MIME type, localized size) and safe actions inside `details`.
     * @protected
     */
    syncDetails() {
        let me      = this,
            details = me.getReference('details'),
            part    = me.part;

        if (!details || details.isDestroying || details.isDestroyed) {
            return
        }

        let root = details.getVdomRoot();

        if (!part) {
            root.cn = [];
            details.update();
            return
        }

        let category      = me.getCategory(part),
            name          = me.getDisplayName(part),
            mime          = me.getNormalizedMimeType(part),
            sizeText      = me.formatSize(part.size),
            metaParts     = [mime, sizeText].filter(Boolean),
            actions       = [],
            hasInlineSave = me.resolveDownloadContent(part) !== null,
            canOpenDialog = (category === 'image' && me.#imageState !== 'error' && Boolean(me.#resolvedUrl))
                || (category === 'text' && typeof me.#textContent === 'string'),
            canOpenPdf      = category === 'pdf' && me.isSafeExternalPdfUrl(me.#resolvedUrl),
            hasPreviewBtn   = category === 'image' && me.#imageState !== 'error' && Boolean(me.#resolvedUrl) && !me.getViewerConfig(part),
            triggerId       = me.getTriggerId();

        if (canOpenDialog) {
            let openBtn = {
                tag : 'button',
                cls : ['neo-chat-part-file-action', 'neo-chat-part-file-open'],
                text: me.t('neo.chat.part.file.open'),
                type: 'button'
            };

            if (!hasPreviewBtn) {
                openBtn.id = triggerId
            }

            actions.push(openBtn)
        } else if (canOpenPdf) {
            actions.push({
                tag   : 'a',
                cls   : ['neo-chat-part-file-action', 'neo-chat-part-file-external'],
                href  : me.#resolvedUrl,
                rel   : 'noopener noreferrer',
                target: '_blank',
                text  : me.t('neo.chat.part.file.open')
            })
        }

        if (hasInlineSave) {
            actions.push({
                tag : 'button',
                cls : ['neo-chat-part-file-action', 'neo-chat-part-file-download'],
                text: me.t('neo.chat.part.file.download'),
                type: 'button'
            })
        } else if (me.#resolvedUrl) {
            actions.push({
                tag     : 'a',
                cls     : ['neo-chat-part-file-action'],
                download: name,
                href    : me.#resolvedUrl,
                rel     : 'noopener noreferrer',
                text    : me.t('neo.chat.part.file.download')
            })
        }

        root.cn = [
            {cls: ['neo-chat-part-file-meta'], cn: [
                {tag: 'span', cls: ['neo-chat-part-file-name'], text: name},
                ...(metaParts.length > 0 ? [{
                    tag : 'span',
                    cls : ['neo-chat-part-file-info'],
                    text: metaParts.join(' · ')
                }] : [])
            ]},
            ...(actions.length > 0 ? [{cls: ['neo-chat-part-file-actions'], cn: actions}] : [])
        ];

        details.update()
    }

    /**
     * @summary Updates the active image lightbox dialog's title, image source, and counter after navigation or locale changes.
     * @protected
     */
    syncDialogImage() {
        let me      = this,
            dialog  = me.#dialog,
            gallery = me.#dialogGallery;

        if (!dialog || dialog.isDestroying || dialog.isDestroyed || !gallery) {
            return
        }

        let current    = gallery.items[gallery.index],
            imgCmp     = dialog.getReference('lightbox-image'),
            counterCmp = dialog.getReference('lightbox-counter'),
            name       = me.getDisplayName(current),
            url        = me.resolvePartUrl(current, true);

        dialog.title = name;

        if (imgCmp) {
            imgCmp.set({
                alt: name,
                src: url
            })
        }

        if (counterCmp) {
            counterCmp.text = me.t('neo.chat.part.file.imageCounter', {
                index: gallery.index + 1,
                total: gallery.items.length
            })
        }
    }

    /**
     * @summary Rebuilds the `preview` container for custom viewers, fixed-box images, or 20-line plain-text snippets.
     * @protected
     */
    syncPreview() {
        let me      = this,
            preview = me.getReference('preview'),
            part    = me.part;

        if (!preview || preview.isDestroying || preview.isDestroyed) {
            return
        }

        me.#imageCmp        = null;
        me.#pendingImageSrc = null;

        if (preview.items.length > 0) {
            preview.removeAll(true, true)
        }

        if (!part) {
            preview.hidden = true;
            return
        }

        let customConfig = me.getViewerConfig(part);

        if (customConfig) {
            customConfig.part   = part;
            customConfig.record = me.record;

            preview.insert(0, customConfig, true);
            preview.hidden      = false;
            preview.updateDepth = -1;
            preview.update();
            return
        }

        let category = me.getCategory(part),
            name     = me.getDisplayName(part);

        if (category === 'image') {
            if (me.#imageState === 'error' || !me.#resolvedUrl) {
                me.#imageState = 'error';
                me.toggleCls('neo-loading', false);
                me.toggleCls('neo-broken', true);

                preview.insert(0, {
                    module : Component,
                    baseCls: ['neo-chat-part-file-image-fallback'],
                    vdom   : {
                        cn: [
                            {tag: 'span', cls: ['neo-chat-part-file-fallback-name'],   text: name},
                            {tag: 'span', cls: ['neo-chat-part-file-fallback-status'], text: me.t('neo.chat.part.file.notAvailable')}
                        ]
                    }
                }, true);

                preview.hidden      = false;
                preview.updateDepth = -1;
                preview.update();
                return
            }

            let immediateSrc = Boolean(Neo.config.unitTestMode);

            if (me.#imageState === 'idle') {
                me.#imageState = 'loading';
                me.toggleCls('neo-loading', true)
            }

            let trigger = preview.insert(0, {
                module : Container,
                baseCls: ['neo-chat-part-file-image-trigger', 'neo-chat-part-file-open'],
                id     : me.getTriggerId(),
                layout : 'base',
                vdom   : {
                    tag         : 'button',
                    'aria-label': me.t('neo.chat.part.file.openPreview', {name}),
                    type        : 'button',
                    cn          : []
                },
                items: [{
                    module      : Image,
                    alt         : name,
                    cls         : ['neo-chat-part-file-image'],
                    src         : immediateSrc ? me.#resolvedUrl : null,
                    domListeners: [
                        {error: {fn: me.onImageError, local: true}, scope: me},
                        {load : {fn: me.onImageLoad,  local: true}, scope: me}
                    ]
                }]
            }, true);

            me.#imageCmp = trigger.items[0];

            if (!immediateSrc) {
                me.#pendingImageSrc = me.#resolvedUrl;
                me.#imageCmp.on('mounted', me.flushPendingImageLoad, me, {once: true})
            }

            preview.hidden      = false;
            preview.updateDepth = -1;
            preview.update();

            if (!immediateSrc && me.#imageCmp.mounted) {
                me.flushPendingImageLoad()
            }

            return
        }

        if (category === 'text' && typeof me.#textContent === 'string') {
            let lines       = me.#textContent.split(/\r?\n/),
                truncated   = lines.length > maxPreviewLines,
                snippetText = truncated ? lines.slice(0, maxPreviewLines).join('\n') : me.#textContent;

            preview.insert(0, {
                module : Component,
                baseCls: ['neo-chat-part-file-text-preview'],
                vdom   : {
                    cn: [
                        {tag: 'pre', cls: ['neo-chat-part-file-snippet'], cn: [
                            {tag: 'code', text: snippetText}
                        ]},
                        ...(truncated ? [{
                            cls : ['neo-chat-part-file-truncated'],
                            text: me.t('neo.chat.part.file.truncatedLines', {
                                shown: maxPreviewLines,
                                total: lines.length
                            })
                        }] : [])
                    ]
                }
            }, true);

            preview.hidden      = false;
            preview.updateDepth = -1;
            preview.update();
            return
        }

        preview.hidden = true
    }
}

Catalog.registerDefaults(File.i18n, 'Neo.chat.part.File');
export default Neo.setupClass(File);
