import Button    from '../../../src/button/Base.mjs';
import Component from '../../../src/component/Base.mjs';
import Container from '../../../src/container/Base.mjs';

/**
 * @summary What the page says about the chosen light. The state is one for all windows, so each of them shows it.
 * @class Neo.examples.worker.livingTree.TicketCard
 * @extends Neo.container.Base
 */
class TicketCard extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.TicketCard'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.TicketCard',
        /**
         * @member {String[]} baseCls=['living-tree-card']
         */
        baseCls: ['living-tree-card'],
        /**
         * @member {Object} bind
         */
        bind: {hidden: ({ticket: {id}}) => id === null},
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Component,
            bind  : {text: ({ticket: {title}}) => title},
            tag   : 'h2'
        }, {
            module: Component,
            bind  : {text: ({ticket: {openedText}}) => openedText},
            tag   : 'p'
        }, {
            module: Component,
            bind  : {
                cls : ({ticket: {isOpen}}) => [isOpen ? 'living-tree-open' : 'living-tree-done'],
                text: ({ticket: {stateText}}) => stateText
            },
            tag   : 'p'
        }, {
            module: Component,
            cls   : ['living-tree-line'],
            tag   : 'p',
            text  : 'The dotted line is its day, from the twig down to the roots.'
        }, {
            module      : Button,
            bind        : {url: ({ticket: {url}}) => url},
            cls         : ['living-tree-link'],
            iconCls     : 'fa fa-arrow-up-right-from-square',
            iconPosition: 'end',
            text        : 'Read it on GitHub',
            ui          : 'ghost',
            urlTarget   : '_blank'
        }, {
            module   : Button,
            ariaLabel: 'Close',
            cls      : ['living-tree-close'],
            handler  : 'onCloseClick',
            iconCls  : 'fa fa-xmark',
            ui       : 'ghost'
        }],
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * @member {Object} _vdom={'aria-live': 'polite', cn: []}
         */
        _vdom:
        {'aria-live': 'polite', cn: []}
    }
}

export default Neo.setupClass(TicketCard);
