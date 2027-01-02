---
seoDescription: "Share bindable data across a Neo.mjs component tree with State Providers: one source of truth for a view section, with business logic kept out of views."
---
# Shared Bindable Data (State Providers)

While individual Components can manage their own local state using the Class Config System, you will need a State Provider as soon as you want to share data properties across multiple child components or decouple your business logic from your view layer.

State Providers act as a single source of truth for a section of your component tree.

**Rules of thumb:**
1. Leaf Components inside the Component Tree (like generic Buttons or TextFields) will not need their own state provider.
2. We can define multiple state providers within an application. They automatically form a hierarchy based on the component tree.
3. We want to define shared state data properties as low inside the component tree as possible to minimize the scope of updates.

*Note: Other libraries or frameworks often call state providers "Stores" or "ViewModels".*

If this is your first contact with state providers, the shorter introduction
[Getting Started → Shared Bindable Data](../../gettingstarted/ComponentModels.md) walks through a single binding first.

## How Reactivity Works: The Effects-Based System

Neo.mjs State Providers implement a powerful, automated reactivity system. You do not need to write manual event listeners or update hooks to keep your UI in sync with your state. This system is built around two core concepts:

### 1. The `Neo.core.Effect` Class

At the heart of the reactivity is the `Neo.core.Effect` class. An `Effect` encapsulates a function and automatically re-runs that function whenever any of the reactive data properties it accessed during its previous execution change.

*   **Implicit Dependency Tracking:** When your effect function (e.g., a formula or a component binding formatter) reads a reactive property (e.g., `data.user.firstName`), the `Effect` automatically "subscribes" to changes in that specific property.
*   **Automatic Re-evaluation:** If `data.user.firstName` changes, the `Effect` detects this and automatically re-executes its function, ensuring that any dependent computations or UI updates are performed immediately and efficiently.

### 2. The Hierarchical Data Proxy

When you access data within a State Provider (e.g., in a `bind` configuration or a `formula`), you are not interacting with a plain JavaScript object. You are interacting with a special `Proxy` created by `Neo.state.HierarchicalDataProxy`.

This proxy provides a unified, deeply reactive view of data across the entire State Provider hierarchy (the current provider and all its parents).

*   **Seamless Data Access:** You can access any data property, whether it lives in the current State Provider or a distant parent, using simple dot notation (e.g., `data.myProperty` or `data.user.address.street`). The proxy traverses the tree automatically to find the closest matching property.
*   **Cross-Instance Tracking:** This proxy is the bridge to the `Effect` system. When an `Effect` reads a property through this proxy, the proxy intercepts the read and registers the underlying `core.Config` instance (even if it lives on a completely different State Provider instance) as a dependency for the active Effect.

### How Bindings and Formulas Utilize Effects

*   **Bindings (`bind` config):** When you define a `bind` configuration for a classic component (e.g., `bind: {text: data => data.hello}`), Neo.mjs creates an `Effect` behind the scenes. The effect function is your formatter (`data => data.hello`). Whenever the proxy detects a change to `data.hello`, the `Effect` re-runs the formatter and updates the component's `text` config. While a bound value is `undefined`, the component keeps its own, for example `text: 'Loading…'`. Once the binding has written a value and that value leaves the state, the config becomes `null`.

*   **Functional Components (`createVdom`):** Functional components take this a step further. Their entire `createVdom(config)` method is wrapped in a single `Effect`. Any state provider data accessed during the rendering of the VDOM automatically becomes a dependency. When the state changes, the entire VDOM is re-calculated and diffed seamlessly.

*   **Formulas (`formulas` config):** These are effect-based computed properties within a State Provider hierarchy. Each formula function is wrapped in a "lazy" `Effect`. When the formula accesses data (e.g., `data.a + data.b`), the `Effect` tracks `data.a` and `data.b` as dependencies across the provider chain. If any dependency changes, the `Effect` re-runs the formula and writes its computed result to the closest provider that owns the formula key (or the declaring provider when no ancestor declares it), which then triggers any dependent component bindings.

This effects-based system significantly reduces boilerplate, eliminating the need for manual event firing and listening. It handles dependency tracking and cross-instance updates automatically.

### When a Component Moves

A component with a state provider of its own can move below other providers. Its bindings, store bindings and formulas follow: they read from the providers that are above it now, and write to them. While such a component has no parent at all, like a dock workspace whose page reloads, the last state of the former providers stands in for them, and what you set meanwhile goes to the next ones.

A component without a state provider of its own stays with the one it found first.

### One price, two locales

Two views share an invoice. One reader expects **€1,234.50**, the other **1.234,50 €**.
Keep `price` numeric in the shared provider. If a formula puts the formatted text
there instead, both readers get the same punctuation and a sort compares strings.

```mermaid
flowchart TD
    amount["price = 1234.5"] --> first["€1,234.50"]
    amount --> second["1.234,50 €"]
    english["View A · en-US"] --> first
    german["View B · de-DE"] --> second
```

Import `Format` from `neo.mjs/src/util/Format.mjs` using the same relative path
as your other Engine imports. In each view, bind the text once the label with
`reference: 'total'` is available.

```javascript readonly
let total = this.getReference('total');

this.getStateProvider().createBinding(total.id, 'text', data => Format.format({
    args     : ['EUR'],
    component: total,
    name     : 'currency',
    value    : data.price
}))
```

Changing the price updates both views. Switching the first label’s
[locale provider](../userinteraction/Localization.md) updates only the readers
of that locale. The binding tracks the locale because the formatter reads it
inside the effect. For a fixed-language document, pass an explicit `locale`.

An application can register a name before creating its bindings. This example
displays a distance recorded in metres as kilometres.

```javascript readonly
Format.register({
    app      : this.app,
    name     : 'distance',
    formatter: ({locale, value}) => Format.format({
        args : ['kilometer'],
        locale,
        name : 'unit',
        value: value / 1000
    })
})
```

Pass the receiving component when you use `distance`. Its application owns the
name, so two applications sharing a worker can choose different units. Register
once per application. A second registration or a built-in name is rejected.

## Inline State Providers

> **Standalone workspace note:** `Neo.state.Provider` is loaded on demand. Whenever you declare an inline `stateProvider` object in your own workspace, import `StateProvider` and pass `module: StateProvider` inside `stateProvider`. The live previews below use `'../state/Provider.mjs'`; in an `npx neo-app` workspace view (for example `apps/my-app/view/MainView.mjs`), import from `'../../../node_modules/neo.mjs/src/state/Provider.mjs'` (adjusted to your file's depth).

### Direct Bindings
```javascript live-preview
import Button        from '../button/Base.mjs';
import Container     from '../container/Base.mjs';
import Label         from '../component/Label.mjs';
import StateProvider from '../state/Provider.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.vm1.MainView',
        stateProvider: {
            module: StateProvider,
            data  : {
                hello: 'Hello',
                world: 'world!'
            }
        },
        itemDefaults: {
            module: Label,
            style : {margin: '1em'}
        },
        items: [{
            bind: {
                text: data => data.hello
            }
        }, {
            bind: {
                text: data => data.world
            }
        }, {
            module : Button,
            handler: data => data.component.setState({hello: 'Hi'}),
            text   : 'Change Hello'
        }, {
            module : Button,
            handler: data => data.component.setState({world: 'Neo.mjs!'}),
            text   : 'Change World'
        }],
        layout: {ntype: 'vbox', align: 'start'}
    }
}
export default Neo.setupClass(MainView);
```

We use a Container with a stateProvider containing the data props `hello` and `world`.
Inside the Container are 2 Labels which bind their `text` config to a data prop directly.

We can easily bind 1:1 to specific data props using the following syntax:</br>
`bind: {text: data => data.hello}`

For a single data prop its name is enough, and a nested one has a path:</br>
`bind: {text: 'hello'}`, `bind: {text: 'user.firstName'}`

A name computes nothing. `bind: {hidden: '!ready'}` looks for a data prop called `!ready`, finds none, and the
log tells you to bind a function instead: `bind: {hidden: data => !data.ready}`

A two-way binding also writes what the user changes back into the data prop, so it needs the name:</br>
`bind: {value: {key: 'user.firstName', twoWay: true}}`

### Bindings with multiple data props
```javascript live-preview
import Button        from '../button/Base.mjs';
import Container     from '../container/Base.mjs';
import Label         from '../component/Label.mjs';
import StateProvider from '../state/Provider.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.vm2.MainView',
        stateProvider: {
            module: StateProvider,
            data  : {
                hello: 'Hello',
                world: 'world!'
            }
        },
        itemDefaults: {
            module: Label,
            style : {margin: '1em'}
        },
        items: [{
            bind: {
                // We can use template literals containing VM data props
                text: data => `${data.hello} ${data.world}`
            }
        }, {
            bind: {
                // We can also use VM data props directly inside fat arrow function bodies
                text: data => data.hello + ' ' + data.world
            }
        }, {
            bind: {
                // We can convert the config into a function to use VM data props
                text(data) {return data.hello + ' ' + data.world}
            }
        }, {
            module : Button,
            handler: data => data.component.setState({hello: 'Hi'}),
            text   : 'Change Hello'
        }, {
            module : Button,
            handler: data => data.component.setState({world: 'Neo.mjs!'}),
            text   : 'Change World'
        }],
        layout: {ntype: 'vbox', align: 'start'}
    }
}
export default Neo.setupClass(MainView);
```

We use a Container with a stateProvider containing the data props `hello` and `world`.
Inside the Container are 3 Labels which bind their `text` config to a combination of both data props.

We are showcasing 3 different ways how you can define your binding (resulting in the same output).

In case any of the bound data props changes, the underlying `Effect` for that binding will re-evaluate, and all bound Configs will update.

Important: The Config setter will only trigger in case there is a real change for the bound output, ensuring efficient updates.

We also added 2 Buttons to change the value of each data prop, so that we can see that the bound Label texts
update right away.

Let us take a look at the Button handler:</br>
`data.component.setState({world: 'Neo.mjs!'})`

This is a shortcut syntax for:</br>
`data.component.getStateProvider().setData({world: 'Neo.mjs!'})`

data.component equals to the Button instance itself. Since the Button instance does not have its own stateProvider,
`getStateProvider()` will return the closest stateProvider inside the parent chain.

### Nested Inline State Providers
```javascript live-preview
import Button        from '../button/Base.mjs';
import Container     from '../container/Base.mjs';
import Label         from '../component/Label.mjs';
import StateProvider from '../state/Provider.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.vm3.MainView',
        stateProvider: {
            module: StateProvider,
            data  : {
                hello: 'Hello'
            }
        },
        layout: 'fit',
        items : [{
            module: Container,
            stateProvider: {
                module: StateProvider,
                data  : {
                    world: 'world!'
                }
            },
            itemDefaults: {
                module: Label,
                style : {margin: '1em'}
            },
            items: [{
                bind: {
                    // We can use template literals containing VM data props
                    text: data => `${data.hello} ${data.world}`
                }
            }, {
                bind: {
                    // We can also use VM data props directly inside fat arrow function bodies
                    text: data => data.hello + ' ' + data.world
                }
            }, {
                bind: {
                    // We can convert the config into a function to use VM data props
                    text(data) {return data.hello + ' ' + data.world}
                }
            }, {
                module : Button,
                handler: data => data.component.setState({hello: 'Hi'}),
                text   : 'Change Hello'
            }, {
                module : Button,
                handler: data => data.component.setState({world: 'Neo.mjs!'}),
                text   : 'Change World'
            }],
            layout: {ntype: 'vbox', align: 'start'}
        }]
    }
}
export default Neo.setupClass(MainView);
```

The output of this demo is supposed to exactly look the same like the previous demo.

This time we nest our Labels into a Container with a fit layout.
Just for demo purposes, we want to avoid overnesting inside real apps.

Our top level stateProvider now only contains the `hello` data prop, and we added a second stateProvider inside the
nested Container which contains the `world` data prop.

As a result, the bindings for all 3 Labels contain a combination of data props which live inside different stateProviders.
As long as these VMs are inside the parent hierarchy this works fine. The Hierarchical Data Proxy handles the resolution automatically.

The same goes for the Button handlers: `setState()` will find the closest matching data prop inside the stateProvider
parent chain.

We can even change data props which live inside different stateProviders at once. As easy as this:</br>
`setState({hello: 'foo', world: 'bar'})`

Hint: Modify the example code (Button handler) to try it out right away!

### Nested Data Properties
```javascript live-preview
import Button        from '../button/Base.mjs';
import Container     from '../container/Base.mjs';
import Label         from '../component/Label.mjs';
import StateProvider from '../state/Provider.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.vm4.MainView',
        stateProvider: {
            module: StateProvider,
            data  : {
                user: {
                    firstname: 'Tobias',
                    lastname : 'Uhlig'
                }
            }
        },
        itemDefaults: {
            module: Label,
            style : {margin: '1em'}
        },
        items: [{
            bind: {
                text: data => `${data.user.firstname} ${data.user.lastname}`
            }
        }, {
            bind: {
                text: data => data.user.firstname + ' ' + data.user.lastname
            }
        }, {
            module : Button,
            handler: data => data.component.setState({user: {firstname: 'Max'}}),
            text   : 'Change Firstname'
        }, {
            module : Button,
            handler: data => data.component.setState({'user.lastname': 'Rahder'}),
            text   : 'Change Lastname'
        }],
        layout: {ntype: 'vbox', align: 'start'}
    }
}
export default Neo.setupClass(MainView);
```
Data props inside VMs can be nested. Our stateProvider contains a `user` data prop as an object,
which contains the nested props `firstname` and `lastname`.

We can bind to these nested props like before:</br>
`bind: {text: data => data.user.firstname + ' ' + data.user.lastname}`

Any change of a nested data prop will directly trigger the associated `Effect` and get reflected into the bound components.

We can update a nested data prop with passing its path:</br>
`data => data.component.setState({'user.lastname': 'Rahder'})`

Or we can directly pass the object containing the change(s):</br>
`data => data.component.setState({user: {firstname: 'Max'}})`</br>
**Hint:** This will not override left out nested data props (lastname in this case).</br>
**Hint:** This is the recommended way for bulk state changes.

***You can also directly change state data***

`data => data.component.getStateProvider().data.user.firstname = 'Max'`

### Formulas in Action

```javascript live-preview
import Button        from '../button/Base.mjs';
import Container     from '../container/Base.mjs';
import Label         from '../component/Label.mjs';
import StateProvider from '../state/Provider.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.vmFormula.MainView',
        stateProvider: {
            module: StateProvider,
            data  : {
                price   : 10,
                quantity: 2
            },
            formulas: {
                total          : data => data.price * data.quantity,
                discountedTotal: data => data.total * 0.9 // 10% discount
            }
        },
        itemDefaults: {
            module: Label,
            style : {margin: '.5em 1em'}
        },
        items: [{
            bind: {text: data => `Price: ${data.price}`}
        }, {
            bind: {text: data => `Quantity: ${data.quantity}`}
        }, {
            bind: {text: data => `Total: ${data.total}`}
        }, {
            bind: {text: data => `Discounted Total (10% off): ${data.discountedTotal.toFixed(2)}`}
        }, {
            module : Button,
            handler: event => event.component.getStateProvider().data.price++,
            text   : 'Increase Price'
        }, {
            module : Button,
            // Shorthand syntax using getStateProvider() explicitly
            handler: event => event.component.getStateProvider().data.quantity++,
            text   : 'Increase Quantity'
        }],
        layout: {ntype: 'vbox', align: 'start'}
    }
}
export default Neo.setupClass(MainView);
```
This example demonstrates how formulas automatically react to changes in their dependencies.

* We define `price` and `quantity` in the `data` config.
  The `total` formula computes `data.price * data.quantity`.
  The `discountedTotal` formula then computes `data.total * 0.9`.

* When you click the "Increase Price" or "Increase Quantity" buttons, you'll observe that
  `Total` and `Discounted Total` labels update automatically, showcasing the
  effect-based reactivity of formulas.

#### Hierarchical Formulas: Local Shadow vs. Ancestor Projection

In large nested component trees, Rule of Thumb 3 says to keep state as low in the tree as possible so subviews stay decoupled and root providers stay lean. Yet top-level shell chrome (such as a status indicator, dirty-state badge, or aggregate summary) frequently depends on a value derived from both ancestor state and deeply nested subview state.

Because `Neo.state.Provider` treats `data` declarations as the single ownership rule across the hierarchy, a formula intentionally writes to the closest provider that declares its key, an object result as a whole:

*   **Project upward to an ancestor owner:** Declare the output key in the ancestor provider's `data` (for example, `statusSummary: 'idle'` on a Viewport provider) and **omit** that key from the child provider's `data`. The child keeps all of its internal state private at its own level while its formula reads both ancestor and child properties and updates the ancestor's key reactively — no imperative `onDataPropertyChange` glue and no hoisting private child inputs up to the root.
*   **Shadow locally on the child:** Declare the output key in the child provider's `data` (or use a key no ancestor declares). The child's own declaration comes first, so the formula writes locally without mutating any ancestor.

The ancestor has to declare the key before the child's formula runs for the first time. Otherwise the child creates the key for itself and stays its owner. An ancestor keeps the last projected value when the child is destroyed, and two children projecting the same key overwrite each other. Give each projected key one child, and reset the key where that child gets removed.

```javascript readonly
// Ancestor (e.g. Viewport) owns the public shell summary slot:
stateProvider: {
    module: StateProvider,
    data  : {
        baseRate     : 10,
        statusSummary: 'idle'
    }
}

// Nested subview keeps its private inputs local:
// - `statusSummary` is omitted from child `data` → formula projects upward to the Viewport owner.
// - `localTotal` is declared in child `data` → formula stays local (even if an ancestor also has `localTotal`).
stateProvider: {
    module  : StateProvider,
    data    : {
        localTotal: 0,
        multiplier: 2
    },
    formulas: {
        localTotal   : data => data.baseRate * data.multiplier,
        statusSummary: data => `active (${data.baseRate * data.multiplier})`
    }
}
```

### Dialog connecting to a Container

```javascript live-preview
import Controller    from '../controller/Component.mjs';
import Dialog        from '../dialog/Base.mjs';
import Panel         from '../container/Panel.mjs';
import StateProvider from '../state/Provider.mjs';
import TextField     from '../form/field/Text.mjs';
import Viewport      from '../container/Viewport.mjs';

class EditUserDialogController extends Controller {
    static config = {
        className: 'Neo.examples.stateProvider.dialog.EditUserDialogController'
    }

    onFirstnameTextFieldChange(data) {
        this.setState({'user.firstname': data.value || ''})
    }

    onLastnameTextFieldChange(data) {
        this.setState({'user.lastname': data.value || ''})
    }
}
EditUserDialogController = Neo.setupClass(EditUserDialogController);

class EditUserDialog extends Dialog {
    static config = {
        className      : 'Neo.examples.stateProvider.dialog.EditUserDialog',
        containerConfig: {style: {padding: '1em'}},
        controller     : EditUserDialogController,
        title          : 'Edit User',
        itemDefaults   : {module: TextField, flex: 'none', labelWidth: 110},
        items: [{
            bind     : {value: data => data.user.firstname},
            labelText: 'Firstname:',
            listeners: {change: 'onFirstnameTextFieldChange'}
        }, {
            bind     : {value: data => data.user.lastname},
            labelText: 'Lastname:',
            listeners: {change: 'onLastnameTextFieldChange'}
        }],
        wrapperStyle: {height: '300px', width : '400px'}
    }
}
EditUserDialog = Neo.setupClass(EditUserDialog);

class MainContainerController extends Controller {
    static config = {
        className: 'Neo.examples.stateProvider.dialog.MainContainerController',
        dialog   : null
    }

    onEditUserButtonClick(data) {
        let me = this;

        if (!me.dialog) {
            me.dialog = Neo.create({
                module         : EditUserDialog,
                animateTargetId: me.getReference('edit-user-button').id,
                appName        : me.component.appName,
                closeAction    : 'hide',
                modal          : true,

                stateProvider: {
                    module: StateProvider,
                    parent: me.getStateProvider()
                }
            })
        } else {
            me.dialog.show()
        }
    }
}
MainContainerController = Neo.setupClass(MainContainerController);

class MainView extends Viewport {
    static config = {
        className : 'Guides.vm5.MainView',
        controller: MainContainerController,
        stateProvider: {
            module: StateProvider,
            data  : {
                user: {
                    firstname: 'Tobias',
                    lastname : 'Uhlig'
                }
            }
        },
        style: {padding: '20px'},
        items: [{
            module: Panel,
            containerConfig: {
                layout: {ntype: 'vbox', align: 'start'},
                style : {padding: '20px'}
            },
            headers: [{
                dock : 'top',
                items: [{
                    ntype: 'label',
                    bind : {
                        text: data => `Current user: ${data.user.firstname} ${data.user.lastname}`
                    }
                }, {
                    ntype: 'component',
                    flex : 1
                }, {
                    handler  : 'onEditUserButtonClick',
                    iconCls  : 'fa fa-user',
                    reference: 'edit-user-button',
                    text     : 'Edit user'
                }]
            }],

            items: [{
                ntype: 'label',
                style: {whiteSpace: 'normal'},
                text : 'Click the edit user button to edit the user data inside the state provider of this container.'
            }]
        }]
    }
}

export default Neo.setupClass(MainView);
```

## Class based State Providers

When your stateProviders contain many data props or need custom logic, you can easily move them into their own classes.

### Direct Bindings

```javascript live-preview
import Button        from '../button/Base.mjs';
import Container     from '../container/Base.mjs';
import Label         from '../component/Label.mjs';
import StateProvider from '../state/Provider.mjs';

class MainViewStateProvider extends StateProvider {
    static config = {
        className: 'Guides.vm6.MainViewStateProvider',
        data: {
            hello: 'Hello',
            world: 'world!'
        }
    }
    onDataPropertyChange(key, value, oldValue) {
        super.onDataPropertyChange(key, value, oldValue);
        // do custom things there, like firing events
        Neo.Main.log({value: `onDataPropertyChange: key: ${key}, value: ${value}, oldValue: ${oldValue}`})
    }
}
MainViewStateProvider = Neo.setupClass(MainViewStateProvider);

class MainView extends Container {
    static config = {
        className    : 'Guides.vm6.MainView',
        stateProvider: MainViewStateProvider, // directly assign the imported module

        itemDefaults: {
            module: Label,
            style : {margin: '1em'}
        },
        items: [{
            bind: {
                text: data => data.hello
            }
        }, {
            bind: {
                text: data => data.world
            }
        }, {
            module : Button,
            handler: data => data.component.setState({hello: 'Hi'}),
            text   : 'Change Hello'
        }, {
            module : Button,
            handler: data => data.component.setState({world: 'Neo.mjs!'}),
            text   : 'Change World'
        }],
        layout: {ntype: 'vbox', align: 'start'}
    }
}
export default Neo.setupClass(MainView);
```

### Managing Stores with State Providers

Beyond managing simple data properties, `Neo.state.Provider` can also centralize the management of `Neo.data.Store`
instances. This is particularly useful for sharing data across multiple components or for complex data flows within
your application.

You define stores within the `stores` config of your `StateProvider` class. Each entry
in the `stores` object can either be an inline store configuration (a plain JavaScript
object) or a class reference to a `Neo.data.Store` subclass.

It is also a common practice to import a `Neo.data.Model` extension and use it within
an inline store configuration, like so:

```javascript readonly
import MyCustomModel from './MyCustomModel.mjs'; // Assuming MyCustomModel extends Neo.data.Model

// ...
stores: {
    myStore: {
        model: MyCustomModel,
        // other inline configs like autoLoad, data, url
    }
}
```

Components can then bind to these centrally managed stores using the `bind` config,
referencing the store by its key within the `stores` object (e.g., `stores.myStoreName`).

```javascript live-preview
import Button        from '../button/Base.mjs';
import Container     from '../container/Base.mjs';
import GridContainer from '../grid/Container.mjs';
import Label         from '../component/Label.mjs';
import StateProvider from '../state/Provider.mjs';
import Store         from '../data/Store.mjs';

class MyDataStore extends Store {
    static config = {
        className: 'Guides.vm7.MyDataStore',
        model: {
            fields: [
                {name: 'id',   type: 'Number'},
                {name: 'name', type: 'String'}
            ]
        },
        data: [
            {id: 1, name: 'Item A'},
            {id: 2, name: 'Item B'},
            {id: 3, name: 'Item C'}
        ]
    }
}
MyDataStore = Neo.setupClass(MyDataStore);

class MainViewStateProvider extends StateProvider {
    static config = {
        className: 'Guides.vm7.MainViewStateProvider',

        stores: {
            // Define a store using a class reference
            mySharedStore: {
                module   : MyDataStore
            },
            // Define another store using an inline configuration
            anotherStore: {
                module: Store,
                model: {
                    fields: [
                        {name: 'value', type: 'Number'}
                    ]
                },
                data: [
                    {value: 10},
                    {value: 20},
                    {value: 30}
                ]
            }
        }
    }
}
MainViewStateProvider = Neo.setupClass(MainViewStateProvider);

class MainView extends Container {
    static config = {
        className    : 'Guides.vm7.MainView',
        stateProvider: MainViewStateProvider, // Assign the state provider
        width        : 300,

        layout: {ntype: 'vbox', align: 'stretch'},
        items: [{
            module: GridContainer,
            flex  : 1,
            bind: {
                // Bind the grid's store config to 'mySharedStore'
                store: 'stores.mySharedStore'
            },
            columns: [
                {text: 'Id',   dataField: 'id'},
                {text: 'Name', dataField: 'name', flex: 1}
            ]
        }, {
            module: Container,
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'stretch'},
            items: [{
                module: Label,
                style : {margin: 'auto'},
                bind: {
                    text: data => `Count: ${data.stores.mySharedStore.count}`
                }
            }, {
                module: Button,
                text  : 'Add Item to Store',
                handler() {
                    const store = this.getStateProvider().getStore('mySharedStore');
                    store.add({id: store.getCount() + 1, name: 'New Item'})
                }
            }]
        }]
    }
}
export default Neo.setupClass(MainView);
```

In this example:
*   `MainViewStateProvider` defines two stores: `mySharedStore` (using a class reference) and
    `anotherStore` (using an inline config).
*   A `GridContainer` binds its `store` config directly to `mySharedStore`, allowing it to
    display and interact with the data.
*   A `Button` demonstrates how to programmatically interact with the store by adding a new record.

### Editing a Store Record with Two-Way Bindings

When state holds a `Neo.data.Record` (for example `selected: store.get(1)`), a two-way binding to any path below it (`selected.name`, `selected.address.city`) writes straight into that record through `record.set()`. Multiple fields updated in one `setData()` call coalesce into a single `record.set()` call so the owning `Store` fires `recordChange` once, and any bound list, grid, or sibling component updates automatically — with no change handlers on the form fields.

```javascript live-preview
import CheckBox      from '../form/field/CheckBox.mjs';
import Container     from '../container/Base.mjs';
import DateField     from '../form/field/Date.mjs';
import List          from '../list/Base.mjs';
import NumberField   from '../form/field/Number.mjs';
import SelectField   from '../form/field/Select.mjs';
import StateProvider from '../state/Provider.mjs';
import Store         from '../data/Store.mjs';
import TextField     from '../form/field/Text.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.vm8.MainView',
        layout   : {ntype: 'hbox', align: 'stretch'},
        style    : {gap: '16px', padding: '16px'},

        stateProvider: {
            module: StateProvider,
            data  : {
                selected: null
            },
            stores: {
                members: {
                    module: Store,
                    data  : [
                        {id: 1, name: 'Emmy',   role: 'Architect', teamSize: 6, startDate: '2025-03-01', active: true},
                        {id: 2, name: 'Maryam', role: 'Lead',      teamSize: 4, startDate: '2025-07-15', active: true},
                        {id: 3, name: 'Sophie', role: 'Research',  teamSize: 3, startDate: '2026-01-10', active: false}
                    ]
                }
            }
        },

        items: [{
            module       : List,
            bind         : {store: 'stores.members'},
            displayField : 'name',
            selectedIndex: 0,
            width        : 180,
            listeners    : {
                itemClick: 'up.onMemberClick'
            }
        }, {
            module      : Container,
            flex        : 1,
            layout      : {ntype: 'vbox', align: 'stretch'},
            itemDefaults: {flex: 'none', labelPosition: 'left', labelWidth: 100},
            items       : [{
                module   : TextField,
                bind     : {value: {key: 'selected.name', twoWay: true}},
                labelText: 'Name'
            }, {
                module   : SelectField,
                bind     : {value: {key: 'selected.role', twoWay: true}},
                labelText: 'Role',
                options  : ['Architect', 'Lead', 'Research']
            }, {
                module   : NumberField,
                bind     : {value: {key: 'selected.teamSize', twoWay: true}},
                labelText: 'Team size',
                maxValue : 50,
                minValue : 1
            }, {
                module   : DateField,
                bind     : {value: {key: 'selected.startDate', twoWay: true}},
                labelText: 'Start date'
            }, {
                module   : CheckBox,
                bind     : {checked: {key: 'selected.active', twoWay: true}},
                labelText: 'Active'
            }]
        }]
    }

    onConstructed() {
        super.onConstructed();

        let provider = this.getStateProvider();

        provider.setData({selected: provider.getStore('members').getAt(0)})
    }

    onMemberClick({record}) {
        this.setState({selected: record})
    }
}
export default Neo.setupClass(MainView);
```

Click any member in the list to switch `selected`, then edit the fields on the right. Every field updates the backing record directly via its two-way binding — no `change` listeners are needed, and the list re-renders the changed item as soon as `members` emits `recordChange`.

This approach provides a clean and efficient way to manage and share data across your
application, leveraging the power of the state provider system.
