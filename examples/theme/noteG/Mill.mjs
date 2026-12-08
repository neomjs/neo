import Base           from '../../../src/core/Base.mjs';
import {isDescriptor} from '../../../src/core/ConfigSymbols.mjs';

/**
 * @summary The mill of the Analytical Engine for Note G: it runs the table's operation cards over the variables
 * V1 to V24 in exact rational arithmetic, each value a reduced pair of BigInts.
 *
 * A run follows the plate: operations 1 to 23, the repetition of operations 13 to 23, then 24 and 25. In the
 * repetition, operation 21 multiplies the next result, B5 in V23, as the statement of operation 24 requires. A
 * card's `reading` decides which operation and operands it carries, so one mill runs the table as printed and as
 * corrected. Each step records the value it computed, the variables it wrote and the value of every variable.
 * @class Neo.examples.theme.noteG.Mill
 * @extends Neo.core.Base
 * @singleton
 */
class Mill extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.noteG.Mill'
         * @protected
         */
        className: 'Neo.examples.theme.noteG.Mill',
        /**
         * The values on the variable cards before the first operation, keyed by variable number: ¹V₁ = 1, ¹V₂ = 2,
         * ¹V₃ = n = 4, and the results of the earlier runs, B₁, B₃ and B₅. Every other variable starts at zero.
         * @member {Object} initialValues={1:'1',2:'2',3:'4',21:'1/6',22:'-1/30',23:'1/42'}
         */
        initialValues: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {1: '1', 2: '2', 3: '4', 21: '1/6', 22: '-1/30', 23: '1/42'}
        },
        /**
         * The method each operation sign runs.
         * @member {Object} operations={'+':'add','−':'subtract','×':'multiply','÷':'divide'}
         */
        operations: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {'+': 'add', '−': 'subtract', '×': 'multiply', '÷': 'divide'}
        },
        /**
         * The variable that holds the run's result, B₇.
         * @member {Number} resultVariable=24
         */
        resultVariable: 24,
        /**
         * The order in which the Engine reads the cards, as ranges of operation numbers. A range that reads cards
         * again is the repetition the plate prints between operations 23 and 24.
         * @member {Number[][]} sequence=[[1,23],[13,23],[24,25]]
         */
        sequence: [[1, 23], [13, 23], [24, 25]],
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * The number of variables on the Engine's store.
         * @member {Number} variableCount=24
         */
        variableCount: 24
    }

    /**
     * @param {BigInt[]} x The left operand as [numerator, denominator]
     * @param {BigInt[]} y The right operand
     * @returns {BigInt[]}
     */
    add([a, b], [c, d]) {
        return this.reduce(a * d + c * b, b * d)
    }

    /**
     * @summary The variables before the first operation, indexed by variable number (index 0 stays unused).
     * @returns {Array<BigInt[]>}
     */
    createVariables() {
        let me        = this,
            variables = Array.from({length: me.variableCount + 1}, () => me.reduce(0n, 1n));

        Object.entries(me.initialValues).forEach(([index, text]) => {
            variables[index] = me.parse(text)
        });

        return variables
    }

    /**
     * @param {BigInt[]} x The dividend as [numerator, denominator]
     * @param {BigInt[]} y The divisor
     * @returns {BigInt[]}
     */
    divide([a, b], [c, d]) {
        return this.reduce(a * d, b * c)
    }

    /**
     * @summary Writes a value the way the page shows it: reduced, with a typographic minus.
     * @param {BigInt[]} value The value as [numerator, denominator]
     * @returns {String} e.g. '−1/30'
     */
    format([numerator, denominator]) {
        let size = numerator < 0n ? -numerator : numerator;

        return (numerator < 0n ? '−' : '') + size + (denominator === 1n ? '' : '/' + denominator)
    }

    /**
     * @param {Array<BigInt[]>} variables The variables, indexed by variable number
     * @returns {String[]}
     */
    formatVariables(variables) {
        return variables.map(value => this.format(value))
    }

    /**
     * @param {BigInt} a The first integer
     * @param {BigInt} b The second integer
     * @returns {BigInt} The greatest common divisor, 0 for two zeros
     */
    gcd(a, b) {
        a = a < 0n ? -a : a;
        b = b < 0n ? -b : b;

        while (b) {
            [a, b] = [b, a % b]
        }

        return a
    }

    /**
     * @summary Expands `sequence` into the steps of one run. A card the run has read before is repeated.
     * @returns {Object[]} `{id, repeated}` per step
     */
    getSequence() {
        let seen = new Set();

        return this.sequence.flatMap(([first, last]) => Array.from({length: last - first + 1}, (_, offset) => {
            let id       = first + offset,
                repeated = seen.has(id);

            seen.add(id);

            return {id, repeated}
        }))
    }

    /**
     * @param {BigInt[]} x The left factor as [numerator, denominator]
     * @param {BigInt[]} y The right factor
     * @returns {BigInt[]}
     */
    multiply([a, b], [c, d]) {
        return this.reduce(a * c, b * d)
    }

    /**
     * @param {String} text An integer or a fraction, e.g. '-1/30' or '−1/30'
     * @returns {BigInt[]}
     */
    parse(text) {
        let [numerator, denominator='1'] = String(text).replace('−', '-').split('/');

        return this.reduce(BigInt(numerator), BigInt(denominator))
    }

    /**
     * @summary Reduces a fraction and moves its sign to the numerator.
     * @param {BigInt} numerator   The numerator
     * @param {BigInt} denominator The denominator, never 0
     * @returns {BigInt[]}
     */
    reduce(numerator, denominator) {
        if (denominator < 0n) {
            numerator   = -numerator;
            denominator = -denominator
        }

        let divisor = this.gcd(numerator, denominator) || 1n;

        return [numerator / divisor, denominator / divisor]
    }

    /**
     * @summary Runs the cards in the plate's order and records every step. The cards are read, never written.
     * @param {Object[]} cards The operation cards with their fields `id`, `clears`, `correction`, `left`,
     * `leftOnRepeat`, `op`, `reading`, `right` and `targets`
     * @returns {Object[]} One entry per step: `{id, repeated, value, variables, written}`, value and variables
     * formatted
     */
    run(cards) {
        let me        = this,
            byId      = new Map(cards.map(card => [card.id, card])),
            variables = me.createVariables(),
            steps     = [];

        me.getSequence().forEach(({id, repeated}) => {
            let card    = byId.get(id),
                reading = card.reading === 'corrected' && card.correction || card,
                left    = repeated && card.leftOnRepeat || reading.left,
                value   = me[me.operations[reading.op]](variables[left], variables[reading.right]);

            card.clears.forEach(index => {variables[index] = me.reduce(0n, 1n)});
            card.targets.forEach(index => {variables[index] = value});

            steps.push({
                id,
                repeated,
                value    : me.format(value),
                variables: me.formatVariables(variables),
                written  : [...card.targets]
            })
        });

        return steps
    }

    /**
     * @param {BigInt[]} x The minuend as [numerator, denominator]
     * @param {BigInt[]} y The subtrahend
     * @returns {BigInt[]}
     */
    subtract([a, b], [c, d]) {
        return this.reduce(a * d - c * b, b * d)
    }
}

export default Neo.setupClass(Mill);
