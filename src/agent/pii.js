// Keeps personal data out of model prompts and logs.
//
// Two levels:
//  - light: for ordinary messages. Removes phone numbers, emails, long numbers, the
//    customer's name and the address we have on file.
//  - address: for messages that may contain an address. Every word that is not in a small
//    list of ordinary chat words becomes a numbered token (<W1>, <N1>, <PIN1>). The model
//    can still say "line1 is <W1> <N1>, <W2>" and we put the real words back afterwards.

/** Hindi and Tamil digits to 0-9. */
export function asciiDigits(text) {
  return text.replace(/[\u0966-\u096F\u0BE6-\u0BEF]/g, (d) => {
    const code = d.charCodeAt(0);
    return String(code >= 0x0be6 ? code - 0x0be6 : code - 0x0966);
  });
}

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const PHONE = /(?:\+?91[\s-]?)?(?<!\d)[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
const LONG_NUMBER = /\d{3,}/g;
const NAME_INTRO = /((?:my name is|name is|mera naam|naam hai|मेरा नाम|என் பெயர்)\s+)([\p{L}\p{M}]+)/giu;

const ADDRESS_HINT =
  /\b(flat|house|plot|door|room|floor|block|tower|wing|villa|apartments?|apts?|society|road|rd|street|st|lane|gali|galli|cross|main|sector|phase|stage|nagar|colony|enclave|extension|layout|vihar|puram|chowk|bazaar|market|park|near|opposite|opp|behind|beside|landmark|pin\s?code|pin|address|pata|paas|makaan|makan|ghar ka number|house no)\b|पता|मकान|गली|के पास|के सामने|के पीछे|पिन|लैंडमार्क|रोड|नगर|कॉलोनी|सेक्टर|फ्लैट|முகவரி|தெரு|வீட்டு|அருகில்|பக்கத்தில்|எதிரில்|பின்கோடு|நகர்|சாலை|பிளாட்/iu;

export function looksLikeAddress(text, asked) {
  if (['address', 'line1', 'landmark', 'pincode'].includes(asked)) return true;
  const plain = asciiDigits(text);
  if (ADDRESS_HINT.test(plain)) return true;
  if (/(?<!\d)\d{5,7}(?!\d)/.test(plain)) return true;
  return /\b[a-z]{1,2}[-/]\d{1,4}\b|\b\d{1,4}[-/][a-z0-9]{1,4}\b/i.test(plain);
}

/** Words that say what the customer wants and can never identify a home. */
const CHAT_WORDS = new Set(
  `a about above actually add address after again all also am an and any are as ask at back bad be because been before being behind below beside between but buy by
  call came can cancel cannot cash change check close come confirm correct corrected could courier customer date day days deliver delivered delivery details did didn't different do does doesn't don't done down
  each enter evening every find first fix for friday from full get give given go going good got had has have he hello help here hi his home house how i i'll i'm if in incomplete incorrect is isn't it it's
  just keep know landmark last late later leave let like line location look made make me message mine missing mistake mobile monday money more morning move moved my name near nearby need new next no noon not note now number
  of off ok okay old on one online only open opposite or order ordered other our out package parcel pay payment phone pin pincode place please pls previous put reach ready received refund return right
  said same saturday see send sent she should sorry stop sunday sure take tell than thank thanks that the their them then there these they this thursday time to today tomorrow too tuesday
  up update updated upi us use very wait want was we wednesday were what when where which who why will with within won't work wrong yes yesterday you your zip afternoon free discount
  aa aaj aage aana aao aap aapka aapko aaya ab abhi achha accha agar andar apna aur baad baaju bahar baje band bas batao bhai bhaiya bhej bhejo bhi bilkul bolo chahiye chalega dal de dena deni dijiye do dobara dopahar ek galat ghar gaya ghalat
  ha haan haanji hai hain han ho hoga hoon hu hum isko iska ispe jao jaldi ji jo ka kal kar karna karo kar do ke khali ki kijiye ko koi kripya kya kyun le lena lo mat main mein mera mere meri mujhe na naam nahi nahin naya ne nhi number
  paas pass par parso pata pe pehle peeche phir phone please purana raha rahe sahi samne saamne se shaam sham subah tak teek tha theek thi thik to toh tum tumhara un usko wahan wahi wala wale wali woh yaha yahan yahi ye yeh
  enga enoda en inga illa illai irukku aama aam sari seri naalai naalaiku thappu mugavari pakkathula pakkathil arugil veedu ethirla pinnadi
  पता गलत है हैं हूँ हूं था थी थे का की के को में मैं मेरा मेरी मेरे हम आप आपका यह ये वह वो और या से पर भी ही तो नहीं नही मत ना हाँ हां जी सही ठीक कृपया माफ़ माफ कीजिए करें करो कर दीजिए दो दें भेज भेजिए भेजें आइए आ जाइए नया पुराना घर मकान नंबर नम्बर पिन कोड पिनकोड लैंडमार्क पास सामने पीछे बगल अब आज कल परसों सुबह दोपहर शाम बजे डिलीवरी पार्सल ऑर्डर मुझे चाहिए लिखा लिखिए सुधार बदल बदलें अधूरा
  முகவரி தவறு தவறானது சரி சரியான சரியானது ஆம் ஆமாம் இல்லை இது அது என் எனது என்னுடைய நான் நாங்கள் வீடு வீட்டு எண் பின்கோடு பின் கோடு அருகில் அருகே பக்கத்தில் எதிரில் பின்னால் லேண்ட்மார்க் மன்னிக்கவும் தயவுசெய்து புதிய பழைய மாற்றவும் மாற்றுங்கள் அனுப்புங்கள் வாருங்கள் நாளை மறுநாள் இன்று காலை மதியம் மாலை வேண்டும் வேண்டாம் டெலிவரி பார்சல் ஆர்டர் மற்றும் உள்ளது`
    .split(/\s+/)
    .filter(Boolean),
);

/** Reversible masking for messages that may hold an address. */
export function maskAddress(text) {
  const words = {};
  const counts = { W: 0, N: 0, PIN: 0 };
  const token = (kind, value) => {
    const name = `<${kind}${++counts[kind]}>`;
    words[name] = value;
    return name;
  };
  const source = asciiDigits(text).replace(EMAIL, '<EMAIL>').replace(PHONE, '<PHONE>');
  const masked = source.replace(/<(?:EMAIL|PHONE)>|(?<!\d)\d{3}\s\d{3}(?!\d)|[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}'’/-]*/gu, (word) => {
    if (word.startsWith('<')) return word;
    if (/^\d{5,7}$|^\d{3}\s\d{3}$/.test(word)) return token('PIN', word);
    if (/\d/.test(word)) return token('N', word);
    return CHAT_WORDS.has(word.toLowerCase().replace('’', "'")) ? word : token('W', word);
  });
  return { masked, words };
}

/** Puts the real words back into something the model returned. */
export function unmask(text, words) {
  return String(text || '').replace(/<(?:W|N|PIN)\d+>/g, (name) => words[name] ?? '');
}

/** One-way masking for ordinary messages. `known` holds values we already have on file. */
export function maskLight(text, known = {}) {
  let out = asciiDigits(text).replace(EMAIL, '<EMAIL>').replace(PHONE, '<PHONE>').replace(LONG_NUMBER, '<NUM>').replace(NAME_INTRO, '$1<NAME>');
  const names = String(known.name || '').split(/\s+/);
  const places = String(known.address?.line1 || '').split(/[\s,]+/).concat(String(known.address?.landmark || '').split(/[\s,]+/));
  for (const word of names) out = replaceWord(out, word, '<NAME>');
  for (const word of places) if (!CHAT_WORDS.has(word.toLowerCase())) out = replaceWord(out, word, '<ADDR>');
  return out;
}

function replaceWord(text, word, token) {
  if (word.length < 3) return text;
  const safe = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}<])${safe}(?![\\p{L}\\p{M}\\p{N}>])`, 'giu'), token);
}

export const maskPhone = (phone) => (phone ? `${String(phone).slice(0, 2)}••••••${String(phone).slice(-2)}` : '');
