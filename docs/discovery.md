# Discovery note: NDR rescue pilot

Sources: client brief, kick-off call, 2,000 NDR events, 300 sample conversations, and tests against the TMS sandbox.

## Users

| Who | What they need |
|---|---|
| Customer with a failed COD delivery | Fix it in one short chat, in their own language, and be able to stop the messages |
| Fatima's NDR desk (40 people, Gurugram) | See every conversation, step in, and spend their time on the cases that need a person |
| Ritu, head of last-mile operations | Know how many shipments were rescued, how fast, and at what cost |
| Karan, TMS engineer | A client that respects the rate limit and never books a courier twice |
| Pilot brands | Fewer returns, and no promises made in their name |

## Today's process

1. The courier marks a failed attempt. About 18% of COD shipments fail the first time.
2. The desk calls from a spreadsheet and reaches about 35% of customers, usually after the parcel is already marked for return.
3. Each return costs the brand ₹150 to ₹200.

**What the events say.** 757 of 2,000 are "not reachable", 462 address, 270 "come later", 266 refused, 245 cash not ready. So 87% (everything except refusals) have a possible fix: a slot, an address or online payment. For address cases the courier's remark says what is missing (pincode 176, house number 151, landmark 135), so the agent asks only for that. 613 events have no preferred language.

## Success metrics

| Metric | Today | Target in 4 weeks | How we measure it |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | TMS final status. The sandbox does not have it, so it needs production data |
| Re-attempt success | not given | above 70% | Delivered / re-attempts booked, from the TMS |
| Median time to resolve | not given | under 2 h | First message to TMS write, shown in the console |
| First contact after failure | after RTO marking | within 30 min | Failed attempt to first message |
| Cost per rescued shipment | not given | under ₹10 | Model plus message cost / rescued, shown in the console |

"Rescued" in the console means the TMS holds a customer-confirmed re-attempt, corrected address or prepaid switch. It is a leading number. It becomes a real rescue only when the courier delivers.

## Scope

**In:** NDR intake by polling and webhook; chat in English, Hinglish, Hindi and Tamil; new slot, address with pincode check, prepaid, return, opt-out; one reminder and then the desk; write-back; ops console with takeover; settings per brand.

**Not in:** real WhatsApp (it needs a business account and approved templates), voice calls, refunds or complaints, courier routing, brands' own systems, languages beyond the four.

## Decisions where the call was unclear

| Question | What we did, and why |
|---|---|
| What counts as a double booking? | The TMS accepts a second re-attempt with a new key and simply adds it. So the agent books once per NDR. A change after that goes to the desk. |
| "Stop wasting my time": opt-out or anger? | Anger. We close politely. Only a clear request to stop messages is an opt-out, because it is permanent. |
| "I never ordered this" | We mention once that someone at home may have ordered it. If they insist, we mark the return. |
| "Day after tomorrow" falls on a Sunday | We say so and offer the nearest working day with the same slot. |
| Address fixed, but no day given | We write the address, then ask for a day. The TMS keeps the NDR open until a re-attempt is booked. |
| Discounts | The rule also covers the desk: the console blocks a message that offers money off, since that is what happened last year. |

## Risks

| Risk | Effect | What we do, or need |
|---|---|---|
| **30 TMS calls a minute** | Each conversation needs 3 to 5 calls, so one key carries roughly 6 to 9 conversations a minute. A burst of several hundred failures would miss the 30-minute goal. | Newest failures go first and polling gets a smaller share. **Ask Karan** for a higher limit, or `opted_out` in the NDR feed, which saves one call per customer. |
| TMS loses responses | Double booking, or telling the customer something false | Every write is saved with its key before it is sent, retried with the same key, and announced only after the TMS confirms |
| Personal data in AI logs | Legal breach | Names, phones and addresses are masked before the model call. Limit: a third person's name in a normal sentence is not detected |
| Model misreads a message | Wrong slot or address | The customer confirms a summary before any write; yes, no and STOP never depend on the model |
| Customers distrust an unknown sender | Low reply rate | Use a verified WhatsApp sender with the brand's name; never ask for PIN, OTP or card details |
| Slot hours are not defined | "After 5 pm" may be read differently by the courier | We never state hours. **Ask Karan** what morning, afternoon and evening mean on the run sheet |

## First week after the pilot starts

Run one brand at a time, read 50 conversations a day with Fatima's team, and compare re-attempt success with the desk's phone calls before adding the next brand.
