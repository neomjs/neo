import Component          from './Base.mjs';
import ViewportFullscreen from '../mixin/ViewportFullscreen.mjs';

/**
 * @summary Reads illustrated pages as a book, with optional chapter navigation through an opening contents leaf
 * and bounded multi-leaf bundled page turns. A null `pageId` shows the cover; `GalleryBook.contentsPageId` shows
 * the opening contents spread when `chapters` resolve against `pages`. Hosts can persist the settled `changePage`
 * event in their own router. Only the moving leaves carry visual copies of their faces.
 *
 * @class Neo.component.GalleryBook
 * @extends Neo.component.Base
 */
class GalleryBook extends Component {
    /**
     * Reserved `pageId` representing the opening printed contents spread of a chaptered edition.
     * @member {String} contentsPageId='contents'
     * @static
     */
    static contentsPageId = 'contents'
    /**
     * Supported physical cover binding presets for `coverStyle_`.
     * @member {String[]} coverStyles=['cloth','leather','quarter','swiss','jacket']
     * @static
     */
    static coverStyles = ['cloth', 'leather', 'quarter', 'swiss', 'jacket']
    /**
     * Upper bound on simultaneously animated leaves during a bundled chapter turn.
     * @member {Number} maxBundleLeaves=4
     * @static
     */
    static maxBundleLeaves = 4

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
         * Optional ordered chapter definitions (`{id, title, pageId, subtitle?, href?}`).
         * Valid entries targeting existing page IDs in `pages` populate the opening contents spread and Contents
         * navigation with folios resolved from the active `pages` order; unknown targets are omitted.
         * @member {Object[]} chapters_=[]
         * @reactive
         */
        chapters_: [],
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
         * Shows the fullscreen reading control. Markdown enables it for books embedded in an article.
         * Disabling it returns an expanded book to the article.
         * @member {Boolean} enableFullscreen_=false
         * @reactive
         */
        enableFullscreen_: false,
        /**
         * Expands the current spread to the viewport when fullscreen reading is enabled.
         * @member {Boolean} fullscreen_=false
         * @reactive
         */
        fullscreen_: false,
        /**
         * @member {Array} mixins=[ViewportFullscreen]
         */
        mixins: [ViewportFullscreen],
        /**
         * Stable selected page id, or `GalleryBook.contentsPageId` for a chaptered edition's opening contents spread.
         * A desktop spread can contain two independently addressable picture pages.
         * @member {String|null} pageId_=null
         * @reactive
         */
        pageId_: null,
        /**
         * Ordered records with unique string id, title, image, alt, href and optional linkText and caption.
         * @member {Object[]} pages_=[]
         * @reactive
         */
        pages_: [],
        /**
         * Optional standalone edition URL. When set, the navigation bar includes a native link targeting
         * the currently selected spread (`?page=<pageId>`) and chapter links derive native shareable hrefs
         * without mutating the hosting article's router.
         * @member {String|null} standaloneHref_=null
         * @reactive
         */
        standaloneHref_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom: {tag: 'section', tabIndex: 0, 'data-neo-worker-keys': 'ArrowLeft ArrowRight Home End Escape', cn: []}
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

    /**
     * @summary Finds the previous or next visible spread index. Index -1 denotes the cover.
     * @param {Number} direction Forward (+1) or backward (-1).
     * @returns {Number}
     * @protected
     */
    adjacentSpread(direction) {
        let me      = this,
            current = me.spreadIndex(),
            max     = me.maxSpreadIndex();

        if (direction < 0) return Math.max(-1, current - 1);
        return Math.min(max, current + 1)
    }

    /**
     * @summary Reconciles chapter navigation and the opening contents spread when chapter metadata changes.
     * Preserves an active turn when only chapter metadata (such as host hrefs) updates without toggling the contents page.
     * @param {Object[]}           value
     * @param {Object[]|undefined} oldValue
     * @protected
     */
    afterSetChapters(value, oldValue) {
        let me = this;

        if (!me.isConstructed) return;

        if (me.pageId != null && !me.isValidPageId(me.pageId)) {
            me.pageId = null;
            me.resetBook();
            return
        }

        if (me.turn) {
            let hadContents = Array.isArray(oldValue) && oldValue.some(entry =>
                typeof entry?.id === 'string' && entry.id.trim() &&
                typeof entry?.title === 'string' && entry.title.trim() &&
                typeof entry?.pageId === 'string' && me.pages?.some(page => page.id === entry.pageId.trim())
            );

            if (hadContents !== me.hasContentsPage()) {
                me.resetBook();
                return
            }
        }

        me.renderBook()
    }

    /**
     * @summary Repaints the jacket when its editorial data changes.
     * @protected
     */
    afterSetCover() {
        if (this.isConstructed) this.resetBook()
    }

    /**
     * @summary Updates the active binding modifier class and repaints the book without resetting `pageId`.
     * @param {String}           value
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

    /**
     * @summary Refreshes the fullscreen control, exiting first if the host withdraws it.
     * @param {Boolean} value
     * @protected
     */
    afterSetEnableFullscreen(value) {
        let me = this;

        if (!me.isConstructed) return;
        if (!value && me.fullscreen) me.fullscreen = false;
        else me.renderBook()
    }

    /**
     * @summary Projects a fullscreen change made by the host or the navigation button.
     * @param {Boolean} value
     * @protected
     */
    afterSetFullscreen(value) {
        let me = this;

        if (!me.isConstructed) return;

        me.transitionViewportFullscreen({
            fullscreen  : Boolean(value),
            onApplyState: () => me.renderBook(true),
            onEnterStart: () => me.syncFullscreenFocus(),
            onSettled   : () => me.mounted && me.syncFullscreenFocus()
        })
    }

    /**
     * @summary Applies an initially expanded book's focus trap on mount and retires gestures on departure.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        let me = this;

        super.afterSetMounted(value, oldValue);
        if (value && me.fullscreen) me.syncFullscreenFocus();

        if (!value && oldValue) {
            me.clearViewportFullscreenTransition();
            me.resetBook()
        }
    }

    /**
     * @summary Announces one settled change, including direct config writes by a host.
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetPageId(value, oldValue) {
        let me = this;

        if (me.isConstructed) {
            me.resetBook();
            me.fire('changePage', {pageId: value, oldPageId: oldValue})
        }
    }

    /**
     * @summary Keeps a selected ID that survives replacing the edition.
     * @protected
     */
    afterSetPages() {
        if (this.isConstructed) this.reconcilePages()
    }

    /**
     * @summary Refreshes the standalone spread and chapter links when the base URL changes.
     * @protected
     */
    afterSetStandaloneHref() {
        if (this.isConstructed) this.renderBook()
    }

    /**
     * @summary Follows elapsed time on the owning window's frames. A new drag or command invalidates the run.
     * Duration stays strictly bounded for multi-leaf bundled chapter turns regardless of page distance.
     * @param {Object} turn
     * @param {Number} end Lower (0) or higher (1) spread.
     * @protected
     */
    async animateTurn(turn, end) {
        let me         = this,
            generation = ++turn.generation,
            active     = () => me.turn === turn && turn.generation === generation;

        turn.end = end;

        try {
            await turn.ready;
            if (!active()) return;

            let from      = turn.progress,
                leafCount = turn.leaves.length,
                baseMs    = leafCount > 1 ? 680 + (leafCount - 1) * 90 : (turn.first < 0 ? 720 : 620),
                duration  = baseMs * Math.abs(end - from),
                start     = performance.now();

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
     * @summary A host must enable fullscreen reading before the book can expand.
     * @param {Boolean} value
     * @returns {Boolean}
     * @protected
     */
    beforeSetFullscreen(value) {
        return Boolean(value && this.enableFullscreen)
    }

    /**
     * @summary Resolves unknown IDs to the cover after initial configs have arrived.
     * @param {String|null} value
     * @returns {String|null}
     */
    beforeSetPageId(value) {
        return !this.isConstructed || this.isValidPageId(value) ? value : null
    }

    /**
     * @summary Mounts the two stationary pages behind an adjacent moving leaf. Both directions use the same
     * geometry, so reversing a turn never swaps its visible artwork halfway through.
     * @param {Number} direction Forward (+1) or backward (-1).
     * @returns {Object|null} Active turn.
     * @protected
     */
    beginTurn(direction) {
        let me     = this,
            target = me.adjacentSpread(direction);

        return me.beginTurnTo({commitOnInterrupt: false, targetPageId: me.pageIdForSpreadIndex(target), targetSpread: target})
    }

    /**
     * @summary Mounts stationary underlays and one or more moving leaves between the current spread and `targetSpread`.
     * Adjacent moves use one leaf; distant chapter moves use a bounded stack of staggered leaves.
     * @param {Object}      data
     * @param {Boolean}     [data.commitOnInterrupt=false]
     * @param {Number|null} [data.progress=null]
     * @param {String|null} data.targetPageId
     * @param {Number}      data.targetSpread
     * @returns {Object|null} Active turn.
     * @protected
     */
    beginTurnTo({commitOnInterrupt=false, progress=null, targetPageId, targetSpread}) {
        let me      = this,
            current = me.spreadIndex();

        if (targetSpread === current || targetSpread < -1 || targetSpread > me.maxSpreadIndex()) {
            return null
        }

        let first     = Math.min(current, targetSpread),
            last      = Math.max(current, targetSpread),
            distance  = last - first,
            direction = targetSpread > current ? 1 : -1,
            leafCount = Math.min(me.constructor.maxBundleLeaves, distance),
            leaves    = me.buildTurnLeaves({first, last, leafCount}),
            resting   = me.turn?.resting || me.getVdomRoot().cn[0].cn.filter(node => node.cls.includes('neo-book-resting')),
            turn      = me.turn = {
                commitOnInterrupt,
                direction,
                end       : direction > 0 ? 1 : 0,
                first,
                generation: 0,
                last,
                leaves,
                origin    : current,
                progress  : progress ?? (direction > 0 ? 0 : 1),
                resting,
                targetPageId,
                targetSpread
            };

        me.contentsOpen = false;
        me.renderBook();
        turn.ready = me.promiseUpdate();
        return turn
    }

    /**
     * @summary Updates only the `page` query parameter on `baseHref`, preserving the authored URL shape and hash.
     * @param {String|null} baseHref
     * @param {String|null} pageId
     * @returns {String|null}
     * @protected
     */
    buildStandaloneHref(baseHref, pageId) {
        if (typeof baseHref !== 'string' || !baseHref.trim()) return null;

        let hashIndex  = baseHref.indexOf('#'),
            hash       = hashIndex >= 0 ? baseHref.slice(hashIndex) : '',
            beforeHash = hashIndex >= 0 ? baseHref.slice(0, hashIndex) : baseHref,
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
     * @summary Creates staggered leaf timing and strip budgets for single-leaf and bundled multi-leaf turns.
     * @param {Object} data
     * @param {Number} data.first
     * @param {Number} data.last
     * @param {Number} data.leafCount
     * @returns {Object[]}
     * @protected
     */
    buildTurnLeaves({first, last, leafCount}) {
        if (leafCount <= 1) {
            let jacket = first < 0;

            return [{
                index : 0,
                jacket,
                offset: 0,
                span  : 1,
                strips: jacket ? 1 : 16
            }]
        }

        let stagger = leafCount === 2 ? .24 : leafCount === 3 ? .32 : .36,
            span    = 1 - stagger;

        return Array.from({length: leafCount}, (_, index) => {
            let jacket = index === 0 && first < 0;

            return {
                index,
                jacket,
                offset: (index / (leafCount - 1)) * stagger,
                span,
                strips: jacket ? 1 : 12
            }
        })
    }

    /**
     * @summary Settles the selected page, preserving exact recto chapter targets and original IDs on reversal.
     * @param {Object} turn
     * @param {Number} end
     * @protected
     */
    finishTurn(turn, end) {
        let me    = this,
            index = end ? turn.last : turn.first;

        me.turn = null;

        if (index === turn.origin) {
            me.renderBook()
        } else {
            let targetId = index === turn.targetSpread ? turn.targetPageId : me.pageIdForSpreadIndex(index);

            me.goToPage(targetId)
        }
    }

    /**
     * @summary Resolves a shareable native href for a chapter link from host-supplied `chapter.href` or `standaloneHref`.
     * @param {Object} chapter
     * @returns {String|null}
     * @protected
     */
    getChapterHref(chapter) {
        if (chapter?.href) return chapter.href;
        return this.buildStandaloneHref(this.standaloneHref, chapter?.pageId || null)
    }

    /**
     * @summary Resolves valid ordered chapter entries against the current `pages` sequence, computing each
     * chapter's 1-based folio from the active edition order and omitting entries targeting unknown page IDs.
     * @returns {Object[]}
     * @protected
     */
    getResolvedChapters() {
        let me       = this,
            chapters = me.chapters,
            pages    = me.pages || [];

        if (!Array.isArray(chapters) || !chapters.length || !pages.length) {
            return []
        }

        let seen     = new Set(),
            resolved = [];

        for (let entry of chapters) {
            let id     = typeof entry?.id === 'string' ? entry.id.trim() : '',
                title  = typeof entry?.title === 'string' ? entry.title.trim() : '',
                pageId = typeof entry?.pageId === 'string' ? entry.pageId.trim() : '';

            if (!id || !title || !pageId || seen.has(id)) continue;

            let pageIndex = pages.findIndex(page => page.id === pageId);

            if (pageIndex < 0) continue;

            seen.add(id);
            resolved.push({
                folio   : pageIndex + 1,
                href    : typeof entry.href === 'string' && entry.href.trim() ? entry.href.trim() : null,
                id,
                pageId,
                pageIndex,
                subtitle: typeof entry.subtitle === 'string' && entry.subtitle.trim() ? entry.subtitle.trim() : null,
                title
            })
        }

        return resolved
    }

    /**
     * @summary Derives a native link to the standalone reader for the current cover, contents, or spread.
     * Preserves the authored URL shape (absolute or relative) and updates only its `page` query parameter.
     * @returns {String|null}
     * @protected
     */
    getStandaloneSpreadHref() {
        let me = this;

        return me.buildStandaloneHref(me.standaloneHref, me.pageId)
    }

    /**
     * @summary Jumps directly to a page, opening contents spread, or cover, including when a turn is in flight.
     * @param {String|null} id
     */
    goToPage(id) {
        let me = this;

        me.contentsOpen = false;
        me.turn = me.drag = null;

        let next = me.isValidPageId(id) ? id : null;

        if (me.pageId === next) me.renderBook();
        else me.pageId = next
    }

    /**
     * @summary Returns `true` when at least one chapter resolves against `pages`, enabling the opening contents leaf.
     * @returns {Boolean}
     * @protected
     */
    hasContentsPage() {
        return this.getResolvedChapters().length > 0
    }

    /**
     * @summary Checks whether `id` targets an existing picture page or the opening contents spread of a chaptered book.
     * @param {String|null} id
     * @returns {Boolean}
     * @protected
     */
    isValidPageId(id) {
        let me = this;

        if (id == null) return false;
        if (me.pages?.some(page => page.id === id)) return true;
        return id === me.constructor.contentsPageId && me.hasContentsPage()
    }

    /**
     * @summary Computes the clamped `[0, 1]` bend progress of a single leaf within a single or bundled turn.
     * @param {Object} turn
     * @param {Object} leaf
     * @returns {Number}
     * @protected
     */
    leafProgress(turn, leaf) {
        let raw = leaf.span < 1 ? (turn.progress - leaf.offset) / leaf.span : turn.progress;

        return Math.max(0, Math.min(1, raw))
    }

    /**
     * @summary Computes deterministic stacking order for each leaf in a bundled fan so mid-air and resting
     * leaves never clip through one another in either travel direction.
     * @param {Object} data
     * @param {Number} data.leafIndex
     * @param {Number} data.progress
     * @param {Object} data.turn
     * @returns {Number}
     * @protected
     */
    leafZIndex({leafIndex, progress, turn}) {
        let count = turn.leaves.length;

        if (count <= 1) return 2;

        let arcLift   = Math.sin(Math.PI * progress) * 100,
            stackBias = ((count - 1 - leafIndex) * (1 - progress) + leafIndex * progress) * 4;

        return 10 + Math.round(arcLift + stackBias)
    }

    /**
     * @summary Returns the highest valid spread index for the active layout and chapter configuration.
     * @returns {Number}
     * @protected
     */
    maxSpreadIndex() {
        let me    = this,
            count = me.pages?.length || 0;

        if (!count) return -1;

        return me.pageOffset() + (me.compact ? count - 1 : Math.floor((count - 1) / 2))
    }

    /**
     * @summary Runs an adjacent turn, accumulates same-direction button bursts against the pending destination,
     * or settles immediately for reduced motion and offscreen consumers.
     * @param {Number} direction Forward (+1) or backward (-1).
     * @protected
     */
    navigate(direction) {
        let me  = this,
            end = direction > 0 ? 1 : 0;

        if (me.turn) {
            let activeTurn = me.turn,
                wasDrag    = Boolean(me.drag);

            me.drag = null;

            if (!wasDrag && activeTurn.direction === direction && activeTurn.end === end) {
                let targetSpread = Math.max(-1, Math.min(me.maxSpreadIndex(), activeTurn.targetSpread + direction));

                if (targetSpread !== activeTurn.targetSpread) {
                    let prevDistance = Math.max(1, activeTurn.last - activeTurn.first),
                        newDistance  = Math.abs(targetSpread - activeTurn.origin),
                        moved        = direction > 0 ? activeTurn.progress : 1 - activeTurn.progress,
                        scaledMoved  = Math.max(0, Math.min(.85, moved * (prevDistance / newDistance))),
                        progress     = direction > 0 ? scaledMoved : 1 - scaledMoved;

                    activeTurn.generation++;

                    let turn = me.beginTurnTo({
                        commitOnInterrupt: activeTurn.commitOnInterrupt,
                        progress,
                        targetPageId     : me.pageIdForSpreadIndex(targetSpread),
                        targetSpread
                    });

                    if (turn) me.animateTurn(turn, end)
                }

                return
            }

            me.animateTurn(activeTurn, end)
        } else if (Neo.config.prefersReducedMotion || !me.mounted) {
            let target = me.adjacentSpread(direction);

            if (target !== me.spreadIndex()) me.goToPage(me.pageIdForSpreadIndex(target))
        } else {
            let turn = me.beginTurn(direction);

            if (turn) me.animateTurn(turn, end)
        }
    }

    /**
     * @summary Turns toward the following spread.
     */
    next() {
        this.navigate(1)
    }

    /**
     * @summary Routes native control and chapter activations while leaving modified clicks and ordinary content links
     * to the browser.
     * @param {Object} data
     */
    onBookClick({altKey, button, ctrlKey, metaKey, path, shiftKey}) {
        let me       = this,
            modified = Boolean(altKey || ctrlKey || metaKey || shiftKey || (button ?? 0) !== 0);

        for (let node of path || []) {
            let action    = node.data?.bookAction,
                chapterId = node.data?.bookChapter,
                id        = node.data?.bookPage;

            if (chapterId !== undefined) {
                if (modified) return;
                me.focus({id: me.id + '-contents', preventScroll: true});
                return me.openChapter(chapterId)
            }

            if (action === 'contents-page') {
                if (modified) return;
                me.focus({id: me.id + '-contents', preventScroll: true});
                return me.openContents()
            }

            if (id !== undefined) {
                if (modified) return;
                me.focus({id: me.id + '-contents', preventScroll: true});
                return me.goToPage(id)
            }

            if (action === 'open') {
                me.focus({id: me.id + '-next', preventScroll: true});
                return me.next()
            }

            if (action === 'next') return me.next();
            if (action === 'previous') return me.previous();
            if (action === 'fullscreen') return me.toggleFullscreen();

            if (action === 'contents' && me.pages?.length) {
                me.contentsOpen = !me.contentsOpen;
                me.turn = me.drag = null;
                return me.renderBook()
            }
        }
    }

    /**
     * @summary Supports arrow and boundary keys while preserving native Enter and Space.
     * @param {Object} data
     * @protected
     */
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
            case 'Escape':
                if (me.contentsOpen) {
                    me.focus({id: me.id + '-contents', preventScroll: true})
                } else if (me.fullscreen) {
                    return me.toggleFullscreen()
                }
                return me.goToPage(me.pageId)
        }
    }

    /**
     * @summary Fits the reading mode to the actual embed width, preserving committed chapter targets on resize.
     * @param {Object} data
     * @protected
     */
    onBookResize({rect: {height, width}}) {
        let me      = this,
            compact = width < 650;

        me.bookWidth  = width;
        me.bookHeight = height;

        if (compact !== Boolean(me.compact)) {
            let pendingTarget = !me.drag && me.turn?.commitOnInterrupt ? me.turn.targetPageId : undefined;

            me.compact = compact;

            if (pendingTarget !== undefined) {
                me.goToPage(pendingTarget)
            } else {
                me.resetBook()
            }
        }
    }

    /**
     * @summary Builds the initial spread after the edition, chapters, and starting ID have all been applied,
     * entering fullscreen immediately when constructed with `fullscreen: true`.
     * @protected
     */
    onConstructed() {
        let me = this;

        super.onConstructed();
        me.reconcilePages();

        if (me.fullscreen) {
            me.transitionViewportFullscreen({
                fullscreen  : true,
                onApplyState: () => me.renderBook(true)
            })
        }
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
     * @summary Opens a resolved chapter by ID using a single-leaf or bundled multi-leaf turn.
     * Ignores unknown chapter IDs without changing state.
     * @param {String} chapterId
     * @returns {Boolean} `true` when the chapter resolved to an existing page.
     */
    openChapter(chapterId) {
        let chapter = this.getResolvedChapters().find(item => item.id === chapterId);

        if (!chapter) return false;

        this.turnToPage(chapter.pageId);
        return true
    }

    /**
     * @summary Turns to the opening printed contents spread when the active edition defines chapters.
     * @returns {Boolean} `true` when the book has an opening contents spread.
     */
    openContents() {
        let me = this;

        if (!me.hasContentsPage()) return false;

        me.turnToPage(me.constructor.contentsPageId);
        return true
    }

    /**
     * @summary Maps a spread index back to its canonical leading `pageId`, `contentsPageId`, or `null` (cover).
     * @param {Number} spreadIndex
     * @returns {String|null}
     * @protected
     */
    pageIdForSpreadIndex(spreadIndex) {
        let me = this;

        if (spreadIndex < 0) return null;
        if (me.hasContentsPage() && spreadIndex === 0) return me.constructor.contentsPageId;

        let offset    = me.pageOffset(),
            pageIndex = me.compact ? spreadIndex - offset : (spreadIndex - offset) * 2;

        return me.pages?.[pageIndex]?.id ?? null
    }

    /**
     * @summary Returns `1` when the opening contents spread precedes picture page 1, otherwise `0`.
     * @returns {Number}
     * @protected
     */
    pageOffset() {
        return this.hasContentsPage() ? 1 : 0
    }

    /**
     * @summary Paints all active turn leaves and shadows in one compositor update without diffing page content.
     * @param {Object} turn
     * @param {Number} progress
     * @protected
     */
    paintTurn(turn, progress) {
        let me        = this,
            leafCount = turn.leaves.length,
            deltas    = [{id: me.id + '-stage', style: {'--neo-gallery-book-progress': String(progress)}}];

        turn.progress = progress;

        for (let leafIndex = 0; leafIndex < leafCount; leafIndex++) {
            let leaf   = turn.leaves[leafIndex],
                lp     = me.leafProgress(turn, leaf),
                prefix = leafCount > 1 ? `${me.id}-leaf-${leafIndex}-strip-` : `${me.id}-strip-`;

            if (leafCount > 1) {
                deltas.push({
                    id   : `${me.id}-leaf-${leafIndex}`,
                    style: {
                        '--neo-gallery-book-leaf-progress': String(lp),
                        zIndex                            : String(me.leafZIndex({leafIndex, progress: lp, turn}))
                    }
                })
            }

            let strips = me.projectLeaf(turn, leafIndex);

            for (let i = 0; i < strips.length; i++) {
                deltas.push({id: prefix + i, style: strips[i]})
            }
        }

        Neo.applyDeltas(me.windowId, deltas)
    }

    /**
     * @summary Turns toward the preceding spread, opening contents, or cover.
     */
    previous() {
        this.navigate(-1)
    }

    /**
     * @summary Projects a bending sheet onto the book plane. Each strip starts at its predecessor's
     * outer edge. Projecting the four corners in one plane keeps the two faces and their depth order
     * consistent across compositors, including when a strip crosses the camera's line of sight.
     * @param {Object} turn
     * @param {Number} [leafIndex=0]
     * @returns {Object[]} Projective transform, paint order and visible face per strip.
     * @protected
     */
    projectLeaf(turn, leafIndex=0) {
        let me          = this,
            leaf        = turn.leaves[leafIndex],
            progress    = me.leafProgress(turn, leaf),
            count       = leaf.strips,
            leafCount   = turn.leaves.length,
            width       = me.bookWidth || 800,
            stripWidth  = width / ((me.compact ? 1 : 2) * count),
            centerY     = (me.bookHeight || width / 1.94) / 2,
            centerX     = me.compact ? width / 2 : 0,
            perspective = Math.max(3200, width * 6),
            curl        = count === 1 ? 0 : Math.sin(Math.PI * progress) * (leafCount > 1 ? .82 : 1.33),
            slope       = leafCount > 1 ? 0 : -.045 * curl,
            x           = 0,
            y           = 0,
            z           = 0;

        return Array.from({length: count}, (_, i) => {
            let angle  = -Math.PI * progress + curl * (.54 - i / Math.max(1, count - 1)),
                dx     = Math.cos(angle),
                dz     = -Math.sin(angle),
                dy     = slope * dx,
                w      = 1 - z / perspective,
                dw     = -dz / perspective,
                x0     = x - centerX * z / perspective,
                y0     = y - centerY * z / perspective,
                ax     = dx + centerX * dw,
                ay     = dy + centerY * dw,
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

    /**
     * @summary Clears an invalid selection after an edition or chapter replacement.
     * @protected
     */
    reconcilePages() {
        let me = this;

        if (me.pageId != null && !me.isValidPageId(me.pageId)) {
            me.pageId = null
        }

        me.resetBook()
    }

    /**
     * @summary Rebuilds the semantic resting pages, bounded animation surface and persistent navigation.
     * @param {Boolean} [silent=false] Skip calling `update()` when the caller flushes via `promiseUpdate()`.
     * @protected
     */
    renderBook(silent=false) {
        let me = this,
            {compact, contentsOpen, cover, pages = [], turn} = me,
            root     = me.getVdomRoot(),
            chapters = me.getResolvedChapters(),
            hasToc   = chapters.length > 0,
            offset   = hasToc ? 1 : 0,
            current  = me.spreadIndex(),
            button   = (action, label, disabled) => ({
                id             : me.id + '-' + action, tag: 'button', type: 'button', text: label,
                data           : {book: {action}},
                'aria-disabled': String(Boolean(disabled)),
                ...(action === 'contents' && {'aria-expanded': String(Boolean(contentsOpen)), 'aria-controls': me.id + '-contents-panel'})
            }),
            stage    = {
                id : me.id + '-stage',
                cls: ['neo-book-stage', `neo-book-binding-${me.coverStyle}`, compact ? 'neo-book-single' : 'neo-book-spread'],
                cn : []
            },
            put      = (side, content) => stage.cn.push({
                cls: ['neo-book-slot', 'neo-book-' + side, turn ? 'neo-book-underlay' : 'neo-book-resting'],
                ...(turn && {'aria-hidden': 'true'}),
                cn : [content]
            });

        if (turn) {
            let {first, last, leaves} = turn,
                jacket                = first < 0;

            // Touch events keep their original native target through lift, even as the sheet moves above it.
            stage.cn.push(...turn.resting);
            stage.style = {'--neo-gallery-book-progress': String(turn.progress)};
            stage.cls.push('neo-book-moving');
            if (jacket) stage.cls.push('neo-book-opening');
            if (leaves.length > 1) stage.cls.push('neo-book-bundled');
            if (!compact && !jacket) put('left', me.renderSlotContent({side: 'left', spreadIndex: first, visual: true}));
            put('right', me.renderSlotContent({side: 'right', spreadIndex: last, visual: true}));
            stage.cn.push(...leaves.map((_, index) => me.renderLeaf(turn, index)))
        } else if (current < 0) {
            stage.cls.push('neo-book-closed');
            put('right', me.renderCover())
        } else if (compact) {
            put('right', me.renderSlotContent({side: 'right', spreadIndex: current}))
        } else {
            put('left', me.renderSlotContent({side: 'left', spreadIndex: current}));
            put('right', me.renderSlotContent({side: 'right', spreadIndex: current}))
        }

        let count = pages?.length || 0,
            range = current < 0
                ? 'Cover'
                : (hasToc && current === 0
                    ? 'Contents'
                    : (() => {
                        let start = compact ? current - offset : (current - offset) * 2;
                        return compact || start + 1 >= count ? String(start + 1) : (start + 1) + '–' + (start + 2)
                    })()),
            standaloneHref = me.getStandaloneSpreadHref(),
            standaloneText = me.pageId === me.constructor.contentsPageId && hasToc
                ? 'Open contents'
                : (me.pageId ? 'Open spread' : 'Open edition');

        root['aria-label'] = cover?.title || 'Gallery book';
        root['data-book-fullscreen'] = me.fullscreen || me.isViewportFullscreenActive() ? 'true' : null;
        root.cn = [
            stage,
            {tag: 'nav', cls: ['neo-book-controls'], 'aria-label': 'Book navigation', cn: [
                button('previous', 'Previous', !turn && current < 0),
                {tag: 'span', cls: ['neo-book-folio'], 'aria-live': 'polite', text: range + ' / ' + count},
                button('next', 'Next', !turn && me.adjacentSpread(1) === current),
                button('contents', 'Contents', !count),
                ...(me.enableFullscreen ? [{
                    ...button('fullscreen', me.fullscreen ? 'Exit fullscreen' : 'Fullscreen', false),
                    'aria-pressed': String(Boolean(me.fullscreen))
                }] : []),
                ...(standaloneHref ? [{
                    tag : 'a',
                    cls : ['neo-book-standalone'],
                    href: standaloneHref,
                    text: standaloneText
                }] : [])
            ]},
            me.renderContentsPanel(chapters, pages)
        ];

        if (me.mounted && !silent) me.update()
    }

    /**
     * @summary Builds an image-free typographic paper sheet for interior leaves of a bundled chapter fan so
     * mounted images stay strictly bounded across long jumps.
     * @param {Object} sample
     * @param {Number} sample.folio
     * @param {String} sample.title
     * @returns {Object}
     * @protected
     */
    renderBundleSheet({folio, title}) {
        let folioText = String(folio).padStart(2, '0');

        return {
            cls          : ['neo-book-paper', 'neo-book-bundle-sheet'],
            'aria-hidden': 'true',
            cn           : [
                {tag: 'span', cls: ['neo-book-bundle-kicker'], text: title || `Plate ${folioText}`},
                {cls: ['neo-book-bundle-emblem'], cn: [
                    {cls: ['neo-book-bundle-rule']},
                    {tag: 'span', cls: ['neo-book-bundle-folio'], text: folioText},
                    {cls: ['neo-book-bundle-rule']}
                ]},
                {cls: ['neo-book-page-footer']}
            ]
        }
    }

    /**
     * @summary Builds the printed opening contents page inside the physical book with semantic, keyboard-activatable
     * chapter links and dynamically resolved folios.
     * @param {Boolean} [visual=false] Remove interactive semantics from animation-only copies.
     * @returns {Object}
     * @protected
     */
    renderContentsPage(visual=false) {
        let me       = this,
            chapters = me.getResolvedChapters(),
            folio    = me.compact ? 'i' : 'ii';

        return {
            tag         : 'article',
            cls         : ['neo-book-paper', 'neo-book-contents-page'],
            'aria-label': visual ? undefined : 'Book contents',
            cn          : [
                {tag: 'h3', text: 'Contents'},
                {
                    tag: 'ol',
                    cls: ['neo-book-chapter-list'],
                    cn : chapters.map(chapter => {
                        let href       = visual ? null : me.getChapterHref(chapter),
                            folioText  = String(chapter.folio).padStart(2, '0'),
                            innerNodes = [
                                {cls: ['neo-book-chapter-copy'], cn: [
                                    {tag: 'span', cls: ['neo-book-chapter-title'], text: chapter.title},
                                    ...(chapter.subtitle ? [{tag: 'span', cls: ['neo-book-chapter-subtitle'], text: chapter.subtitle}] : [])
                                ]},
                                {tag: 'span', cls: ['neo-book-chapter-leader'], 'aria-hidden': 'true'},
                                {tag: 'span', cls: ['neo-book-chapter-folio'], text: folioText}
                            ];

                        if (visual) {
                            return {tag: 'li', cn: [{cls: ['neo-book-chapter-link'], cn: innerNodes}]}
                        }

                        return {
                            tag: 'li',
                            cn : [{
                                tag : href ? 'a' : 'button',
                                cls : ['neo-book-chapter-link'],
                                data: {
                                    book: {chapter: chapter.id, page: chapter.pageId},
                                    neo : {workerClick: href ? 'true' : null}
                                },
                                href: href || undefined,
                                type: href ? undefined : 'button',
                                cn  : innerNodes
                            }]
                        }
                    })
                },
                {cls: ['neo-book-page-footer'], cn: [
                    {tag: 'span', cls: ['neo-book-contents-hint'], text: 'Select a chapter to turn'},
                    {tag: 'span', cls: ['neo-book-page-number'], text: folio}
                ]}
            ]
        }
    }

    /**
     * @summary Builds the persistent expandable Contents drawer below the controls bar, exposing chapter jumps,
     * a return action to the opening contents spread, and individual page entries.
     * @param {Object[]} chapters
     * @param {Object[]} pages
     * @returns {Object}
     * @protected
     */
    renderContentsPanel(chapters, pages) {
        let me = this;

        if (!me.contentsOpen) {
            return {
                id          : me.id + '-contents-panel',
                tag         : 'nav',
                cls         : ['neo-book-contents'],
                'aria-label': 'Table of contents',
                removeDom   : true,
                cn          : []
            }
        }

        let currentPageIndex = (pages || []).findIndex(page => page.id === me.pageId),
            activeStart      = me.spreadStart(),
            activePageIds    = new Set(
                activeStart >= 0
                    ? (me.compact ? [pages[activeStart]?.id] : [pages[activeStart]?.id, pages[activeStart + 1]?.id])
                    : []
            ),
            activeChapterId  = currentPageIndex >= 0
                ? chapters.reduce((found, chapter) => chapter.pageIndex <= currentPageIndex ? chapter.id : found, null)
                : null,
            pageList         = {
                tag: 'ol',
                cn : (pages || []).map(page => ({
                    tag: 'li',
                    cn : [{
                        tag : 'button',
                        type: 'button',
                        text: page.title,
                        data: {book: {page: page.id}},
                        ...(activePageIds.has(page.id) && {'aria-current': 'page', cls: ['neo-book-contents-active']})
                    }]
                }))
            };

        if (!chapters.length) {
            return {
                id          : me.id + '-contents-panel',
                tag         : 'nav',
                cls         : ['neo-book-contents'],
                'aria-label': 'Table of contents',
                removeDom   : false,
                cn          : [pageList]
            }
        }

        let chapterItems = [];

        if (me.pageId !== me.constructor.contentsPageId) {
            let contentsHref = me.buildStandaloneHref(me.standaloneHref, me.constructor.contentsPageId);

            chapterItems.push({
                tag: 'li',
                cn : [{
                    tag : contentsHref ? 'a' : 'button',
                    cls : ['neo-book-contents-chapter'],
                    data: {
                        book: {action: 'contents-page'},
                        neo : {workerClick: contentsHref ? 'true' : null}
                    },
                    href: contentsHref || undefined,
                    text: 'Opening contents',
                    type: contentsHref ? undefined : 'button'
                }]
            })
        }

        for (let chapter of chapters) {
            let href     = me.getChapterHref(chapter),
                isActive = chapter.id === activeChapterId,
                cls      = isActive ? ['neo-book-contents-chapter', 'neo-book-contents-active'] : ['neo-book-contents-chapter'],
                label    = `${chapter.title} · ${String(chapter.folio).padStart(2, '0')}`;

            chapterItems.push({
                tag: 'li',
                cn : [{
                    tag : href ? 'a' : 'button',
                    cls,
                    data: {
                        book: {chapter: chapter.id, page: chapter.pageId},
                        neo : {workerClick: href ? 'true' : null}
                    },
                    href: href || undefined,
                    text: label,
                    type: href ? undefined : 'button',
                    ...(isActive && {'aria-current': 'true'})
                }]
            })
        }

        return {
            id          : me.id + '-contents-panel',
            tag         : 'nav',
            cls         : ['neo-book-contents'],
            'aria-label': 'Table of contents',
            removeDom   : false,
            cn          : [
                {cls: ['neo-book-contents-section'], cn: [
                    {tag: 'h4', text: 'Chapters'},
                    {tag: 'ol', cls: ['neo-book-contents-chapters'], cn: chapterItems}
                ]},
                {cls: ['neo-book-contents-section'], cn: [
                    {tag: 'h4', text: 'Pages'},
                    pageList
                ]}
            ]
        }
    }

    /**
     * @summary Constructs the jacket artwork and title. Its navigation button stays native when the book is closed.
     * @param {Boolean} [visual=false] Render a noninteractive copy for the moving leaf.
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
                            tag : visual ? 'span' : 'button',
                            cls : ['neo-book-open-button'],
                            data: visual ? undefined : {book: {action: 'open'}},
                            type: visual ? undefined : 'button',
                            text: 'Open book'
                        }] : [])
                    ]
                }
            ]
        }
    }

    /**
     * @summary Builds the calm editorial frontispiece facing the printed opening contents page on desktop spreads.
     * @param {Boolean} [visual=false] Remove interactive semantics from animation-only copies.
     * @returns {Object}
     * @protected
     */
    renderFrontispiece(visual=false) {
        let me           = this,
            title        = me.cover?.title || 'Gallery book',
            chapterCount = me.getResolvedChapters().length,
            pageCount    = me.pages?.length || 0,
            summary      = `${chapterCount} ${chapterCount === 1 ? 'chapter' : 'chapters'} · ${pageCount} ${pageCount === 1 ? 'plate' : 'plates'}`;

        return {
            tag          : visual ? 'div' : 'article',
            cls          : ['neo-book-paper', 'neo-book-frontispiece'],
            'aria-hidden': visual ? 'true' : undefined,
            cn           : [
                {tag: 'span', cls: ['neo-book-frontispiece-kicker'], text: 'Illustrated edition'},
                {cls: ['neo-book-frontispiece-body'], cn: [
                    {tag: visual ? 'p' : 'h2', cls: ['neo-book-frontispiece-title'], text: title},
                    {cls: ['neo-book-frontispiece-rule']},
                    {tag: 'p', cls: ['neo-book-frontispiece-meta'], text: summary}
                ]},
                {cls: ['neo-book-page-footer'], cn: [
                    {tag: 'span', cls: ['neo-book-page-number'], text: 'i'}
                ]}
            ]
        }
    }

    /**
     * @summary Bends one leaf at adjacent hinges. Each narrow face crops the matching portion of
     * a full page, including its type. The rigid jacket uses a single hinge. The whole surface is inert.
     * @param {Object} turn
     * @param {Number} [leafIndex=0]
     * @returns {Object}
     * @protected
     */
    renderLeaf(turn, leafIndex=0) {
        let me                    = this,
            {first, last, leaves} = turn,
            leafCount             = leaves.length,
            leaf                  = leaves[leafIndex],
            strips                = me.projectLeaf(turn, leafIndex),
            count                 = strips.length,
            lp                    = me.leafProgress(turn, leaf),
            prefix                = leafCount > 1 ? `${me.id}-leaf-${leafIndex}-strip-` : `${me.id}-strip-`,
            front                 = () => {
                if (leafIndex === 0) {
                    return leaf.jacket ? me.renderCover(true) : me.renderSlotContent({side: 'right', spreadIndex: first, visual: true})
                }

                return me.renderBundleSheet(me.sampleIntermediatePage({first, isBack: false, last, leafCount, leafIndex}))
            },
            back      = () => {
                if (leafIndex === leafCount - 1) {
                    return me.renderSlotContent({side: me.compact ? 'right' : 'left', spreadIndex: last, visual: true})
                }

                return me.renderBundleSheet(me.sampleIntermediatePage({first, isBack: true, last, leafCount, leafIndex}))
            };

        let cn = strips.map((style, i) => {
            let face = (isBack, content) => ({
                cls: ['neo-book-face', isBack ? 'neo-book-back' : 'neo-book-front'],
                cn : [{cls: ['neo-book-imprint'], style: {transform: 'translateX(' + (-100 * (isBack ? count - 1 - i : i) / count) + '%)'}, cn: [content]}]
            });

            return {
                id   : prefix + i,
                cls  : ['neo-book-hinge'],
                style: {...style, '--neo-gallery-book-strip-index': String(i)},
                cn   : [face(false, front()), face(true, back())]
            }
        });

        return {
            ...(leafCount > 1 && {id: `${me.id}-leaf-${leafIndex}`}),
            cls          : leafCount > 1 ? ['neo-book-leaf', 'neo-book-bundle-leaf'] : ['neo-book-leaf'],
            'aria-hidden': 'true',
            inert        : true,
            style        : {
                '--neo-gallery-book-strips': String(count),
                ...(leafCount > 1 && {
                    '--neo-gallery-book-leaf-progress': String(lp),
                    zIndex                            : String(me.leafZIndex({leafIndex, progress: lp, turn}))
                })
            },
            cn
        }
    }

    /**
     * @summary Builds a screenshot page with its own heading, alternative text and native launch link.
     * @param {Number}  index
     * @param {Boolean} [visual=false] Remove interactive semantics from animation-only copies.
     * @returns {Object}
     * @protected
     */
    renderPage(index, visual=false) {
        let page = this.pages?.[index];

        if (!page) return {cls: ['neo-book-paper'], 'aria-hidden': 'true'};

        return {tag: 'article', cls: ['neo-book-paper', ...(page.caption ? ['neo-book-has-caption'] : [])], cn: [
            {tag: 'h3', text: page.title},
            {cls: ['neo-book-plate'], cn: page.image ? [{tag: 'img', src: page.image, alt: visual ? '' : page.alt || page.title, draggable: false}] : []},
            ...(page.caption ? [{tag: 'p', cls: ['neo-book-caption'], text: page.caption}] : []),
            {cls: ['neo-book-page-footer'], cn: [
                ...(page.href ? [{tag: visual ? 'span' : 'a', ...(!visual && {href: page.href}), text: page.linkText || 'Open example'}] : []),
                {tag: 'span', cls: ['neo-book-page-number'], text: String(index + 1).padStart(2, '0')}
            ]}
        ]}
    }

    /**
     * @summary Renders the left or right page content for any resting or underlay `spreadIndex`.
     * @param {Object}  data
     * @param {String}  data.side         `'left'` or `'right'`
     * @param {Number}  data.spreadIndex
     * @param {Boolean} [data.visual=false]
     * @returns {Object}
     * @protected
     */
    renderSlotContent({side, spreadIndex, visual=false}) {
        let me     = this,
            hasToc = me.hasContentsPage();

        if (spreadIndex < 0) return me.renderCover(visual);

        if (hasToc && spreadIndex === 0) {
            return side === 'left' && !me.compact ? me.renderFrontispiece(visual) : me.renderContentsPage(visual)
        }

        let offset    = hasToc ? 1 : 0,
            baseIndex = me.compact ? spreadIndex - offset : (spreadIndex - offset) * 2;

        return me.renderPage(side === 'right' && !me.compact ? baseIndex + 1 : baseIndex, visual)
    }

    /**
     * @summary Discards transient geometry while keeping the host's settled selection.
     * @protected
     */
    resetBook() {
        let me = this;

        me.turn = me.drag = null;
        me.renderBook()
    }

    /**
     * @summary Samples a representative intermediate page title and folio for an interior face of a bundled turn.
     * @param {Object}  data
     * @param {Number}  data.first
     * @param {Boolean} data.isBack
     * @param {Number}  data.last
     * @param {Number}  data.leafCount
     * @param {Number}  data.leafIndex
     * @returns {Object}
     * @protected
     */
    sampleIntermediatePage({first, isBack, last, leafCount, leafIndex}) {
        let me         = this,
            pages      = me.pages || [],
            offset     = me.pageOffset(),
            startPage  = Math.max(0, first < offset ? 0 : (me.compact ? first - offset : (first - offset) * 2 + 1)),
            endPage    = Math.min(Math.max(0, pages.length - 1), Math.max(startPage, me.compact ? last - offset : (last - offset) * 2)),
            totalSteps = Math.max(1, leafCount * 2 - 2),
            step       = Math.max(0, Math.min(totalSteps - 1, leafIndex * 2 - (isBack ? 0 : 1))),
            ratio      = (step + 1) / (totalSteps + 1),
            index      = Math.round(startPage + (endPage - startPage) * ratio);

        let chapter = me.getResolvedChapters().reduce((found, item) => item.pageIndex <= index ? item : found, null);

        return {
            folio: index + 1,
            title: chapter?.title || me.cover?.title || ''
        }
    }

    /**
     * @summary Returns the current resting spread index (`-1` cover, `0` opening contents when chaptered, then picture spreads).
     * @returns {Number}
     * @protected
     */
    spreadIndex() {
        return this.spreadIndexForPageId(this.pageId)
    }

    /**
     * @summary Maps a `pageId` (or `contentsPageId`, or `null`) to its spread index for the active layout.
     * @param {String|null} pageId
     * @returns {Number}
     * @protected
     */
    spreadIndexForPageId(pageId) {
        let me = this;

        if (pageId == null) return -1;

        let i = me.pages?.findIndex(page => page.id === pageId) ?? -1;

        if (i >= 0) {
            return me.pageOffset() + (me.compact ? i : Math.floor(i / 2))
        }

        if (pageId === me.constructor.contentsPageId && me.hasContentsPage()) {
            return 0
        }

        return -1
    }

    /**
     * @summary Returns the leading picture page index for the current layout, or `-1` for cover/contents.
     * @returns {Number}
     * @protected
     */
    spreadStart() {
        let me = this,
            i  = me.pages?.findIndex(page => page.id === me.pageId) ?? -1;

        return i < 0 || me.compact ? i : i - i % 2
    }

    /**
     * @summary Traps or releases focus after the navigation DOM lands. A host may enable the button and
     * enter fullscreen in the same config batch, or change mode again before the button is painted.
     * @protected
     */
    async syncFullscreenFocus() {
        let me                         = this,
            {fullscreen, id, windowId} = me;

        try {
            await me.promiseUpdate();
            if (!me.mounted || me.windowId !== windowId || me.fullscreen !== fullscreen) return;

            Neo.main.DomAccess.trapFocus({id, trap: fullscreen, windowId});
            me.focus({id: me.enableFullscreen ? id + '-fullscreen' : id, preventScroll: true})
        } catch (error) {
            if (error !== Neo.isDestroyed && !Neo.currentWorker.isDeparture(error, windowId)) throw error
        }
    }

    /**
     * @summary Toggles fullscreen reading in place while preserving the selected page.
     */
    toggleFullscreen() {
        let me = this;

        if (me.enableFullscreen) me.fullscreen = !me.fullscreen
    }

    /**
     * @summary Turns smoothly to a valid target page ID (or opening contents/cover), using a single leaf for adjacent
     * spreads and a bounded bundled stack for distant jumps, committing one final `changePage` with exact `targetId`.
     * @param {String|null} id
     */
    turnToPage(id) {
        let me       = this,
            targetId = me.isValidPageId(id) ? id : null;

        me.drag = null;

        if (me.turn) {
            me.turn.generation++
        }

        let current      = me.spreadIndex(),
            targetSpread = me.spreadIndexForPageId(targetId);

        if (targetSpread === current || Neo.config.prefersReducedMotion || !me.mounted) {
            me.goToPage(targetId);
            return
        }

        let end  = targetSpread > current ? 1 : 0,
            turn = me.beginTurnTo({commitOnInterrupt: true, targetPageId: targetId, targetSpread});

        if (turn) {
            me.animateTurn(turn, end)
        }
    }
}

export default Neo.setupClass(GalleryBook);
