import Button   from '../../../../../src/button/Base.mjs';
import Toolbar  from '../../../../../src/toolbar/Base.mjs';
import Viewport from '../../../../../src/container/Viewport.mjs';

/**
 * @class Test.Playwright.Component.ButtonRippleHide.Viewport
 * @extends Neo.container.Viewport
 * @summary Holds a toolbar whose button hides the toolbar from its own click handler.
 *
 * The hide uses removeDom so the ripple of that same click has no parent node left to land on.
 * The spec clicks the button and watches the Main thread console for a missing parent error.
 */
class ButtonRippleHideViewport extends Viewport {
    static config = {
        className: 'Test.Playwright.Component.ButtonRippleHide.Viewport',
        id       : 'button-ripple-hide-viewport',
        layout   : {ntype: 'vbox', align: 'start'},
        items    : [{
            module  : Toolbar,
            hideMode: 'removeDom',
            id      : 'button-ripple-hide-toolbar',
            items   : [{
                module : Button,
                handler: () => { Neo.get('button-ripple-hide-toolbar').hidden = true },
                id     : 'button-ripple-hide-button',
                text   : 'Hide toolbar'
            }]
        }]
    }
}

ButtonRippleHideViewport = Neo.setupClass(ButtonRippleHideViewport);

/** @summary Boots the harness viewport. */
export const onStart = () => Neo.app({
    mainView: ButtonRippleHideViewport,
    name    : 'Test.Playwright.ButtonRippleHide'
});
