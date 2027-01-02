import ComponentController from '../../../src/controller/Component.mjs';

/**
 * @summary What the bowl, the buttons and the search of the page do.
 * @class Neo.examples.worker.mendedYear.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.mendedYear.ViewportController'
         * @protected
         */
        className: 'Neo.examples.worker.mendedYear.ViewportController'
    }

    /**
     * @summary Lets the chosen bug go.
     */
    onCloseClick() {
        this.setState('chosen', null)
    }

    /**
     * @summary The hand on the wheel holds the year.
     */
    onGrab() {
        this.setState('playing', false)
    }

    /**
     * @summary Shows the open bug that has waited longest.
     */
    onOpenClick() {
        this.show(this.getState('cuts').find(cut => cut.mended === null))
    }

    /**
     * @summary Lets the year run, or holds it. From its last day it starts over at the first, and it lets a chosen bug go.
     */
    onPlayClick() {
        let me      = this,
            playing = !me.getState('playing');

        if (playing) {
            me.setState('chosen', null);
            me.getState('date') >= me.getState('end') && me.setState('date', 0)
        }

        me.setState('playing', playing)
    }

    /**
     * @summary Once the bowl stands, the year runs. For somebody who wants no motion it has run already.
     * @param {Object}  data
     * @param {Boolean} data.still
     */
    onStand({still}) {
        let me = this;

        if (me.getState('date') === 0) {
            still ? me.setState('date', me.getState('end')) : me.setState('playing', true)
        }
    }

    /**
     * @summary Takes the bowl away where it can't be drawn. The page says so, and its numbers and its search go on without it.
     */
    onUnsupported() {
        this.setState({date: this.getState('end'), hasBowl: false})
    }

    /**
     * @summary Shows the bug that was open longest.
     */
    onWidestClick() {
        this.show(this.getState('cuts')[0])
    }

    /**
     * @summary Lets the cracks stand out in whose bug the words stand.
     * @param {Object}      data
     * @param {String|null} data.value
     */
    onWordChange({value}) {
        this.setState('found', value?.trim() ? this.getStore('bugs').search(value).map(({id}) => id) : null)
    }

    /**
     * @summary Turns the next of the found bugs to the front. A word searches the whole year, so it's followed on the last day.
     * @param {Object} data
     * @param {String} data.key
     */
    onWordKeyDown({key}) {
        let me = this;

        if (key === 'Enter') {
            me.getState('found') && me.setState('date', me.getState('end'));
            me.getReference('bowl').next(1)
        }
    }

    /**
     * @summary Turns a bug to the front, on the last day of the year: before, it may not be there yet.
     * @param {Object} [cut]
     * @param {Number} cut.id
     */
    show(cut) {
        let me = this;

        if (cut) {
            me.setState('date', me.getState('end'));
            me.getReference('bowl').show(cut.id)
        }
    }
}

export default Neo.setupClass(ViewportController);
