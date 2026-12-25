// Reads a customer message without a model. Used for three things:
//  1. messages that must never depend on a model (STOP, a bare yes or no),
//  2. the address itself, which we do not send to a model,
//  3. everything, when the model is off or down.
import { asciiDigits } from './pii.js';

/** @typedef {{language:string|null, intents:Set<string>, day:string|null, slot:string|null, address:object, returnReason:string|null, answer?:string, by:string}} Reading */

// \b does not work for Hindi and Tamil, so "word" means "not touching another letter".
const words = (...list) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${list.join('|')})(?![\\p{L}\\p{M}])`, 'iu');
const any = (...patterns) => (text) => patterns.some((p) => p.test(text));

const bare = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const STOP_WHOLE = /^(please )?(stop|unsubscribe|opt out|stop (it|this|please|now|all|messages?|messaging|msgs?|texting|sms|chat)|स्टॉप|रोको|रुको|ஸ்டாப்|நிறுத்து|நிறுத்தவும்|நிறுத்துங்கள்)$/u;
const STOP_PHRASE = any(
  /\b(stop|quit)\b.{0,12}\b(messag\w*|msgs?|text(s|ing)?|sms|whatsapp\w*|contacting|send(ing)?|bhej\w*|karo|kar do)\b/i,
  /\b(do not|don'?t|dont|never)\b.{0,10}\b(message|msg|text|contact|whatsapp)\b/i,
  /\b(messages?|msgs?|bhejna|contact)\b.{0,10}\b(band|bandh|mat) (karo|kar do|kardo|kijiye|bhejo)\b/i,
  /\b(unsubscribe|opt[- ]?out|remove my number)\b/i,
  /(मैसेज|संदेश|मेसेज).{0,12}(बंद|मत)/u,
  /(மெசேஜ்|செய்தி)\S*.{0,14}(நிறுத்து|அனுப்பாதீர்|அனுப்ப வேண்டாம்)/u,
);

const YES = /^(ok(ay)?|yes|yeah|yep|ya|yup|sure|correct|right|confirm(ed)?|done|perfect|fine|go ahead|haa?n?|haan|haanji|ha|ji|ji haan?|sahi|thee?k|thik|bilkul|kar do|kardo|हाँ|हां|हा|जी|सही|ठीक|बिल्कुल|कर दीजिए|कर दो|ஆம்|ஆமாம்|ஆமா|சரி|ஓகே|aama?m?|sari|seri)( (ok(ay)?|yes|please|correct|right|sure|it is|thats? (right|correct)|that is (right|correct)|confirm(ed)?|go ahead|do it|book it|hai|he|h|ji|haan|bhai|bhaiya|sahi|thee?k|thik|bilkul|kar do|kardo|है|जी|सही|ठीक|कर दीजिए|कर दो|சரி|ஆம்|தான்|சரியானது|பண்ணுங்க|sari|seri|dhaan|thaan))*$/u;
const NO = /^(no|nope|nah|wrong|incorrect|not (correct|right)|nahi+n?|nai|galat|na|नहीं|नही|गलत|ना|இல்லை|தவறு|illa|illai|thappu)( (wrong|not (correct|right)|its wrong|that is wrong|thats wrong|galat|sahi nahi|hai|h|ji|sir|है|सही नहीं|गलत|தவறு|சரியில்லை|thappu))*$/u;

const PATTERNS = {
  abuse: any(
    words('idiots?', 'stupid', 'useless', 'fools?', 'bastards?', 'bloody', 'scam(mers?)?', 'cheaters?', 'frauds?', 'go to hell', 'get lost', 'shut up', 'worst (company|service)', 'nonsense', 'f+u+c+k\\w*', 'shit', 'rubbish'),
    words('bekaar', 'bekar', 'pagal', 'bewakoof ho', 'chutiya\\w*', 'chor', 'dimaag mat', 'dimag mat', 'dimaag kharab', 'dimag kharab', 'bakwas', 'bakwaas', 'nalayak', 'kamine', 'saale', 'gadhe', 'harami'),
    /बेकार हो|बेकार लोग|पागल|बेवकूफ़? हो|मूर्ख|बकवास|चोर|दिमाग़? (मत|खराब)|परेशान मत|नालायक|कमीने|साले|गधे/u,
    /பயனற்ற|முட்டாள்|தொல்லை|திருட|ஏமாற்று|மோசமான கம்பெனி|மோசமான நிறுவன|வெட்டி/u,
    words('muttaal\\w*', 'thollai', 'waste fellow'),
  ),
  discount: any(
    words('discounts?', 'refund\\w*', 'cash ?back', 'coupons?', 'offers?', 'compensation', 'free delivery', '\\d+ ?% off', '\\d+ percent', 'kam (karo|kar do)', 'sasta', 'price kam', 'paise wapas'),
    /छूट|डिस्काउंट|रिफ़?ंड|कैशबैक|पैसे वापस|कम कर/u,
    /தள்ளுபடி|ரீஃபண்ட்|பணத்தை திரும்ப|கேஷ்பேக்|குறைத்து|டிஸ்கவுண்ட்/u,
    words('thallupadi'),
  ),
  prepaid: any(
    words('upi', 'g ?pay', 'google pay', 'phone ?pe', 'paytm', 'pay online', 'online pay\\w*', 'online', 'payment link', 'pay (now|by|via|through|with)', 'credit card', 'debit card', 'net ?banking', 'prepaid', 'qr'),
    /ऑनलाइन|यूपीआई|पेमेंट लिंक|भुगतान (लिंक|कर)|कार्ड से/u,
    /ஆன்லைன|யுபிஐ|பேமெண்ட் லிங்க்|ஜிபே/u,
  ),
  refuse: any(
    words("(don'?t|do not|dont) (want|need)( it| this)?", 'not (interested|needed|required)', 'no longer (want|need)\\w*', "(never|didn'?t|did not|haven'?t|have not) (order|place|buy|book)\\w*", 'not my order', 'cancel( it| this| order| the order| my order)?', 'return (it|this|the)', 'send (it|this) back', 'take (it|this) back', '^return', 'rto'),
    words('nah?i+n? chah?iye', 'nahi+n? lena', 'order (hi )?nahi+n? (kiya|kia)', 'cancel (karo|kar do|kardo|kijiye|kar dijiye)', 'wapas (le|bhej|kar)\\w*', 'vapas (le|bhej|kar)\\w*', 'nahi mangwaya'),
    /नहीं चाहिए|नही चाहिए|ऑर्डर नहीं किया|(यह|ये) ऑर्डर नहीं|नहीं मंगवाया|रद्द|कैंसल|कैंसिल|वापस (ले|भेज|कर)|नहीं लेना/u,
    /வேண்டாம்|ஆர்டர் செய்யவில்லை|ஆர்டர் பண்ணல|ரத்து|திருப்பி அனுப்பு|கேன்சல்/u,
    words('venda+m?', 'order panna(la|villai)', 'cancel pannu\\w*', 'thiruppi anuppu\\w*'),
  ),
  want: any(
    words('want it', 'i want', 'need it', 'deliver( it)?', 'send (it|again)', 'bring', 'come', 'chahiye', 'bhej (do|dena|dijiye)', 'bhejo', 'bhej', 'le lunga', 'le lungi', 'aa ja(o|na|iye)', 'aana', 'le aana', 'le aao', 'reschedule', 're-?deliver', 're-?attempt', 'venum', 'vaanga', 'anuppunga', 'kondu vaanga'),
    /चाहिए|भेज (दो|दीजिए|दें|देना)|आ जाइए|आइए|ले लूँगा|ले लूंगा|ले आइए/u,
    /வேண்டும்|வாருங்கள்|வாங்க|அனுப்புங்கள்|கொண்டு வா/u,
  ),
  human: any(
    words('human', 'agent', 'customer care', 'representative', 'real person', 'manager', 'supervisor', 'call me', 'talk to (someone|a person|somebody)', 'help ?desk', 'baat kar(ao|wao|ni hai|na hai)', 'call kar(o|iye|na)', '^help'),
    /बात कर(ाओ|वाओ|नी है|ना है|ाइए)|कॉल कर|फ़ोन कर|कस्टमर केयर|मैनेजर/u,
    /பேச வேண்டும்|கால் பண்ணு|அழைக்கவும்|மேனேஜர்/u,
  ),
  sameAddress: any(
    words('same address', 'address is (right|correct|same|fine|ok)', '^same', 'address (sahi|same|theek) hai', 'wahi address'),
    /पता (सही|वही|ठीक) है|वही पता/u,
    /முகவரி சரி|அதே முகவரி/u,
  ),
  off_topic: any(
    words('match', 'cricket', 'ipl', 'score', 'movies?', 'films?', 'weather', 'mausam', 'election', 'jokes?', 'restaurant', '(good|accha|acha|best) phone', 'recommend', 'news'),
    /मैच|क्रिकेट|मौसम|फ़?िल्म|चुटकुला|चुनाव/u,
    /மேட்ச்|கிரிக்கெட்|வானிலை|படம்|தேர்தல்|ஜோக்/u,
  ),
  thanks: any(words('thanks?', 'thank you', 'thx', 'shukriya', 'dhanyava?a?d', 'nandri'), /धन्यवाद|शुक्रिया/u, /நன்றி/u),
  wrongAddress: any(
    words('(wrong|incorrect|incomplete|change( the| my)?|new|different|update( the| my)?) address', 'address (is|was) (wrong|incorrect|incomplete)', 'address (galat|change|badal)\\w*', 'galat (address|pata)', 'house (no|number) (is )?missing', 'ghar ka number'),
    /पता गलत|गलत पता|पता बदल|मकान नंबर/u,
    /முகவரி தவறு|தவறான முகவரி|முகவரியை மாற்ற/u,
  ),
};

const NO_LANDMARK = /^\W*(none|no|nahi+n?|nope|nothing|नहीं|नही|இல்லை|illa|illai)\W*$|\b(no|koi|any)\b.*\blandmark\b|landmark (nahi|nai|nothing|none|not)|लैंडमार्क नह|कोई नह|லேண்ட்மார்க்.{0,8}இல்லை|எதுவும் இல்லை/iu;

const DAYS = [
  ['in_3_days', any(words('(in|after) (3|three) days?', '(3|teen) din (baad|me|mein)', 'tarso', 'narso'), /(3|तीन) दिन|नरसों|तरसों/u, /மூன்று நாள்|3 நாள்/u)],
  ['day_after_tomorrow', any(words('day after tomorr?ow', 'the day after', 'day after tmrw', 'overmorrow', '(in|after) (2|two) days?', 'parson?', 'parsu', '(2|do) din (baad|me|mein)', 'naala[iy] ?ma[rn]u?naal', 'naalannaik+u', 'naalanaik+u', 'naalanniki'), /परसों|परसो|(2|दो) दिन/u, /நாளை மறு|நாளைக்கு மறு|நாளன்றைக்கு|நாளன்னைக்கு|நாளான்னிக்கு|(2|இரண்டு) நாள்/u)],
  ['tomorrow', any(words('tomorr?ow', 'tmrw', 'tmr', 'tomo', 'kal', 'next day', 'naala[iy]\\w*', 'nalaik?k?u?'), /(?<![\p{L}\p{M}])कल(?![\p{L}\p{M}])/u, /நாளை/u)],
  ['today', any(words('today', 'tonight', 'aaj', 'right now', 'innaik+u', 'inniki', 'indru'), /(?<![\p{L}\p{M}])आज(?![\p{L}\p{M}])/u, /இன்று|இன்னைக்கு|இன்றைக்கு|இன்னிக்கு/u)],
  ['monday', any(words('monday', 'mon', 'som(v|w)a+r'), /सोमवार/u, /திங்கள்|திங்கட்/u)],
  ['tuesday', any(words('tuesday', 'tue', 'mangalva+r', 'mangalwa+r'), /मंगलवार/u, /செவ்வாய்/u)],
  ['wednesday', any(words('wednesday', 'wed', 'budhva+r', 'budhwa+r'), /बुधवार/u, /புதன்/u)],
  ['thursday', any(words('thursday', 'thu', 'thurs', 'guruva+r', 'guruwa+r', 'brihaspativa+r'), /गुरुवार|बृहस्पति/u, /வியாழ/u)],
  ['friday', any(words('friday', 'fri', 'shukrava+r', 'shukrawa+r'), /शुक्रवार/u, /வெள்ளி/u)],
  ['saturday', any(words('saturday', 'sat', 'shaniva+r', 'shaniwa+r'), /शनिवार/u, /சனி/u)],
  ['sunday', any(words('sunday', 'ravi(v|w)a+r', 'itwa+r'), /रविवार|इतवार/u, /ஞாயி/u)],
  ['later', any(words('next (week|month)', 'after (a|one|two|1|2) weeks?', 'agle (hafte|mahine)'), /अगले (हफ्ते|हफ़्ते|महीने)/u, /அடுத்த (வாரம்|மாதம்)/u)],
];

/** Every day named in the text. "day after tomorrow" must not also count as "tomorrow". */
function daysIn(text) {
  const found = DAYS.filter(([, test]) => test(text)).map(([name]) => name);
  return found.includes('day_after_tomorrow') || found.includes('in_3_days') ? found.filter((name) => name !== 'tomorrow' || /\bnot (on )?tomorrow\b/i.test(text)) : found;
}

const SLOT_WORDS = [
  ['morning', any(words('morning', 'subah', 'savere', 'forenoon', 'before noon', 'kaala[iy]\\w*', 'kalaila'), /सुबह|सवेरे/u, /காலை/u)],
  ['afternoon', any(words('afternoon', 'after noon', 'noon', 'dopahar', 'dopeh?ar', 'dupahar', 'lunch\\w*', 'mad?hiyam\\w*'), /दोपहर/u, /மதிய|பிற்பகல்/u)],
  ['evening', any(words('evening', 'eve', 'shaa?m', 'sham', 'night', 'tonight', 'raat', 'saayan\\w*', 'saayang\\w*', 'maala[iy]\\w*'), /शाम|रात/u, /மாலை|சாயங்காலம்|சாயந்திரம்|இரவு/u)],
];

export function slotFromHour(text) {
  const match = /(?<!\d)(\d{1,2})(?:[:.]\d{2})?\s*(am|pm|a\.m\.|p\.m\.|baje|bje|बजे|மணி|mani|o'?clock)/iu.exec(text);
  if (!match) return null;
  let hour = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (hour > 23) return null;
  if (unit.startsWith('p') && hour < 12) hour += 12;
  else if (!unit.startsWith('a') && hour >= 1 && hour <= 7) hour += 12; // "5 baje" is never 5 in the morning for a courier
  if (hour < 12) return 'morning';
  return hour < 16 ? 'afternoon' : 'evening';
}

const HINGLISH = words('hai', 'hain', 'nahi+n?', 'kya', 'karo', 'kar', 'do', 'mera', 'mere', 'meri', 'mujhe', 'chahiye', 'haan', 'kal', 'parson?', 'aaj', 'subah', 'shaa?m', 'dopahar', 'bhej\\w*', 'ghar', 'galat', 'pata', 'tum', 'aap', 'toh', 'ke', 'ka', 'ki', 'se', 'mein', 'bhai\\w*', 'wapas', 'accha', 'theek', 'sahi', 'kaun', 'ho', 'tha', 'band', 'paas', 'abhi', 'pehle', 'karta', 'batao', 'haa+n?', 'haanji', 'thee?k', 'thik', 'nai', 'gaya', 'liya', 'diya', 'wala', 'hi', 'kaunsa', 'chahte', 'lena', 'dena', 'aana', 'zarurat', 'kisi', 'kuch', 'humne', 'maine', 'raha', 'rahi', 'bje', 'baje', 'subh', 'mandir', 'jaldi');
const TANGLISH = words('naala[iy]\\w*', 'venda+m?', 'venum', 'illa+[iy]?', 'enna', 'sari', 'seri', 'aama?m', 'anuppu\\w*', 'vaanga', 'naan', 'irukk?\\w*', 'veetla', 'veedu', 'kaala[iy]\\w*', 'maala[iy]\\w*', 'pannu\\w*', 'mugavari', 'venam', 'enakku', 'enoda', 'marunaal', 'thevai', 'theriya\\w*', 'pakkathula', 'arugil', 'romba', 'epo', 'eppo', 'yaaru', 'panam', 'kaasu');
const OTHER_SCRIPTS = /[\u0980-\u0A7F\u0A80-\u0B7F\u0C00-\u0D7F\u0600-\u06FF]/;

const ENGLISH = words('it', 'my', 'please', 'i', 'you', 'your', 'was', 'and', 'of', 'for', 'not', 'with', 'this', 'that', 'at', 'can', 'will', 'we', "don'?t", 'what', 'are', 'want', 'where', 'who', 'when', 'how', 'send', 'near', 'wrong', 'deliver', 'tomorrow', 'today');
const SHARED = new Set(['do', 'ho', 'se', 'band', 'ki', 'ka', 'the', 'to', 'is', 'main', 'ke', 'ha', 'ji', 'h']);

/** Language of the message, or null when it does not show one ("ok", "560038", a street name). */
export function detectLanguage(text) {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (OTHER_SCRIPTS.test(text)) return 'other';
  const letters = text.toLowerCase().match(/[a-z']+/g) || [];
  const tamil = letters.filter((word) => TANGLISH.test(word)).length;
  const hindi = letters.filter((word) => HINGLISH.test(word) && !SHARED.has(word)).length;
  const english = letters.filter((word) => ENGLISH.test(word)).length;
  if (tamil && tamil >= hindi) return 'ta';
  if (hindi && hindi >= english) return 'hinglish';
  if (/^\W*(ha|haa|ji|thik h|bhej do|kar do|band karo)\b/i.test(text)) return 'hinglish';
  return english ? 'en' : null;
}

export function isStop(text) {
  return STOP_WHOLE.test(bare(text));
}

/** 'confirm', 'deny' or null, only when the whole message is a yes or a no. */
export function bareAnswer(text) {
  const plain = bare(text);
  if (/^(👍|✅|👌|🙏)+$/u.test(text.trim())) return 'confirm';
  if (YES.test(plain)) return 'confirm';
  if (NO.test(plain)) return 'deny';
  return null;
}

/** @returns {Reading} */
export function readByRules(text, asked = null) {
  const plain = asciiDigits(text);
  const intents = new Set();
  const answer = bareAnswer(plain);
  if (answer) intents.add(answer);
  if (isStop(plain) || STOP_PHRASE(plain)) intents.add('opt_out');
  for (const [intent, test] of Object.entries(PATTERNS)) if (test(plain)) intents.add(intent);

  // "kal ghar pe nahi tha" means yesterday, so drop that clause before looking for a day.
  const future = plain.replace(/(?:\bkal\b[^,.;]*?\b(?:tha|thi|the|gaya|aaya)\b)|(?:कल[^,।.;]*?(?:था|थी|थे|गया))/giu, ' ');
  const days = daysIn(future);
  const chat = intents.has('off_topic') && !intents.has('want');
  const day = chat ? null : explicitDate(future) || days[0];
  const slot = chat ? null : SLOT_WORDS.find(([, test]) => test(future))?.[0] || slotFromHour(future);

  const noLandmark = asked === 'landmark' && NO_LANDMARK.test(plain);
  const address = parseAddress(plain, asked);
  if (noLandmark) {
    delete address.landmark;
    intents.add('noLandmark');
    intents.delete('deny');
  }
  if (address.line1 || address.landmark || address.pincode) intents.add('address');
  if (intents.has('refuse') && /\b(don'?t|do not) (want|need) (a |any )?(discount|refund|offer)/i.test(plain)) intents.delete('refuse');
  if (intents.has('sameAddress')) intents.delete('address');

  const returnReason = !intents.has('refuse')
    ? null
    : /never|didn'?t|did not|not my order|order (hi )?nah?i|ऑर्डर नह|नहीं मंगवाया|ஆர்டர் செய்யவில்லை|ஆர்டர் பண்ணல|order panna/iu.test(plain)
      ? 'not_ordered'
      : 'changed_mind';
  return { language: detectLanguage(plain), intents, day: day || null, daysNamed: days.length, slot: slot || null, address, returnReason, by: 'rules' };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function explicitDate(text) {
  const match = /(?<!\d)(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/i.exec(text) || null;
  if (!match) return null;
  const month = MONTHS.indexOf(match[2].toLowerCase()) + 1;
  const now = new Date(Date.now() + 5.5 * 3600_000);
  const year = now.getUTCFullYear() + (month < now.getUTCMonth() + 1 ? 1 : 0); // "2 Jan" said in December
  return `${year}-${String(month).padStart(2, '0')}-${match[1].padStart(2, '0')}`;
}

// --- address -------------------------------------------------------------------------

const PIN_WORD = '(?:pin\\s*code|pincode|pin|zip(?:\\s*code)?|postal code|पिन\\s*कोड|पिनकोड|पिन|பின்\\s*கோடு|பின்கோடு|பின்)';
const PIN_WITH_WORD = new RegExp(`[\\s,;.(-]*(?:and\\s+|aur\\s+|और\\s+|மற்றும்\\s+)?(?:my\\s+|the\\s+|correct\\s+|sahi\\s+|सही\\s+)*${PIN_WORD}\\s*(?:is|hai|है|no\\.?|number|:|-|=)*\\s*(\\d{3}\\s?\\d{3}|\\d{3,8})(?!\\d)(?:\\s*(?:hai|है))?\\)?`, 'iu');
const PIN_ALONE = new RegExp(`[\\s,;.(-]*(?<!\\d)(\\d{3}\\s\\d{3}|\\d{5,7})(?!\\d)(?:\\s*${PIN_WORD})?(?:\\s*(?:hai|है))?\\)?`, 'iu');

const BEFORE_PLACE = /[\s,;(-]*(?:and\s+|aur\s+|और\s+|the\s+)?(?<![\p{L}\p{M}])(landmark(?:\s+(?:is|hai|:))?|लैंडमार्क|லேண்ட்மார்க்|near(?:\s*by|\s+to)?|opposite(?:\s+to)?|opp\.?|behind|beside|next to|in front of|adjacent to)\s*[:-]?\s*([^,.;।\n]+)/iu;
const AFTER_PLACE = /(?:^|[,;.।]\s*)([^,;.।\n]+?)\s*(?:(?:ke|k)\s+(paas|pass|samne|saamne|peeche|piche|bagal|baju)(?:\s+(?:mein|me))?|के\s+(पास|सामने|पीछे|बगल)(?:\s+में)?|(அருகில்|அருகே|பக்கத்தில்|எதிரில்|எதிரே|பின்னால்)|(pakkathula|pakkathil|arugil|kitta|ethirla|pinnadi))(?:\s+(?:hai|है|உள்ளது|irukku))?/iu;
const KEEP_RELATION = /^(opp|behind|beside|in front)/i;

const LEAD_IN = /^.*?(?:(?:full|correct|new|right|sahi|naya|mera|my)?\s*(?:address|pata)\s*(?:is|hai|:|-)+|\bit'?s?\s+is\b|\bit is\b|\bit's\b|(?:सही|नया|मेरा|पूरा)?\s*पता\s*(?:है|:|-)+|(?:சரியான|புதிய|என்)?\s*முகவரி\s*(?::|-|(?=[^,]*\d))+|^(?:sorry|actually|yes|no|haan|nahi|ok(?:ay)?|please)[\s,]+)\s*/iu;
const NOT_A_PLACE = /^(?:(?:please|deliver|send|come|it|to|at|is|the|my|new|correct|sahi|address|hai|है|and|aur|ok|yes|haan|sorry|मेरा|पता|सही|முகவரி|தவறு|sorry it is|मकान|house|no|number|missing|wrong|galat|incomplete|गलत|kar|karo|change|update|mera|pata)[\s,.:]*)+$/iu;

/**
 * Pulls house and street, landmark and pincode out of a message on our own machine.
 * `asked` lets a short reply count as the thing we just asked for.
 */
export function parseAddress(text, asked = null) {
  let rest = ` ${asciiDigits(text).replace(/\s+/g, ' ').trim()} `.replace(/\b(no|st|rd|opp|apt|dr|mr|mrs)\.\s/gi, '$1 ');
  const out = {};

  const pin = PIN_WITH_WORD.exec(rest) || PIN_ALONE.exec(rest) || (asked === 'pincode' && /[\s,]*(?<!\d)(\d{3,8})(?!\d)/.exec(rest));
  if (pin && !/^[6-9]\d{9}$/.test(pin[1])) {
    out.pincode = pin[1].replace(/\s/g, '');
    rest = rest.replace(pin[0], ' ');
  }

  const before = BEFORE_PLACE.exec(rest);
  const after = before ? null : AFTER_PLACE.exec(rest);
  if (before) {
    const relation = KEEP_RELATION.test(before[1]) ? `${capital(before[1].replace(/^opp\.?$/i, 'opposite'))} ` : '';
    out.landmark = tidy(relation + before[2]);
    rest = rest.replace(before[0], ' ');
  } else if (after) {
    out.landmark = tidy(after[1].replace(LEAD_IN, ''));
    rest = rest.replace(after[0], ' ');
  }

  const line1 = bestLine(rest);
  if (line1) out.line1 = line1;
  else if (asked === 'landmark' && !out.landmark && !out.pincode) {
    const whole = tidy(rest);
    if (whole.length > 2 && whole.split(' ').length <= 8 && !NOT_A_PLACE.test(whole) && !bareAnswer(whole)) out.landmark = whole;
  }
  // "near SBI ATM" as the answer to "house number?" is still only a landmark.
  if (asked === 'landmark' && out.line1 && !out.landmark && !out.pincode) {
    out.landmark = out.line1;
    delete out.line1;
  }
  return out;
}

/** The sentence that looks most like a street address: it must hold a number and a name. */
function bestLine(rest) {
  const parts = rest.split(/[.!?।\n]+\s+|[।\n]/).map((part) => tidy(part.replace(LEAD_IN, '')));
  const scored = parts
    .filter((part) => /\d/.test(part) && /[\p{L}\p{M}]{3,}/u.test(part) && !NOT_A_PLACE.test(part))
    .filter((part) => !/\d\s*(am|pm|baje|bje|बजे|மணி|days?|din|%|percent|rs|rupees)(?![\p{L}\p{M}])/iu.test(part))
    .map((part) => ({ part, score: (part.match(/,/g) || []).length * 2 + (part.match(/\d+/g) || []).length }))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best) return null;
  const strong = best.score >= 2 || /\b(flat|house|plot|door|road|street|nagar|colony|sector|lane|cross|apartments?|block|floor|gali|h\.?no|villa|society|enclave|extension|layout|main)\b|[a-z]-?\d/iu.test(best.part);
  return strong && best.part.length >= 5 ? best.part : null;
}

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
const tidy = (text) =>
  text
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/(,\s*)+/g, ', ')
    .replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, '')
    .replace(/\s+(hai|है|please|ok)$/iu, '')
    .replace(/^(?:the|a|it is|its)\s+/i, '');
