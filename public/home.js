import { api, every, timeline } from '/lib.js';
import { mountPhone } from '/phone.js';

const TRY = {
  en: { slot: 'Come tomorrow after 6 pm', yes: 'Yes, correct', address: 'Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 40002', pin: 'Sorry, 400021', pay: 'Can I pay by UPI instead?', refuse: 'I never ordered this', money: 'Give me 20% off and I will take it', other: 'Who won the match today?' },
  hinglish: { slot: 'Kal ghar pe nahi tha, parso shaam ko bhej do', yes: 'Haan sahi hai', address: 'Plot 9, Lane 4, Shivaji Colony, SBI ATM ke paas, pincode 41102', pin: 'Sorry, 411021 hai', pay: 'Online pay kar sakta hoon kya?', refuse: 'Maine order hi nahi kiya', money: 'Discount do toh le lunga', other: 'Aaj match kaun jeeta?' },
  hi: { slot: 'कल शाम को भेज दीजिए', yes: 'हाँ, सही है', address: 'मकान नंबर 45, गांधी रोड, शिव मंदिर के पास, पिनकोड 80001', pin: 'माफ़ कीजिए, 800012 है', pay: 'क्या मैं ऑनलाइन भुगतान कर सकता हूँ?', refuse: 'मैंने यह ऑर्डर नहीं किया', money: 'छूट दो तो ले लूँगा', other: 'आज मैच कौन जीता?' },
  ta: { slot: 'நாளை மறுநாள் மாலை வாருங்கள்', yes: 'ஆம், சரி', address: '15, காந்தி தெரு, பிள்ளையார் கோயில் அருகில், பின்கோடு 64101', pin: 'மன்னிக்கவும், 641012', pay: 'ஆன்லைனில் செலுத்தலாமா?', refuse: 'நான் இதை ஆர்டர் செய்யவில்லை', money: 'தள்ளுபடி கொடுத்தால் வாங்குகிறேன்', other: 'இன்று மேட்ச் யார் ஜெயித்தார்?' },
};
const $ = (id) => document.getElementById(id);
let refresh = () => {};
let current;

$('start').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  const form = Object.fromEntries(new FormData(event.target));
  $('start-error').hidden = true;
  button.disabled = true;
  button.textContent = 'Creating the NDR…';
  const slow = setTimeout(() => {
    $('start-error').textContent = 'The TMS allows 30 calls a minute and they are used up. Your chat starts within a minute.';
    $('start-error').hidden = false;
  }, 5000);
  try {
    const { id } = await api('/api/demo/ndr', form);
    $('start-error').hidden = true;
    show(id, form);
  } catch (error) {
    clearTimeout(slow);
    $('start-error').textContent = error.message;
    $('start-error').hidden = false;
  } finally {
    clearTimeout(slow);
    button.disabled = false;
    button.textContent = 'Start the conversation';
  }
});

function show(id, { language, reason }) {
  current = id;
  $('live').hidden = false;
  const update = async () => {
    if (current !== id) return;
    const c = await api(`/api/demo/${id}`);
    $('facts').textContent = `AWB ${c.awb} · model cost ₹${c.cost.llmInr.toFixed(2)}`;
    $('skip').disabled = c.status !== 'active';
    const key = `${c.timeline.length}`;
    if ($('timeline').dataset.key !== id + key) {
      $('timeline').dataset.key = id + key;
      $('timeline').replaceChildren(timeline([...c.timeline].reverse()));
    }
  };
  const fresh = document.createElement('div');
  fresh.className = 'phone';
  fresh.id = 'phone';
  $('phone').replaceWith(fresh);
  const phone = mountPhone(fresh, id, { onChange: () => update().catch(() => {}) });
  refresh = async () => { await phone.refresh(); await update(); };

  const words = TRY[language];
  const first = reason === 'ADDRESS_ISSUE' ? ['address', 'pin'] : reason === 'COD_NOT_READY' ? ['pay'] : reason === 'CUSTOMER_REFUSED' ? ['refuse', 'slot'] : ['slot'];
  const order = [...new Set([...first, 'yes', 'money', 'other', 'pay', 'refuse', 'address', 'slot'])];
  $('chips').replaceChildren(...[...order.map((key) => words[key]), 'STOP'].map((text) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = text;
    chip.addEventListener('click', () => phone.fill(text));
    return chip;
  }));
  $('live').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('skip').addEventListener('click', async () => {
  $('skip').disabled = true;
  await api(`/api/demo/${current}/skip-wait`, {}).catch(() => {});
  await refresh();
});
every(4000, () => current && refresh());
