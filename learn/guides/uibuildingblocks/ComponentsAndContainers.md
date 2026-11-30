# Component and Container Basics

Neo.mjs views are made up of components and containers.

A component is a visual widget, such as a button, label, or text field. A container is a visual
collection of components.

`Neo.component.Base` is the base class for all components. It introduces some common features, such as
event handling, binding, and some life-cycle methods.

`Neo.container.Base` is the base class for all containers. Containers are also components.

## Neo.container.Base

Containers are commonly used, although there are many specialized sub-classes, such as panels and toolbars.


Containers have two key properties:

- `items`, which are the components within the container, and
- `layout`, which describes how the items are arranged

## Neo.component.Base

The component base class introduces common component features, but is rarely used itself because it's so
primitive. Components introduce various properties, such as `width`, `height`, `cls` (to specify CSS classes for the component).

Here's a container, with one child item.

```javascript live-preview
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.components1.MainView',
        layout   : {ntype:'vbox', align:'start'},
        items    : [{
            ntype : 'component', // Or module:Component
            style : {border: 'thin solid red;'}, // Styling is usually done via "cls"
            height: 100,
            width : 200
        }]
    }
}

export default Neo.setupClass(MainView);
```

Components also have an `html`. The `html` property is rarely used, and goes against the abstract philosophy of Neo.mjs, but
sometimes it's handy as a placeholder as you stub out views.

```javascript live-preview
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.components2.MainView',
        layout   : {ntype:'vbox', align:'start'},
        items    : [{
            ntype : 'component', // Or module:Component
            style : {border: 'thin solid red;'}, // Styling is usually done via "cls"
            html  : 'This is a placeholder for a more sophisticated component we\'ll add later.',
            height: 100,
            width : 200
        }]
    }
}

export default Neo.setupClass(MainView);
```


## Layout

The `layout` config specifies how components are arranged within a container. Here are examples of
some commonly-used layouts.

### Fit layout

Fix is used when there's a single child. The component is sized to fit the container.

```javascript live-preview
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.components3.MainView',
        layout   : 'fit', // If no configs are needed, simply use the ntype of the layout
        items    : [{
            ntype: 'component',
            style: {backgroundColor: 'lightgreen'}, // The camel-cased backgroundColor property converts to the hyphenated css style
        }]
    }
}

export default Neo.setupClass(MainView);
```

### Vbox and hbox

With `vbox` and `hbox`, items are arranged vertically or horizontally.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.components4.MainView',
        layout   : {ntype:'vbox', align:'start'}, // Change the ntype to 'hbox'
        items    : [{
            module : Button,
            iconCls: 'fa fa-home',
            text   : 'Home'
        }, {
            module : Button,
            iconCls: 'fa fa-star',
            text   : 'Star'
        }]
    }
}

export default Neo.setupClass(MainView);
```

### Card

A card container has multiple child items, one of which is visible.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.components5.MainView',
        layout   : 'vbox',
        items    : [{
            ntype: 'toolbar',
            dock : 'top',
            items: [{
                ntype: 'button',
                text: 'Click me to cycle through the cards',
                ui: 'ghost',
                iconCls: 'fa fa-chevron-right',
                iconPosition: 'right',
                handler: data => {
                    const container = data.component.up('container').getReference('cardContainer');
                    container.layout.activeIndex = (container.layout.activeIndex + 1) % container.items.length;
                }
            }]
        }, {
            ntype: 'container',
            reference: 'cardContainer',
            layout: 'card',
            flex: 1,
            items: [{
                ntype : 'component',
                style: {backgroundColor: 'lightsalmon'} // https://drafts.csswg.org/css-color/#named-colors
            }, {
                ntype : 'component',
                style: {backgroundColor: 'darkseagreen'} // Who came up with these names?
            }, {
                ntype : 'component',
                style: {backgroundColor: 'cornflowerblue'}
            }]
        }]
    }
}

export default Neo.setupClass(MainView);
```




## Reusing components

Neo.mjs is class-based, and thus, any component or container can be defined as its own class, and reused like any
other component in Neo.mjs.

```javascript live-preview
import Button from '../button/Base.mjs';
// In practice this would be some handy reusable component
class MySpecialButton extends Button {
    static config = {
        className: 'Example.view.MySpecialButton',
        iconCls: 'far fa-face-grin-wide',
        ui: 'ghost'
    }
}

MySpecialButton = Neo.setupClass(MySpecialButton);


import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.components6.MainView',
        layout   : {ntype:'vbox', align:'start'},
        items    : [{
            module : Button,
            iconCls: 'fa fa-home',
            text   : 'A Neo.mjs button'
        }, {
            module : MySpecialButton,
            text   : 'My special button'
        }]
    }
}

export default Neo.setupClass(MainView);
```

## Open a command palette

When an action already lives in a controller, the command palette gives users a place to find it by name. Use the
Engine dialog to handle search, selection, and focus while the controller continues to own each action.
Try it with **Alt+Shift+K** from a focused Workstation control or **Commands** in the Web Desktop taskbar.

In a [generated workspace](../../gettingstarted/CreatingYourFirstApp.md), create
`apps/paletteproof/view/ViewportController.mjs` with two commands.

```javascript
import Controller     from '../../../node_modules/neo.mjs/src/controller/Component.mjs';
import CommandPalette from '../../../node_modules/neo.mjs/src/dialog/CommandPalette.mjs';

class ViewportController extends Controller {
    static config = {
        className: 'PaletteProof.view.ViewportController'
    }

    onMarkDraftReady() {
        this.getReference('draftStatus').text = 'Draft ready'
    }

    onOpenCommands() {
        let owner = this.component;

        return Neo.create(CommandPalette, {
            appName          : owner.appName,
            commands         : [
                {id: 'draft',      name: 'Mark draft ready', handler: 'onMarkDraftReady'},
                {id: 'navigation', name: 'Show navigation',  handler: 'onShowNavigation'}
            ],
            parentComponent  : owner,
            searchFieldConfig: {placeholderText: 'Find an action'},
            theme            : owner.getTheme(),
            windowId         : owner.windowId
        })
    }

    onShowNavigation() {
        this.getReference('navigation').hidden = false
    }
}

export default Neo.setupClass(ViewportController);
```

In `Viewport.mjs`, import `ViewportController` and use it as the view's controller. These items give its two
commands something to change.

```javascript
controller: ViewportController,
items: [{
    ntype  : 'button',
    handler: 'onOpenCommands',
    text   : 'Commands'
}, {
    ntype    : 'component',
    reference: 'draftStatus',
    text     : 'Draft open'
}, {
    ntype    : 'component',
    hidden   : true,
    reference: 'navigation',
    text     : 'Draft navigation',
    vdom     : {tag: 'nav'}
}]
```

Open **Commands**, type **draft**, and press Arrow Down and Enter. The controller marks the draft ready and focus
returns to **Commands**. Reopen the palette and choose **Show navigation** to reveal the navigation. Escape also
returns focus to the opener. Passing the owning component and window ID keeps that interaction in the window
where the user started it.

