import Store from '../../../src/data/Store.mjs';

/**
 * @summary The table of Note G as the plate in Scientific Memoirs, vol. 3 (1843) prints it: one record per
 * operation card, and the plate's note between operations 23 and 24 as the record with id 0.
 *
 * A row lists the plate's columns in their order, then what the Engine computes. The plate's text stays as printed,
 * slips included: a superscript counts a variable's changes, and the ⁰V₁₂ in the receiving column of operation 21
 * is the plate's own. `left` and `right` are the operands, `targets` receive the result, and `clears` are the
 * variables the step resets to zero. Operations 4 and 24 carry a `correction`, and their `reading` says which of
 * the two the Engine runs. In the repetition, operation 21 reads B₅ from V₂₃ (`leftOnRepeat`).
 * @class Neo.examples.theme.noteG.Operations
 * @extends Neo.data.Store
 */
class Operations extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.noteG.Operations'
         * @protected
         */
        className: 'Neo.examples.theme.noteG.Operations',
        /**
         * The plate's rows, see the class description.
         * @member {Object[]} data
         * @reactive
         */
        data: [
            {id: 1, op: '×', actedUpon: '¹V₂ × ¹V₃', receiving: '¹V₄, ¹V₅, ¹V₆', change: '¹V₂ = ¹V₂, ¹V₃ = ¹V₃',
                statement: '= 2n', left: 2, right: 3, targets: [4, 5, 6], clears: []},
            {id: 2, op: '−', actedUpon: '¹V₄ − ¹V₁', receiving: '²V₄', change: '¹V₄ = ²V₄, ¹V₁ = ¹V₁',
                statement: '= 2n − 1', left: 4, right: 1, targets: [4], clears: []},
            {id: 3, op: '+', actedUpon: '¹V₅ + ¹V₁', receiving: '²V₅', change: '¹V₅ = ²V₅, ¹V₁ = ¹V₁',
                statement: '= 2n + 1', left: 5, right: 1, targets: [5], clears: []},
            {id: 4, op: '÷', actedUpon: '²V₅ ÷ ²V₄', receiving: '¹V₁₁', change: '²V₅ = ⁰V₅, ²V₄ = ⁰V₄',
                statement : '= (2n − 1)/(2n + 1)', left: 5, right: 4, targets: [11], clears: [4, 5],
                correction: {actedUpon: '²V₄ ÷ ²V₅', left: 4, op: '÷', right: 5}},
            {id: 5, op: '÷', actedUpon: '¹V₁₁ ÷ ¹V₂', receiving: '²V₁₁', change: '¹V₁₁ = ²V₁₁, ¹V₂ = ¹V₂',
                statement: '= ½ · (2n − 1)/(2n + 1)', left: 11, right: 2, targets: [11], clears: []},
            {id: 6, op: '−', actedUpon: '⁰V₁₃ − ²V₁₁', receiving: '¹V₁₃', change: '²V₁₁ = ⁰V₁₁, ⁰V₁₃ = ¹V₁₃',
                statement: '= −½ · (2n − 1)/(2n + 1) = A₀', left: 13, right: 11, targets: [13], clears: [11]},
            {id: 7, op: '−', actedUpon: '¹V₃ − ¹V₁', receiving: '¹V₁₀', change: '¹V₃ = ¹V₃, ¹V₁ = ¹V₁',
                statement: '= n − 1 (= 3)', left: 3, right: 1, targets: [10], clears: []},
            {id: 8, op: '+', actedUpon: '¹V₂ + ⁰V₇', receiving: '¹V₇', change: '¹V₂ = ¹V₂, ⁰V₇ = ¹V₇',
                statement: '= 2 + 0 = 2', left: 2, right: 7, targets: [7], clears: []},
            {id: 9, op: '÷', actedUpon: '¹V₆ ÷ ¹V₇', receiving: '³V₁₁', change: '¹V₆ = ¹V₆, ⁰V₁₁ = ³V₁₁',
                statement: '= 2n/2 = A₁', left: 6, right: 7, targets: [11], clears: []},
            {id: 10, op: '×', actedUpon: '¹V₂₁ × ³V₁₁', receiving: '¹V₁₂', change: '¹V₂₁ = ¹V₂₁, ³V₁₁ = ³V₁₁',
                statement: '= B₁ · 2n/2 = B₁A₁', left: 21, right: 11, targets: [12], clears: []},
            {id: 11, op: '+', actedUpon: '¹V₁₂ + ¹V₁₃', receiving: '²V₁₃', change: '¹V₁₂ = ⁰V₁₂, ¹V₁₃ = ²V₁₃',
                statement: '= −½ · (2n − 1)/(2n + 1) + B₁ · 2n/2', left: 12, right: 13, targets: [13], clears: [12]},
            {id: 12, op: '−', actedUpon: '¹V₁₀ − ¹V₁', receiving: '²V₁₀', change: '¹V₁₀ = ²V₁₀, ¹V₁ = ¹V₁',
                statement: '= n − 2 (= 2)', left: 10, right: 1, targets: [10], clears: []},
            {id: 13, op: '−', actedUpon: '¹V₆ − ¹V₁', receiving: '²V₆', change: '¹V₆ = ²V₆, ¹V₁ = ¹V₁',
                statement: '= 2n − 1', left: 6, right: 1, targets: [6], clears: []},
            {id: 14, op: '+', actedUpon: '¹V₁ + ¹V₇', receiving: '²V₇', change: '¹V₁ = ¹V₁, ¹V₇ = ²V₇',
                statement: '= 2 + 1 = 3', left: 1, right: 7, targets: [7], clears: []},
            {id: 15, op: '÷', actedUpon: '²V₆ ÷ ²V₇', receiving: '¹V₈', change: '²V₆ = ²V₆, ²V₇ = ²V₇',
                statement: '= (2n − 1)/3', left: 6, right: 7, targets: [8], clears: []},
            {id: 16, op: '×', actedUpon: '¹V₈ × ³V₁₁', receiving: '⁴V₁₁', change: '¹V₈ = ⁰V₈, ³V₁₁ = ⁴V₁₁',
                statement: '= 2n/2 · (2n − 1)/3', left: 8, right: 11, targets: [11], clears: [8]},
            {id: 17, op: '−', actedUpon: '²V₆ − ¹V₁', receiving: '³V₆', change: '²V₆ = ³V₆, ¹V₁ = ¹V₁',
                statement: '= 2n − 2', left: 6, right: 1, targets: [6], clears: []},
            {id: 18, op: '+', actedUpon: '¹V₁ + ²V₇', receiving: '³V₇', change: '²V₇ = ³V₇, ¹V₁ = ¹V₁',
                statement: '= 3 + 1 = 4', left: 1, right: 7, targets: [7], clears: []},
            {id: 19, op: '÷', actedUpon: '³V₆ ÷ ³V₇', receiving: '¹V₉', change: '³V₆ = ³V₆, ³V₇ = ³V₇',
                statement: '= (2n − 2)/4', left: 6, right: 7, targets: [9], clears: []},
            {id: 20, op: '×', actedUpon: '¹V₉ × ⁴V₁₁', receiving: '⁵V₁₁', change: '¹V₉ = ⁰V₉, ⁴V₁₁ = ⁵V₁₁',
                statement: '= 2n/2 · (2n − 1)/3 · (2n − 2)/4 = A₃', left: 9, right: 11, targets: [11], clears: [9]},
            {id: 21, op: '×', actedUpon: '¹V₂₂ × ⁵V₁₁', receiving: '⁰V₁₂', change: '¹V₂₂ = ¹V₂₂, ⁰V₁₂ = ²V₁₂',
                statement   : '= B₃ · 2n/2 · (2n − 1)/3 · (2n − 2)/3 = B₃A₃', left: 22, right: 11, targets: [12], clears: [],
                leftOnRepeat: 23},
            {id: 22, op: '+', actedUpon: '²V₁₂ + ²V₁₃', receiving: '³V₁₃', change: '²V₁₂ = ⁰V₁₂, ²V₁₃ = ³V₁₃',
                statement: '= A₀ + B₁A₁ + B₃A₃', left: 12, right: 13, targets: [13], clears: [12]},
            {id: 23, op: '−', actedUpon: '²V₁₀ − ¹V₁', receiving: '³V₁₀', change: '²V₁₀ = ³V₁₀, ¹V₁ = ¹V₁',
                statement: '= n − 3 (= 1)', left: 10, right: 1, targets: [10], clears: []},
            {id: 0, op: '', actedUpon: '', receiving: '', change: '',
                statement: 'Here follows a repetition of Operations thirteen to twenty-three.', targets: [], clears: []},
            {id: 24, op: '+', actedUpon: '⁴V₁₃ + ⁰V₂₄', receiving: '¹V₂₄', change: '⁴V₁₃ = ⁰V₁₃, ⁰V₂₄ = ¹V₂₄',
                statement : '= B₇', left: 13, right: 24, targets: [24], clears: [13],
                correction: {actedUpon: '⁰V₂₄ − ⁴V₁₃', left: 24, op: '−', right: 13}},
            {id: 25, op: '+', actedUpon: '¹V₁ + ¹V₃', receiving: '¹V₃', change: '¹V₁ = ¹V₁, ¹V₃ = ¹V₃, ⁵V₆ = ⁰V₆, ⁵V₇ = ⁰V₇',
                statement: '= n + 1 = 4 + 1 = 5; V₆ and V₇ by a Variable-card', left: 1, right: 3, targets: [3], clears: [6, 7]}
        ],
        /**
         * @member {Object} model
         * @reactive
         */
        model: {
            fields: [
                {name: 'actedUpon',    type: 'String'},
                {name: 'change',       type: 'String'},
                {name: 'clears'},
                {name: 'correction',   defaultValue: null},
                {name: 'current',      defaultValue: false, type: 'Boolean'},
                {name: 'id',           type: 'Integer'},
                {name: 'left',         defaultValue: null, type: 'Integer'},
                {name: 'leftOnRepeat', defaultValue: null, type: 'Integer'},
                {name: 'op',           type: 'String'},
                {name: 'reading',      defaultValue: 'printed', type: 'String'},
                {name: 'receiving',    type: 'String'},
                {name: 'right',        defaultValue: null, type: 'Integer'},
                {name: 'statement',    type: 'String'},
                {name: 'targets'},
                {name: 'value',        defaultValue: '', type: 'String'}
            ]
        }
    }
}

export default Neo.setupClass(Operations);
