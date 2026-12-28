# Events

All components fire events. For example, form fields fire a `change` event, various
focus events, and others. Some other types fire events too, such as `Neo.data.Store`,
which fires a `load` event after the store is loaded with data.

Some terminology related to events is that events are _fired_, and as a result, some
event _handler_ &mdash; or _listener_ &mdash; is run.

## Listeners

To specify an event handler, use `listeners: {}`, specifying in as many event/handler
pairs as you need.

The code below shows two text fields, with `listeners` for `change` and `focusEnter`.
(The events for any component are documented in the API docs. For what a form field
passes to its listeners, and when `change` fires versus `userChange`, see
[Form and Field Events](../guides/userinteraction/Forms.md#7-form-and-field-events).)

```javascript live-preview
import Container from '../container/Base.mjs';
import TextField from '../form/field/Text.mjs';

class MainView extends Container {
    static config = {
        className: 'GS.events1.MainView',
        layout   : {ntype:'vbox', align:'start'},

        itemDefaults: {
            module   : TextField,
            listeners: {
                change    : data => Neo.Main.log({value:data.value}),
                focusEnter: data => Neo.Main.log({value: `Entering ${data.component.labelText}`})
            }
        },

        items: [{
            labelText: 'First name'
        }, {
            labelText: 'Last name'
        }]
    }
}
export default Neo.setupClass(MainView);
```

If you run the example, and open the browser's debugger, you'll see the console being logged as you type or give
focus to either field.

## In-line or separated into a controller

Note that the handlers specify an in-line function. For trivial cases, that might be ok. But normally
you'd want better separation of concerns by placing those event handlers in a separate class. Neo.mjs provides
that with a _component controller_.

A `Neo.controller.Component` is a simple class associated with a component class. As a view is created, an
instance of its associated controller is automatically created.

```javascript live-preview
import Base from '../controller/Component.mjs';

class MainViewController extends Base {
    static config = {
        className: 'Example.view.MainViewController',
    }
    onChange(data) {
        Neo.Main.log({value: data.value});
    }

}
MainViewController = Neo.setupClass(MainViewController);


import Container from '../container/Base.mjs';
import TextField from '../form/field/Text.mjs';

class MainView extends Container {
    static config = {
        className : 'GS.events2.MainView',
        controller: MainViewController,

        layout   : {ntype:'vbox', align:'start'},
        items: [{
            module   : TextField,
            labelText: 'Name',
            listeners: {
                change: 'onChange'
            }
        }]
    }
}
export default Neo.setupClass(MainView);
```



(It's important to keep in mind that in Neo.mjs, all class definitions are coded in their own
source file: one class per file. In the examples we're putting all the relevant classes together
to make it easier to see the source code for every class being used. But in an
actual applications the controller class would be coded in its own source file &mdash; named something
like `MainViewController.mjs` &mdash; and that would be imported into the view.)

## Save a button's action with the view

Imagine reopening a saved sales board. The **Mark won** button still has its label.
What should happen when you press it? If the edit is part of the view, you can
save it in JSON alongside the column that shows the button.

Try `examples/grid/dealActions/` in a development checkout. Both desks read this
same handler from `handler.json`.

```json
{"set": {"status": "won"}, "on": "record"}
```

In the first desk, press **Mark won** for Harbor Museum. The app declines the
edit. In the second, the Grid and form both change from proposal to won.
Press **Undo**. The Store restores the proposal in both places. The two desks
have the same name and share a window, yet each has its own Store and its own
permissions.

The button resolves `record` at the click. Sort by Deal and click a different
row. The Grid can reuse a button for another deal, so saving a row number or a
specific Record in the handler would change the wrong deal.

```mermaid
flowchart TD
    click[Mark won] --> owner[Find the app that owns the button]
    owner --> grant{Can this writer set a field?}
    grant -->|No| message[Show the refusal]
    grant -->|Yes| record[Resolve the current record]
    record --> update[Store.updateRows]
    update --> grid[Grid cell]
    update --> form[Bound form]
    update --> history[StoreHistory]
```

The application grants the verbs. In the example the first desk sets
`actionGrants: {person: []}` and the second sets `actionGrants: {person: ['set']}`.
The app checks the grant again on every click. With no grant configuration a
person can set, create and remove. An agent or remote writer needs an explicit
grant. Everybody needs one to call a method.

Use the button's `handler` for one action or a list. The runtime checks static
targets, names and permissions before starting, then checks the grants again
as each step runs. Every value arrives as you saved it. An action has no
condition and computes nothing: for that, write a method and save its name,
such as `handler: 'onMarkWon'`. The example's `DealButton` awaits
`super.callHandler(data)` to display the answer.

`results` contains one entry per completed step, with its `value` and whether
it was `reversible`. A failure before any step completes returns `refused`.
A later failure returns `interrupted` and the completed results. Neither
status rolls back effects. Even a method that fails can have sent a request.
Existing functions and named handlers still work.

## Neo.core.Observable

The ability to fire events and add listeners is provided by `Neo.core.Observable`, which is mixed into
classes that need that ability. All components are observable, `Neo.data.Store` is observable, and some
others. `Neo.core.Observable` introduces a few methods and properties, such as `listeners`, which
is used in the examples above, `on()` for procedurally adding an event listener, and `fire()`, which is
how you fire events in the custom classes you create.

## Firing an event when a value changes

Here's example illustrating how `fire()` is used. The code defines a `ToggleButton`
class, which is just a button with a `checked` property: the button shows a checked or unchecked
checkbox depending on the value of `checked`.

The code uses a special Neo.mjs feature you haven't seen yet &mdash; the use of an underscore property.
We'll discuss that at length later, but in a nutshell, config properties ending in an underscore
automatically get lifecycle methods run before the value is assigned, after the value is assigned, and
before the value is accessed. We're using the _after_ method to fire a `change` event.


```javascript live-preview
import Button    from '../button/Base.mjs';
import Container from '../container/Base.mjs';

class ToggleButton extends Button {
    static config = {
        className: 'Example.view.ToggleButton',
        checked_ : false
    }
    afterSetChecked(checked) {
        this.iconCls = checked ? 'fa fa-square-check' : 'fa fa-square';

        // This is where our custom event is being fired
        this.fire('change', {component: this, checked})
    }
    onClick(data) {
        super.onClick(data);
        this.checked = !this.checked
    }
}
ToggleButton = Neo.setupClass(ToggleButton);


class MainView extends Container {
    static config = {
        className: 'GS.events3.MainView',
        layout   : {ntype:'vbox', align:'start'},
        items    : [{
            module   : ToggleButton,
            text     : 'Toggle',
            listeners: {
                // Here, we're listening to the custom event
                change: data => Neo.Main.log({value: data.checked})
            }
        }]
    }
}
export default Neo.setupClass(MainView);
```

Listeners as view or controller methods, listeners added procedurally, and when a binding fits better than an event
are covered in the reference page [Custom Events](../guides/userinteraction/events/CustomEvents.md).
DOM events that arrive from the browser (clicks, form input, delegated targets) are covered in
[DOM Events](../guides/userinteraction/events/DomEvents.md#the-worker-event-payload), including the
serialized worker event payload (`data.target.data`, `data.path`, and `data.value` for form controls).
