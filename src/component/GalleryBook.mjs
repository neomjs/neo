import Component from './Base.mjs';

/**
 * @summary Reads illustrated pages as a book. A null pageId shows the cover. Hosts can persist the
 * settled changePage event in their own router. Only the turning leaf carries a visual copy of its two faces.
 * @class Neo.component.GalleryBook
 * @extends Neo.component.Base
 */
class GalleryBook extends Component {
    /**
     * Supported physical cover binding presets for `coverStyle_`.
     * @member {String[]} coverStyles=['cloth','leather','quarter','swiss','jacket']
     * @static
     */
    static coverStyles = ['cloth', 'leather', 'quarter', 'swiss', 'jacket']

    static config = {
        /**
         * @member {String} className='Neo.component.GalleryBook'
         * @protected
         */
        className: 'Neo.component.GalleryBook',
        /**
         * @member {String} ntype='gallery-book'
         * @protected
         */
        ntype: 'gallery-book',
        /**
         * @member {String[]} baseCls=['neo-gallery-book']
         */
        baseCls: ['neo-gallery-book'],
        /**
         * Cover title, optional image URL and alternative text.
         * @member {Object|null} cover_=null
         * @reactive
         */
        cover_: null,
        /**
         * Physical binding finish applied to the resting cover, its closed book block, and the swinging cover leaf.
         * Valid values are listed in `GalleryBook.coverStyles`; invalid or empty values fall back to `'cloth'`.
         * @member {String} coverStyle_='cloth'
         * @reactive
         */
        coverStyle_: 'cloth',
        /**
         * Stable selected page id. A desktop spread can contain two independently addressable pages.
         * @member {String|null} pageId_=null
         * @reactive
         */
        pageId_: null,
        /**
         * Ordered records with unique string id, title, image, alt, href and optional linkText.
         * @member {Object[]} pages_=[]
         * @reactive
         */
        pages_: [],
        /**
         * Optional standalone edition URL. When set, the navigation bar includes a native link targeting
         * the currently selected spread (`?page=<pageId>`) without mutating the hosting article's router.
         * @member {String|null} standaloneHref_=null
         * @reactive
         */
        standaloneHref_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom: {tag: 'section', tabIndex: 0, 'data-neo-worker-keys': 'ArrowLeft ArrowRight Home End', cn: []}
    }

    /**
     * @summary Registers navigation and the stage's local horizontal pan.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        let me  = this,
            pan = {vnodeId: me.id + '-stage', local: true, fn: me.onPan, bubble: false};

        me.addDomListeners({
            click       : me.onBookClick,
            keydown     : me.onBookKey,
            resize      : {delegate: '#' + me.id + '-stage', fn: me.onBookResize},
            'pan:start' : {...pan},
            'pan:move'  : {...pan},
            'pan:end'   : {...pan},
            'pan:cancel': {...pan},
            scope       : me
        })
    }

    /** @summary Repaints the jacket when its editorial data changes. */
    afterSetCover() {
        if (this.isConstructed) this.resetBook()
    }

    /**
     * @summary Updates the active binding modifier class and repaints the book without resetting `pageId`.
     * @param {String} value
     * @param {String|undefined} oldValue
     * @protected
     */
    afterSetCoverStyle(value, oldValue) {
        let me = this;

        if (oldValue) {
            me.removeCls(`neo-book-binding-${oldValue}`)
        }

        me.addCls(`neo-book-binding-${value}`);

        if (me.isConstructed) {
            me.renderBook()
        }
    }

    /** @summary Retires gestures and queued frames when the owning DOM departs. */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        if (!value && oldValue) this.resetBook()
    }

    /**
     * @summary Announces one settled change, including direct config writes by a host.
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetPageId(value, oldValue) {
        if (this.isConstructed) {
            this.resetBook();
            this.fire('changePage', {pageId: value, oldPageId: oldValue})
        }
    }

    /** @summary Keeps a selected ID that survives replacing the edition. */
    afterSetPages() {
        if (this.isConstructed) this.reconcilePages()
    }

    /** @summary Refreshes the standalone spread link when the base URL changes. */
    afterSetStandaloneHref() {
        if (this.isConstructed) this.renderBook()
    }

    /**
     * @summary Normalizes unknown, empty, or non-string cover binding presets to `'cloth'`.
     * @param {String|null} value
     * @returns {String}
     * @protected
     */
    beforeSetCoverStyle(value) {
        let normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';

        return this.constructor.coverStyles.includes(normalized) ? normalized : 'cloth'
    }

    /**
     * @summary Resolves unknown IDs to the cover after initial configs have arrived.
     * @param {String|null} value
     * @returns {String|null}
     */
    beforeSetPageId(value) {
        return !this.isConstructed || this.pages?.some(page => page.id === value) ? value : null
    }

    /**
     * @summary Mounts the two stationary pages behind a moving leaf. Both directions use the same
     * geometry, so reversing a turn never swaps its visible artwork halfway through.
     * @param {Number} direction Forward (+1) or backward (-1).
     * @returns {Object|null} Active turn.
     * @protected
     */
    beginTurn(direction) {
        let me      = this,
            current = me.spreadStart(),
            target  = me.adjacentSpread(direction);

        if (target === current) return null;

        let turn = me.turn = {
            first  : Math.min(current, target), last: Math.max(current, target),
            origin : current, progress: direction > 0 ? 0 : 1, generation: 0,
            resting: me.getVdomRoot().cn[0].cn.filter(node => node.cls.includes('neo-book-resting'))
        };
        me.contentsOpen = false;
        me.renderBook();
        turn.ready = me.promiseUpdate();
        return turn
    }

    /**
     * @summary Finds the previous or next visible spread. Index -1 denotes the cover.
     * @param {Number} direction
     * @returns {Number}
     * @protected
     */
    adjacentSpread(direction) {
        let me = this, current = me.spreadStart(), step = me.compact ? 1 : 2;
        if (direction < 0) return Math.max(-1, current - step);
        let target = current === -1 ? 0 : current + step;
        return target < (me.pages?.length || 0) ? target : current
    }

    /**
     * @summary Follows elapsed time on the owning window's frames. A new drag or command invalidates the run.
     * @param {Object} turn
     * @param {Number} end Lower (0) or higher (1) spread.
     * @protected
     */
    async animateTurn(turn, end) {
        let me         = this,
            generation = ++turn.generation,
            active     = () => me.turn === turn && turn.generation === generation;

        try {
            await turn.ready;
            if (!active()) return;

            let from     = turn.progress,
                duration = (turn.first < 0 ? 720 : 620) * Math.abs(end - from),
                start    = performance.now();

            while (active() && duration > 0 && !Neo.config.prefersReducedMotion) {
                let elapsed = Math.min(1, (performance.now() - start) / duration),
                    eased   = elapsed * elapsed * (3 - 2 * elapsed);
                me.paintTurn(turn, from + (end - from) * eased);
                if (elapsed === 1) break;
                await Neo.Main.nextAnimationFrame({windowId: me.windowId})
            }
            if (active()) me.finishTurn(turn, end)
        } catch (error) {
            if (active()) me.resetBook();
            if (error !== Neo.isDestroyed && !Neo.currentWorker.isDeparture(error, me.windowId)) throw error
        }
    }

    /**
     * @summary Settles the selected page, preserving its exact ID when a drag returns to its origin.
     * @param {Object} turn
     * @param {Number} end
     * @protected
     */
    finishTurn(turn, end) {
        let index = end ? turn.last : turn.first;
        this.turn = null;
        if (index === turn.origin) this.renderBook();
        else this.goToPage(this.pages[index]?.id ?? null)
    }

    /**
     * @summary Derives a native link to the standalone reader for the current cover or spread.
     * Preserves the authored URL shape (absolute or relative) and updates only its `page` query parameter.
     * @returns {String|null}
     * @protected
     */
    getStandaloneSpreadHref() {
        let {pageId, standaloneHref} = this;

        if (typeof standaloneHref !== 'string' || !standaloneHref.trim()) return null;

        let hashIndex  = standaloneHref.indexOf('#'),
            hash       = hashIndex >= 0 ? standaloneHref.slice(hashIndex) : '',
            beforeHash = hashIndex >= 0 ? standaloneHref.slice(0, hashIndex) : standaloneHref,
            queryIndex = beforeHash.indexOf('?'),
            base       = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash,
            params     = new URLSearchParams(queryIndex >= 0 ? beforeHash.slice(queryIndex + 1) : '');

        if (pageId) {
            params.set('page', pageId)
        } else {
            params.delete('page')
        }

        let query = params.toString();

        return `${base}${query ? `?${query}` : ''}${hash}`
    }

    /**
     * @summary Jumps directly to a page or the cover, including when a turn is in flight.
     * @param {String|null} id
     */
    goToPage(id) {
        let me = this;
        me.contentsOpen = false;
        me.turn = me.drag = null;
        let next = me.pages?.some(page => page.id === id) ? id : null;
        if (me.pageId === next) me.renderBook();
        else me.pageId = next
    }

    /** @summary Turns toward the following spread. */
    next() {
        this.navigate(1)
    }

    /**
     * @summary Runs a turn, or settles immediately for reduced motion and offscreen consumers.
     * @param {Number} direction
     * @protected
     */
    navigate(direction) {
        let me = this, end = direction > 0 ? 1 : 0;
        if (me.turn) {
            me.drag = null;
            me.animateTurn(me.turn, end)
        } else if (Neo.config.prefersReducedMotion || !me.mounted) {
            let target = me.adjacentSpread(direction);
            if (target !== me.spreadStart()) me.goToPage(me.pages[target]?.id ?? null)
        } else {
            let turn = me.beginTurn(direction);
            if (turn) me.animateTurn(turn, end)
        }
    }

    /** @summary Routes native control activations and leaves ordinary content links to the browser. */
    onBookClick({path}) {
        let me = this;
        for (let node of path || []) {
            let action = node.data?.bookAction, id = node.data?.bookPage;
            if (id !== undefined) {
                me.focus(me.id + '-contents', false, true);
                return me.goToPage(id)
            }
            if (action === 'open') {
                me.focus(me.id + '-next', false, true);
                return me.next()
            }
            if (action === 'next') return me.next();
            if (action === 'previous') return me.previous();
            if (action === 'contents' && me.pages?.length) {
                me.contentsOpen = !me.contentsOpen;
                me.turn = me.drag = null;
                return me.renderBook()
            }
        }
    }

    /** @summary Supports arrow and boundary keys while preserving native Enter and Space. */
    onBookKey({altKey, ctrlKey, key, metaKey, path, shiftKey, target}) {
        let me = this;
        if (altKey || ctrlKey || metaKey || shiftKey || target.isContentEditable ||
            ['input', 'textarea', 'select', 'option'].includes(target.tagName) ||
            path.find(node => node.data?.neoWorkerKeys)?.id !== me.id) return;
        switch (key) {
            case 'ArrowLeft':  return me.previous();
            case 'ArrowRight': return me.next();
            case 'Home':       return me.goToPage(null);
            case 'End':        return me.goToPage(me.pages?.at(-1)?.id);
            case 'Escape':     return me.goToPage(me.pageId)
        }
    }

    /** @summary Fits the reading mode to the actual embed width, including split panes. */
    onBookResize({rect: {height, width}}) {
        let me = this, compact = width < 650;
        me.bookWidth  = width;
        me.bookHeight = height;
        if (compact !== Boolean(me.compact)) {
            me.compact = compact;
            me.resetBook()
        }
    }

    /** @summary Builds the initial spread after the edition and starting ID have both been applied. */
    onConstructed() {
        super.onConstructed();
        this.reconcilePages()
    }

    /**
     * @summary Interprets cumulative horizontal motion against the current leaf. A cancelled gesture
     * settles at its original spread. Orthogonal movement and additional contacts never commit a page.
     * @param {Object} data
     * @protected
     */
    onPan({contacts, deltaX, deltaY, gestureId, phase}) {
        let me = this;
        if (Neo.config.prefersReducedMotion && !me.turn) {
            if (phase === 'start') me.drag = !me.contentsOpen && Math.abs(deltaX) > Math.abs(deltaY) ? {gestureId} : null;
            if (me.drag?.gestureId !== gestureId) return;
            if (phase === 'cancel' || contacts?.length > 1) me.drag = null;
            else if (phase === 'end') {
                me.drag = null;
                if (Math.abs(deltaX) > 42) me.navigate(deltaX < 0 ? 1 : -1)
            }
            return
        }
        if (phase === 'start') {
            if (me.contentsOpen || Math.abs(deltaX) < Math.abs(deltaY)) return;
            let turn = me.turn || me.beginTurn(deltaX < 0 ? 1 : -1);
            if (!turn) return;
            turn.generation++;
            me.drag = {gestureId, from: turn.progress}
        }
        let {drag, turn} = me;
        if (!drag || !turn || drag.gestureId !== gestureId) return;
        if (phase === 'cancel' || contacts?.length > 1) {
            me.drag = null;
            return me.animateTurn(turn, Number(turn.origin === turn.last))
        }
        let distance = Math.min(me.bookWidth || 800, 1152) * (me.compact ? .82 : .48),
            progress = Math.max(0, Math.min(1, drag.from - deltaX / distance));
        turn.progress = progress;
        if (!Neo.config.prefersReducedMotion) {
            turn.ready.then(() => {
                if (me.turn === turn && me.drag === drag) me.paintTurn(turn, turn.progress)
            }).catch(error => {
                if (error !== Neo.isDestroyed && !Neo.currentWorker.isDeparture(error, me.windowId)) throw error
            })
        }
        if (phase === 'end') {
            me.drag = null;
            me.animateTurn(turn, Number(progress >= .5))
        }
    }

    /**
     * @summary Paints the sheet and shadow in one compositor update without diffing page content.
     * @param {Object} turn
     * @param {Number} progress
     * @protected
     */
    paintTurn(turn, progress) {
        let me = this;
        turn.progress = progress;
        Neo.applyDeltas(me.windowId, [
            {id: me.id + '-stage', style: {'--neo-gallery-book-progress': String(progress)}},
            ...me.projectLeaf(turn).map((style, index) => ({id: me.id + '-strip-' + index, style}))
        ])
    }

    /**
     * @summary Projects a bending sheet onto the book plane. Each strip starts at its predecessor's
     * outer edge. Projecting the four corners in one plane keeps the two faces and their depth order
     * consistent across compositors, including when a strip crosses the camera's line of sight.
     * @param {Object} turn
     * @returns {Object[]} Projective transform, paint order and visible face per strip.
     * @protected
     */
    projectLeaf({first, progress}) {
        let me          = this,
            count       = first < 0 ? 1 : 16,
            width       = me.bookWidth || 800,
            stripWidth  = width / ((me.compact ? 1 : 2) * count),
            centerY     = (me.bookHeight || width / 1.94) / 2,
            centerX     = me.compact ? width / 2 : 0,
            perspective = Math.max(3200, width * 6),
            curl        = count === 1 ? 0 : Math.sin(Math.PI * progress) * 1.33,
            slope       = -.045 * curl,
            x           = 0, y = 0, z = 0;

        return Array.from({length: count}, (_, i) => {
            let angle  = -Math.PI * progress + curl * (.54 - i / Math.max(1, count - 1)),
                dx     = Math.cos(angle), dz = -Math.sin(angle), dy = slope * dx,
                w      = 1 - z / perspective, dw = -dz / perspective,
                x0     = x - centerX * z / perspective, y0 = y - centerY * z / perspective,
                ax     = dx + centerX * dw, ay = dy + centerY * dw,
                front  = ax * w - x0 * dw >= 0,
                matrix = [ax, ay, 0, dw, 0, 1, 0, 0, 0, 0, 1, 0, x0, y0, 0, w],
                style  = {
                    transform                 : 'matrix3d(' + matrix.join(',') + ')',
                    zIndex                    : String(1 + Math.round(z + dz * stripWidth / 2)),
                    '--neo-gallery-book-front': front ? 'visible' : 'hidden',
                    '--neo-gallery-book-back' : front ? 'hidden' : 'visible'
                };
            x += dx * stripWidth;
            y += dy * stripWidth;
            z += dz * stripWidth;
            return style
        })
    }

    /** @summary Turns toward the preceding spread or cover. */
    previous() {
        this.navigate(-1)
    }

    /** @summary Clears an invalid selection after an edition replacement. */
    reconcilePages() {
        if (this.pageId != null && !this.pages?.some(page => page.id === this.pageId)) this.pageId = null;
        this.resetBook()
    }

    /** @summary Rebuilds the semantic resting pages, bounded animation surface and persistent navigation. */
    renderBook() {
        let me     = this, {compact, contentsOpen, cover, pages = [], turn} = me,
            root   = me.getVdomRoot(), current = me.spreadStart(),
            button = (action, label, disabled) => ({
                id                : me.id + '-' + action, tag: 'button', type: 'button', text: label,
                'data-book-action': action, 'aria-disabled': String(Boolean(disabled)),
                ...(action === 'contents' && {'aria-expanded': String(Boolean(contentsOpen)), 'aria-controls': me.id + '-contents-panel'})
            }),
            stage = {
                id : me.id + '-stage',
                cls: ['neo-book-stage', `neo-book-binding-${me.coverStyle}`, compact ? 'neo-book-single' : 'neo-book-spread'],
                cn : []
            },
            put = (side, content) => stage.cn.push({cls: ['neo-book-slot', 'neo-book-' + side, turn ? 'neo-book-underlay' : 'neo-book-resting'],
                ...(turn && {'aria-hidden': 'true'}), cn: [content]});

        if (turn) {
            let {first, last} = turn, jacket = first < 0;
            // Touch events keep their original native target through lift, even as the sheet moves above it.
            stage.cn.push(...turn.resting);
            stage.style = {'--neo-gallery-book-progress': String(turn.progress)};
            stage.cls.push('neo-book-moving');
            if (jacket) stage.cls.push('neo-book-opening');
            if (!compact && !jacket) put('left', me.renderPage(first, true));
            put('right', me.renderPage(compact ? last : last + 1, true));
            stage.cn.push(me.renderLeaf(turn))
        } else if (current < 0) {
            stage.cls.push('neo-book-closed');
            put('right', me.renderCover())
        } else {
            put(compact ? 'right' : 'left', me.renderPage(current));
            if (!compact) put('right', me.renderPage(current + 1))
        }

        let count          = pages?.length || 0,
            range          = current < 0 ? 'Cover' : (compact || current + 1 >= count ? String(current + 1) : (current + 1) + '–' + (current + 2)),
            standaloneHref = me.getStandaloneSpreadHref();
        root['aria-label'] = cover?.title || 'Gallery book';
        root.cn = [
            stage,
            {tag: 'nav', cls: ['neo-book-controls'], 'aria-label': 'Book navigation', cn: [
                button('previous', 'Previous', !turn && current < 0),
                {tag: 'span', cls: ['neo-book-folio'], 'aria-live': 'polite', text: range + ' / ' + count},
                button('next', 'Next', !turn && me.adjacentSpread(1) === current),
                button('contents', 'Contents', !count),
                ...(standaloneHref ? [{
                    tag : 'a',
                    cls : ['neo-book-standalone'],
                    href: standaloneHref,
                    text: me.pageId ? 'Open spread' : 'Open edition'
                }] : [])
            ]},
            {id: me.id + '-contents-panel', tag: 'nav', cls: ['neo-book-contents'], 'aria-label': 'Table of contents',
                removeDom: !contentsOpen, cn: contentsOpen ? [{tag: 'ol', cn: (pages || []).map(page => ({
                    tag: 'li', cn: [{tag: 'button', type: 'button', text: page.title, 'data-book-page': page.id}]
                }))}] : []}
        ];
        if (me.mounted) me.update()
    }

    /**
     * @summary Constructs the jacket artwork and title. Its navigation button stays native when the book is closed.
     * @param {Boolean} [visual] Render a noninteractive copy for the moving leaf.
     * @returns {Object}
     * @protected
     */
    renderCover(visual=false) {
        let {cover, coverStyle, pages} = this,
            title                      = cover?.title || 'Gallery book';

        return {
            cls: ['neo-book-cover', `neo-book-cover--${coverStyle}`],
            cn : [
                ...(cover?.image ? [{
                    cls: ['neo-book-cover-plate'],
                    cn : [{
                        tag      : 'img',
                        cls      : ['neo-book-cover-image'],
                        src      : cover.image,
                        alt      : visual ? '' : (cover.alt || ''),
                        draggable: false
                    }]
                }] : []),
                {
                    cls: ['neo-book-cover-type'],
                    cn : [
                        {tag: 'h2', text: title},
                        ...(pages?.length ? [{
                            tag: visual ? 'span' : 'button',
                            cls: ['neo-book-open-button'],
                            ...(visual ? {} : {type: 'button', 'data-book-action': 'open'}),
                            text: 'Open book'
                        }] : [])
                    ]
                }
            ]
        }
    }

    /**
     * @summary Bends a paper leaf at adjacent hinges. Each narrow face crops the matching portion of
     * a full page, including its type. The rigid jacket uses a single hinge. The whole surface is inert.
     * @param {Object} turn Lower and higher spreads plus the current progress.
     * @returns {Object}
     * @protected
     */
    renderLeaf(turn) {
        let me    = this, {first, last} = turn, jacket = first < 0, strips = me.projectLeaf(turn), count = strips.length,
            front = () => jacket ? me.renderCover(true) : me.renderPage(me.compact ? first : first + 1, true);
        let cn = strips.map((style, i) => {
            let face = (back, content) => ({
                cls: ['neo-book-face', back ? 'neo-book-back' : 'neo-book-front'],
                cn : [{cls: ['neo-book-imprint'], style: {transform: 'translateX(' + (-100 * (back ? count - 1 - i : i) / count) + '%)'}, cn: [content]}]
            });
            return {id: me.id + '-strip-' + i, cls: ['neo-book-hinge'], style: {...style, '--neo-gallery-book-strip-index': String(i)},
                cn: [face(false, front()), face(true, me.renderPage(last, true))]}
        });
        return {cls: ['neo-book-leaf'], 'aria-hidden': 'true', inert: true, style: {'--neo-gallery-book-strips': String(count)}, cn}
    }

    /**
     * @summary Builds a screenshot page with its own heading, alternative text and native launch link.
     * @param {Number} index
     * @param {Boolean} [visual] Remove interactive semantics from animation-only copies.
     * @returns {Object}
     * @protected
     */
    renderPage(index, visual=false) {
        let page = this.pages?.[index];
        if (!page) return {cls: ['neo-book-paper'], 'aria-hidden': 'true'};
        return {tag: 'article', cls: ['neo-book-paper'], cn: [
            {tag: 'h3', text: page.title},
            {cls: ['neo-book-plate'], cn: page.image ? [{tag: 'img', src: page.image, alt: visual ? '' : page.alt || page.title, draggable: false}] : []},
            {cls: ['neo-book-page-footer'], cn: [
                ...(page.href ? [{tag: visual ? 'span' : 'a', ...(!visual && {href: page.href}), text: page.linkText || 'Open example'}] : []),
                {tag: 'span', cls: ['neo-book-page-number'], text: String(index + 1).padStart(2, '0')}
            ]}
        ]}
    }

    /** @summary Discards transient geometry while keeping the host's settled selection. */
    resetBook() {
        this.turn = this.drag = null;
        this.renderBook()
    }

    /**
     * @summary Returns the leading page for the current layout.
     * @returns {Number} Zero-based index, or -1 for the cover.
     * @protected
     */
    spreadStart() {
        let i = this.pages?.findIndex(page => page.id === this.pageId) ?? -1;
        return i < 0 || this.compact ? i : i - i % 2
    }
}

export default Neo.setupClass(GalleryBook);
