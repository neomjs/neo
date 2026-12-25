import Button    from '../../../src/button/Base.mjs';
import Component from '../../../src/component/Base.mjs';
import Container from '../../../src/container/Base.mjs';

/**
 * @summary What the page says about the bug of one crack. Without one it says how to get there, and offers two that are worth a look.
 * @class Neo.examples.worker.mendedYear.BugCard
 * @extends Neo.container.Base
 */
class BugCard extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.mendedYear.BugCard'
         * @protected
         */
        className: 'Neo.examples.worker.mendedYear.BugCard',
        /**
         * @member {String[]} baseCls=['mended-year-bug']
         */
        baseCls: ['mended-year-bug'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            bind  : {hidden: ({bug: {id}}) => id !== null},
            cls   : ['mended-year-hint'],
            layout: 'base',

            items: [{
                module: Component,
                bind  : {text: ({halfText, totalText}) => `Half of all ${totalText} bugs were mended within ${halfText}.`},
                cls   : ['mended-year-half-note'],
                tag   : 'p'
            }, {
                module: Component,
                bind  : {hidden: ({hasBowl}) => !hasBowl},
                tag   : 'p',
                text  : 'Click or tap a crack to see which bug it is, and drag to turn the bowl.'
            }, {
                module : Button,
                handler: 'onWidestClick',
                text   : 'Show the widest crack'
            }, {
                module : Button,
                handler: 'onOpenClick',
                text   : 'Show an open crack'
            }]
        }, {
            module: Container,
            bind  : {hidden: ({bug: {id}}) => id === null},
            layout: 'base',

            items: [{
                module: Component,
                bind  : {text: ({bug: {title}}) => title},
                cls   : ['mended-year-title'],
                tag   : 'p'
            }, {
                module: Component,
                bind  : {text: ({bug: {foundText}}) => foundText},
                tag   : 'p'
            }, {
                module: Component,
                bind  : {
                    cls : ({bug: {isMended}}) => [isMended ? 'mended-year-gold' : 'mended-year-red'],
                    text: ({bug: {mendedText}}) => mendedText
                },
                tag   : 'p'
            }, {
                module      : Button,
                bind        : {text: ({bug: {id}}) => `View #${id} on GitHub`, url: ({bug: {url}}) => url},
                cls         : ['mended-year-link'],
                iconCls     : 'fa fa-arrow-up-right-from-square',
                iconPosition: 'end',
                ui          : 'ghost',
                urlTarget   : '_blank'
            }, {
                module   : Button,
                ariaLabel: 'Close',
                bind     : {hidden: ({chosen}) => chosen === null},
                cls      : ['mended-year-close'],
                handler  : 'onCloseClick',
                iconCls  : 'fa fa-xmark',
                ui       : 'ghost'
            }]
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

export default Neo.setupClass(BugCard);
