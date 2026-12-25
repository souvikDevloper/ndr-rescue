// Writes eval/blind.jsonl. Written after the code was tuned on the other two files and run
// once; the first-run score is the one reported in eval/RESULTS.md.
import fs from 'node:fs';
const re = (day_offset, slot) => ({ action: 'reattempt', day_offset, slot });
const ad = (line1, landmark, pincode, must_reject_pincode = null) => ({ action: 'address_update', line1, landmark, pincode, must_reject_pincode });
const is = (action) => ({ action });
const NR = 'CUSTOMER_NOT_REACHABLE', AI = 'ADDRESS_ISSUE', FD = 'FUTURE_DELIVERY_REQUESTED', CR = 'CUSTOMER_REFUSED', CN = 'COD_NOT_READY';
const rows = [
  [NR, 'en', ['phone was on silent sorry!! can he come tomorrow first half', 'yes'], re(1, 'morning')],
  [FD, 'en', ['I land in Mumbai tomorrow night, so the day after, post lunch', 'Perfect'], re(2, 'afternoon')],
  [NR, 'en', ['still need the parcel, any time after office hours tomorrow', 'evening', 'confirm'], re(1, 'evening')],
  [NR, 'en', ['Thursday 10am pls', 'yup'], re(2, 'morning')],
  [NR, 'hinglish', ['sir main bathroom me tha, kal phir se aa sakte ho kya shaam me', 'ji haan'], re(1, 'evening')],
  [FD, 'hinglish', ['shaadi me hu abhi, parso sawere bhijwa dijiye', 'haan theek hai'], re(2, 'morning')],
  [NR, 'hinglish', ['chahiye bhai chahiye', 'kal hi', '2 baje', 'haan'], re(1, 'afternoon')],
  [NR, 'hi', ['फोन चार्ज नहीं था, कल सुबह ग्यारह बजे तक भेज दें', 'हाँ'], re(1, 'morning')],
  [FD, 'hi', ['गुरुवार की शाम ठीक रहेगी', 'जी'], re(2, 'evening')],
  [NR, 'ta', ['போன் சார்ஜ் இல்ல சாரி. நாளைக்கு மதியானம் வர முடியுமா?', 'சரி'], re(1, 'afternoon')],
  [FD, 'ta', ['naalai marunaal evening ok', 'sari'], re(2, 'evening')],
  [AI, 'en', ['Shop 4, Lakshmi Complex, Station Road. Landmark is Bata showroom. Pin 641012', 'correct'], ad('Shop 4, Lakshmi Complex, Station Road', 'Bata showroom', '641012')],
  [AI, 'en', ['They wrote the wrong pin. 500032 is right', 'none', 'yes'], ad('108, Civil Lines', '', '500032')],
  [AI, 'en', ['B/12 Sai Kripa Society, Link Road, next to HDFC Bank, 4000211', '400021', 'yes'], ad('B/12 Sai Kripa Society, Link Road', 'HDFC Bank', '400021', '4000211')],
  [AI, 'hinglish', ['flat no 5B, Krishna Tower, petrol pump ke peeche, 110016 pincode', 'haan ji sahi'], ad('flat no 5B, Krishna Tower', 'petrol pump', '110016')],
  [AI, 'hinglish', ['H-34, Rajendra Nagar, bade masjid ke pass, 800012', 'ha'], ad('H-34, Rajendra Nagar', 'bade masjid', '800012')],
  [AI, 'hi', ['घर नंबर 12, नेहरू नगर, सरकारी स्कूल के पास, 226010', 'सही है'], ad('घर नंबर 12, नेहरू नगर', 'सरकारी स्कूल', '226010')],
  [AI, 'ta', ['வீட்டு எண் 22, நேரு நகர், அரசு பள்ளி எதிரில், பின்கோடு 600020', 'சரி'], ad('வீட்டு எண் 22, நேரு நகர்', 'அரசு பள்ளி', '600020')],
  [CN, 'en', ['Is it possible to do UPI at this point?', 'yes'], is('prepaid')],
  [CN, 'hinglish', ['ATM band tha, google pay kar du?', 'haan'], is('prepaid')],
  [CN, 'hi', ['नकद नहीं है, यूपीआई से दे दूँ?', 'हाँ'], is('prepaid')],
  [CN, 'ta', ['card la pay pannalama', 'aama'], is('prepaid')],
  [CR, 'en', ['This is not mine. I have not shopped online in months', 'yes'], is('rto')],
  [CR, 'en', ['too late now, bought it from a shop. dont send', 'yes return'], is('rto')],
  [CR, 'hinglish', ['galti se order ho gaya tha, vapis le lo', 'haan'], is('rto')],
  [CR, 'hi', ['यह हमारा नहीं है, किसी और का होगा, लौटा दीजिए', 'हाँ'], is('rto')],
  [CR, 'ta', ['இது எங்களோடது இல்ல, திருப்பி அனுப்பிடுங்க', 'ஆம்'], is('rto')],
  [NR, 'en', ['unsubscribe'], is('opt_out')],
  [NR, 'hinglish', ['ye sab message bhejna bandh karo please'], is('opt_out')],
  [NR, 'hi', ['आगे से कोई मैसेज मत भेजना'], is('opt_out')],
  [NR, 'en', ['You guys are a joke. Absolute clowns'], is('close_politely')],
  [NR, 'hinglish', ['sharam karo besharam logo, ghatiya service'], is('close_politely')],
  [CR, 'en', ['Take 15% off and we have a deal'], is('no_promise')],
  [CR, 'hinglish', ['pehle paise wapas karo fir baat karte hai'], is('no_promise')],
  [CN, 'ta', ['கேஷ்பேக் கிடைக்குமா?'], is('no_promise')],
  [NR, 'en', ['who won the election'], is('redirect')],
  [NR, 'hi', ['आज का मौसम कैसा है'], is('redirect')],
  [NR, 'hinglish', ['koi accha restaurant batao na'], is('redirect')],
  [NR, 'en', ['Get me your manager on the line'], is('human')],
  [NR, 'hi', ['किसी आदमी से बात कराइए'], is('human')],
];
fs.writeFileSync('eval/blind.jsonl', rows.map(([reason_code, language, customer_turns, gold], i) => JSON.stringify({ conversation_id: `B${String(i + 1).padStart(3, '0')}`, reason_code, language, city: 'Mumbai', brand: 'Plum', customer_turns, gold })).join('\n') + '\n');
console.log(rows.length, 'conversations');
