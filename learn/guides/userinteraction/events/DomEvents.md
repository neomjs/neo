# DOM Events

This page covers the events the browser fires on DOM nodes and how a component subscribes to them from the app
worker. Events that Neo instances fire themselves, such as a button's `click` or a store's `load`, are described in
[Custom Events](CustomEvents.md).

## Delegated global DOM Events

By default, Neo.mjs will attach DOM event listeners for all common events to the `document.body`.
You can the see the full list of event names inside:
<a href='https://github.com/neomjs/neo/blob/dev/src/manager/DomEvent.mjs' target='_blank'>manager.DomEvent</a>.

When subscribing to DOM events, the engine will automatically ensure that delegated events arrive
inside the Components where you subscribed to them.

An example: A typical Neo.mjs App will only have one global click listener.

## DOM Events are separated from the virtual DOM

Since we are frequently passing the `vdom` from the App Worker to the Data Worker,
it is crucial that our markup representation can get serialised.

So it has become a design goal to fully separate markup and logic.
The following examples will showcase how you can easily subscribe to DOM events in different ways.

## Subscribing to DOM Events

While we already have a fully polished
<a href='https://github.com/neomjs/neo/blob/dev/src/button/Base.mjs' target='_blank'>button.Base</a>
class inside Neo.mjs which you should use, the following examples will manually create
Button tags to showcase how you can subscribe to click events.

### Inline

For debugging purposes, you can specify your handler logic directly inline.

For the first Button, we are using a fat arrow function, in which case the scope will point to
the class. If you add `console.log(this);`, the output is most likely not want you want.

For the second Button we are defining a non-bound function, in which case `this` will point
to the Component instance.

```javascript live-preview
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.domevents1.MainView',
        layout   : {ntype:'vbox', align:'start'},
        style    : {padding: '1em'},

        items: [{
            vdom: {tag: 'button', html: 'Button 1'},

            domListeners: [{
                click: data => Neo.Main.log({value: `Clicked on ${data.component.id}`})
            }]
        }, {
            style: {marginTop: '1em'},
            vdom : {tag: 'button', html: 'Button 2'},

            domListeners: [{
                click(data) {
                    Neo.Main.log({value: `Clicked on ${data.component.id}`})
                }
            }]
        }]
    }
}
export default Neo.setupClass(MainView);
```

### Handler inside the Component Tree

When creating new Components, it can make sense to add the handler methods into the class.
A good example would be `tab.header.Toolbar`, where clicking on a Button will change the active Card.

You can use string based listeners. In case the handler method lives within the parent tree (any level),
we need to prefix these listeners with `up.`.

```javascript live-preview
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.domevents2.MainView',
        layout   : {ntype:'vbox', align:'start'},
        style    : {padding: '1em'},

        items: [{
            vdom: {tag: 'button', html: 'Button 1'},

            domListeners: [{
                click: 'up.onButtonClick'
            }]
        }]
    }

    onButtonClick(data) {
        Neo.Main.log({value: `Clicked on ${data.component.id}`})
    }
}
export default Neo.setupClass(MainView);
```

### Handler inside a ViewController

When creating Apps it often makes the most sense to move handler methods inside a ViewController.
This ensures a strict separation of your view definitions and business logic.

You can define the handlers as strings and the engine will check the ViewController hierarchy
to find the closest match.

A good use case would be a form submit Button, where a click will trigger a communication to the backend.

```javascript live-preview
import Container  from '../container/Base.mjs';
import Controller from '../controller/Component.mjs';

class MainViewController extends Controller {
    static config = {
        className: 'Guides.domevents3.MainViewController'
    }
    onButtonClick(data) {
        Neo.Main.log({value: `Clicked on ${data.component.id}`})
    }
}
MainViewController = Neo.setupClass(MainViewController);

class MainView extends Container {
    static config = {
        className : 'Guides.domevents3.MainView',
        controller: MainViewController,
        layout    : {ntype:'vbox', align:'start'},
        style     : {padding: '1em'},

        items: [{
            vdom: {tag: 'button', html: 'Button 1'},

            domListeners: [{
                click: 'onButtonClick'
            }]
        }]
    }
}
export default Neo.setupClass(MainView);
```

## Listener Options

### delegate

We can further delegate listeners to specific DOM nodes within our Component:

```javascript live-preview
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.domevents4.MainView',
        layout   : {ntype:'vbox', align:'start'},
        style    : {padding: '1em'},

        items: [{

            style: {backgroundColor: '#3E63DD', padding: '3em'},
            vdom : {cn: [{cls: 'inner-div', style: {backgroundColor: '#FFF', width: '5em', height: '3em'}}]},

            domListeners: [{
                click   : 'up.onInnerDivClick',
                delegate: '.inner-div'
            }]
        }]
    }

    onInnerDivClick(data) {
        Neo.Main.log({value: `Clicked on ${data.component.id}`})
    }
}
export default Neo.setupClass(MainView);
```

In case you click on the blue div, no console logs will appear.
They do, when clicking on the white inner div.

Try it: In case you remove the `delegate` inside the source view,
we will get logs when clicking on the blue div too.

The event handler receives the serialized DOM state of the nodes it matched —
see [The worker event payload](#the-worker-event-payload) for the fields a delegated handler can read.

### bubble

We can prevent listeners from bubbling upwards:

```javascript live-preview
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.domevents5.MainView',
        layout   : {ntype:'vbox', align:'start'},
        style    : {padding: '1em'},

        items: [{
            module: Container,
            style : {backgroundColor: '#3E63DD', padding: '3em'},

            domListeners: [
                {click: 'up.onDivClick'}
            ],

            items: [{
                cls  : 'inner-div',
                style: {backgroundColor: '#FFF', width: '5em', height: '3em'},

                domListeners: [
                    {click: 'up.onInnerDivClick', bubble: false}
                ]
            }]
        }]
    }

    onDivClick(data) {
        Neo.Main.log({value: `Outer Div Click ${data.component.id}`})
    }

    onInnerDivClick(data) {
        Neo.Main.log({value: `Inner Div Click ${data.component.id}`})
    }
}
export default Neo.setupClass(MainView);
```

Clicking on the inner (white) div will only trigger the inner listener and you will get one log.

Try it: In case you remove `bubble: false` inside the source view,
we will get 2 logs when clicking on the inner div.

### priority

The priority option defaults to 1. A higher value will get executed first.

It can be important to control the order in which handlers get executed.
While we could just manually order the array inside the following example,
there can be use cases where multiple subscribers get added at run-time and developers
can not be sure about the adding order.

```javascript live-preview
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.domevents6.MainView',
        layout   : {ntype:'vbox', align:'start'},
        style    : {padding: '1em'},

        items: [{
            vdom : {tag: 'button', html: 'Button 1'},

            domListeners: [
                {click: data => Neo.Main.log({value: 'Listener 1'})},
                {click: data => Neo.Main.log({value: 'Listener 2'}), priority: 2}
            ]
        }]
    }
}
export default Neo.setupClass(MainView);
```

Try it: In case you remove `priority: 2` inside the source view,
the order of the logs will change.

## The worker event payload

Every DOM event arriving in the app worker carries the serialized state of the real DOM nodes behind it,
built by <a href='https://github.com/neomjs/neo/blob/dev/src/main/DomEvents.mjs' target='_blank'>main.DomEvents</a>.
Besides `data.component` (the Component which owns the listener) and `data.type`, the most useful fields are:

| Field              | Contents                                                                                                                                                                                          |
|--------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `data.target`      | The DOM node the event fired on, serialized: `tagName`, `cls`, `id`, `style`, and `data` (the node's `data-*` attributes, which the vdom `data` config produces).                                  |
| `data.path`        | The composed ancestor chain of the event target, each entry serialized like `data.target`. Use it to find a delegated ancestor when a child node (an icon, a span) was the real click target.     |
| `data.value`       | The current value of a form control (`input`, `textarea`, `select`) at the moment the event fired.                                                                                                |

### Reading data-* attributes of a delegated target

A repeated group of actions only needs one listener: give each button a `data` payload and read it
from `data.target.data` inside the delegated handler.

```javascript live-preview
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.domevents7.MainView',
        layout   : {ntype:'vbox', align:'start'},
        style    : {padding: '1em'},

        items: [{
            style: {display: 'flex', gap: '1em'},
            vdom : {cn: [
                {tag: 'button', html: 'Save',   data: {action: 'save'}},
                {tag: 'button', html: 'Discard', data: {action: 'discard'}}
            ]},

            domListeners: [{
                click   : 'up.onToolbarClick',
                delegate: 'button[data-action]'
            }]
        }]
    }

    onToolbarClick(data) {
        Neo.Main.log({value: `Action: ${data.target.data.action} on <${data.target.tagName}>`})
    }
}
export default Neo.setupClass(MainView);
```

### Reading form values

`input`, `change` and similar form events expose the control's current text through `data.value`.

```javascript live-preview
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.domevents8.MainView',
        layout   : {ntype:'vbox', align:'start'},
        style    : {padding: '1em'},

        items: [{
            vdom: {cn: [
                {tag: 'input', placeholder: 'Type something…', style: {width: '14em'}}
            ]},

            domListeners: [
                {input: 'up.onInput'}
            ]
        }]
    }

    onInput(data) {
        Neo.Main.log({value: `Value: "${data.value}"`})
    }
}
export default Neo.setupClass(MainView);
```
