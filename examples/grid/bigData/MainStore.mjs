import Model                from './MainModel.mjs';
import Store                from '../../../src/data/Store.mjs';
import {createSeededRandom} from '../../../src/util/Random.mjs';

/**
 * @class Neo.examples.grid.bigData.MainStore
 * @extends Neo.data.Store
 */
class MainStore extends Store {
    /**
     * The column amounts the Settings panel offers. The largest is the width the page title names.
     * @member {Number[]} amountColumnsOptions
     * @static
     */
    static amountColumnsOptions = [10, 25, 50, 75, 100, 200]
    /**
     * The row amounts the Settings panel offers. The largest is the height the page title names.
     * @member {Number[]} amountRowsOptions
     * @static
     */
    static amountRowsOptions = [1000, 5000, 10000, 20000, 50000, 100000]

    static config = {
        /**
         * @member {String} className='Neo.examples.grid.bigData.MainStore'
         * @protected
         */
        className: 'Neo.examples.grid.bigData.MainStore',
        /**
         * @member {Number} amountColumns_=50
         * @reactive
         */
        amountColumns_: 50,
        /**
         * @member {Number} amountRows_=20000
         * @reactive
         */
        amountRows_: 20000,
        /**
         * @member {Boolean} autoInitRecords=false
         */
        autoInitRecords: false,
        /**
         * @member {Object[]} filters
         * @reactive
         */
        filters: [{
            property: 'firstname',
            operator: 'like',
            value   : null
        }, {
            property: 'lastname',
            operator: 'like',
            value   : null
        }],
        /**
         * @member {Neo.data.Model} model=Model
         * @reactive
         */
        model: Model
    }

    firstnames = [
        'Amanda', 'Andrew', 'Anthony', 'Ashley', 'Barbara', 'Betty', 'Brian', 'Carol', 'Charles', 'Christopher',
        'Daniel', 'David', 'Deborah', 'Donna', 'Elizabeth', 'Emily', 'George', 'Jack', 'James', 'Jennifer',
        'Jessica', 'Joe', 'John', 'Joseph', 'Joshua', 'Karen', 'Kenneth', 'Kelly', 'Kevin', 'Kimberly',
        'Linda', 'Lisa', 'Margaret', 'Mark', 'Mary', 'Matthew', 'Max', 'Melissa', 'Michael', 'Michelle',
        'Nancy', 'Patricia', 'Paul', 'Richard', 'Robert', 'Ronald', 'Sam', 'Sandra', 'Sarah', 'Stephanie',
        'Steven', 'Susan', 'Thomas', 'Timothy', 'Tobias', 'William'
    ]

    lastnames = [
        'Adams', 'Allen', 'Anderson', 'Baker', 'Brown', 'Campbell', 'Carter', 'Clark', 'Davis', 'Flores',
        'Garcia', 'Gonzales', 'Green', 'Hall', 'Harris', 'Hernandez', 'Hill', 'Jackson', 'Johnson', 'Jones',
        'King', 'Lee', 'Lewis', 'Lopez', 'Martin', 'Martinez', 'Miller', 'Mitchell', 'Moore', 'Nelson',
        'Nguyen', 'Perez', 'Rahder', 'Ramirez', 'Roberts', 'Rivera', 'Robinson', 'Rodriguez', 'Sanchez', 'Scott',
        'Smith', 'Taylor', 'Thomas', 'Thompson', 'Torres', 'Uhlig', 'Walker', 'Waters', 'White', 'Williams',
        'Wilson', 'Wright', 'Young'
    ]

    /**
     * @param {Object} config
     * @returns {Neo.collection.Base}
     * @protected
     */
    createAllItems(config) {
        config.preventDataGeneration = true;
        return super.createAllItems(config)
    }

    /**
     * @summary Keeps the model's field width aligned on both construction and resize,
     * and regenerates raw rows when resized.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetAmountColumns(value, oldValue) {
        let me = this;

        if (me.model && !me.preventDataGeneration) {
            me.model.amountColumns = value
        }

        if (oldValue !== undefined) {
            let data  = me.generateData(me.amountRows, value),
                start = performance.now();

            console.log('Start generating data and adding to collection');

            if (me.items?.length > 0) {
                me.clearSilent()
            }

            // Turbo Mode: Passing false as the 2nd argument disables the eager Record creation.
            // This enables the Store to use the lazy-load chunking mechanism for massive performance gains.
            me.add(data, false);

            console.log(`Data generation and collection add total time: ${Math.round(performance.now() - start)}ms`)
        }
    }

    /**
     * Triggered after the amountRows config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetAmountRows(value, oldValue) {
        if (this.preventDataGeneration) {
            return
        }

        let me    = this,
            data  = me.generateData(value, me.amountColumns),
            start = performance.now();

        console.log('Start generating data and adding to collection');

        if (me.items?.length > 0) {
            me.clearSilent()
        }

        // Turbo Mode: Passing false as the 2nd argument disables the eager Record creation.
        // This enables the Store to use the lazy-load chunking mechanism for massive performance gains.
        me.add(data, false);

        console.log(`Data generation and collection add total time: ${Math.round(performance.now() - start)}ms`)
    }

    /**
     * @summary Ensures the model receives the configured `amountColumns` when it initializes
     * after `amountColumns` during fresh store construction.
     * @param {Neo.data.Model} value
     * @param {Neo.data.Model} oldValue
     * @protected
     */
    afterSetModel(value, oldValue) {
        super.afterSetModel(value, oldValue);

        if (value && !this.preventDataGeneration) {
            value.amountColumns = this.amountColumns
        }
    }
    /**
     * @summary Draws the rows from a seeded generator, so a size opens on the same rows on every load: the first frame
     * a visitor sees is the one the catalog cover shows.
     * @param {Number} amountRows
     * @param {Number} amountColumns
     * @returns {Object[]}
     */
    generateData(amountRows, amountColumns) {
        console.log('Start creating data', {amountRows, amountColumns});

        let me               = this,
            start            = performance.now(),
            amountFirstnames = me.firstnames.length,
            amountLastnames  = me.lastnames.length,
            random           = createSeededRandom(),
            records          = [],
            row              = 0,
            column, record;

        for (; row < amountRows; row++) {
            column = Model.firstMonthColumn;
            record = {
                id       : row + 1,
                counter  : Math.round(random() * 100),
                firstname: me.firstnames[Math.floor(random() * amountFirstnames)],
                lastname : me.lastnames[ Math.floor(random() * amountLastnames)],
                progress : Math.round(random() * 100)
            };

            for (; column < amountColumns; column++) {
                record['number' + column] = Math.round(random() * 10000)
            }

            records.push(record)
        }

        console.log(`Data creation total time: ${Math.round(performance.now() - start)}ms`);

        return records
    }
}

export default Neo.setupClass(MainStore);
