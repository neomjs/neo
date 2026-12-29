import StringUtil from '../../util/String.mjs';

/**
 * @summary The shorthand configs and rendered root attributes shared by both tab button implementations.
 * These functions only compare data and never run a setter or retain the original state of a button.
 */
const HeaderBlueprint = {
    /**
     * @summary Compares the header shorthand against the corresponding normalized configs.
     * @param {Neo.component.Base} button
     * @param {Object}             baseline A fresh baseline for the header
     * @returns {Object}
     */
    baseline(button, baseline) {
        if (!this.owns(button)) return baseline;

        if (Neo.isString(baseline.align))        baseline.align        = {edgeAlign: baseline.align};
        if (Neo.isObject(baseline.domListeners)) baseline.domListeners = [baseline.domListeners];
        if (Neo.isBoolean(baseline.ariaCurrent)) baseline.ariaCurrent  = baseline.ariaCurrent ? 'true' : null;
        if (Neo.isString(baseline.iconCls))      baseline.iconCls      = baseline.iconCls.split(' ').filter(Boolean);
        if (button.isConfig('repeat'))           baseline.repeat       = baseline.repeat ? {interval: 100, ...baseline.repeat} : null;

        if (baseline.vdom) baseline.vdom = button.getAuthoredVdom(baseline.vdom);

        return baseline
    },

    /**
     * @summary These projections belong to the semantic tab of a container, never a standalone button or action.
     * @param {Neo.component.Base} button
     * @returns {Boolean}
     */
    owns(button) {
        let bar = button.parent;

        return Boolean(bar?.parent?.getTabButtonConfig && bar.isTabButton?.(button))
    },

    /**
     * @summary Omits the button's own children and attributes projected from other configs. An edited root
     * attribute is compared with the value the button would render, not with the current mutable vdom.
     * @param {Neo.component.Base} button
     * @param {Object}             root
     * @param {Number}             childCount Number of children drawn by the button class
     * @param {Object}             [rendered] Attributes specific to the button variant
     * @returns {Object}
     */
    root(button, root, childCount, rendered={}) {
        let href      = !button.editRoute && button._route ? StringUtil.toRouteHref(button._route, button.windowId) : button._url,
            generated = {
                'aria-controls'    : button._cardId,
                'aria-current'     : button._ariaCurrent,
                'aria-keyshortcuts': button._closable ? 'Delete' : null,
                'aria-label'       : button._ariaLabel,
                'aria-selected'    : button._pressed === true,
                href,
                tag                : href ? 'a' : 'button',
                target             : button._url ? button._urlTarget : null,
                ...rendered
            };

        let {cn, ...attributes} = root || {};

        // Button subclasses address their rendered children by index. Preserve anything appended after those slots.
        if (cn?.length > childCount) attributes.cn = cn.slice(childCount);

        return button.cleanBlueprintVdom(Object.fromEntries(Object.entries(attributes).filter(([key, value]) =>
            !Object.hasOwn(generated, key) || generated[key] !== value)))
    }
};

export default HeaderBlueprint;
