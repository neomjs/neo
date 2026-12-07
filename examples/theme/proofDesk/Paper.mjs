import Component            from '../../../src/component/Base.mjs';
import Container            from '../../../src/container/Base.mjs';
import Image                from '../../../src/component/Image.mjs';
import StateProvider        from '../../../src/state/Provider.mjs';
import {drawdown, shaftsAt} from './bookmark.mjs';
import choice               from './choice.mjs';
import {renderSVG}          from './resources/uqr/index.js';

/**
 * @summary A paper proof shared by the embedded and detached views. Each paper can inspect either face.
 * @class Neo.examples.theme.proofDesk.Paper
 * @extends Neo.container.Base
 */
class Paper extends Container {
    static config = {
        /** @member {String} className='Neo.examples.theme.proofDesk.Paper' */
        className: 'Neo.examples.theme.proofDesk.Paper',
        /**
         * @member {String[]} cls=['loom-paper']
         */
        cls: ['loom-paper'],
        /** @member {Object[]} items Printable drawdown, tie-up and treadling. */
        items: [{
            module: Container, cls: ['proof-handoff'], layout: 'base',
            items : [{module: Container, layout: 'base', items: [
                {module: Component, tag: 'h2', text: 'Dog-ear'},
                {module: Component, cls: ['proof-caption'], text: 'Four-shaft bookmark · 32 ends × 144 picks'},
                {module: Component, cls: ['proof-print-hint'], text: 'Print this sheet with your browser’s Print command.'}
            ]}, {module: Container, cls: ['proof-loom-code'], layout: 'base', items: [
                {module: Image, cls: ['loom-qr'], alt: 'Scan to open this Dog-ear design at the loom',
                    bind: {src: data => data.loomLink && 'data:image/svg+xml;charset=utf-8,' +
                        encodeURIComponent(renderSVG(data.loomLink, {border: 4, ecc: 'M'}))}},
                {module: Component, text: 'Scan for pick counter'}
            ]}]
        }, {
            module: Container, cls: ['proof-body'], layout: 'base',
            items : [{
                module: Image, cls: ['loom-drawdown'], alt: 'Dog-ear drawdown, first pick at the foot and two amber tracers near the left edge',
                bind  : {src: data => drawdown(data.draft, data.yarn, data.face)}
            }, {
                module: Container, cls: ['proof-instructions'], layout: 'base',
                items : [
                    choice('Show face', ['Front', 'Reverse'], 'face'),
                    {module: Component, cls: ['proof-face'], bind: {text: data => data.face + ' face'}},
                    {module: Component, tag: 'h3', text: 'Warp and weft'},
                    {module: Component, bind: {text: data => data.yarn + ' warp. Amber at ends 4 and 8. Ivory weft.'}},
                    {module: Component, text: 'Thread 1–2–3–4 eight times. Add a floating end on each edge.'},
                    {module: Component, tag: 'h3', text: 'Tie-up'},
                    ...[1, 2, 3, 4].map(treadle => ({
                        module: Component, cls: ['proof-tie'], bind: {text: data => 'T' + treadle + '   /   ' + shaftsAt(data.draft, treadle)}
                    })),
                    {module: Component, tag: 'h3', text: 'Treadling'},
                    {module: Component, text: '1–72     ·     1   2   3   4   × 18'},
                    {module: Component, text: '73–144  ·     3   2   1   4   × 18'}
                ]
            }]
        }, {
            module: Component, text: 'The pick counter saves your place on the device you use at the loom.'
        }, {
            module: Component, cls: ['loom-address'], bind: {text: 'loomLink'}
        }],
        /** @member {String} layout='base' */
        layout: 'base',
        /** @member {Object} stateProvider Keeps face selection local to each sheet. */
        stateProvider: {module: StateProvider, data: {face: 'Front'}},
        /** @member {String} theme='neo-theme-emmy-light' */
        theme: 'neo-theme-emmy-light'
    }
}

export default Neo.setupClass(Paper);
