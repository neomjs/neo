import Store from '../../../src/data/Store.mjs';

const path = 'examples/data/mendedYear.json';

/**
 * @summary The bugs of one year, as they stand on GitHub: when each was found and by whom, and when and by whom it was mended.
 *
 * The file names its query and the hour at which it was asked. The rows stay raw, since nobody edits a bug here.
 * @class Neo.examples.worker.mendedYear.Bugs
 * @extends Neo.data.Store
 */
class Bugs extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.mendedYear.Bugs'
         * @protected
         */
        className: 'Neo.examples.worker.mendedYear.Bugs',
        /**
         * @member {Boolean} autoInitRecords=false
         */
        autoInitRecords: false,
        /**
         * @member {Boolean} autoLoad=true
         */
        autoLoad: true,
        /**
         * @member {Object} model
         * @reactive
         */
        model: {
            fields: [{
                name: 'finder',
                type: 'String'
            }, {
                name: 'fix',
                type: 'Integer'
            }, {
                name: 'found',
                type: 'String'
            }, {
                name: 'id',
                type: 'Integer'
            }, {
                name: 'mended',
                type: 'String'
            }, {
                name: 'mender',
                type: 'String'
            }, {
                name: 'title',
                type: 'String'
            }]
        },
        /**
         * @member {String} responseRoot='bugs'
         */
        responseRoot: 'bugs',
        /**
         * @member {String} url
         */
        url: Neo.config.url?.base ? new URL(Neo.config.resourcesPath + path, Neo.config.url.base).href : `../../../resources/${path}`
    }

    /**
     * The hour at which GitHub was asked.
     * @member {String|null} asOf=null
     */
    asOf = null

    /**
     * @summary Works out what each bug does to the bowl.
     *
     * The one that was open longest comes first, so it cuts the bowl while it's still whole, and gets the longest crack. How wide the
     * crack is goes with the time, too, but slowly: an hour and a day differ as much as two weeks and a year. What is still open gets
     * one that can be found, however young it is.
     * @param {Object[]} rows In the order of the finding
     * @param {String}   asOf The hour at which they were counted
     * @returns {{cuts: Object[], days: Number, end: Number, year: Number}} Per cut the `id`, the days `found` and `mended` (null while it's
     * open), the angle `turn` of the day, and `width`, half the width of the seam. `days` is the length of the year, `end` the day of
     * the count
     * @static
     */
    static createCuts(rows, asOf) {
        let year  = Number(rows[0].found.slice(0, 4)),
            begin = Date.UTC(year, 0, 1),
            days  = (Date.UTC(year + 1, 0, 1) - begin) / 864e5,
            dayOf = text => (Date.parse(text) - begin) / 864e5,
            end   = dayOf(asOf),
            cuts  = rows.map(({found, id, mended}) => {
                let from = dayOf(found),
                    to   = mended ? dayOf(mended) : null;

                return {
                    found : from,
                    id,
                    mended: to,
                    turn  : from / days * Math.PI * 2,
                    width : Math.max(to === null ? .005 : 0, .0019 + .0125 * (Math.log1p(((to ?? end) - from) * 24) / Math.log1p(days * 24)) ** 1.6)
                }
            });

        cuts.sort((a, b) => ((b.mended ?? end) - b.found) - ((a.mended ?? end) - a.found) || a.id - b.id);

        return {cuts, days, end, year}
    }

    /**
     * @summary Keeps the hour of the count, which stands beside the rows.
     * @param {Object} response
     * @returns {Object}
     * @protected
     */
    readResponse(response) {
        this.asOf = (response.data || response.json || response).asOf;
        return super.readResponse(response)
    }

    /**
     * @summary Finds the bugs in which every one of the words stands: in the title, in its number, or in one of the names beside it.
     * @param {String} words
     * @returns {Object[]}
     */
    search(words) {
        let parts = words.toLowerCase().split(/\s+/).filter(Boolean);

        return this.items.filter(({finder, id, mender, title}) => {
            let text = `${title} #${id} ${finder} ${mender ?? ''}`.toLowerCase();
            return parts.every(part => text.includes(part))
        })
    }
}

export default Neo.setupClass(Bugs);
