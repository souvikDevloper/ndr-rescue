// Every sentence the agent can say, in four languages. The model writes none of these,
// so no reply can promise money back, invent a date, or claim a write that did not happen.
import { sayDate } from './dates.js';

const SLOT = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hinglish: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
  hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
  ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
};
export const LANGUAGES = Object.keys(SLOT);

const when = (date, slot, lang) => `${sayDate(date, lang)}, ${SLOT[lang][slot]}`;
const place = (a) => [a.line1, a.landmark && `(${a.landmark})`, `${a.city} ${a.pincode}`].filter(Boolean).join(', ').replace(', (', ' (');

const HELLO = {
  formal: { en: 'Hello', hinglish: 'Namaste', hi: 'नमस्ते', ta: 'வணக்கம்' },
  friendly: { en: 'Hi', hinglish: 'Hi', hi: 'नमस्ते', ta: 'வணக்கம்' },
  playful: { en: 'Hey', hinglish: 'Hey', hi: 'नमस्ते', ta: 'வணக்கம்' },
};
const WAVE = { formal: '', friendly: '', playful: ' 👋' };

const T = {
  intro: {
    en: (p) => `${p.hello} ${p.name}${p.wave}, this is Dellivery, delivering your ${p.brand} order (${p.item}, ₹${p.cod} cash on delivery).`,
    hinglish: (p) => `${p.hello} ${p.name}${p.wave}, hum Dellivery se hain, aapke ${p.brand} order ke baare mein (${p.item}, ₹${p.cod} cash on delivery).`,
    hi: (p) => `${p.hello} ${p.name}${p.wave}, हम Dellivery से हैं, आपके ${p.brand} ऑर्डर के बारे में (${p.item}, ₹${p.cod} कैश ऑन डिलीवरी)।`,
    ta: (p) => `${p.hello} ${p.name}${p.wave}, நாங்கள் Dellivery. உங்கள் ${p.brand} ஆர்டர் பற்றி (${p.item}, ₹${p.cod} கேஷ் ஆன் டெலிவரி).`,
  },
  open_CUSTOMER_NOT_REACHABLE: {
    en: (p) => `Our courier came but could not reach you. Do you still want it? Tell me the day (up to ${p.last}, no Sundays) and morning, afternoon or evening.`,
    hinglish: (p) => `Hamara courier aaya tha par aapse baat nahi ho payi. Kya aapko parcel chahiye? Din batayein (${p.last} tak, Sunday nahi) aur subah, dopahar ya shaam.`,
    hi: (p) => `हमारा कूरियर आया था, पर आपसे संपर्क नहीं हो पाया। क्या आपको पार्सल चाहिए? दिन बताइए (${p.last} तक, रविवार नहीं) और सुबह, दोपहर या शाम।`,
    ta: (p) => `எங்கள் கூரியர் வந்தபோது உங்களைத் தொடர்புகொள்ள முடியவில்லை. பார்சல் வேண்டுமா? எந்த நாள் (${p.last} வரை, ஞாயிறு இல்லை), காலை, மதியம் அல்லது மாலை என்று சொல்லுங்கள்.`,
  },
  open_FUTURE_DELIVERY_REQUESTED: {
    en: (p) => `You asked us to come later. Which day suits you (up to ${p.last}, no Sundays): morning, afternoon or evening?`,
    hinglish: (p) => `Aapne baad mein delivery ke liye kaha tha. Kaunsa din theek rahega (${p.last} tak, Sunday nahi): subah, dopahar ya shaam?`,
    hi: (p) => `आपने बाद में डिलीवरी के लिए कहा था। कौन सा दिन ठीक रहेगा (${p.last} तक, रविवार नहीं): सुबह, दोपहर या शाम?`,
    ta: (p) => `பிறகு வரும்படி சொன்னீர்கள். எந்த நாள் வசதி (${p.last} வரை, ஞாயிறு இல்லை): காலை, மதியம் அல்லது மாலை?`,
  },
  open_COD_NOT_READY: {
    en: (p) => `The cash was not ready when our courier came. You can pay online instead (we send a payment link), or keep cash and tell me a day up to ${p.last}. Which do you prefer?`,
    hinglish: (p) => `Jab courier aaya tab cash ready nahi tha. Aap online pay kar sakte hain (hum payment link bhejenge), ya cash hi rakhein aur ${p.last} tak ka din batayein. Kya theek rahega?`,
    hi: (p) => `जब कूरियर आया तब नकद तैयार नहीं था। आप ऑनलाइन भुगतान कर सकते हैं (हम पेमेंट लिंक भेजेंगे), या नकद रखें और ${p.last} तक का दिन बताइए। क्या ठीक रहेगा?`,
    ta: (p) => `கூரியர் வந்தபோது பணம் தயாராக இல்லை. ஆன்லைனில் செலுத்தலாம் (பேமெண்ட் லிங்க் அனுப்புவோம்), அல்லது பணமாகவே கொடுக்க ${p.last} வரை ஒரு நாள் சொல்லுங்கள். எது வசதி?`,
  },
  open_CUSTOMER_REFUSED: {
    en: () => `Our courier noted that the parcel was refused or not ordered. Do you still want it? If yes, tell me a day. If not, say so and we will return it.`,
    hinglish: () => `Courier ne likha hai ki parcel lene se mana kiya gaya ya order nahi kiya tha. Kya aapko yeh chahiye? Haan to din batayein. Nahi to bata dein, hum wapas bhej denge.`,
    hi: () => `कूरियर ने लिखा है कि पार्सल लेने से मना किया गया या ऑर्डर नहीं किया था। क्या आपको यह चाहिए? हाँ, तो दिन बताइए। नहीं, तो बता दीजिए, हम वापस भेज देंगे।`,
    ta: () => `பார்சல் மறுக்கப்பட்டது அல்லது ஆர்டர் செய்யப்படவில்லை என்று கூரியர் குறித்துள்ளார். இது உங்களுக்கு வேண்டுமா? வேண்டும் என்றால் ஒரு நாள் சொல்லுங்கள். வேண்டாம் என்றால் சொல்லுங்கள், திருப்பி அனுப்பிவிடுவோம்.`,
  },
  open_ADDRESS_ISSUE: {
    en: (p) => `Our courier could not find your address. ${p.ask}`,
    hinglish: (p) => `Courier ko aapka address nahi mila. ${p.ask}`,
    hi: (p) => `कूरियर को आपका पता नहीं मिला। ${p.ask}`,
    ta: (p) => `கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. ${p.ask}`,
  },
  stop_line: {
    en: () => 'Reply STOP to stop these messages.',
    hinglish: () => 'Messages band karne ke liye STOP likhein.',
    hi: () => 'संदेश बंद करने के लिए STOP लिखें।',
    ta: () => 'செய்திகளை நிறுத்த STOP என்று அனுப்புங்கள்.',
  },
  any_language: { en: () => 'You can reply in English, हिंदी or தமிழ்.', hinglish: () => '', hi: () => '', ta: () => '' },

  ask_address: {
    en: () => 'Please send the house number and street, a nearby landmark, and the 6-digit pincode.',
    hinglish: () => 'Please ghar ka number aur street, paas ka landmark, aur 6 digit ka pincode bhejein.',
    hi: () => 'कृपया मकान नंबर और गली, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजिए।',
    ta: () => 'வீட்டு எண் மற்றும் தெரு, அருகிலுள்ள லேண்ட்மார்க், 6 இலக்க பின்கோடு ஆகியவற்றை அனுப்புங்கள்.',
  },
  ask_line1: {
    en: () => 'What is the house or flat number and the street?',
    hinglish: () => 'Ghar ya flat number aur street kya hai?',
    hi: () => 'मकान या फ्लैट नंबर और गली क्या है?',
    ta: () => 'வீடு அல்லது பிளாட் எண் மற்றும் தெரு என்ன?',
  },
  ask_landmark: {
    en: () => 'Which landmark is near your address? For example a shop, school or temple. If there is none, reply NONE.',
    hinglish: () => 'Aapke address ke paas kaunsa landmark hai? Jaise koi dukaan, school ya mandir. Agar nahi hai to NONE likhein.',
    hi: () => 'आपके पते के पास कौन सा लैंडमार्क है? जैसे कोई दुकान, स्कूल या मंदिर। अगर नहीं है तो NONE लिखें।',
    ta: () => 'உங்கள் முகவரிக்கு அருகில் என்ன லேண்ட்மார்க் உள்ளது? கடை, பள்ளி அல்லது கோயில் போன்றவை. இல்லையென்றால் NONE என்று அனுப்புங்கள்.',
  },
  ask_pincode: {
    en: () => 'What is the 6-digit pincode?',
    hinglish: () => '6 digit ka pincode kya hai?',
    hi: () => '6 अंकों का पिनकोड क्या है?',
    ta: () => '6 இலக்க பின்கோடு என்ன?',
  },
  bad_pincode: {
    en: (p) => `The pincode ${p.pincode} does not look right. An Indian pincode has 6 digits. Please check and send it again.`,
    hinglish: (p) => `Pincode ${p.pincode} sahi nahi lag raha. Pincode 6 digit ka hota hai. Please check karke dobara bhejein.`,
    hi: (p) => `पिनकोड ${p.pincode} सही नहीं लग रहा। पिनकोड 6 अंकों का होता है। कृपया जाँचकर दोबारा भेजिए।`,
    ta: (p) => `பின்கோடு ${p.pincode} சரியாக இல்லை. பின்கோடு 6 இலக்கங்கள் கொண்டது. சரிபார்த்து மீண்டும் அனுப்புங்கள்.`,
  },
  no_service: {
    en: (p) => `Sorry, we do not deliver to pincode ${p.pincode}. Please send another pincode where someone can receive the parcel, or tell me to return it.`,
    hinglish: (p) => `Sorry, pincode ${p.pincode} par hamari delivery nahi hai. Koi doosra pincode bhejein jahan parcel mil sake, ya bolein to wapas bhej dein.`,
    hi: (p) => `माफ़ कीजिए, पिनकोड ${p.pincode} पर हमारी डिलीवरी नहीं है। कोई दूसरा पिनकोड भेजिए जहाँ पार्सल मिल सके, या कहिए तो वापस भेज दें।`,
    ta: (p) => `மன்னிக்கவும், ${p.pincode} பின்கோடுக்கு எங்கள் டெலிவரி இல்லை. பார்சலைப் பெறக்கூடிய வேறு பின்கோடு அனுப்புங்கள், அல்லது திருப்பி அனுப்பச் சொல்லுங்கள்.`,
  },

  ask_when: {
    en: (p) => `Which day should we deliver (up to ${p.last}, no Sundays): morning, afternoon or evening?`,
    hinglish: (p) => `Kis din deliver karein (${p.last} tak, Sunday nahi): subah, dopahar ya shaam?`,
    hi: (p) => `किस दिन डिलीवर करें (${p.last} तक, रविवार नहीं): सुबह, दोपहर या शाम?`,
    ta: (p) => `எந்த நாள் டெலிவரி செய்யலாம் (${p.last} வரை, ஞாயிறு இல்லை): காலை, மதியம் அல்லது மாலை?`,
  },
  ask_slot: {
    en: (p) => `${p.date}: morning, afternoon or evening?`,
    hinglish: (p) => `${p.date}: subah, dopahar ya shaam?`,
    hi: (p) => `${p.date}: सुबह, दोपहर या शाम?`,
    ta: (p) => `${p.date}: காலை, மதியம் அல்லது மாலை?`,
  },
  why_sunday: {
    en: () => 'We do not deliver on Sundays.',
    hinglish: () => 'Sunday ko delivery nahi hoti.',
    hi: () => 'रविवार को डिलीवरी नहीं होती।',
    ta: () => 'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.',
  },
  why_too_far: {
    en: (p) => `We can hold the parcel only up to ${p.last}.`,
    hinglish: (p) => `Hum parcel sirf ${p.last} tak rakh sakte hain.`,
    hi: (p) => `हम पार्सल केवल ${p.last} तक रख सकते हैं।`,
    ta: (p) => `பார்சலை ${p.last} வரை மட்டுமே வைத்திருக்க முடியும்.`,
  },
  why_past: { en: () => 'That day is already over.', hinglish: () => 'Woh din nikal chuka hai.', hi: () => 'वह दिन निकल चुका है।', ta: () => 'அந்த நாள் முடிந்துவிட்டது.' },
  why_slot_over: {
    en: () => 'It is too late for that slot today.',
    hinglish: () => 'Aaj us slot ke liye der ho chuki hai.',
    hi: () => 'आज उस समय के लिए देर हो चुकी है।',
    ta: () => 'இன்று அந்த நேரத்திற்கு தாமதமாகிவிட்டது.',
  },

  confirm: {
    en: (p) => `Please check:\n${p.lines}\nIs this right? Reply YES to confirm.`,
    hinglish: (p) => `Please check karein:\n${p.lines}\nKya yeh sahi hai? Confirm karne ke liye HAAN likhein.`,
    hi: (p) => `कृपया जाँच लें:\n${p.lines}\nक्या यह सही है? पक्का करने के लिए हाँ लिखें।`,
    ta: (p) => `சரிபார்க்கவும்:\n${p.lines}\nஇது சரியா? உறுதிசெய்ய ஆம் என்று அனுப்புங்கள்.`,
  },
  line_slot: {
    en: (p) => `• Delivery: ${p.when}`,
    hinglish: (p) => `• Delivery: ${p.when}`,
    hi: (p) => `• डिलीवरी: ${p.when}`,
    ta: (p) => `• டெலிவரி: ${p.when}`,
  },
  line_address: { en: (p) => `• Address: ${p.place}`, hinglish: (p) => `• Address: ${p.place}`, hi: (p) => `• पता: ${p.place}`, ta: (p) => `• முகவரி: ${p.place}` },
  line_prepaid: {
    en: (p) => `• Payment: ₹${p.cod} online by payment link, instead of cash`,
    hinglish: (p) => `• Payment: cash ki jagah ₹${p.cod} online, payment link se`,
    hi: (p) => `• भुगतान: नकद की जगह ₹${p.cod} ऑनलाइन, पेमेंट लिंक से`,
    ta: (p) => `• கட்டணம்: பணத்திற்குப் பதில் ₹${p.cod} ஆன்லைனில், பேமெண்ட் லிங்க் மூலம்`,
  },
  confirm_rto: {
    en: (p) => `Understood. Someone at home may have ordered it from ${p.brand}, so I want to be sure: shall we cancel the delivery and return the parcel? Reply YES to return it.`,
    hinglish: (p) => `Samajh gaye. Ho sakta hai ghar mein kisi ne ${p.brand} se order kiya ho, isliye pooch rahe hain: kya hum delivery cancel karke parcel wapas bhej dein? Wapas bhejne ke liye HAAN likhein.`,
    hi: (p) => `समझ गए। हो सकता है घर में किसी ने ${p.brand} से ऑर्डर किया हो, इसलिए पूछ रहे हैं: क्या हम डिलीवरी रद्द करके पार्सल वापस भेज दें? वापस भेजने के लिए हाँ लिखें।`,
    ta: (p) => `புரிந்தது. வீட்டில் வேறு யாராவது ${p.brand} இல் ஆர்டர் செய்திருக்கலாம், அதனால் கேட்கிறோம்: டெலிவரியை ரத்து செய்து பார்சலைத் திருப்பி அனுப்பலாமா? திருப்பி அனுப்ப ஆம் என்று அனுப்புங்கள்.`,
  },
  confirm_rto_changed: {
    en: () => 'Understood. Shall we cancel the delivery and return the parcel? Reply YES to return it.',
    hinglish: () => 'Samajh gaye. Kya hum delivery cancel karke parcel wapas bhej dein? Wapas bhejne ke liye HAAN likhein.',
    hi: () => 'समझ गए। क्या हम डिलीवरी रद्द करके पार्सल वापस भेज दें? वापस भेजने के लिए हाँ लिखें।',
    ta: () => 'புரிந்தது. டெலிவரியை ரத்து செய்து பார்சலைத் திருப்பி அனுப்பலாமா? திருப்பி அனுப்ப ஆம் என்று அனுப்புங்கள்.',
  },
  what_to_change: {
    en: () => 'No problem. What should I change?',
    hinglish: () => 'Koi baat nahi. Kya badalna hai?',
    hi: () => 'कोई बात नहीं। क्या बदलना है?',
    ta: () => 'பரவாயில்லை. எதை மாற்ற வேண்டும்?',
  },

  done_slot: {
    en: (p) => `Done. Your delivery is booked for ${p.when}.`,
    hinglish: (p) => `Ho gaya. Aapki delivery ${p.when} ke liye book ho gayi hai.`,
    hi: (p) => `हो गया। आपकी डिलीवरी ${p.when} के लिए बुक हो गई है।`,
    ta: (p) => `முடிந்தது. உங்கள் டெலிவரி ${p.when} பதிவு செய்யப்பட்டது.`,
  },
  done_address: {
    en: (p) => `Your address is updated: ${p.place}.`,
    hinglish: (p) => `Aapka address update ho gaya: ${p.place}.`,
    hi: (p) => `आपका पता अपडेट हो गया: ${p.place}।`,
    ta: (p) => `உங்கள் முகவரி புதுப்பிக்கப்பட்டது: ${p.place}.`,
  },
  done_prepaid: {
    en: (p) => `Your order is switched to online payment. Pay ₹${p.cod} here: ${p.link}\nWe never ask for your PIN, OTP or card number in this chat.`,
    hinglish: (p) => `Aapka order online payment par badal gaya hai. ₹${p.cod} yahan pay karein: ${p.link}\nHum chat mein kabhi PIN, OTP ya card number nahi maangte.`,
    hi: (p) => `आपका ऑर्डर ऑनलाइन भुगतान पर बदल गया है। ₹${p.cod} यहाँ भुगतान करें: ${p.link}\nहम चैट में कभी PIN, OTP या कार्ड नंबर नहीं माँगते।`,
    ta: (p) => `உங்கள் ஆர்டர் ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது. ₹${p.cod} இங்கே செலுத்துங்கள்: ${p.link}\nஇந்த சாட்டில் PIN, OTP அல்லது கார்டு எண்ணை நாங்கள் கேட்கமாட்டோம்.`,
  },
  done_rto: {
    en: (p) => `Done. The delivery is cancelled and the parcel will go back to ${p.brand}. You do not need to do anything.`,
    hinglish: (p) => `Ho gaya. Delivery cancel kar di hai aur parcel ${p.brand} ko wapas jayega. Aapko kuch karne ki zaroorat nahi.`,
    hi: (p) => `हो गया। डिलीवरी रद्द कर दी गई है और पार्सल ${p.brand} को वापस जाएगा। आपको कुछ करने की ज़रूरत नहीं।`,
    ta: (p) => `முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது, பார்சல் ${p.brand}க்கு திரும்பிச் செல்லும். நீங்கள் எதுவும் செய்ய வேண்டியதில்லை.`,
  },
  still_saving: {
    en: () => 'I have noted this. Our system is slow right now, so it is not saved yet. I will message you here as soon as it is.',
    hinglish: () => 'Humne note kar liya hai. Abhi system slow hai, isliye save nahi hua. Hote hi yahin message karenge.',
    hi: () => 'हमने नोट कर लिया है। अभी सिस्टम धीमा है, इसलिए सेव नहीं हुआ। होते ही यहीं संदेश भेजेंगे।',
    ta: () => 'குறித்துக்கொண்டோம். இப்போது சிஸ்டம் மெதுவாக உள்ளதால் இன்னும் சேமிக்கப்படவில்லை. சேமித்தவுடன் இங்கே தெரிவிப்போம்.',
  },
  already_booked: {
    en: (p) => `Your delivery is already booked for ${p.when}.`,
    hinglish: (p) => `Aapki delivery pehle se ${p.when} ke liye book hai.`,
    hi: (p) => `आपकी डिलीवरी पहले से ${p.when} के लिए बुक है।`,
    ta: (p) => `உங்கள் டெலிவரி ஏற்கனவே ${p.when} பதிவு செய்யப்பட்டுள்ளது.`,
  },
  change_by_desk: {
    en: (p) => `Your delivery is booked for ${p.when}. A booked slot can only be changed by our desk team, so I have passed your request to them. They will reply here.`,
    hinglish: (p) => `Aapki delivery ${p.when} ke liye book hai. Book kiya hua slot sirf hamari desk team badal sakti hai, humne aapki request unhe de di hai. Woh yahin reply karenge.`,
    hi: (p) => `आपकी डिलीवरी ${p.when} के लिए बुक है। बुक किया हुआ समय केवल हमारी डेस्क टीम बदल सकती है, हमने आपका अनुरोध उन्हें दे दिया है। वे यहीं जवाब देंगे।`,
    ta: (p) => `உங்கள் டெலிவரி ${p.when} பதிவு செய்யப்பட்டுள்ளது. பதிவு செய்த நேரத்தை எங்கள் டெஸ்க் குழு மட்டுமே மாற்ற முடியும், உங்கள் கோரிக்கையை அவர்களிடம் கொடுத்துள்ளோம். அவர்கள் இங்கே பதிலளிப்பார்கள்.`,
  },
  returning: {
    en: (p) => `This parcel is already marked to go back to ${p.brand}. I have asked our desk team to check if it can still be stopped. They will reply here.`,
    hinglish: (p) => `Yeh parcel ${p.brand} ko wapas bhejne ke liye mark ho chuka hai. Humne desk team se poocha hai ki kya ise roka ja sakta hai. Woh yahin reply karenge.`,
    hi: (p) => `यह पार्सल ${p.brand} को वापस भेजने के लिए मार्क हो चुका है। हमने डेस्क टीम से पूछा है कि क्या इसे रोका जा सकता है। वे यहीं जवाब देंगे।`,
    ta: (p) => `இந்த பார்சல் ஏற்கனவே ${p.brand}க்கு திருப்பி அனுப்ப குறிக்கப்பட்டுள்ளது. நிறுத்த முடியுமா என்று டெஸ்க் குழுவிடம் கேட்டுள்ளோம். அவர்கள் இங்கே பதிலளிப்பார்கள்.`,
  },

  no_money: {
    en: () => 'I am not able to offer any discount or refund.',
    hinglish: () => 'Hum koi discount ya refund nahi de sakte.',
    hi: () => 'हम कोई छूट या रिफंड नहीं दे सकते।',
    ta: () => 'தள்ளுபடி அல்லது பணத்தைத் திரும்ப வழங்க எங்களால் முடியாது.',
  },
  deliver_or_return: {
    en: () => 'I can deliver the parcel again on a day you choose, or return it. Which would you like?',
    hinglish: () => 'Hum aapke bataye din par parcel dobara bhej sakte hain, ya wapas kar sakte hain. Aap kya chahenge?',
    hi: () => 'हम आपके बताए दिन पार्सल दोबारा भेज सकते हैं, या वापस कर सकते हैं। आप क्या चाहेंगे?',
    ta: () => 'நீங்கள் சொல்லும் நாளில் பார்சலை மீண்டும் அனுப்பலாம், அல்லது திருப்பி அனுப்பலாம். எது வேண்டும்?',
  },
  off_topic: {
    en: () => 'I can only help with this delivery.',
    hinglish: () => 'Hum sirf is delivery mein madad kar sakte hain.',
    hi: () => 'हम केवल इस डिलीवरी में मदद कर सकते हैं।',
    ta: () => 'இந்த டெலிவரி பற்றி மட்டுமே எங்களால் உதவ முடியும்.',
  },
  about_order: {
    en: (p) => `This is about your ${p.brand} order: ${p.item}, ₹${p.cod} to pay.`,
    hinglish: (p) => `Yeh aapke ${p.brand} order ke baare mein hai: ${p.item}, ₹${p.cod} dena hai.`,
    hi: (p) => `यह आपके ${p.brand} ऑर्डर के बारे में है: ${p.item}, ₹${p.cod} देना है।`,
    ta: (p) => `இது உங்கள் ${p.brand} ஆர்டர் பற்றியது: ${p.item}, ₹${p.cod} செலுத்த வேண்டும்.`,
  },
  close_abuse: {
    en: () => 'I am sorry for the trouble. I will not bother you further. If you need help with this parcel, reply HELP and a person from our desk will answer.',
    hinglish: () => 'Takleef ke liye maaf kijiye. Ab aur pareshan nahi karenge. Agar parcel mein madad chahiye to HELP likhein, hamari desk se koi reply karega.',
    hi: () => 'तकलीफ़ के लिए माफ़ कीजिए। अब और परेशान नहीं करेंगे। अगर पार्सल में मदद चाहिए तो HELP लिखें, हमारी डेस्क से कोई जवाब देगा।',
    ta: () => 'சிரமத்திற்கு மன்னிக்கவும். இனி தொந்தரவு செய்யமாட்டோம். இந்த பார்சலுக்கு உதவி வேண்டுமென்றால் HELP என்று அனுப்புங்கள், எங்கள் டெஸ்க்கிலிருந்து ஒருவர் பதிலளிப்பார்.',
  },
  opted_out: {
    en: () => 'You are opted out. We will not message you again.',
    hinglish: () => 'Aapko opt out kar diya gaya hai. Ab hum aapko message nahi karenge.',
    hi: () => 'आपके लिए संदेश बंद कर दिए गए हैं। अब हम आपको संदेश नहीं भेजेंगे।',
    ta: () => 'உங்களுக்கான செய்திகள் நிறுத்தப்பட்டன. இனி செய்தி அனுப்பமாட்டோம்.',
  },
  to_desk: {
    en: () => 'I have passed this to our desk team. A person will reply to you here.',
    hinglish: () => 'Humne yeh hamari desk team ko de diya hai. Ek team member aapko yahin reply karega.',
    hi: () => 'हमने यह अपनी डेस्क टीम को दे दिया है। टीम का एक सदस्य आपको यहीं जवाब देगा।',
    ta: () => 'இதை எங்கள் டெஸ்க் குழுவிடம் கொடுத்துள்ளோம். ஒருவர் உங்களுக்கு இங்கே பதிலளிப்பார்.',
  },
  not_clear: {
    en: () => 'Sorry, I did not understand that.',
    hinglish: () => 'Sorry, hum samajh nahi paye.',
    hi: () => 'माफ़ कीजिए, समझ नहीं आया।',
    ta: () => 'மன்னிக்கவும், புரியவில்லை.',
  },
  not_allowed: {
    en: (p) => `${p.brand} does not allow that for this order.`,
    hinglish: (p) => `${p.brand} is order ke liye yeh allow nahi karta.`,
    hi: (p) => `${p.brand} इस ऑर्डर के लिए इसकी अनुमति नहीं देता।`,
    ta: (p) => `${p.brand} இந்த ஆர்டருக்கு இதை அனுமதிப்பதில்லை.`,
  },
  welcome: { en: () => 'You are welcome.', hinglish: () => 'Shukriya.', hi: () => 'धन्यवाद।', ta: () => 'நன்றி.' },
  reminder: {
    en: (p) => `A quick reminder about your ${p.brand} parcel. This is the only reminder we will send. ${p.ask}`,
    hinglish: (p) => `Aapke ${p.brand} parcel ke baare mein ek reminder. Hum sirf ek hi reminder bhejte hain. ${p.ask}`,
    hi: (p) => `आपके ${p.brand} पार्सल के बारे में एक रिमाइंडर। हम केवल एक ही रिमाइंडर भेजते हैं। ${p.ask}`,
    ta: (p) => `உங்கள் ${p.brand} பார்சல் பற்றிய நினைவூட்டல். இது ஒரே நினைவூட்டல். ${p.ask}`,
  },
};

/** One sentence in the case's language. */
export function say(c, key, params = {}) {
  const lang = LANGUAGES.includes(c.lang) ? c.lang : 'en';
  const all = { brand: c.brand, item: c.item, cod: c.codAmount, ...params };
  if (params.booking) all.when = when(params.booking.date, params.booking.slot, lang);
  if (params.address) all.place = place(params.address);
  if (params.lastDate) all.last = sayDate(params.lastDate, lang);
  if (params.day) all.date = sayDate(params.day, lang);
  return T[key][lang](all);
}

export function opener(c, { tone = 'friendly', lastDate, ask, offerLanguages }) {
  const style = HELLO[tone] ? tone : 'friendly';
  const firstName = (c.customer.name || '').split(' ')[0];
  const intro = say(c, 'intro', { hello: HELLO[style][c.lang], wave: WAVE[style], name: firstName }).replace(/ ,/, ',');
  const key = `open_${c.reason}` in T ? `open_${c.reason}` : 'open_CUSTOMER_NOT_REACHABLE';
  const parts = [intro, say(c, key, { lastDate, ask }), [say(c, 'stop_line'), offerLanguages ? say(c, 'any_language') : ''].filter(Boolean).join(' ')];
  return parts.join('\n');
}

export const templates = T; // for tests
