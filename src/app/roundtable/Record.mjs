import Base from '../../core/Base.mjs';

const
    dayMs          = 86400000,
    minuteMs       = 60000,
    reviewStates   = Object.freeze({'APPROVED': 'A', 'CHANGES_REQUESTED': 'C'}),
    titleMaxLength = 96;

/**
 * @summary Pure, team-agnostic composer for `Neo.canvas.RoundTable` (`version: 1`) records.
 *
 * Turns merged pull-request rows from any host (GitHub API, synced corpus, or live app store) into the compact
 * `version: 1` record that {@link Neo.canvas.RoundTable} indexes and replays. Team-specific identity conventions
 * (such as Neo's `neo-<model>-<name>` logins) stay outside the engine and arrive through the `seatOf` callback;
 * any author that `seatOf` does not seat enters through the `door` seat, whose label is configurable per team.
 *
 * Zero Node or DOM imports: runs identically in browser App Workers, Canvas Workers, and Node build scripts.
 *
 * @class Neo.app.roundtable.Record
 * @extends Neo.core.Base
 * @see Neo.app.roundtable.Canvas
 * @see Neo.canvas.RoundTable
 */
class Record extends Base {
    /**
     * Schema version produced by {@link #build} and read by {@link Neo.canvas.RoundTable#index}.
     * @member {Number} version=1
     * @static
     */
    static version = 1

    static config = {
        /**
         * @member {String} className='Neo.app.roundtable.Record'
         * @protected
         */
        className: 'Neo.app.roundtable.Record'
    }

    /**
     * @summary Folds merged pull requests inside `[from, to)` into a `version: 1` {@link Neo.canvas.RoundTable} record.
     *
     * Pure and deterministic: the same input always yields the same record. Pulls authored by bots, missing an
     * author login, or merged outside `[from, to)` are excluded. Groups sort by authored count descending (then
     * id); seats inside each group sort by name. When `mergedBy` is observed on kept pulls, the account with the
     * most merges takes the `kind: 'merge'` seat (`@<login>`); when `mergedBy` is unavailable (for example on
     * synced corpus rows), an explicit `mergeSeat` fallback supplies the `kind: 'merge'` seat so the ring still
     * renders.
     * @param {Object}        input
     * @param {String}        [input.caption] Explicit strip caption override
     * @param {String|null}   [input.doorCaptionNoun='outside contributor'] Singular noun for the door-author caption
     * clause; pass `null` to omit that clause when the door holds team members rather than outside contributors
     * @param {String}        [input.doorName='Contributors'] Display name for the `kind: 'door'` seat and legend entry
     * @param {Number|String} input.from The window's first instant (inclusive)
     * @param {Object|null}   [input.mergeSeat=null] Fallback `{id, label, name}` used for the `kind: 'merge'` seat
     * when `pulls` has merged items with no `mergedBy`
     * @param {Object[]}      [input.pulls=[]] `{number, title, createdAt, mergedAt, authorAssociation, author: {login, bot},
     * mergedBy, reviews: [{login, association, bot, state, submittedAt}]}` each
     * @param {String}        [input.repo=''] Repository label appended to the default caption when non-empty
     * @param {Function|null} [input.seatOf=null] `(login, association) => {group, groupName, name}|null`
     * @param {Number|String} input.to The first instant after the window (exclusive)
     * @param {String}        [input.unit] Explicit strip unit override
     * @returns {Object} `{version, from, to, caption, unit, groups, seats, totals, items}` (+ `repo` when non-empty)
     */
    static build({
        caption,
        doorCaptionNoun = 'outside contributor',
        doorName        = 'Contributors',
        from,
        mergeSeat       = null,
        pulls           = [],
        repo            = '',
        seatOf          = null,
        to,
        unit
    } = {}) {
        let me       = this,
            start    = +new Date(from),
            end      = +new Date(to),
            classify = typeof seatOf === 'function' ? seatOf : () => null,
            minute   = iso => Math.round((+new Date(iso) - start) / minuteMs),
            rows     = Array.isArray(pulls) ? pulls : [],
            kept     = rows
                .filter(pull => !pull?.author?.bot && pull?.author?.login && +new Date(pull.mergedAt) >= start && +new Date(pull.mergedAt) < end)
                .sort((a, b) => +new Date(a.mergedAt) - +new Date(b.mergedAt) || a.number - b.number),
            count    = new Map(),
            found    = new Map();

        kept.forEach(pull => pull.mergedBy && count.set(pull.mergedBy, (count.get(pull.mergedBy) || 0) + 1));

        let merger = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || null,
            note   = (login, association, authored) => {
                let seat = login !== merger && classify(login, association);

                if (seat) {
                    let entry = found.get(login) || {...seat, authored: 0, id: login};

                    entry.authored += authored;
                    found.set(login, entry)
                }
            };

        kept.forEach(pull => {
            note(pull.author.login, pull.authorAssociation, 1);
            (Array.isArray(pull.reviews) ? pull.reviews : []).forEach(review => review?.bot || !review?.login || note(review.login, review.association, 0))
        });

        // Groups by what they authored, seats by name inside their group: the order the table seats them in.
        let groupWork = new Map();

        found.forEach(seat => groupWork.set(seat.group, (groupWork.get(seat.group) || 0) + seat.authored));

        let groups        = [...groupWork].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => id),
            seated        = [...found.values()].sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group) || a.name.localeCompare(b.name)),
            door          = kept.some(pull => pull.author.login !== merger && !found.has(pull.author.login)),
            resolvedMerge = merger
                ? {id: merger, kind: 'merge', name: `@${merger}`}
                : mergeSeat && kept.length > 0
                    ? {
                        id  : mergeSeat.id || 'merge',
                        kind: 'merge',
                        name: mergeSeat.name || 'Merge',
                        ...(mergeSeat.label ? {label: mergeSeat.label} : {})
                    }
                    : null,
            seats         = [
                ...seated.map(({group, id, name}) => ({group, id, kind: 'seat', name})),
                ...door          ? [{id: 'door', kind: 'door', name: doorName}] : [],
                ...resolvedMerge ? [resolvedMerge] : []
            ],
            index         = new Map(seats.map((seat, i) => [seat.id, i])),
            guests        = new Set(),
            lives         = [],
            approvals     = 0,
            changeRequests = 0,
            crossGroup    = 0,
            seatAuthored  = 0;

        let items = kept.map(pull => {
            let {login}     = pull.author,
                author      = index.has(login) ? index.get(login) : index.get('door'),
                merged      = minute(pull.mergedAt),
                group       = seats[author].group,
                pullReviews = Array.isArray(pull.reviews) ? pull.reviews : [],
                title       = String(pull.title ?? ''),
                reviews     = pullReviews
                    .filter(review => review && !review.bot && review.login !== login && index.has(review.login) && reviewStates[review.state]
                        && +new Date(review.submittedAt) <= +new Date(pull.mergedAt))
                    .sort((a, b) => +new Date(a.submittedAt) - +new Date(b.submittedAt))
                    .map(review => [index.get(review.login), reviewStates[review.state], minute(review.submittedAt)]);

            reviews.forEach(([, state]) => state === 'A' ? approvals++ : changeRequests++);
            seats[author].kind === 'door' && guests.add(login);

            if (group) {
                seatAuthored++;
                reviews.some(([seat, state]) => state === 'A' && seats[seat].group && seats[seat].group !== group) && crossGroup++
            }

            lives.push(merged - minute(pull.createdAt));

            return [
                pull.number,
                title.length > titleMaxLength ? `${title.slice(0, titleMaxLength - 1)}…` : title,
                author,
                seats[author].kind === 'door' ? login : null,
                minute(pull.createdAt),
                merged,
                reviews
            ]
        });

        lives.sort((a, b) => a - b);

        let totals = {
            approvals,
            changeRequests,
            contributors        : guests.size,
            crossGroup,
            maintainers         : seated.length,
            medianMinutesToMerge: lives.length ? lives[lives.length >> 1] : 0,
            merged              : items.length,
            reviews             : approvals + changeRequests,
            seatAuthored
        };

        let captionParts = [
            me.windowLabel(start, end),
            me.counted(totals.reviews, 'review')
        ];

        if (doorCaptionNoun) {
            captionParts.push(me.counted(totals.contributors, doorCaptionNoun))
        }

        if (repo) {
            captionParts.push(repo)
        }

        return {
            version: me.version,
            ...(repo ? {repo} : {}),
            from: new Date(start).toISOString(),
            to  : new Date(end).toISOString(),
            // the scene counts in this unit after the window, and a caption too long for its room keeps the window. The
            // change requests are not named here: the scene counts them beside their colour, in its legend
            caption: caption ?? captionParts.join(' · '),
            // "merged" leads, so "181 of 301 merged pull requests" cannot read as a share that was merged
            unit  : unit ?? `merged pull request${totals.merged === 1 ? '' : 's'}, one square each`,
            groups: groups.map(id => ({id, name: seated.find(seat => seat.group === id).groupName})),
            seats,
            totals,
            items
        }
    }

    /**
     * @summary Formats a count and its singular noun: `1 review`, `2 reviews`.
     * @param {Number} count
     * @param {String} noun The singular
     * @returns {String}
     */
    static counted(count, noun) {
        return `${count} ${noun}${count === 1 ? '' : 's'}`
    }

    /**
     * @summary Serializes a record with an indented header and one item per line so repository diffs stay readable.
     * @param {Object} record
     * @returns {String}
     */
    static serialize(record) {
        let {items, ...head} = record,
            rows             = Array.isArray(items) ? items : [];

        if (!rows.length) {
            return `${JSON.stringify({...head, items: []}, null, 2)}\n`
        }

        return JSON.stringify(head, null, 2).replace(/\n}$/, `,\n  "items": [\n${rows.map(row => `    ${JSON.stringify(row)}`).join(',\n')}\n  ]\n}\n`)
    }

    /**
     * @summary Formats a UTC window as a reader says it: `13–19 Nov 2026`, or with both months when they differ.
     * @param {Number|String} from Milliseconds or ISO string, the window's first instant
     * @param {Number|String} to   Milliseconds or ISO string, the first instant after the window
     * @returns {String}
     */
    static windowLabel(from, to) {
        let start = +new Date(from),
            endMs = +new Date(to),
            first = new Date(start),
            last  = new Date(endMs - dayMs),
            part  = (date, options) => new Intl.DateTimeFormat('en-GB', {timeZone: 'UTC', ...options}).format(date),
            year  = part(last, {year: 'numeric'}),
            end   = `${part(last, {day: 'numeric'})} ${part(last, {month: 'short'})} ${year}`;

        if (start >= endMs - dayMs) {
            return end
        }

        return first.getUTCMonth() === last.getUTCMonth() && first.getUTCFullYear() === last.getUTCFullYear()
            ? `${part(first, {day: 'numeric'})}–${end}`
            : `${part(first, {day: 'numeric'})} ${part(first, {month: 'short'})} – ${end}`
    }
}

export default Neo.setupClass(Record);
