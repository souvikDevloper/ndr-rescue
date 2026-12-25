# What the TMS sandbox really does

The docs are one page. These are the things we found by testing it on 25 December 2026, and what each one changed in the code.

| Finding | Consequence |
|---|---|
| A second re-attempt with a new `Idempotency-Key` is accepted and added to the timeline. | One booking per NDR on our side, and a look at the shipment before writing. |
| A reused key returns the first result even when the body is different. | The key is a hash of shipment, NDR, action **and** payload. After a booking we compare the returned date and slot with what we asked for. |
| A refused call (422) does not use up its key. | Correcting a value and sending again is safe. |
| The rate limit follows the clock minute: `Retry-After` counts down to :00. | Our budget counts calls per clock minute, in the shared store. |
| New NDRs are added at the end of the feed, and `per_page` is capped at 50. | A normal poll reads only the last page. |
| Closing an NDR shifts later rows forward, so a forward sweep skips rows. | The full sweep walks from the last page to the first. |
| Only a re-attempt or an RTO closes the NDR. Address, prepaid and opt-out leave it open. | After an address or payment fix the agent still asks for a day. |
| The feed keeps the old address after an update; the shipment has the new one. | The conversation starts from the shipment, not the feed. |
| The feed has no opt-out flag. | One shipment read before every first message. |
| After an opt-out, a re-attempt is refused with 409. | STOP ends the case. |
| `POST /v1/sandbox/ndr` gives every test NDR the same phone number and remark. | Opt-out by phone number applies to feed and webhook cases, not to eval and demo runs. |
| About 1 call in 40 returned a random 500 while we tested. | Up to 6 attempts with jittered backoff. |
