import Component from '../../../src/component/Base.mjs';
import Container from '../../../src/container/Base.mjs';
import Day       from './Day.mjs';

/**
 * @summary The head of the sheet: its name, its one rule and what its lines are, and the day said and kept.
 *
 * What is said is the voice and changes with the language: the title, the rule, the day in words and the captions.
 * What is kept does not: the day as `YYYY-MM-DD`, in the face of the lines below it.
 *
 * @class Neo.examples.theme.daybook.Head
 * @extends Neo.container.Base
 */
class Head extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.Head'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.Head',
        /**
         * @member {String[]} cls=['daybook-head']
         */
        cls: ['daybook-head'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['daybook-name'],
            layout: 'base',

            items: [{
                module: Component,
                vdom  : {tag: 'h1', i18n: {text: 'daybook.title'}}
            }, {
                module: Component,
                cls   : ['daybook-rule'],
                vdom  : {tag: 'p', i18n: {text: 'daybook.rule'}}
            }]
        }, {
            module: Container,
            cls   : ['daybook-days'],
            layout: 'base',

            items: [{
                module: Component,
                cls   : ['daybook-caption'],
                vdom  : {tag: 'span', i18n: {text: 'daybook.head.said'}}
            }, {
                module: Day,
                bind  : {day: 'today'},
                cls   : ['daybook-said']
            }, {
                module: Component,
                cls   : ['daybook-caption'],
                vdom  : {tag: 'span', i18n: {text: 'daybook.head.kept'}}
            }, {
                module: Component,
                bind  : {text: 'today'},
                cls   : ['daybook-kept'],
                tag   : 'span'
            }]
        }, {
            module: Component,
            cls   : ['daybook-lede'],
            vdom  : {tag: 'p', i18n: {text: 'daybook.lede'}}
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base',
        /**
         * @member {String} tag='header'
         */
        tag: 'header'
    }
}

export default Neo.setupClass(Head);
