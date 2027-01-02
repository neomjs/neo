import Store from '../../../src/data/Store.mjs';

const path = 'examples/data/livingTree.json';

/**
 * @summary Every issue and pull request of this repository, in the order of their numbers: the place of a row is the place of its light.
 *
 * The file is made of columns, and the canvas worker takes them as they are, see `columns`. The rows here are for the page, which
 * tells about one light at a time. They stay raw, since nobody edits a ticket here.
 * @class Neo.examples.worker.livingTree.Tickets
 * @extends Neo.data.Store
 */
class Tickets extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.Tickets'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.Tickets',
        /**
         * @member {Boolean} autoInitRecords=false
         */
        autoInitRecords: false,
        /**
         * @member {Boolean} autoLoad=true
         */
        autoLoad: true,
        /**
         * `opened` and `closed` are days since the first one. `state` is one of `marks` in the file.
         * @member {Object} model
         * @reactive
         */
        model: {
            fields: [{
                name: 'author',
                type: 'String'
            }, {
                name: 'closed',
                type: 'Integer'
            }, {
                name: 'id',
                type: 'Integer'
            }, {
                name: 'opened',
                type: 'Integer'
            }, {
                name: 'state',
                type: 'String'
            }, {
                name: 'subs',
                type: 'Integer'
            }]
        },
        /**
         * @member {String} url
         */
        url: Neo.config.url?.base ? new URL(Neo.config.resourcesPath + path, Neo.config.url.base).href : `../../../resources/${path}`
    }

    /**
     * The file as it is.
     * @member {Object|null} columns=null
     */
    columns = null

    /**
     * @param {Number} time From 0 to 1. Every row takes the same moment of it
     * @returns {Number} The day on which the last one of them was opened
     */
    dayAt(time) {
        return this.items[Math.max(0, Math.round(time * this.count) - 1)].opened
    }

    /**
     * @summary Turns the columns into rows.
     * @param {Object} response
     * @returns {{items: Object[], totalCount: Number}}
     * @protected
     */
    readResponse(response) {
        let columns                                         = response.data || response.json || response,
            {authors, by, days, marks, numbers, open, subs} = columns,
            id                                              = 0,
            opened                                          = 0,
            items;

        this.columns = columns;

        items = numbers.map((gap, index) => {
            id     += gap;
            opened += days[index];

            return {author: authors[by[index]], closed: open[index] < 0 ? null : opened + open[index], id, opened, state: marks[index], subs: subs[index] ?? 0}
        });

        return {items, totalCount: items.length}
    }

    /**
     * @param {Number} day Counted from the first one
     * @returns {Number} The time at the end of this day
     */
    timeOf(day) {
        let {count, items} = this,
            high           = count,
            low            = 0,
            middle;

        while (low < high) {
            middle = (low + high) >> 1;
            items[middle].opened <= day ? low = middle + 1 : high = middle
        }

        return low / count
    }
}

export default Neo.setupClass(Tickets);
