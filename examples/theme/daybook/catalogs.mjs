/**
 * @module examples/theme/daybook/catalogs
 * @summary The page's own sentences, one dictionary per voice, keyed by locale tag. A message is a string, or a
 * plural map the voice's own plural rules choose from: `{count}` is the number and `{total}` the same number set
 * in the voice's digit grouping.
 *
 * The third voice, `de-x-clio`, is a private-use tag: German sentences with the English terms of the trade. It holds
 * only what it says differently, and the provider falls back to `de` for the rest.
 */
export default {
    de: {
        'daybook.column.commits': 'Commits',
        'daybook.column.date'   : 'Datum',
        'daybook.column.entry'  : 'Eintrag',
        'daybook.column.no'     : 'Nr.',
        'daybook.column.source' : 'Quelle',
        'daybook.erase'         : 'Radieren',
        'daybook.head.kept'     : 'festgehalten',
        'daybook.head.said'     : 'gesagt',
        'daybook.keep'          : 'Festhalten',
        'daybook.lede'          : 'Das Protokoll von Neo.mjs, aus git gelesen: der erste Commit und jedes Major-Release.',
        'daybook.pencilNote'    : 'Schräge Zeilen stehen mit Bleistift da. Festhalten nimmt jede, die eine Quelle nennt.',
        'daybook.refusal'       : {
            one  : '{count} Zeile hat keine Quelle und bleibt Bleistift.',
            other: '{count} Zeilen haben keine Quelle und bleiben Bleistift.'
        },
        'daybook.rule'                  : 'Ohne Quelle wird nichts festgehalten.',
        'daybook.slip.add'              : 'Mit Bleistift eintragen',
        'daybook.slip.entry'            : 'Eintrag',
        'daybook.slip.entryRequired'    : 'Eine Zeile braucht einen Eintrag.',
        'daybook.slip.hint'             : 'Eine Zeile steht mit Bleistift da, bis sie festgehalten ist. Festhalten nimmt jede Zeile, die eine Quelle nennt; Radieren nimmt den Bleistift von der Seite.',
        'daybook.slip.source'           : 'Quelle',
        'daybook.slip.sourcePlaceholder': 'Link, Hash oder Seite',
        'daybook.slip.title'            : 'Eine neue Zeile',
        'daybook.sum'                   : {
            one  : '{total} Commit steht hinter den festgehaltenen Zeilen.',
            other: '{total} Commits stehen hinter den festgehaltenen Zeilen.'
        },
        'daybook.tally.kept'            : {
            one  : '{count} Zeile festgehalten',
            other: '{count} Zeilen festgehalten'
        },
        'daybook.tally.pencil'          : {
            one  : '{count} Zeile mit Bleistift',
            other: '{count} Zeilen mit Bleistift'
        },
        'daybook.title'      : 'Journal',
        'daybook.voice.hint' : 'Was gesagt wird, wechselt mit der Stimme; was festgehalten ist, nicht.',
        'daybook.voice.label': 'Stimme'
    },
    'de-x-clio': {
        'daybook.column.source': 'Source',
        'daybook.erase'        : 'Drafts verwerfen',
        'daybook.pencilNote'   : 'Schräge Zeilen sind Drafts. Festhalten nimmt jeden, der eine Source nennt.',
        'daybook.refusal'      : {
            one  : '{count} Zeile hat keine Source und bleibt Draft.',
            other: '{count} Zeilen haben keine Source und bleiben Draft.'
        },
        'daybook.rule'       : 'Ohne Source steht nichts fest.',
        'daybook.slip.add'   : 'Als Draft eintragen',
        'daybook.slip.hint'  : 'Eine Zeile ist Draft, bis sie feststeht. Festhalten nimmt jede Zeile mit Source; der Rest bleibt Draft, bis er verworfen wird.',
        'daybook.slip.source': 'Source',
        'daybook.slip.title' : 'Ein neuer Draft',
        'daybook.tally.kept' : {
            one  : '{count} Zeile steht fest',
            other: '{count} Zeilen stehen fest'
        },
        'daybook.tally.pencil': {
            one  : '{count} Zeile ist Draft',
            other: '{count} Zeilen sind Draft'
        },
        'daybook.title'     : 'Daybook',
        'daybook.voice.hint': 'Was gesagt wird, wechselt mit der Stimme; was feststeht, nicht.'
    },
    en: {
        'daybook.column.commits': 'Commits',
        'daybook.column.date'   : 'Date',
        'daybook.column.entry'  : 'Entry',
        'daybook.column.no'     : 'No.',
        'daybook.column.source' : 'Source',
        'daybook.erase'         : 'Erase',
        'daybook.head.kept'     : 'kept',
        'daybook.head.said'     : 'said',
        'daybook.keep'          : 'Keep',
        'daybook.lede'          : 'The record of Neo.mjs, read from git: its first commit and every major release.',
        'daybook.pencilNote'    : 'Slanted lines are in pencil. Keep takes each one that names a source.',
        'daybook.refusal'       : {
            one  : '{count} line has no source and stays in pencil.',
            other: '{count} lines have no source and stay in pencil.'
        },
        'daybook.rule'                  : 'Nothing is kept without a source.',
        'daybook.slip.add'              : 'Pencil it in',
        'daybook.slip.entry'            : 'Entry',
        'daybook.slip.entryRequired'    : 'A line needs an entry.',
        'daybook.slip.hint'             : 'A line stands in pencil until it is kept. Keep takes every line that names a source; Erase takes the pencil off the page.',
        'daybook.slip.source'           : 'Source',
        'daybook.slip.sourcePlaceholder': 'a link, a hash, a page',
        'daybook.slip.title'            : 'A new line',
        'daybook.sum'                   : {
            one  : '{total} commit stands behind the kept lines.',
            other: '{total} commits stand behind the kept lines.'
        },
        'daybook.tally.kept'            : {
            one  : '{count} line kept',
            other: '{count} lines kept'
        },
        'daybook.tally.pencil'          : {
            one  : '{count} line in pencil',
            other: '{count} lines in pencil'
        },
        'daybook.title'      : 'Daybook',
        'daybook.voice.hint' : 'What is said changes with the voice; what is kept does not.',
        'daybook.voice.label': 'Voice'
    }
};
