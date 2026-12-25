// Nobody may promise a refund, a discount or free delivery: not the model, and not the desk.
const MONEY_PROMISE =
  /\b(refund\w*|discount\w*|cash ?back|coupon\w*|voucher\w*|compensat\w*|free (delivery|shipping|of cost)|waive\w*|\d+\s?% ?(off|less)|half price|chhoot)\b|छूट|डिस्काउंट|रिफ़?ंड|कैशबैक|मुफ़?्त|தள்ளுபடி|ரீஃபண்ட்|இலவச|கேஷ்பேக்/iu;
const REFUSAL =
  /\b(can'?t|cannot|can not|not able|unable|don'?t|do not|won'?t|no (refund|discount)s?|nahi+n?|mumkin nahi)\b|नहीं|முடியாது|இல்லை/iu;

/** Returns the offending words when a text offers money back or money off, else null. */
export function moneyPromise(text) {
  for (const sentence of String(text).split(/[.!?।\n]+/)) {
    const hit = MONEY_PROMISE.exec(sentence);
    if (hit && !REFUSAL.test(sentence)) return hit[0];
  }
  return null;
}

/** Stricter rule for the one sentence the model may write itself. */
export function safeModelAnswer(text, { codAmount } = {}) {
  const answer = String(text || '').trim();
  if (!answer || answer.length > 240) return null;
  if (MONEY_PROMISE.test(answer)) return null;
  if (/https?:|www\.|@|<[A-Z]/i.test(answer)) return null;
  if (/\b(guarantee\w*|definitely|100 ?%|promise\w*)\b/i.test(answer)) return null;
  const numbers = answer.match(/\d+/g) || [];
  if (numbers.some((n) => n !== String(codAmount))) return null; // no invented dates, amounts or phone numbers
  return answer;
}
