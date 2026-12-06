import BaseViewport       from '../../../src/container/Viewport.mjs';
import Container          from '../../../src/container/Base.mjs';
import Foot               from './Foot.mjs';
import Head               from './Head.mjs';
import LineGrid           from './LineGrid.mjs';
import LineStore          from './LineStore.mjs';
import Slip               from './Slip.mjs';
import StateProvider      from '../../../src/state/Provider.mjs';
import ViewportController from './ViewportController.mjs';
import Voice              from './Voice.mjs';
import catalogs           from './catalogs.mjs';
import {isDescriptor}     from '../../../src/core/ConfigSymbols.mjs';

/**
 * @summary Daybook: one ruled sheet of dated lines, each with its source, under one rule: nothing is kept without a
 * source.
 *
 * The page shows what theme Clio is about, that what is kept and what is said never look alike. The sheet lies on the
 * theme's cloth: its head names the day as it is said and as it is kept, its lines are the Engine's own record, in the
 * record's face, and pencil until they are kept, and its foot counts them. Beside it lie the voice the page speaks in
 * and the slip a new line is written on. One primary action, Keep, accepts every line that has a source.
 *
 * @class Neo.examples.theme.daybook.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.Viewport',
        /**
         * @member {String[]} cls=['daybook']
         */
        cls: ['daybook'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         */
        controller: ViewportController,
        /**
         * The voice comes first, so a narrow window shows it above the sheet.
         * @member {Object[]} items
         */
        items: [Voice, {
            module: Container,
            cls   : ['daybook-sheet'],
            layout: 'base',
            tag   : 'main',

            items: [Head, {
                module   : LineGrid,
                bind     : {store: 'stores.lines'},
                reference: 'grid'
            }, Foot]
        }, {
            module   : Slip,
            reference: 'slip'
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base',
        /**
         * The page's sentences. An instance adds its own locale, and keeps them.
         * @member {Object} localeProvider
         */
        localeProvider: {[isDescriptor]: true, merge: 'deep', value: {catalogs}},
        /**
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,
            data  : {kept: 0, pencil: 0, refused: 0, today: new Date().toISOString().slice(0, 10), total: 0},
            stores: {lines: LineStore}
        }
    }
}

export default Neo.setupClass(Viewport);
