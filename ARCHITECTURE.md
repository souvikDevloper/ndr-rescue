# Architecture

## Picture

```mermaid
flowchart LR
  TMS[(Dellivery TMS)]
  Cust([Customer])
  Desk([NDR desk])
  Model[[Amazon Nova 2 Lite]]

  subgraph App["One Lambda function"]
    Worker["Worker, every minute<br/>poll feed, start chats, timers"]
    Agent["Agent<br/>decides and replies"]
    Reader["Reader<br/>rules + masked model call"]
    Outbox["Write outbox<br/>one key per change"]
    Client["TMS client<br/>retry, rate budget"]
    Console["Ops console API"]
  end
  DB[(DynamoDB)]

  TMS -- "webhook (a hint)" --> Worker
  Worker -- "poll NDR feed" --> Client
  Cust <-- "WhatsApp-style chat" --> Agent
  Worker --> Agent
  Agent --> Reader
  Reader -- "no names, phones, addresses" --> Model
  Agent --> Outbox --> Client <--> TMS
  Desk <--> Console --> Agent
  Agent <--> DB
  Console <--> DB
```

CloudFront sits in front of the Lambda Function URL. A schedule calls the same function once a minute. Nothing runs when nobody is chatting.

## The main idea: the model reads, the code decides

A customer message goes through five steps.

1. **Exact words first** ([rules.js](src/agent/rules.js)). STOP, a bare yes and a bare no are matched in code. STOP is a legal duty and "yes" triggers writes, so neither depends on a model.
2. **Mask** ([pii.js](src/agent/pii.js)). In a message that may hold an address, every word outside a list of ordinary chat words becomes a token: `It is <W1> <N1>, <W2> <W3>, near <W4> <W5>, pincode <PIN1>`.
3. **Read** ([llm.js](src/agent/llm.js)). The model fills in a form: intents, language, day word, part of day, which tokens are the street and which the landmark. Our code reads the address from the real text and uses the model's version to fill gaps.
4. **Decide** ([agent.js](src/agent/agent.js)). Plain code updates the plan, checks dates and pincode, and picks the next question or the summary to confirm.
5. **Reply** ([replies.js](src/agent/replies.js)). Sentences come from templates in four languages. The one exception is a single sentence answering a customer's question, which must pass [guard.js](src/agent/guard.js): no money, links or numbers other than the COD amount.

If the model is slow or down, step 3 uses the rules alone and the chat continues.

## Never booking twice

```mermaid
sequenceDiagram
  participant C as Customer
  participant A as Agent
  participant D as DynamoDB
  participant T as TMS
  C->>A: YES
  A->>D: lock the case
  A->>T: read shipment (already booked by the desk?)
  A->>D: save the write with its key, state = pending
  A->>T: POST reattempt, key K
  T--xA: response lost (but the booking worked)
  A->>T: POST reattempt, key K again
  T-->>A: 200, idempotent-replay
  A->>D: state = done
  A->>C: Booked for Saturday, morning
```

- **Same event twice** (webhook and poll): the case id is derived from the NDR id, so the second one finds the first.
- **Two "yes" messages at once:** the case lock runs them one after the other, and the second sees a finished booking.
- **The process dies mid-write:** the pending write is already stored. The worker sends it again with the same key.
- **No answer after 6 tries:** the customer is told it is not saved yet. The worker keeps trying, then tells them, or hands over to the desk after 10 rounds.
- **A new slot after the booking:** goes to the desk. Only a person can replace a booking.

## Data model

One DynamoDB table, key `pk`.

| Item | Key | Contents |
|---|---|---|
| Case | `CASE#<id>` | One NDR and all that happened: customer, address, `status`, `stage`, `plan` (agreed but not written), `writes` (outbox), `messages`, `timeline`, `cost` |
| Value | `VALUE#<name>` | Feed position, brand settings, `optout#<tenant>#<phone hash>` |
| Rate | `RATE#<name>#<minute>` | Calls used in this minute. Removed by TTL |
| Lock | `LOCK#<name>` | Owner and expiry |

Indexes: `cases` (tenant, updatedAt) holds a small summary for the console list and metrics. `due` (dueAt) holds only cases with a timer, for reminders and pending writes.

`tenant` is a hash of the TMS key. Eval conversations run with the tester's own key, which is stored encrypted, so they never mix with the pilot data.

**Case status:** `queued` → `active` → `resolved`, `closed` (abuse), `opted_out` or `desk`. **Stage** inside a chat: `collecting` → `confirming` → `done`.

## Rate budget

The TMS allows 30 calls a minute per key. [rate.js](src/tms/rate.js) counts calls in DynamoDB, so all running copies share one budget. We stop at 28, and background polling stops at 14, which keeps room for customers who are waiting. If the TMS still says 429, the client waits for `Retry-After`.

## Security and privacy

- Chat links contain a 128-bit HMAC, so they cannot be guessed. They work like a password: anyone with the link can read that chat.
- The webhook is unsigned, so its body is only a hint. We take the AWB and read the NDR from the TMS with our own key. The URL also holds a secret.
- Logs pass through a mask. Phone numbers are masked in the console, and viewing one is written to the timeline.
- Console sessions are signed, HTTP-only cookies that last 12 hours. Login, chat and demo routes are rate limited.
- The demo is public, so model calls are capped at 5,000 a day. After that the rules answer alone.
- The model has no tools and no TMS access. The worst an injected instruction can do is fill in the form wrongly, and the customer still has to confirm.

## Trade-offs

| Choice | Instead of | Why, and what it costs |
|---|---|---|
| Templates for replies | Letting the model write | Nobody may promise a discount, so we want to know every sentence in advance. The chat sounds less free. |
| Model fills a form | An agent with TMS tools | Writes stay testable and need a confirmed plan. New abilities need code. |
| Nova 2 Lite | A larger model | About 1 second and ₹0.10 per message, and it copies masked tokens correctly. It is weaker on slang. |
| One table row per case | Separate tables for messages and events | One read shows everything and one write keeps it consistent. A chat of thousands of messages would reach the 400 KB limit. |
| Polling every 3 to 4 seconds in the browser | WebSockets | No open connections to manage on Lambda. Updates arrive a few seconds late. |
| One Lambda for everything | Queue and separate workers | Easy to read and close to free at this volume. At production volume, starting chats should move to a queue. |
| Opt-out by phone number | By shipment | "Never message them again" is about a person. A shared family phone is opted out for everyone. |
| Plain JavaScript, no build step | TypeScript, React | What is in the repo is what runs. Types are only in comments. |

## What breaks first at scale

The TMS limit. At 3 to 5 calls per conversation, one key carries about 6 to 9 conversations a minute. The next limits are the console, which reads all case summaries (fine for tens of thousands), and the one-minute worker, which starts at most 10 chats per run.
