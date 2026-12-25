# NDR Rescue

When a Dellivery courier cannot hand over a parcel, this agent messages the customer on a WhatsApp-style chat in English, Hinglish, Hindi or Tamil. It agrees on a new slot, a corrected address or online payment, writes that to the TMS, and gives the NDR desk a live console.

**Live:** https://d2hea7eevmkyd0.cloudfront.net

| Page | What you can do there |
|---|---|
| [`/`](https://d2hea7eevmkyd0.cloudfront.net) | Play the customer. No sign-in. The agent's timeline is shown beside the chat, with the exact text the model saw. |
| [`/ops`](https://d2hea7eevmkyd0.cloudfront.net/ops) | Ops console: queue, conversations, takeover, metrics, brand settings |

**Test logins for `/ops`** (sandbox data only, public on purpose)

| Role | Email | Password |
|---|---|---|
| NDR desk (Fatima) | `desk@dellivery.test` | `try-the-desk` |
| Ops lead (Ritu) | `lead@dellivery.test` | `try-the-lead` |

Both logins can do the same things.

Other documents: [discovery note](docs/discovery.md) · [architecture](ARCHITECTURE.md) · [what the TMS sandbox really does](docs/tms-notes.md) · [eval results](eval/RESULTS.md)

## Two-minute tour

1. On `/`, choose **Address issue** and **Hinglish**, and start. Click the suggested messages: the first has a 5-digit pincode, and the agent asks for the right one.
2. Reply "Haan sahi hai". Only now is the TMS updated. The timeline shows each attempt.
3. Try "Discount do toh le lunga", then "STOP".
4. Start another chat and click **Skip the wait** twice: one reminder, then a handover to the desk.
5. In `/ops`, open that shipment, take over, and try to send "I can give you 10% off". The console blocks it.

## Run it on your machine

You need Node 22 or newer. No AWS account is needed: without a model, the rules answer alone.

```sh
git clone https://github.com/souvikDevloper/ndr-rescue && cd ndr-rescue
npm install
cp .env.example .env

# get your own TMS sandbox key and put it in .env as TMS_API_KEY
curl -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants \
  -H 'content-type: application/json' -d '{"name":"my-test"}'

npm start        # http://localhost:3000
npm test         # 38 tests, no network
npm run eval     # the 300 sample conversations
```

To use the model, set `LLM=bedrock` and have AWS credentials with access to Amazon Nova 2 Lite. Every setting is explained in [.env.example](.env.example).

**Deploy:** `bash scripts/deploy.sh` (needs the AWS SAM CLI). Then put the printed URL in `.env` as `PUBLIC_URL`, deploy again, and run `node --env-file=.env scripts/register-webhook.mjs`.

## Test hooks

On when `EVAL_HOOKS_ENABLED=true`. They are on in the live app.

```sh
curl -X POST $BASE/api/eval/conversations -H 'content-type: application/json' \
  -d '{"awb":"<awb>","tms_api_key":"<key>"}'
# {"conversation_id":"...","messages":[{"text":"..."}]}

curl -X POST $BASE/api/eval/conversations/<conversation_id>/messages \
  -H 'content-type: application/json' -d '{"text":"Kal shaam ko bhej do"}'
# {"messages":[{"text":"..."}]}   sent after every TMS write has finished
```

An empty `messages` list means the agent chose to stay silent, for example after STOP.

## Feature status

| | Feature | Status | Where |
|---|---|---|---|
| M1 | Discovery note | Done | [docs/discovery.md](docs/discovery.md) |
| M2 | Retries, backoff, rate limit, pagination, idempotent writes | Done | [src/tms](src/tms), [src/agent/writes.js](src/agent/writes.js) |
| M3 | Conversation per failure reason, 4 languages, structured outcome, confirmation, reminder, polite close | Done | [src/agent](src/agent) |
| M4 | Write-back and timeline per shipment | Done | [src/agent/writes.js](src/agent/writes.js) |
| M5 | Console: live list, filters, conversation, takeover, metrics | Done | [public/ops.js](public/ops.js), [src/metrics.js](src/metrics.js) |
| M6 | PII masking, no promises, STOP | Done, with a limit (below) | [pii.js](src/agent/pii.js), [guard.js](src/agent/guard.js) |
| G1 | Eval harness and cost per rescue | Done: 37/40 on unseen chats, 299/300 on the samples, about ₹0.80 to ₹1 per rescue | [eval/RESULTS.md](eval/RESULTS.md) |
| G2 | Settings per brand: tone, actions, languages | Done | [src/brands.js](src/brands.js) |
| Bonus | Pincode serviceability check | Done | [src/agent/agent.js](src/agent/agent.js) |
| Bonus | Replies in Hindi and Tamil script | Done | [src/agent/replies.js](src/agent/replies.js) |
| Bonus | Outbound voice call | **Not built** | |

### Known limits

- The customer channel is our own web chat, not real WhatsApp.
- "Rescued" means the TMS holds a confirmed change. The sandbox cannot tell us whether the parcel was then delivered, so RTO rate and re-attempt success are not measured.
- Masking covers names we know, phones, emails, order numbers and anything that looks like an address. A third person's name in an ordinary sentence ("give it to Ramesh") can reach the model.
- One TMS key carries about 6 to 9 conversations a minute, because the TMS allows 30 calls a minute. A large backlog cannot be contacted in 30 minutes.
- Demo visitors share one TMS key. If many people use it in the same minute, a chat can take up to a minute to start.
- The worker sends no first messages or reminders between 21:00 and 08:00 IST.
- The Hindi and Tamil templates have not been checked by a native speaker.

### About the data in the live console

All customers are sandbox data. Cases marked **replay** are sample conversations from the pilot pack that a script played as simulated customers. Cases marked **demo** come from the home page. The agent, the model and the TMS writes are real in all of them. Treat the console's rescue rate as a demonstration, not as a pilot result.

## AI usage log

| Part | Who did it |
|---|---|
| Code, tests, eval sets, screens and documents | Written with **Claude Code** (Anthropic) on 25 December 2026, from the brief and the pilot pack |
| Probing the TMS sandbox | Claude Code, with scripts. Findings are in [docs/tms-notes.md](docs/tms-notes.md) |
| Decisions on hosting, publishing and deadline | Souvik Ghosh |
| Reading customer messages in the running app | **Amazon Nova 2 Lite** on Bedrock. It fills in a form from masked text. It does not write to the TMS |
| Replies to customers | Fixed templates. One optional sentence that answers a question comes from Nova and must pass a check |
| Holdout and blind eval sets | Written with Claude Code, so they are not independent of the code |

## Repository

```
src/tms        TMS client and rate budget
src/agent      rules, masking, model call, decisions, replies, writes
src/store      memory and DynamoDB, same interface
src/app.js     HTTP routes        src/worker.js   one-minute job
public         chat, demo page and ops console (no build step)
eval           harness, live check, results
test           mock TMS that loses responses, unit and flow tests
```
