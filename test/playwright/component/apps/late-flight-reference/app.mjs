import Component from '../../../../../src/component/Base.mjs';
import Container from '../../../../../src/container/Base.mjs';
import Viewport  from '../../../../../src/container/Viewport.mjs';

/**
 * @summary A referenced card the host drops while the card's own update flight is still
 * collecting: a config whose afterSet re-renders the component.
 * @class Test.Playwright.Component.LateFlightReference.Card
 * @extends Neo.component.Base
 */
class Card extends Component {
    static config = {
        /**
         * @member {String} className='Test.Playwright.Component.LateFlightReference.Card'
         * @protected
         */
        className: 'Test.Playwright.Component.LateFlightReference.Card',
        /**
         * @member {String} ntype='late-flight-reference-card'
         * @protected
         */
        ntype: 'late-flight-reference-card',
        /**
         * @member {String[]} baseCls=['late-flight-card-text']
         */
        baseCls: ['late-flight-card-text'],
        /**
         * @member {Object} _vdom={tag:'p'}
         * @protected
         */
        _vdom: {tag: 'p', text: 'hello'}
    }
}

Card = Neo.setupClass(Card);

/**
 * @summary The host: renders the card by reference when there is something to show and leaves
 * it out otherwise — the issue's "show, empty and hide in one step, show again" page flow.
 * @class Test.Playwright.Component.LateFlightReference.Host
 * @extends Neo.container.Base
 */
class Host extends Container {
    static config = {
        /**
         * @member {String} className='Test.Playwright.Component.LateFlightReference.Host'
         * @protected
         */
        className: 'Test.Playwright.Component.LateFlightReference.Host',
        /**
         * @member {String} ntype='late-flight-reference-host'
         * @protected
         */
        ntype: 'late-flight-reference-host',
        /**
         * @member {String[]} baseCls=['late-flight-host']
         */
        baseCls: ['late-flight-host'],
        /**
         * @member {String} id='late-flight-host'
         */
        id: 'late-flight-host',
        /**
         * Spec trigger: each bump empties the card and drops its reference in one step, so the
         * card's own flight merges into the covering cycle as a second emitted root.
         * @member {Number} emptyHideCount_=0
         * @reactive
         */
        emptyHideCount_: 0,
        /**
         * Spec trigger: each bump seats the card by reference again.
         * @member {Number} reshowCount_=0
         * @reactive
         */
        reshowCount_: 0,
        /**
         * @member {Object[]} items
         */
        items: [{module: Card, reference: 'card', text: 'hello'}]
    }

    /**
     * Spec-readable lifecycle mirror of the referenced card.
     * @returns {String}
     */
    get cardStateJson() {
        const card = this.getReference('card');

        return JSON.stringify({hasVnode: !!card.vnode, mounted: card.mounted, text: card.text})
    }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetEmptyHideCount(value, oldValue) {
        if (oldValue === undefined) {
            return
        }

        const card = this.getReference('card');

        // The card's own flight starts first and is still collecting its payload when the
        // host's update dispatches, so both merge into one cycle and the card rides it as a
        // second emitted root while the covering adoption unmounts it.
        card.text   = '';
        this.vdom.cn = [];
        this.update()
    }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetReshowCount(value, oldValue) {
        if (oldValue === undefined) {
            return
        }

        this.vdom.cn = [this.getReference('card').createVdomReference()];
        this.update()
    }

    /**
     * Seats the card by reference once it exists.
     */
    onConstructed() {
        super.onConstructed();

        this.vdom.cn = [this.getReference('card').createVdomReference()]
    }
}

Host = Neo.setupClass(Host);

/** @summary Boots the harness viewport. */
export const onStart = () => Neo.app({
    mainView: {
        module: Viewport,
        items : [{module: Host}]
    },
    name: 'Test.Playwright.LateFlightReference'
});
