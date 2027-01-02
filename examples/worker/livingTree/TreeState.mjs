import FrameClock    from '../FrameClock.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import Tickets       from './Tickets.mjs';

const
    githubUrlPrefixRe = /^(?:https?:\/\/)?(?:www\.)?github\.com\//i,
    repoSlugRe        = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/**
 * @summary What all windows of the tree share: the active repository, loading status, history, and how far the tree has grown.
 *
 * The slider, the growing tree, the repository input, and the Data Worker loader all write state here, and every
 * window reads it. Display strings for counts, progress, sampling, rate-limit countdowns and errors are computed
 * reactively through provider formulas.
 *
 * @class Neo.examples.worker.livingTree.TreeState
 * @extends Neo.state.Provider
 * @singleton
 */
class TreeState extends StateProvider {
    /**
     * What a mark of the file means, if the row is done.
     * @member {Object} states={I: 'Closed', M: 'Merged', P: 'Closed without a merge'}
     * @static
     */
    static states = {I: 'Closed', M: 'Merged', P: 'Closed without a merge'}

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.TreeState'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.TreeState',
        /**
         * `time` goes from 0 to 1, and every light takes the same moment of it. `count` are the lights that are born by then, `open` are
         * those that weren't done yet on that day, and `pulls` the pull requests among them. `chosen` is the place of a row, or null, and
         * `ticket` is what the page says about it. `isBlocked` is true once a browser didn't let another window open.
         * @member {Object} data
         */
        data: {
            asOf               : '',
            chosen             : null,
            count              : 0,
            coverageEnd        : '',
            coverageMode       : 'full',
            coverageStart      : '',
            dateText           : '',
            errorCode          : null,
            errorRepo          : '',
            errorStatus        : null,
            estimatedTotal     : 0,
            fromCache          : false,
            hasToken           : false,
            isBlocked          : false,
            isGrowing          : false,
            isLoaded           : false,
            isLoadingRepo      : false,
            isRateLimited      : false,
            isRefreshIncomplete: false,
            isTokenOpen        : false,
            loadedCount        : 0,
            loadedPages        : 0,
            marks              : [],
            nowMs              : 0,
            open               : 0,
            pulls              : 0,
            rateLimitResetAt   : null,
            repo               : null,
            repoInput          : '',
            sampled            : false,
            sampleStep         : 1,
            ticket             : {id: null, isOpen: false, openedText: '', stateText: '', title: '', url: ''},
            time               : 0,
            totalPages         : 0
        },
        /**
         * @member {Object} formulas
         */
        formulas: {
            countText      : ({count}) => TreeState.count(count),
            descriptionText: ({repo}) => repo
                ? `Every issue and pull request of ${repo} is one light in this tree. Height is time.`
                : 'Every ticket and every pull request of Neo.mjs, the software that runs this page, is one light in this tree. Height is time.',
            errorText: ({errorCode, errorRepo, errorStatus}) => TreeState.formatError({errorCode, errorRepo, errorStatus}),
            hintText : ({asOf, isBlocked}) => isBlocked
                ? 'The browser kept the second window closed. Allow pop-ups for this page, and try again.'
                : `Turn the tree, come closer, and pick a light to see what it was.${asOf && ` The history ends on ${asOf}.`}`,
            isCustomRepo: ({repo}) => Boolean(repo),
            openText    : ({open}) => TreeState.count(open),
            progressText: ({isLoadingRepo, isRateLimited, loadedCount, loadedPages, repo, totalPages}) => {
                if (!isLoadingRepo || isRateLimited || !repo) {
                    return ''
                }

                if (totalPages > 1 && loadedPages > 0) {
                    return `Loading page ${loadedPages} of ${totalPages} (${TreeState.count(loadedCount)} lights)…`
                }

                if (loadedCount > 0) {
                    return `Loaded ${TreeState.count(loadedCount)} lights…`
                }

                return `Loading ${repo} from GitHub…`
            },
            pullText     : ({pulls}) => TreeState.count(pulls),
            rateLimitText: ({isRateLimited, loadedCount, nowMs, rateLimitResetAt}) => {
                if (!isRateLimited || !rateLimitResetAt) {
                    return ''
                }

                let seconds  = Math.max(0, Math.ceil((rateLimitResetAt - (nowMs || Date.now())) / 1000)),
                    clock    = TreeState.formatResetClock(rateLimitResetAt),
                    waitText = seconds > 0 ? `in ${TreeState.formatWait(seconds)}` : 'now',
                    keptText = loadedCount > 0 ? `Showing ${TreeState.count(loadedCount)} lights so far; resumes` : 'Resumes';

                return `GitHub rate limit reached. ${keptText} at ${clock} (${waitText}), or enter a personal token to continue immediately.`
            },
            samplingText: ({coverageEnd, coverageMode, coverageStart, estimatedTotal, isRefreshIncomplete, loadedCount, sampled, sampleStep}) => {
                let parts = [],
                    span  = TreeState.formatDateSpan(coverageStart, coverageEnd);

                if (coverageMode === 'partial' && loadedCount > 0) {
                    let target = estimatedTotal > loadedCount ? ` of ~${TreeState.count(estimatedTotal)}` : '',
                        range  = span ? ` (${span})` : '';

                    parts.push(`Partial history: showing ${TreeState.count(loadedCount)}${target}${range}. Add a personal token for more.`)
                } else if (sampled && estimatedTotal > 0) {
                    if (sampleStep > 1) {
                        parts.push(`Sampled: every ${TreeState.ordinal(sampleStep)} of ${TreeState.count(estimatedTotal)}. Add a personal token for a fuller tree.`)
                    } else if (loadedCount > 0 && loadedCount < estimatedTotal) {
                        let range = span ? ` across ${span}` : '';

                        parts.push(`Sampled: ${TreeState.count(loadedCount)} of ${TreeState.count(estimatedTotal)}${range}. Add a personal token for a fuller tree.`)
                    }
                }

                if (isRefreshIncomplete) {
                    parts.push('Incremental refresh paused at the request limit; reload or add a personal token to load remaining updates.')
                }

                return parts.join(' ')
            },
            ticketText     : ({count, pulls}) => TreeState.count(count - pulls),
            titleText      : ({repo}) => repo || 'The Living Tree',
            tokenStatusText: ({hasToken}) => hasToken
                ? 'Personal token active in memory only — never stored or added to the link.'
                : 'Stays in memory only — never stored, logged or added to the link.'
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * @member {Object} stores
         */
        stores: {
            tickets: Tickets
        }
    }

    /**
     * @member {Neo.examples.worker.FrameClock} clock
     */
    clock = Neo.create(FrameClock, {onFrame: this.onFrame.bind(this)})
    /**
     * The times at which a light was done, in order.
     * @member {Number[]} closings=[]
     * @protected
     */
    closings = []
    /**
     * @member {Number|null} lastFrame=null
     * @protected
     */
    lastFrame = null
    /**
     * Monotonic counter preventing superseded repo loads from overwriting newer state.
     * @member {Number} loadGeneration=0
     * @protected
     */
    loadGeneration = 0
    /**
     * The milliseconds in which the tree grows up.
     * @member {Number} pace=11000
     */
    pace = 11000
    /**
     * How many of the first rows are pull requests, by the number of rows.
     * @member {Number[]} pulls=[0]
     * @protected
     */
    pulls = [0]
    /**
     * Active 1-second interval refreshing the live rate-limit countdown display.
     * @member {Number|null} rateLimitTimer=null
     * @protected
     */
    rateLimitTimer = null
    /**
     * The time to which the growing tree has come. Any other one was set by somebody who wants to lead it.
     * @member {Number|null} reached=null
     * @protected
     */
    reached = null

    /**
     * @param {Number} value
     * @returns {String}
     * @static
     */
    static count(value) {
        return value.toLocaleString('en-US')
    }

    /**
     * @summary Formats a compact year or year-range label from earliest and latest ISO `YYYY-MM-DD` dates.
     * @param {String} startDate Earliest retained ISO date.
     * @param {String} endDate   Latest retained ISO date.
     * @returns {String}
     * @static
     */
    static formatDateSpan(startDate, endDate) {
        let startYear = typeof startDate === 'string' && startDate.length >= 4 ? startDate.slice(0, 4) : '',
            endYear   = typeof endDate   === 'string' && endDate.length   >= 4 ? endDate.slice(0, 4)   : '';

        if (!startYear && !endYear) {
            return ''
        }

        if (!endYear || startYear === endYear) {
            return startYear || endYear
        }

        return `${startYear}–${endYear}`
    }

    /**
     * @summary Turns a structured repository error code into one human-readable sentence and a concrete next step.
     * @param {Object}      data
     * @param {String|null} data.errorCode
     * @param {String}      data.errorRepo
     * @param {Number|null} data.errorStatus
     * @returns {String}
     * @static
     */
    static formatError({errorCode, errorRepo, errorStatus}) {
        if (!errorCode) {
            return ''
        }

        let messages = {
            empty       : `${errorRepo} has no public issues or pull requests yet. Try another repository or return to Neo.mjs.`,
            forbidden   : `GitHub denied access to ${errorRepo}. Verify the repository is public, or add a personal token.`,
            httpError   : `GitHub returned HTTP ${errorStatus || 'error'} for ${errorRepo}. Wait a moment and try again.`,
            invalidRepo : 'Enter a GitHub repository as owner/name (for example preactjs/preact).',
            notFound    : `Could not find ${errorRepo}, or it is private. Check the spelling, or add a personal token if you have access.`,
            offline     : 'Could not reach GitHub. Check your network connection and try again.',
            unauthorized: 'GitHub rejected that token. Clear it for public repositories, or enter a valid personal access token.'
        };

        return messages[errorCode] || `Could not load ${errorRepo || 'that repository'}. Try again in a moment.`
    }

    /**
     * @summary Formats a rate-limit reset epoch timestamp as an `HH:MM:SS UTC` clock label.
     * @param {Number} timestampMs Epoch milliseconds.
     * @returns {String}
     * @static
     */
    static formatResetClock(timestampMs) {
        return new Date(timestampMs).toISOString().slice(11, 19) + ' UTC'
    }

    /**
     * @summary Formats remaining rate-limit seconds into a concise duration label.
     * @param {Number} seconds Whole seconds remaining.
     * @returns {String}
     * @static
     */
    static formatWait(seconds) {
        if (seconds < 60) {
            return `${seconds}s`
        }

        let mins = Math.floor(seconds / 60),
            rem  = seconds % 60;

        return rem ? `${mins}m ${rem}s` : `${mins}m`
    }

    /**
     * @summary Formats a positive integer with its English ordinal suffix (`1st`, `2nd`, `3rd`, `4th`, `11th`).
     * @param {Number} value
     * @returns {String}
     * @static
     */
    static ordinal(value) {
        let abs = Math.abs(Math.round(value)),
            mod = abs % 100;

        if (mod >= 11 && mod <= 13) {
            return `${abs}th`
        }

        let suffix = {1: 'st', 2: 'nd', 3: 'rd'}[abs % 10] || 'th';

        return `${abs}${suffix}`
    }

    /**
     * @summary Builds slider time marks adapted to the bundled Neo.mjs history or any arbitrary repository span.
     * @returns {{label: String, value: Number}[]}
     * @protected
     */
    createMarks() {
        let {tickets} = this.stores;

        if (!tickets.columns || !tickets.count) {
            return []
        }

        let {asOf, first, fork, repo} = tickets.columns,
            firstMs                   = Date.parse(first),
            asOfMs                    = Date.parse(asOf),
            marks                     = [],
            mark                      = (date, label) => ({label, value: tickets.timeOf((date - firstMs) / 864e5 - 1)});

        if (!repo) {
            let forkYear = Number(fork.slice(0, 4)),
                date, month, year;

            for (year = forkYear; year > Number(first.slice(0, 4)); year -= 2) {
                marks.unshift(mark(Date.UTC(year, 0, 1), String(year)))
            }

            for (month = new Date(fork).getUTCMonth() + 2; (date = Date.UTC(forkYear, month, 1)) < asOfMs; month += 2) {
                marks.push(mark(date, new Date(date).toLocaleDateString('en-US', {month: 'short', timeZone: 'UTC'})))
            }

            return marks
        }

        let spanDays  = Math.max(1, (asOfMs - firstMs) / 864e5),
            firstDate = new Date(firstMs),
            startYear = firstDate.getUTCFullYear(),
            endYear   = new Date(asOfMs).getUTCFullYear(),
            yearStep  = spanDays > 2500 ? 2 : 1;

        if (spanDays > 500) {
            for (let year = startYear + 1; year <= endYear; year += yearStep) {
                let date = Date.UTC(year, 0, 1);

                if (date > firstMs && date < asOfMs) {
                    marks.push(mark(date, String(year)))
                }
            }
        } else if (spanDays > 45) {
            let monthStep = spanDays > 220 ? 3 : 1,
                month     = firstDate.getUTCMonth() + monthStep,
                date;

            while ((date = Date.UTC(startYear, month, 1)) < asOfMs) {
                marks.push(mark(date, new Date(date).toLocaleDateString('en-US', {month: 'short', timeZone: 'UTC'})));
                month += monthStep
            }
        }

        return marks
    }

    /**
     * @param {Number} time
     * @returns {String} As in "25 December 2026"
     */
    dateText(time) {
        let {tickets} = this.stores;

        return tickets.columns && tickets.count ? this.dayText(tickets.dayAt(time)) : ''
    }

    /**
     * @param {Number} day Counted from the first one
     * @returns {String} As in "25 December 2026"
     */
    dayText(day) {
        let {columns} = this.stores.tickets;

        if (!columns?.first) {
            return ''
        }

        let date = new Date(Date.parse(columns.first) + day * 864e5);

        return date.toLocaleDateString('en-GB', {day: 'numeric', month: 'long', timeZone: 'UTC', year: 'numeric'})
    }

    /**
     * @summary Puts a row into words.
     * @param {Number|null} index
     * @returns {Object} Without a row the `id` is null
     * @protected
     */
    describe(index) {
        let me        = this,
            {tickets} = me.stores,
            row       = index === null ? null : tickets.getAt(index),
            days, isOpen, isPull, name, repo;

        if (!row || !tickets.columns) {
            return {id: null}
        }

        days   = row.closed - row.opened;
        isOpen = row.closed === null;
        isPull = !['I', 'i'].includes(row.state);
        repo   = tickets.columns.repo || 'neomjs/neo';
        name   = tickets.columns.repo ? null : tickets.columns.team?.[row.author];

        return {
            id        : row.id,
            isOpen,
            openedText: `Opened by ${name ? `${name}, an AI maintainer,` : row.author} on ${me.dayText(row.opened)}`,
            stateText : isOpen ? 'Still open' : `${TreeState.states[row.state]} ${days ? `after ${TreeState.count(days)} day${days > 1 ? 's' : ''}` : 'on the same day'}`,
            title     : `${isPull ? 'Pull request' : 'Ticket'} #${row.id}${row.subs ? `, split into ${row.subs}` : ''}`,
            url       : `https://github.com/${repo}/${isPull ? 'pull' : 'issues'}/${row.id}`
        }
    }

    /**
     * @summary Stops timers and destroys the state provider.
     * @param {...*} args
     */
    destroy(...args) {
        this.stopRateLimitTimer();
        this.clock?.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Lets the tree grow, from the seed if it's grown up. Whoever wants no motion gets the whole tree.
     */
    grow() {
        let me = this;

        me.setData('chosen', null);

        if (Neo.config.prefersReducedMotion) {
            me.setData('time', 1)
        } else {
            me.getData('time') >= 1 && me.setData('time', 0);
            me.reached = me.getData('time');
            me.setData('isGrowing', true)
        }
    }

    /**
     * @protected
     */
    onConstructed() {
        let me = this;

        super.onConstructed();
        me.stores.tickets.on({
            load    : me.onTicketsLoad,
            progress: me.onTicketsProgress,
            scope   : me
        })
    }

    /**
     * @param {String} key
     * @param {*}      value
     * @param {*}      oldValue
     */
    onDataPropertyChange(key, value, oldValue) {
        super.onDataPropertyChange(key, value, oldValue);

        let me = this;

        if (key === 'time') {
            me.tell();
            value !== me.reached && me.setData('isGrowing', false);
            // Before its day there is no light
            me.getData('chosen') >= me.getData('count') && me.setData('chosen', null)
        } else if (key === 'chosen') {
            me.setData('ticket', me.describe(value))
        } else if (key === 'isGrowing') {
            me.lastFrame = null;
            value ? me.clock.request() : me.clock.cancel()
        } else if (key === 'isRateLimited') {
            value ? me.startRateLimitTimer() : me.stopRateLimitTimer()
        }
    }

    /**
     * @summary Lets the tree grow on. A hidden page gets no frames, so a long wait counts as a short one.
     * @param {Number} now
     * @protected
     */
    onFrame(now) {
        let me     = this,
            passed = Math.min(100, now - (me.lastFrame ?? now));

        me.lastFrame = now;
        me.reached   = Math.min(1, me.getData('time') + passed / me.pace);
        me.setData('time', me.reached);

        if (me.reached < 1) {
            me.clock.request()
        } else {
            me.setData('isGrowing', false)
        }
    }

    /**
     * @summary Reads the history once a page or complete dataset arrives in the store.
     * @param {Object} [data] Store `load` event payload.
     */
    onTicketsLoad(data) {
        let me        = this,
            {tickets} = me.stores;

        if (!tickets.columns || !tickets.count) {
            return
        }

        me.closings = tickets.items.filter(({closed}) => closed !== null).map(({closed}) => tickets.timeOf(closed)).sort((a, b) => a - b);
        me.pulls    = tickets.items.reduce((list, {state}, i) => {list.push(list[i] + !['I', 'i'].includes(state)); return list}, [0]);

        let updates = {
            asOf    : me.dateText(1),
            isLoaded: true,
            marks   : me.createMarks()
        };

        if (data?.isLoading) {
            me.reached        = 1;
            updates.isGrowing = false;
            updates.time      = 1
        }

        me.setData(updates);
        me.tell()
    }

    /**
     * @summary Updates loading progress, sampling status, rate-limit countdown and errors streamed from the Data Worker.
     * @param {Object} progress Progress payload emitted by `GitHubParser`.
     * @protected
     */
    onTicketsProgress(progress) {
        let me = this;

        if (!progress) {
            return
        }

        let progressRepo   = progress.repo || progress.error?.repo,
            activeRepo     = me.getData('repo'),
            publishedCount = me.stores.tickets.count;

        if (progressRepo && progressRepo !== activeRepo) {
            return
        }

        if (progress.phase === 'rateLimited') {
            me.setData({
                errorCode       : null,
                estimatedTotal  : progress.estimatedTotal ?? me.getData('estimatedTotal'),
                isLoadingRepo   : true,
                isRateLimited   : true,
                isTokenOpen     : true,
                loadedCount     : publishedCount,
                loadedPages     : progress.loadedPages ?? me.getData('loadedPages'),
                nowMs           : Date.now(),
                rateLimitResetAt: progress.resetAt,
                totalPages      : progress.totalPages ?? me.getData('totalPages')
            });
            return
        }

        if (progress.phase === 'resuming') {
            me.setData({
                isRateLimited   : false,
                rateLimitResetAt: null
            });
            return
        }

        if (progress.phase === 'error') {
            let {code, repo, status} = progress.error || {},
                updates              = {
                    errorCode       : code || 'httpError',
                    errorRepo       : repo || activeRepo || '',
                    errorStatus     : status ?? null,
                    isLoadingRepo   : false,
                    isRateLimited   : false,
                    isTokenOpen     : ['forbidden', 'notFound', 'unauthorized'].includes(code) ? true : me.getData('isTokenOpen'),
                    rateLimitResetAt: null
                };

            if (publishedCount === 0) {
                Object.assign(updates, {
                    asOf       : '',
                    count      : 0,
                    dateText   : '',
                    isLoaded   : false,
                    loadedCount: 0,
                    marks      : [],
                    open       : 0,
                    pulls      : 0
                })
            }

            me.setData(updates);
            return
        }

        if (progress.phase === 'aborted') {
            me.setData({
                isLoadingRepo   : false,
                isRateLimited   : false,
                rateLimitResetAt: null
            });
            return
        }

        if (progress.phase === 'done') {
            me.setData({
                coverageEnd        : progress.coverageEnd ?? me.getData('coverageEnd'),
                coverageMode       : progress.coverageMode ?? (progress.partial ? 'partial' : progress.sampled ? 'sampled' : 'full'),
                coverageStart      : progress.coverageStart ?? me.getData('coverageStart'),
                estimatedTotal     : progress.estimatedTotal ?? me.getData('estimatedTotal'),
                fromCache          : Boolean(progress.fromCache),
                isLoadingRepo      : false,
                isRateLimited      : false,
                isRefreshIncomplete: Boolean(progress.incompleteRefresh),
                loadedCount        : publishedCount,
                loadedPages        : progress.totalPages ?? me.getData('loadedPages'),
                rateLimitResetAt   : null,
                sampled            : Boolean(progress.sampled),
                sampleStep         : progress.sampleStep || 1,
                totalPages         : progress.totalPages ?? me.getData('totalPages')
            });
            return
        }

        me.setData({
            coverageEnd        : progress.coverageEnd ?? me.getData('coverageEnd'),
            coverageMode       : progress.coverageMode ?? me.getData('coverageMode'),
            coverageStart      : progress.coverageStart ?? me.getData('coverageStart'),
            errorCode          : null,
            estimatedTotal     : progress.estimatedTotal ?? me.getData('estimatedTotal'),
            fromCache          : Boolean(progress.fromCache),
            isLoadingRepo      : !progress.complete,
            isRateLimited      : false,
            isRefreshIncomplete: Boolean(progress.incompleteRefresh),
            loadedCount        : publishedCount,
            loadedPages        : progress.loadedPages ?? me.getData('loadedPages'),
            rateLimitResetAt   : null,
            sampled            : Boolean(progress.sampled),
            sampleStep         : progress.sampleStep || 1,
            totalPages         : progress.totalPages ?? me.getData('totalPages')
        })
    }

    /**
     * @summary Opens a public GitHub repository (`owner/name`) or restores Neo.mjs's bundled tree when empty.
     * @param {String|null} rawRepo          Repository slug, GitHub URL, or empty/null for Neo.mjs bundled history.
     * @param {Object}      [options={}]
     * @param {Boolean}     [options.force=false] True to reload even when the requested repo is already active.
     * @returns {Promise<{ok: Boolean, repo: String|null}>}
     */
    async openRepo(rawRepo, {force=false}={}) {
        let me     = this,
            parsed = me.parseRepoInput(rawRepo);

        if (parsed === null) {
            me.setData({
                errorCode  : 'invalidRepo',
                errorRepo  : String(rawRepo || '').trim(),
                errorStatus: null
            });
            return {ok: false, repo: me.getData('repo')}
        }

        let targetRepo = parsed || null,
            current    = me.getData('repo'),
            {tickets}  = me.stores;

        if (!force && targetRepo === current && (tickets.isLoaded || me.getData('isLoadingRepo'))) {
            me.setData({errorCode: null, repoInput: targetRepo || ''});
            return {ok: true, repo: targetRepo}
        }

        let generation = ++me.loadGeneration;

        tickets.set({activeRepo: targetRepo, columns: null, isLoaded: false, streamBatches: 0});
        tickets.count > 0 && tickets.clear();

        me.set({closings: [], lastFrame: null, pulls: [0], reached: null});
        me.setData({
            asOf               : '',
            chosen             : null,
            count              : 0,
            coverageEnd        : '',
            coverageMode       : 'full',
            coverageStart      : '',
            dateText           : '',
            errorCode          : null,
            errorRepo          : '',
            errorStatus        : null,
            estimatedTotal     : 0,
            fromCache          : false,
            isGrowing          : false,
            isLoaded           : false,
            isLoadingRepo      : Boolean(targetRepo),
            isRateLimited      : false,
            isRefreshIncomplete: false,
            loadedCount        : 0,
            loadedPages        : 0,
            marks              : [],
            open               : 0,
            pulls              : 0,
            rateLimitResetAt   : null,
            repo               : targetRepo,
            repoInput          : targetRepo || '',
            sampled            : false,
            sampleStep         : 1,
            time               : 0,
            totalPages         : 0
        });

        me.fire('repochange', {repo: targetRepo});

        try {
            if (targetRepo) {
                await tickets.loadRepo(targetRepo)
            } else {
                await tickets.loadBundled()
            }
        } catch {
            if (me.loadGeneration === generation) {
                me.setData({
                    errorCode    : 'offline',
                    errorRepo    : targetRepo || 'neomjs/neo',
                    isLoadingRepo: false
                })
            }

            return {ok: false, repo: targetRepo}
        }

        if (me.loadGeneration === generation) {
            me.setData('isLoadingRepo', false)
        }

        return {ok: !me.getData('errorCode'), repo: targetRepo}
    }

    /**
     * @summary Normalizes user-entered repository input (`owner/name` or GitHub URL) into a clean slug.
     * @param {String|null} raw Raw input text.
     * @returns {String|null} `''` for empty input (bundled Neo.mjs), `owner/name` when valid, or `null` when malformed.
     */
    parseRepoInput(raw) {
        let cleaned = typeof raw === 'string' ? raw.trim() : '';

        if (!cleaned) {
            return ''
        }

        cleaned = cleaned
            .replace(githubUrlPrefixRe, '')
            .replace(/\.git$/i, '')
            .replace(/^\/+|\/+$/g, '');

        let parts = cleaned.split('/').filter(Boolean);

        if (parts.length >= 2) {
            cleaned = `${parts[0]}/${parts[1]}`
        }

        return repoSlugRe.test(cleaned) ? cleaned : null
    }

    /**
     * @summary Sends a personal GitHub token strictly to Data Worker memory and reloads when expanding or unblocking a repo.
     * @param {String|null} token Personal GitHub access token, or empty/null to clear.
     * @returns {Promise<Boolean>} True when a token is active in Data Worker memory.
     */
    async setToken(token) {
        let me       = this,
            hasToken = await me.stores.tickets.setToken(token);

        me.setData('hasToken', hasToken);

        let repo = me.getData('repo');

        if (repo && (hasToken || me.getData('errorCode') === 'unauthorized')) {
            await me.openRepo(repo, {force: true})
        }

        return hasToken
    }

    /**
     * @summary Starts the 1-second timer keeping the rate-limit resume countdown current.
     * @protected
     */
    startRateLimitTimer() {
        let me = this;

        me.stopRateLimitTimer();
        me.rateLimitTimer = setInterval(() => {
            if (me.isDestroyed || !me.getData('isRateLimited')) {
                me.stopRateLimitTimer();
                return
            }

            me.setData('nowMs', Date.now())
        }, 1000)
    }

    /**
     * @summary Goes from the chosen light to the one that was born before or after it. Without one it starts at the last light.
     * @param {Number} by
     */
    step(by) {
        let me     = this,
            chosen = me.getData('chosen'),
            count  = me.getData('count');

        count && me.setData('chosen', chosen === null ? count - 1 : Math.min(count - 1, Math.max(0, chosen + by)))
    }

    /**
     * @summary Stops the active rate-limit countdown interval.
     * @protected
     */
    stopRateLimitTimer() {
        let me = this;

        if (me.rateLimitTimer !== null) {
            clearInterval(me.rateLimitTimer);
            me.rateLimitTimer = null
        }
    }

    /**
     * @summary Counts the lights, and those that weren't done yet.
     * @protected
     */
    tell() {
        let me        = this,
            {tickets} = me.stores,
            time      = me.getData('time'),
            count     = Math.round(time * tickets.count),
            done      = me.closings.findIndex(closing => closing > time);

        me.setData({count, dateText: me.dateText(time), open: count - (done < 0 ? me.closings.length : done), pulls: me.pulls[count]})
    }
}

export default Neo.setupClass(TreeState);
