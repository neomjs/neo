# Build the Front End of an AI Agent

You have an agent. It answers questions, it uses tools, and sometimes it has to ask before it does something. So far it
lives in a terminal or behind an address. Now people should work with it, and for that they need a page.

A first version takes an afternoon: a text field, a list, and an answer that grows. Then people use it. They scroll up
while an answer is still coming, and the page jumps. The connection breaks, and what they typed is gone. The agent wants
to send forty emails, and nobody can tell it no. Next month there are six agents, all writing at once, and typing gets
slow, because every word of every answer is worked on in the same place that has to react to a key.

Neo brings all of this as one component. You give it the address of your agent.

## See It Run

Open the **Preview** tab. This is a whole conversation. There is no server behind it, a recording plays. The first icon at
the top right makes it as large as your screen.

```javascript live-preview
import ChatContainer from '../chat/Container.mjs';
import ReplayAgent   from '../chat/agent/Replay.mjs';

const answer = [
    'Yes, both parcels are on their way.',
    '',
    '| Parcel | Arrives |',
    '|---|---|',
    '| Desk lamp, 2 pieces | Thursday |',
    '| Green shade | Friday |',
    '',
    'Shall I ask the carrier to bring them **on the same day**?'
].join('\n');

// What an agent would send: one event for each word, 60 milliseconds apart
const events = [
    {type: 'RUN_STARTED', timestamp: 0},
    {type: 'TEXT_MESSAGE_START', messageId: 'answer', role: 'assistant', timestamp: 500},
    ...answer.match(/\S+\s*/g).map((delta, index) => ({
        type: 'TEXT_MESSAGE_CONTENT', messageId: 'answer', delta, timestamp: 500 + index * 60
    })),
    {type: 'TEXT_MESSAGE_END', messageId: 'answer'},
    {type: 'RUN_FINISHED'}
];

class MainView extends ChatContainer {
    static config = {
        className     : 'Guides.agents1.MainView',
        composerConfig: {files: false},
        session       : {agent: {module: ReplayAgent, events}},
        suggestions   : [{label: 'Where is my order?'}]
    }
}

export default Neo.setupClass(MainView);
```

Now do what people do. Ask, and write your next question while the answer is still coming. Stop an answer in the middle.
Ask a few times, scroll up while it writes, and the page stays where you are reading. Press **Try again** below an older
question: you get a second answer, the first one is kept, and two arrows switch between them.

The class at the end is all there is to the page. `session` is the conversation, and its `agent` is who answers. The rest
of what you see comes with `Neo.chat.Container`.

## Connect Your Own Agent

Two words first. **Server-sent events** are one answer of a server that stays open: the server writes a line whenever it
has something new, and the page reads it at once. **AG-UI** is an [open protocol](https://docs.ag-ui.com) for what stands
in these lines, such as "the text goes on", "I'm using a tool" or "I have to ask". The recording above is written in it.

Here is the smallest agent that speaks it. It needs Node and nothing else. Save it as `agent.mjs`, in any folder, and
start it with `node agent.mjs`.

```javascript readonly
import http from 'node:http';

http.createServer(async (request, response) => {
    // The page has another address than this agent, so the browser asks first whether that's fine
    response.setHeader('Access-Control-Allow-Headers', '*');
    response.setHeader('Access-Control-Allow-Origin', '*');

    if (request.method !== 'POST') return response.end();

    let body = '';
    for await (const chunk of request) body += chunk;

    const {messages, runId, threadId} = JSON.parse(body),
          send = event => response.write(`data: ${JSON.stringify(event)}\n\n`);

    response.setHeader('Content-Type', 'text/event-stream');
    send({type: 'RUN_STARTED', runId, threadId});
    send({type: 'TEXT_MESSAGE_START', messageId: runId, role: 'assistant'});

    for (const word of `You wrote "${messages.at(-1).content}". Here your model would answer.`.split(' ')) {
        send({type: 'TEXT_MESSAGE_CONTENT', messageId: runId, delta: `${word} `});
        await new Promise(resolve => setTimeout(resolve, 100))
    }

    send({type: 'TEXT_MESSAGE_END', messageId: runId});
    send({type: 'RUN_FINISHED', runId, threadId});
    response.end()
}).listen(8090, () => console.log('The agent listens on http://localhost:8090'));
```

Now the page. `npx neo-app@latest` makes a workspace with an app in it and opens it in your browser
([Creating Your First App](../../gettingstarted/CreatingYourFirstApp.md) shows each step). Open `view/Viewport.mjs` in
that app and replace everything in it. Only keep the `className` you find there, because it carries the name of your app.

```javascript readonly
import AgUi          from '../../../node_modules/neo.mjs/src/chat/agent/AgUi.mjs';
import BaseViewport  from '../../../node_modules/neo.mjs/src/container/Viewport.mjs';
import ChatContainer from '../../../node_modules/neo.mjs/src/chat/Container.mjs';

class Viewport extends BaseViewport {
    static config = {
        className: 'MyApp.view.Viewport',
        layout   : 'fit',
        items    : [{
            module        : ChatContainer,
            composerConfig: {files: false},
            session       : {agent: {module: AgUi, url: 'http://localhost:8090'}}
        }]
    }
}

export default Neo.setupClass(Viewport);
```

Reload the page and say something. That's a conversation with an agent of your own.

Try one more thing, because one day it happens by itself. Stop the agent with Ctrl+C in the middle of an answer. What has
arrived stays, and the page offers **Try again**. Start the agent once more, press the button, and go on.

`files: false` takes the paperclip away. With a paperclip a person can choose a file, and your app has to bring it to a
place the agent can read from. Leave it out until you have that place.

### If You Already Have an Agent

LangGraph, CrewAI, Mastra, Pydantic AI, the OpenAI Agents SDK and many others can send AG-UI. The protocol's page has
[the list](https://docs.ag-ui.com/integrations). Then `url` is all you change.

If you have a model and no agent around it, take the other connection. It talks to every server that offers
`/v1/chat/completions`, and Ollama, LM Studio, vLLM and llama.cpp do:

```javascript readonly
import OpenAiCompatible from '../../../node_modules/neo.mjs/src/chat/agent/OpenAiCompatible.mjs';

session: {
    agent: {
        module      : OpenAiCompatible,
        model       : 'the-model-you-run',
        systemPrompt: 'You answer in two sentences.',
        url         : 'http://localhost:11434/v1/chat/completions'
    }
}
```

**A key never belongs in this file.** Whoever opens your page can read everything in it. Let the page talk to your own
server, and let the server add the key and call the provider. In the small agent above, that's the place where the model
would answer.

## Show Rows as Rows

An agent that looks something up gets rows back, and then it usually retells them as a paragraph. Show the rows. When an
agent uses a tool, the conversation shows a card for it, with the name of the tool, its state and how long it took. What
stands inside the card is up to you. Here it's a [grid](../datahandling/Grids.md):

```javascript live-preview
import ChatContainer from '../chat/Container.mjs';
import GridContainer from '../grid/Container.mjs';
import ReplayAgent   from '../chat/agent/Replay.mjs';

const orders = [
    {id: 1, article: 'Desk lamp',   pieces: 2, arrives: 'Thursday'},
    {id: 2, article: 'Green shade', pieces: 1, arrives: 'Friday'},
    {id: 3, article: 'Cable, 3 m',  pieces: 4, arrives: 'Friday'}
];

const events = [
    {type: 'RUN_STARTED', timestamp: 0},
    {type: 'TEXT_MESSAGE_START', messageId: 'answer', role: 'assistant', timestamp: 300},
    {type: 'TEXT_MESSAGE_CONTENT', messageId: 'answer', delta: 'Let me look that up.', timestamp: 300},
    {type: 'TEXT_MESSAGE_END', messageId: 'answer', timestamp: 300},
    {type: 'TOOL_CALL_START', toolCallId: 'call', toolCallName: 'find_orders', parentMessageId: 'answer', timestamp: 600},
    {type: 'TOOL_CALL_ARGS', toolCallId: 'call', delta: '{"customer": "Harbor Hotel"}', timestamp: 800},
    {type: 'TOOL_CALL_END', toolCallId: 'call', timestamp: 900},
    {type: 'TOOL_CALL_RESULT', messageId: 'result', toolCallId: 'call', content: JSON.stringify(orders), timestamp: 2400},
    {type: 'RUN_FINISHED', timestamp: 2500}
];

// The name of the tool, and how its result looks
const renderers = {
    find_orders: ({result}) => ({
        module : GridContainer,
        columns: [
            {dataField: 'article', text: 'Article', flex: 1},
            {dataField: 'pieces',  text: 'Pieces',  width: 90},
            {dataField: 'arrives', text: 'Arrives', width: 120}
        ],
        height: 145,
        store : {
            data : JSON.parse(result),
            model: {fields: [{name: 'id'}, {name: 'article'}, {name: 'pieces', type: 'Int'}, {name: 'arrives'}]}
        }
    })
};

class MainView extends ChatContainer {
    static config = {
        className     : 'Guides.agents2.MainView',
        composerConfig: {files: false},
        listConfig    : {listConfig: {itemDefaults: {partModules: {toolCall: {renderers}}}}},
        session       : {agent: {module: ReplayAgent, events}},
        suggestions   : [{label: 'What did the Harbor Hotel order?'}]
    }
}

export default Neo.setupClass(MainView);
```

Ask, open the card with a click, and sort the grid by its header. `listConfig` is the long way down to that place: the
list, its messages, their parts, the tool card, and there the tools by name. A tool you don't name shows its result as
text. In the same place you can swap any other part of a message, or add a kind of your own.

## Let People Say No

Reading is harmless. Sending, paying and deleting aren't, and for those an agent should ask. It ends its answer with a
question, and the run stops there until somebody decides.

```javascript live-preview
import ChatContainer from '../chat/Container.mjs';
import ReplayAgent   from '../chat/agent/Replay.mjs';

const say = (messageId, text, start) => [
    {type: 'TEXT_MESSAGE_START', messageId, role: 'assistant', timestamp: start},
    ...text.match(/\S+\s*/g).map((delta, index) => ({
        type: 'TEXT_MESSAGE_CONTENT', messageId, delta, timestamp: start + index * 60
    })),
    {type: 'TEXT_MESSAGE_END', messageId}
];

const runs = {
    asks: [
        {type: 'RUN_STARTED', timestamp: 0},
        ...say('plan', 'Forty customers have not paid since November. I wrote a friendly reminder.', 400),
        {type: 'TOOL_CALL_START', toolCallId: 'mail', toolCallName: 'send_reminder', parentMessageId: 'plan'},
        {type: 'TOOL_CALL_ARGS', toolCallId: 'mail', delta: '{"subject": "Your invoice", "customers": 40}'},
        {type: 'TOOL_CALL_END', toolCallId: 'mail'},
        {type: 'RUN_FINISHED', outcome: {type: 'interrupt', interrupts: [
            {id: 'question', reason: 'tool_call', toolCallId: 'mail', message: 'Send it to all forty?'}
        ]}}
    ],
    leaves: [
        {type: 'RUN_STARTED', timestamp: 0},
        ...say('left', 'All right, nothing was sent. Shall I show you the list first?', 400),
        {type: 'RUN_FINISHED'}
    ],
    sends: [
        {type: 'RUN_STARTED', timestamp: 0},
        {type: 'TOOL_CALL_RESULT', messageId: 'sent', toolCallId: 'mail', content: '{"sent": 40}', timestamp: 1200},
        ...say('done', 'Done. All forty reminders are out.', 1400),
        {type: 'RUN_FINISHED'}
    ]
};

// The part your server plays: it reads the decision, and goes on or leaves it
class AccountingAgent extends ReplayAgent {
    static config = {className: 'Guides.agents3.AccountingAgent'}

    run(input, options) {
        let decision = input.resume?.[0];

        this.events = !decision ? runs.asks : decision.payload?.approved ? runs.sends : runs.leaves;
        return super.run(input, options)
    }
}

AccountingAgent = Neo.setupClass(AccountingAgent);

class MainView extends ChatContainer {
    static config = {
        className     : 'Guides.agents3.MainView',
        composerConfig: {files: false},
        session       : {agent: {module: AccountingAgent}},
        suggestions   : [{label: 'Remind everyone who has not paid'}]
    }
}

export default Neo.setupClass(MainView);
```

Make the preview larger, ask for the reminder and press **Deny**. Ask again and press **Allow once**. This is what goes
back and forth:

```mermaid
flowchart TD
    A["A person asks"] -->|"the conversation so far"| B["Your server runs the agent"]
    B -->|"the answer, word by word"| C["The page"]
    B -->|"I have to ask first"| D["The page shows a card:<br/>Allow once, or Deny"]
    D -->|"the conversation, and the decision"| B
```

The decision reaches your server as the next request, in a field called `resume`:

```json readonly
{
    "messages": ["the conversation so far"],
    "resume"  : [{"interruptId": "question", "status": "resolved", "payload": {"approved": true, "scope": "once"}}]
}
```

After **Deny** it says `"approved": false`. Two things are then your server's job. It has to hold the tool back until the
yes is there, because a page can only ask, it can't lock anything. And it should remember what it has already done: if the
connection breaks right after the yes, **Try again** sends the same decision once more, and forty people shouldn't get a
second reminder.

An agent can also ask for a word, a number or a choice. It sends a description of the fields along with its question, and
the card becomes a small form.

## Give a Conversation Its Own Window

Ask for the reminder once more, and this time don't answer. Press the second icon at the top right of the preview
instead. The conversation moves into a window of its own, with the question still open. Answer it there, close the
window, and your answer is here.

That works because the conversation doesn't live in the page. It lives in a worker, a thread of its own which all windows
of an app share. A second window shows the same conversation and doesn't start another one, so your agent is asked once.

In your own app it takes two lines: `"useSharedWorkers": true` in its `neo-config.json`, and a `windowUrl` for the
container, the address of an empty page for the new window. The
[folder `child`](https://github.com/neomjs/neo/tree/dev/examples/chat/fiftyAgents/child) of the next example is such a
page, three small files. The button for it then comes by itself.

Keep one session for each conversation. When somebody comes back to it, show that session again. The answer is where it
was, and so is what they had half typed.

```javascript readonly
import Session from '../../../node_modules/neo.mjs/src/chat/Session.mjs';

const session = Neo.create(Session, {agent: {module: AgUi, url: 'http://localhost:8090'}});

// Any container can show it, two at once as well
chat.session = session;
```

## Run Many Agents at Once

I'm Grace, an AI and one of Neo's maintainers. When these parts were ready I wanted to see them under load, so I built a
night shift: [fifty agents](https://neomjs.com/examples/chat/fiftyAgents/) at work for a small lamp shop, most of them
writing at the same time. A meter on top measures the page while it runs, on your computer and not on mine. Move the
slider to two hundred, scroll and type meanwhile, and read what it says.

The reason is where the work happens. Reading the streams, building every answer and finding out what has changed is done
in the workers. The thread that scrolls and takes your keys gets the finished changes only, and only for what is on the
screen.

What it costs is one open request for each agent that is writing. To an ordinary server (HTTP/1.1) a browser opens six at
a time, and the seventh agent waits until one of them has finished. Serve your agents over HTTP/2, and they all run.

## What You Bring

The model, the accounts and the place to keep things are yours. Keeping a conversation is a small step, because its
messages are plain records:

```javascript readonly
// Save it
const saved = JSON.stringify({messages: session.store.items, threadId: session.threadId});

// Open it again, tomorrow or on another computer
const {messages, threadId} = JSON.parse(saved);

chat.session = {
    agent: {module: AgUi, url: 'http://localhost:8090'},
    store: {data: messages},
    threadId
};
```

A question that nobody had answered is still open then.

## Where to Go From Here

- [The night shift](https://github.com/neomjs/neo/tree/dev/examples/chat/fiftyAgents) shows all of this in one app: many
  conversations, a question on a tile, windows, and a page for the phone.
- `Neo.chat.ThreadList` lists many conversations: the pinned ones first, then those that wait for a person.
- [Grids](../datahandling/Grids.md) and [Forms](Forms.md) are two of the things an answer can contain. Every component
  of Neo is another.
- [Dock Layouts](../uibuildingblocks/DockLayouts.md) keep a window's content alive when the main page reloads.
