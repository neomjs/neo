/**
 * Provides a singleton utility for generating unique IDs.
 * @namespace Neo.core.IdGenerator
 */
const IdGenerator = {
    /**
     * The default prefix for neo instance ids
     * @member {String} base='neo-'
     */
    base: 'neo-',
    /**
     * @member {Object} idCounter={}
     */
    idCounter: {},

    /**
     * @param name
     * @returns {String}
     */
    getId(name) {
        name = name || 'neo';

        let me      = this,
            counter = me.idCounter,
            count   = counter[name] || 0;

        counter[name] = ++count;

        return me.base + (name === 'neo' ? '' : name + '-') + count
    },

    /**
     * @summary Tells whether an id was made here, or builds on one that was, such as `neo-textfield-1__input`.
     *
     * The counters know. `neo-order-12` looks alike, but somebody chose it, as long as there are no twelve orders.
     * @param {String|null} id
     * @returns {Boolean}
     */
    isGenerated(id) {
        let {base, idCounter} = this;

        return Boolean(id?.startsWith(base)) && [...id.matchAll(/-(\d+)(?=[-_]|$)/g)].some(({1: count, index}) =>
            idCounter[id.slice(base.length, index) || 'neo'] >= Number(count))
    }
}

export default Neo.gatekeep(IdGenerator, 'Neo.core.IdGenerator', () => {
    Neo.getId = IdGenerator.getId.bind(IdGenerator)
});
