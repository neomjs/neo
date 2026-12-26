# Responsive App Shells

A responsive Neo.mjs app does not need a desktop version and a phone version. The App Worker holds one component tree,
one set of routes and one set of stores. CSS rearranges that tree for narrow screens, and JavaScript changes the tree
only where CSS cannot do the job.

This guide builds a shell with a left navigation rail and two columns on desktop, and a single column with a bottom
navigation bar on a 390 px phone. It assumes you know [Layouts](./Layouts.md) and
[Routing](../../tutorials/Routing.md).

## One tree, one state model

```mermaid
flowchart TD
    Tree["One component tree in the App Worker: Viewport, routes, state, store, card layout"]
    Tree -->|CSS media query, wide| Desktop["Left navigation rail, two column grid"]
    Tree -->|CSS media query, narrow| Phone["Bottom navigation bar, one column"]
    Tree -->|resize event sets state| Conditional["Widgets shown or hidden by a binding"]
```

The imports below are for a workspace created with `npx neo-app`. An app inside a clone of the Neo repository imports
from `../../../src/...` instead.

The shell has four parts:

- A `Viewport` as the root.
- A controller whose `routes` choose the active card.
- A content container with a `card` layout, holding one item per route.
- A state provider holding the stores and values that several views share.

The controller only maps URL hashes to card indexes:

```javascript readonly
import Controller from '../../../node_modules/neo.mjs/src/controller/Component.mjs';

class ViewportController extends Controller {
    static config = {
        className  : 'MyApp.view.ViewportController',
        defaultHash: '/home',
        routes     : {
            '/home'    : 'onHomeRoute',
            '/contacts': 'onContactsRoute'
        }
    }

    onContactsRoute() {
        this.activate(1)
    }

    onHomeRoute() {
        this.activate(0)
    }

    activate(index) {
        this.getReference('content').layout.activeIndex = index
    }
}

export default Neo.setupClass(ViewportController);
```

The viewport declares the tree once. Its own layout is `base`, which leaves the arrangement to your CSS. The nav
buttons use the `route` config, so they need no click handlers.

```javascript readonly
import BaseViewport       from '../../../node_modules/neo.mjs/src/container/Viewport.mjs';
import Button             from '../../../node_modules/neo.mjs/src/button/Base.mjs';
import Component          from '../../../node_modules/neo.mjs/src/component/Base.mjs';
import Container          from '../../../node_modules/neo.mjs/src/container/Base.mjs';
import List               from '../../../node_modules/neo.mjs/src/list/Base.mjs';
import Provider           from '../../../node_modules/neo.mjs/src/state/Provider.mjs';
import Store              from '../../../node_modules/neo.mjs/src/data/Store.mjs';
import ViewportController from './ViewportController.mjs';

class Viewport extends BaseViewport {
    static config = {
        className    : 'MyApp.view.Viewport',
        cls          : ['myapp-shell'],
        controller   : ViewportController,
        layout       : 'base',
        monitorSize  : true,
        stateProvider: {
            module: Provider,
            data  : {isPhone: false},
            stores: {
                contacts: {
                    module: Store,
                    model : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]},
                    data  : [{id: 1, name: 'Ada'}, {id: 2, name: 'Grace'}]
                }
            }
        },
        items: [{
            module   : Container,
            cls      : ['myapp-content'],
            layout   : {ntype: 'card', activeIndex: 0},
            reference: 'content',
            items    : [{
                module: Container,
                cls   : ['myapp-page', 'myapp-home'],
                layout: 'base',
                items : [{
                    module: Component,
                    text  : 'Welcome'
                }, {
                    module: Component,
                    bind  : {hidden: data => data.isPhone},
                    text  : 'Shown on wide screens only'
                }]
            }, {
                module      : List,
                bind        : {store: 'stores.contacts'},
                cls         : ['myapp-page'],
                displayField: 'name'
            }]
        }, {
            module      : Container,
            cls         : ['myapp-nav'],
            itemDefaults: {module: Button},
            layout      : 'base',
            items       : [
                {route: '/home',     text: 'Home'},
                {route: '/contacts', text: 'Contacts'}
            ]
        }]
    }

    construct(config) {
        super.construct(config);
        this.on('resize', this.onResize, this)
    }

    onResize(data) {
        if (data.id === this.id) {
            this.stateProvider.setData({isPhone: data.borderBoxSize.inlineSize <= 640})
        }
    }
}

export default Neo.setupClass(Viewport);
```

The contacts list reads `stores.contacts` from the state provider, so switching routes or resizing the window does not
reload or duplicate the data.

## CSS reflow or a different tree

Start with CSS. Use a media query when both screen sizes show **the same components** in a different arrangement:

- the navigation rail becomes a bottom bar
- two columns become one
- spacing or type size changes

Put these rules in your app's stylesheet, for example `resources/css/src/apps/myapp/Viewport.css` for
`MyApp.view.Viewport`.

```css readonly
.myapp-shell.neo-viewport {
    display : flex;
    height  : 100%;
    overflow: hidden;
    width   : 100%;
}

.myapp-content {
    flex      : 1;
    min-height: 0;
    min-width : 0;
    order     : 2;
}

.myapp-shell .myapp-page {
    box-sizing         : border-box;
    height             : 100%;
    overflow-y         : auto;
    overscroll-behavior: contain;
}

.myapp-shell .myapp-home {
    display              : grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
}

.myapp-nav {
    display       : flex;
    flex-direction: column;
    order         : 1;
}

.myapp-nav > * {
    min-height: 44px;
    min-width : 44px;
}

@media (max-width: 640px) {
    .myapp-shell.neo-viewport { flex-direction: column; }
    .myapp-shell .myapp-home  { grid-template-columns: minmax(0, 1fr); }
    .myapp-content { order: 1; }

    .myapp-nav {
        flex-direction: row;
        order         : 2;
        padding-bottom: env(safe-area-inset-bottom);
    }

    .myapp-nav > * { flex: 1; }
}
```

Change the tree only when the two sizes need **different components**: a widget that should not show on a phone, or a
grid replaced by a list. Hiding such a widget with CSS still renders it and keeps updating its DOM.

For that case, set `monitorSize: true` on the viewport. It then fires a `resize` event, and `onResize()` above turns the
width into one state value. Components bind to it:

```javascript readonly
{
    module: Component,
    bind  : {hidden: data => data.isPhone},
    text  : 'Shown on wide screens only'
}
```

`hidden: true` uses `hideMode: 'removeDom'` by default: the DOM node is removed and no VDOM updates are sent for it,
but the component instance still exists in the App Worker and its bindings stay active. If a heavy widget should not
be created on a phone at all, leave it out of the initial `items` and `add()` it (and `remove()` it) when the state
changes, or give it its own lazily loaded `card` item.

Keep the breakpoint in `onResize()` the same as the one in your media query, so CSS and state agree. Store a flag or a
size name rather than the raw width, so bindings only run when the layout actually changes.

## Scroll ownership and safe areas

Decide which element scrolls. In an app shell it is the active page, not the document:

- The viewport has a fixed height and `overflow: hidden`, so the navigation bar never scrolls away.
- Each card item (`.myapp-page`) sets `overflow-y: auto`. The content container needs `min-height: 0`, otherwise a long
  page grows the flex item instead of scrolling.
- `overscroll-behavior: contain` stops a scroll that reaches the end from moving the page behind it.

The `card` layout removes the DOM of inactive cards by default (`removeInactiveCards`), so a page starts at the top when
you return to it. If you set `removeInactiveCards: false`, check the scroll position after switching routes and reset it
yourself if your app should start at the top.

On phones with a home indicator, pad the bottom bar with `env(safe-area-inset-bottom)`. The value is zero unless the
page's viewport meta tag opts in:

```html readonly
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
```

## Verification checklist

Check a wide window (for example 1440 px) and a phone width (390 px):

- [ ] No horizontal scrolling: `document.documentElement.scrollWidth` equals the window width.
- [ ] Navigation is a left rail on desktop and a bottom bar on the phone.
- [ ] Every navigation target is at least 44 × 44 px.
- [ ] Long pages scroll inside the content area while the navigation stays in place.
- [ ] Each route opens from its URL hash, and reloading the page keeps you on it.
- [ ] Shared data is still there after switching routes and resizing.
- [ ] Components that belong to one size only appear and disappear when you resize across the breakpoint.

## Related

- [Layouts](./Layouts.md)
- [Routing](../../tutorials/Routing.md)
- [Styling and Theming](./StylingAndTheming.md)
