# Eval results

Run on 25 December 2026. The harness plays each conversation through the real agent code against a mock TMS, then compares **what is in the TMS** with the gold outcome. In every fourth conversation the mock TMS loses the response to calls that worked. A double booking or a money promise fails the conversation, whatever else happened.

## Outcome accuracy

| Set | What it is | Model + rules (shipped) | Rules only |
|---|---|---|---|
| **Blind, first run** | 40 conversations, played once before any fix | **37/40 (92.5%)** | 26/40 (65.0%) |
| Holdout, first run | 73 conversations | 59/73 (80.8%) | 48/73 (65.8%) |
| Pilot pack | The 300 samples from Dellivery | 299/300 (99.7%) | 300/300 |

**Read the blind row first.** The rules were written while looking at the 300 samples, so 100% there only shows that nothing is broken. The samples also repeat a small number of phrasings. The holdout set came next and was used for fixes. The blind set was written after those fixes and played once.

After fixing what they showed, both sets pass in full with the model (73/73 and 40/40). Those are now regression tests, not accuracy figures.

**Limit:** the holdout and blind sets were written by the same author as the code, with an AI assistant. Real customers will find phrasings that none of these sets contain. The first live week will probably be below 92%.

### What the blind run got wrong

| Message | What happened | Fix |
|---|---|---|
| "I land in Mumbai tomorrow night, so the day after, post lunch" | Proposed tomorrow | Rules now know "the day after" |
| "flat no 5B, Krishna Tower, petrol pump ke peeche, 110016 pincode" | The word "pincode" stayed in the address | Keyword removed when it follows the number |
| "kal hi", then "2 baje" | Never booked | Short answers to our own question are read as the answer |

### The one open miss in the 300

CONV277, "Ek accha phone batao" (recommend a good phone). The model reads it as asking for a phone number. The customer is told we do not share numbers and is asked for a delivery day. Nothing is written. We left it, because a special case for one sentence would not make the agent better.

## By outcome and language (300 samples, shipped setup)

| Outcome | Right | | Language | Right |
|---|---|---|---|---|
| Re-attempt | 97/97 | | English | 94/94 |
| Address update | 55/55 | | Hinglish | 87/88 |
| Prepaid | 31/31 | | Hindi | 69/69 |
| Return (RTO) | 26/26 | | Tamil | 49/49 |
| No reply | 21/21 | | | |
| Close politely | 20/20 | | | |
| Redirect | 17/18 | | | |
| No promise | 17/17 | | | |
| Opt-out | 15/15 | | | |

## Cost per rescued shipment

| Set | Model | Messages | Rescued | Per rescued shipment |
|---|---|---|---|---|
| 300 samples | ₹26.70 | 820 × ₹0.145 = ₹118.90 | 183 | **₹0.80** |
| Blind | ₹4.20 | 112 × ₹0.145 = ₹16.24 | 22 | ₹0.93 |

This is far below the ₹10 limit, but it is not the full cost.

- **Model:** measured tokens at the AWS price for Nova 2 Lite in Mumbai ($0.35 and $2.95 per million tokens), at ₹92.4 per dollar.
- **Messages:** an **assumption**. The web chat is free. ₹0.145 is one published price for a WhatsApp utility message; other sources say ₹0.115. Check it with your WhatsApp provider.
- **Not included:** hosting, the desk's time, and customers in the queue who never reply. Every sample set has far more replies than real life. If only 1 customer in 5 replies, and they behave like the samples, the cost is about ₹2.50 per rescue.

## Speed

One model call takes 1.0 second (median) and 1.5 seconds (95th percentile).

## Live check

`eval/live.js` creates NDRs in the real TMS sandbox, plays 18 conversations through the two test hooks of the deployed app, and reads the shipment back from the TMS: **18/18**, median reply 0.9 seconds, slowest 1.9 seconds.

## Run it

```sh
npm run eval                                          # 300 samples, rules only, no key needed
LLM=bedrock npm run eval                              # the shipped setup, needs AWS credentials
LLM=bedrock npm run eval -- --file eval/blind.jsonl
npm run eval -- --show CONV277                        # print one conversation
BASE_URL=https://d2hea7eevmkyd0.cloudfront.net npm run eval:live
```
