// Turns one customer message into a Reading: what they want, when, and where.
import { config } from '../config.js';
import { bareAnswer, detectLanguage, isStop, readByRules } from './rules.js';
import { looksLikeAddress, maskAddress, maskLight, unmask } from './pii.js';
import { safeModelAnswer } from './guard.js';
import { askModel as bedrockModel, buildPrompt } from './llm.js';

const QUESTIONS = {
  choice: 'whether they still want the parcel, and when',
  slot: 'which day (today to 3 days ahead) and which part of the day',
  address: 'the house number and street, a landmark and the pincode',
  line1: 'the house number and street',
  landmark: 'a landmark near the address',
  pincode: 'the 6-digit pincode',
  confirm: 'whether our summary is right',
  confirm_rto: 'whether we should return the parcel to the brand',
  pay: 'whether to pay online or keep cash, and when to deliver',
};

/**
 * @param {object} c the case
 * @param {string} text the customer's raw message
 * @param {{askModel?: Function, useModel?: boolean}} [options]
 * @returns {Promise<{reading: import('./rules.js').Reading, trace: object}>}
 */
export async function understand(c, text, { askModel = bedrockModel, useModel = config.llm === 'bedrock' } = {}) {
  const rules = readByRules(text, c.asked);

  // STOP is a legal duty and yes/no triggers writes, so neither depends on a model.
  if (isStop(text) || bareAnswer(text) || rules.intents.has('noLandmark')) return { reading: rules, trace: { by: 'rules', why: 'exact match' } };
  if (!useModel) return { reading: rules, trace: { by: 'rules', why: 'model off' } };

  const addressLike = looksLikeAddress(text, c.asked);
  const { masked, words } = addressLike ? maskAddress(text) : { masked: maskLight(text, { name: c.customer.name, address: c.address }), words: {} };
  const prompt = buildPrompt({ masked, facts: factsFor(c), lastQuestion: QUESTIONS[c.plan.rto ? 'confirm_rto' : c.asked] || QUESTIONS.choice });
  try {
    const { reading, ...usage } = await askModel(prompt);
    return { reading: combine(rules, reading, words, text, c), trace: { by: 'model', masked, ...usage } };
  } catch (error) {
    return { reading: rules, trace: { by: 'rules', why: `model failed: ${error.name}`, masked } };
  }
}

/** What the model may know about the parcel. No name, phone, address or AWB. */
function factsFor(c) {
  const booked = c.booking ? ' A new delivery attempt is already booked.' : '';
  return `sender is Dellivery, the courier for ${c.brand}; parcel has: ${c.item}; cash to pay on delivery: ${c.codAmount} rupees; failed because: ${c.reason.toLowerCase().replaceAll('_', ' ')}; we can: deliver again within 3 days except Sunday, fix the address, switch to online payment by a link, or return the parcel.${booked}`;
}

/**
 * One day named in plain words: the rules are exact. Several days, or none that the rules
 * know ("I am away tomorrow, come Saturday"): the model decides, because it reads the sentence.
 */
function chooseDay(rules, modelDay, intents, shortAnswer) {
  if (/^\d{4}-/.test(rules.day || '')) return rules.day;
  if (rules.daysNamed === 1) return modelDay || shortAnswer || intents.has('want') ? rules.day : null;
  if (shortAnswer && rules.slot) return null; // "dopahar ko" names a time only; the model sometimes adds a day
  return modelDay;
}

function combine(rules, model, words, text, c) {
  const intents = new Set(model.intents.filter((intent) => intent !== 'unclear'));
  // We asked "which day?" and got "kal hi" or "2 baje": read it as the answer.
  const shortAnswer = ['choice', 'slot', 'pay'].includes(c.asked) && text.trim().split(/\s+/).length <= 4;
  const pick = (value) => (value && value !== 'none' ? value : null);

  // The rules read the address from the real text. The model's version only fills gaps.
  const fromModel = { line1: unmask(model.line1, words).trim(), landmark: unmask(model.landmark, words).trim() };
  const address = { ...rules.address };
  if (intents.has('address')) {
    if (!address.line1 && /\d/.test(fromModel.line1) && fromModel.line1.length >= 5) address.line1 = fromModel.line1;
    if (!address.landmark && fromModel.landmark.length > 2) address.landmark = fromModel.landmark;
  } else if (address.line1 || address.landmark || address.pincode) {
    intents.add('address');
  }
  if (!address.line1 && !address.landmark && !address.pincode) intents.delete('address'); // it named the topic but gave nothing
  if (!intents.size) for (const intent of rules.intents) intents.add(intent); // the model saw nothing, the rules did
  if (rules.intents.has('opt_out')) intents.add('opt_out');
  if (rules.intents.has('discount')) intents.add('discount');

  // "Who won the match today?" names a day but asks for no delivery.
  const aboutDelivery = intents.has('want') || !(intents.has('off_topic') || intents.has('abuse'));
  return {
    language: detectLanguage(text) || (text.trim().split(/\s+/).length > 3 && model.language !== 'other' ? model.language : null),
    intents,
    day: aboutDelivery ? chooseDay(rules, pick(model.day), intents, shortAnswer) : null,
    slot: !aboutDelivery ? null : pick(model.slot) || (rules.day || pick(model.day) || shortAnswer ? rules.slot : null),
    address,
    returnReason: intents.has('refuse') ? (pick(model.return_reason) || rules.returnReason || 'changed_mind') : null,
    answer: intents.has('question') ? safeModelAnswer(model.answer, { codAmount: c.codAmount }) : null,
    by: 'model',
  };
}
