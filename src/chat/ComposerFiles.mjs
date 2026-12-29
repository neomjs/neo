import Catalog        from '../localization/Catalog.mjs';
import Component      from '../component/Base.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';
import VNodeUtil      from '../util/VNode.mjs';

/**
 * @summary Renders the attachment list and native file picker control for a chat composer.
 *
 * Displays attached files as accessible chips — with `URL.createObjectURL` thumbnail previews for image files
 * and type icons for non-image files — alongside a native `<input type="file" multiple>` paired with its
 * `<label for>` so both pointer clicks and keyboard Enter/Space preserve browser transient user activation.
 * Object URLs are reused for unchanged `File` references and revoked on file removal, replacement, or destroy.
 *
 * @class Neo.chat.ComposerFiles
 * @extends Neo.component.Base
 */
class ComposerFiles extends Component {
    /**
     * @member {Object} i18n English defaults and translator context for chat composer file attachment controls.
     */
    static i18n = {
        'neo.chat.composer.attach': {
            context: 'Label and accessible name of the control that opens the file picker to attach files to a chat message',
            default: 'Attach files'
        },
        'neo.chat.composer.filesLabel': {
            context: 'Accessible name of the list of files attached to the current chat message draft',
            default: 'Attached files'
        },
        'neo.chat.composer.removeFile': {
            context: 'Accessible name of the button that removes a single attached file; {name} is the file name',
            default: 'Remove {name}'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.ComposerFiles'
         * @protected
         */
        className: 'Neo.chat.ComposerFiles',
        /**
         * @member {String} ntype='chat-composer-files'
         * @protected
         */
        ntype: 'chat-composer-files',
        /**
         * Optional `accept` attribute forwarded to the native `<input type="file">`.
         * @member {String|null} accept_=null
         * @reactive
         */
        accept_: null,
        /**
         * @member {String[]} baseCls=['neo-chat-composer-files']
         */
        baseCls: ['neo-chat-composer-files'],
        /**
         * Attached `File` objects for the current draft. Kept non-blueprint and uncloned so native `File`
         * references survive draft switches intact.
         * @member {File[]} files_={[isDescriptor]: true, blueprint: false, clone: 'none', isEqual: () => false, value: []}
         * @reactive
         */
        files_: {
            [isDescriptor]: true,
            blueprint     : false,
            clone         : 'none',
            isEqual       : () => false,
            value         : []
        },
        /**
         * True allows selecting multiple files at once in the native file picker.
         * @member {Boolean} multiple_=true
         * @reactive
         */
        multiple_: true,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {tag: 'ul', cls: ['neo-chat-composer-file-list'], removeDom: true, cn: []},
            {cls: ['neo-chat-composer-attach'], cn: [
                {tag: 'input', cls: ['neo-chat-composer-file-input'], multiple: true, type: 'file'},
                {tag: 'label', cls: ['neo-chat-composer-attach-label'], cn: [
                    {tag: 'span', 'aria-hidden': 'true', cls: ['neo-chat-composer-attach-icon', 'fa', 'fa-paperclip']},
                    {tag: 'span', cls: ['neo-chat-composer-attach-text']}
                ]}
            ]}
        ]}
    }

    /**
     * Tracks `File -> objectURL` entries created for image thumbnail previews so they are reused and revoked cleanly.
     * @member {Map<File, String>} previewUrls=new Map()
     * @protected
     */
    previewUrls = new Map()

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {change: me.onFileInputChange,   delegate: '.neo-chat-composer-file-input',  scope: me},
            {click : me.onRemoveButtonClick, delegate: '.neo-chat-composer-file-remove', scope: me}
        ])
    }

    /**
     * @summary Appends one or more `File` objects to the attachment list.
     * @param {File[]|FileList} incomingFiles Files to append
     */
    addFiles(incomingFiles) {
        let me      = this,
            entries = incomingFiles ? Array.from(incomingFiles).filter(Boolean) : [];

        if (entries.length === 0) {
            return
        }

        me.files = [...me.files, ...entries]
    }

    /**
     * @summary Updates the `accept` attribute on the native file input.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAccept(value, oldValue) {
        let inputEl = this.getInputEl();

        if (inputEl) {
            if (value) {
                inputEl.accept = value
            } else {
                delete inputEl.accept
            }

            if (oldValue !== undefined) {
                this.update()
            }
        }
    }

    /**
     * @summary Disables or re-enables the native file input and remove buttons when component disabled state changes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDisabled(value, oldValue) {
        super.afterSetDisabled(value, oldValue);

        let me = this;

        if (oldValue !== undefined && me.isConstructed) {
            me.syncVdom()
        }
    }

    /**
     * @summary Rebuilds attachment chips, synchronizes image preview object URLs, and emits `filesChange`.
     * @param {File[]} value
     * @param {File[]} oldValue
     * @protected
     */
    afterSetFiles(value, oldValue) {
        let me = this;

        me.syncPreviewUrls(value);

        if (me.isConstructed) {
            me.syncVdom();

            if (oldValue !== undefined) {
                me.fire('filesChange', {
                    component: me,
                    files    : [...value]
                })
            }
        }
    }

    /**
     * @summary Updates the `multiple` attribute on the native file input.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMultiple(value, oldValue) {
        let inputEl = this.getInputEl();

        if (inputEl) {
            if (value) {
                inputEl.multiple = true
            } else {
                delete inputEl.multiple
            }

            if (oldValue !== undefined) {
                this.update()
            }
        }
    }

    /**
     * @summary Normalizes incoming `files` values into a fresh shallow array of non-null `File` entries.
     * @param {File[]|FileList|null|undefined} value
     * @returns {File[]}
     * @protected
     */
    beforeSetFiles(value) {
        if (!value) {
            return []
        }

        return Array.from(value).filter(Boolean)
    }

    /**
     * @summary Removes all attached files and revokes their image preview object URLs.
     */
    clear() {
        if (this.files.length > 0) {
            this.files = []
        }
    }

    /**
     * @summary Builds the VDOM node for a single attached file chip.
     * @param {File}   file  Attached file object
     * @param {Number} index Zero-based slot index
     * @returns {Object}
     * @protected
     */
    createFileItemVdom(file, index) {
        let me         = this,
            name       = file?.name || 'file',
            sizeText   = me.formatFileSize(file?.size),
            previewUrl = me.previewUrls.get(file),
            removeText = me.t('neo.chat.composer.removeFile', {name}),
            leadNode   = previewUrl
                ? {tag: 'img', alt: '', cls: ['neo-chat-composer-file-thumb'], src: previewUrl}
                : {tag: 'span', 'aria-hidden': 'true', cls: ['neo-chat-composer-file-icon', 'fa', 'fa-file']},
            metaNodes  = [{tag: 'span', cls: ['neo-chat-composer-file-name'], text: name}];

        if (sizeText) {
            metaNodes.push({tag: 'span', cls: ['neo-chat-composer-file-size'], text: sizeText})
        }

        let removeBtn = {
            tag              : 'button',
            'aria-label'     : removeText,
            cls              : ['neo-chat-composer-file-remove'],
            'data-file-index': String(index),
            id               : me.getRemoveButtonId(index),
            type             : 'button',
            cn               : [
                {tag: 'span', 'aria-hidden': 'true', cls: ['fa', 'fa-xmark']}
            ]
        };

        if (me.disabled) {
            removeBtn.disabled = true
        }

        return {
            tag: 'li',
            cls: ['neo-chat-composer-file-item', ...(previewUrl ? ['neo-chat-composer-file-image'] : [])],
            cn : [
                leadNode,
                {tag: 'span', cls: ['neo-chat-composer-file-meta'], cn: metaNodes},
                removeBtn
            ]
        }
    }

    /**
     * @summary Revokes all active object URLs before destroying the component.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        this.revokeAllPreviewUrls();
        super.destroy(...args)
    }

    /**
     * @summary Wires stable DOM ids between the native file input and its `<label for>` element.
     * @protected
     */
    ensureStableIds() {
        super.ensureStableIds();

        let me        = this,
            inputEl   = me.getInputEl(),
            labelEl   = me.getAttachLabelEl(),
            inputElId = me.getInputElId();

        if (inputEl) {
            inputEl.id = inputElId
        }

        if (labelEl) {
            labelEl.for = inputElId
        }
    }

    /**
     * @summary Formats a byte count into a short human-readable string.
     * @param {Number} bytes File size in bytes
     * @returns {String}
     * @protected
     */
    formatFileSize(bytes) {
        if (!Number.isFinite(bytes) || bytes < 0) {
            return ''
        }

        if (bytes < 1024) {
            return `${bytes} B`
        }

        if (bytes < 1024 * 1024) {
            let kb = bytes / 1024;
            return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
        }

        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    }

    /**
     * @summary Returns the `<label>` VDOM node wired to the native file input.
     * @returns {Object|null}
     * @protected
     */
    getAttachLabelEl() {
        return this.vdom.cn?.[1]?.cn?.[1] || null
    }

    /**
     * @summary Returns the `<ul>` VDOM node containing attached file chips.
     * @returns {Object|null}
     * @protected
     */
    getFileListEl() {
        return this.vdom.cn?.[0] || null
    }

    /**
     * @summary Returns the native `<input type="file">` VDOM node.
     * @returns {Object|null}
     * @protected
     */
    getInputEl() {
        return this.vdom.cn?.[1]?.cn?.[0] || null
    }

    /**
     * @summary Returns the stable DOM id of the native `<input type="file">`.
     * @returns {String}
     */
    getInputElId() {
        return `${this.id}__input`
    }

    /**
     * @summary Returns the stable DOM id for a chip's remove button at the given slot index.
     * @param {Number} index
     * @returns {String}
     * @protected
     */
    getRemoveButtonId(index) {
        return `${this.id}__remove-${index}`
    }

    /**
     * @summary Returns true when the given file carries an `image/*` MIME type.
     * @param {File|Object|null} file
     * @returns {Boolean}
     * @protected
     */
    isImageFile(file) {
        return typeof file?.type === 'string' && file.type.startsWith('image/')
    }

    /**
     * @summary Synchronizes localized labels and initial file chips after construction.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        this.syncVdom()
    }

    /**
     * @summary Appends files picked via the native `<input type="file">` and clears the input value so the
     * same file can be selected again later.
     * @param {Object} data Native `change` event payload forwarded from Main
     * @protected
     */
    onFileInputChange(data) {
        let me     = this,
            picked = data?.files ? Array.from(data.files).filter(Boolean) : [];

        if (picked.length === 0) {
            return
        }

        let {vnode: inputVNode} = VNodeUtil.find(me.vnode, me.getInputElId()) || {},
            inputEl             = me.getInputEl();

        if (inputVNode) {
            inputVNode.attributes.value = 'selected'
        }

        if (inputEl) {
            inputEl.value = ''
        }

        me.addFiles(picked)
    }

    /**
     * @summary Re-renders localized attach and per-file remove labels when locale changes.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncVdom()
        }
    }

    /**
     * @summary Removes the file chip associated with a clicked remove button and keeps keyboard focus inside the strip.
     * @param {Object} data Click event payload forwarded from Main
     * @protected
     */
    onRemoveButtonClick(data) {
        let me     = this,
            target = data.path?.find(node => node.cls?.includes('neo-chat-composer-file-remove')) || data.target,
            index  = Number(target?.data?.fileIndex);

        if (!Number.isInteger(index) || index < 0 || index >= me.files.length) {
            return
        }

        let remainingCount = me.files.length - 1,
            nextFocusId    = remainingCount > 0
                ? me.getRemoveButtonId(Math.min(index, remainingCount - 1))
                : me.getInputElId();

        me.removeFileAt(index);

        if (me.mounted && !me.isDestroying && !me.isDestroyed) {
            me.promiseUpdate().then(() => {
                if (me.mounted && !me.isDestroying && !me.isDestroyed) {
                    me.focus(nextFocusId)
                }
            })
        }
    }

    /**
     * @summary Removes the file at `index` from {@link #files}.
     * @param {Number} index Zero-based file index
     * @returns {File|null} The removed file, or `null` when out of range
     */
    removeFileAt(index) {
        let me = this;

        if (!Number.isInteger(index) || index < 0 || index >= me.files.length) {
            return null
        }

        let next    = [...me.files],
            removed = next.splice(index, 1)[0];

        me.files = next;
        return removed
    }

    /**
     * @summary Revokes every object URL owned by {@link #previewUrls}.
     * @protected
     */
    revokeAllPreviewUrls() {
        let me = this;

        if (typeof URL?.revokeObjectURL === 'function') {
            for (const url of me.previewUrls.values()) {
                try {
                    URL.revokeObjectURL(url)
                } catch {
                    // Ignore revoked or unsupported URL environments
                }
            }
        }

        me.previewUrls.clear()
    }

    /**
     * @summary Reconciles {@link #previewUrls} with `files`, revoking stale URLs and creating URLs for new images.
     * @param {File[]} files Current attachment array
     * @protected
     */
    syncPreviewUrls(files) {
        let me      = this,
            nextSet = new Set(files);

        for (const [file, url] of me.previewUrls.entries()) {
            if (!nextSet.has(file)) {
                if (typeof URL?.revokeObjectURL === 'function') {
                    try {
                        URL.revokeObjectURL(url)
                    } catch {
                        // Ignore revoked or unsupported URL environments
                    }
                }

                me.previewUrls.delete(file)
            }
        }

        if (typeof URL?.createObjectURL === 'function') {
            for (const file of files) {
                if (me.isImageFile(file) && !me.previewUrls.has(file)) {
                    try {
                        me.previewUrls.set(file, URL.createObjectURL(file))
                    } catch {
                        // Non-Blob file mocks in unit tests fall back cleanly to the icon chip
                    }
                }
            }
        }
    }

    /**
     * @summary Synchronizes the attachment list, attach trigger labels, disabled flags, and ARIA attributes.
     * @protected
     */
    syncVdom() {
        let me          = this,
            listEl      = me.getFileListEl(),
            inputEl     = me.getInputEl(),
            labelEl     = me.getAttachLabelEl(),
            attachLabel = me.t('neo.chat.composer.attach'),
            filesLabel  = me.t('neo.chat.composer.filesLabel'),
            hasFiles    = me.files.length > 0;

        if (listEl) {
            listEl['aria-label'] = filesLabel;
            listEl.removeDom     = !hasFiles;
            listEl.cn            = hasFiles ? me.files.map((file, index) => me.createFileItemVdom(file, index)) : []
        }

        if (inputEl) {
            inputEl['aria-label'] = attachLabel;

            if (me.disabled) {
                inputEl.disabled = true
            } else {
                delete inputEl.disabled
            }
        }

        if (labelEl?.cn?.[1]) {
            labelEl.cn[1].text = attachLabel
        }

        me.toggleCls('neo-chat-composer-has-files', hasFiles);
        me.update()
    }
}

/**
 * Fires when the attached file list changes due to picking, pasting, dropping, removing, or clearing files.
 * @event filesChange
 * @param {Object}                 data
 * @param {Neo.chat.ComposerFiles} data.component
 * @param {File[]}                 data.files
 */

Catalog.registerDefaults(ComposerFiles.i18n, 'Neo.chat.ComposerFiles');
export default Neo.setupClass(ComposerFiles);
