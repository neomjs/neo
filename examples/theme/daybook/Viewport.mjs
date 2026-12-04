import BaseViewport       from '../../../src/container/Viewport.mjs';
import Container          from '../../../src/container/Base.mjs';
import Foot               from './Foot.mjs';
import Head               from './Head.mjs';
import LineGrid           from './LineGrid.mjs';
import LineStore          from './LineStore.mjs';
import Slip               from './Slip.mjs';
import StateProvider      from '../../../src/state/Provider.mjs';
import ViewportController from './ViewportController.mjs';
import catalogs           from './catalogs.mjs';
import {isDescriptor}     from '../../../src/core/ConfigSymbols.mjs';

/**
 * @summary Daybook: one ruled page of dated lines, each with its source, under one rule: nothing is kept without a
 * source.
 *
 * The page shows what theme Clio is about, that what is kept and what is said never look alike. The lines are the
 * Engine's own record, in the record's face, and pencil until they are kept; the head, the headers, the slip and the
 * foot are the voice, in the language of the picker. The search above the page is the Engine's, and its own catalog
 * translates it. One primary action, Keep, accepts every line that has a source.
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
         * @member {Object[]} items
         */
        items: [Head, {
            module: Container,
            cls   : ['daybook-desk'],
            layout: 'base',
            tag   : 'main',

            items: [{
                module   : LineGrid,
                bind     : {store: 'stores.lines'},
                reference: 'grid'
            }, {
                module   : Slip,
                reference: 'slip'
            }]
        }, Foot],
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
