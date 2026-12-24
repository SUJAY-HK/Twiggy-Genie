import { isHinglish } from '../../src/genie/hinglish.ts'

export type VoiceLocale = 'en-IN' | 'hi-IN'

export function replyVoiceLocale(userMessage: string): VoiceLocale {
  return isHinglish(userMessage) ? 'hi-IN' : 'en-IN'
}

export function selectIndianVoice<T extends Pick<SpeechSynthesisVoice, 'lang' | 'localService'>>(
  voices: readonly T[], locale: VoiceLocale,
): T | undefined {
  return voices.find((voice) => voice.localService && voice.lang.replaceAll('_', '-').toLowerCase() === locale.toLowerCase())
}

// Pronunciations for Genie's Roman Hindi reply templates and common catalogue names.
// Leave unfamiliar names as written instead of guessing their spelling.
const hindiWords: Readonly<Record<string, string>> = {
  aap: 'आप', aapka: 'आपका', aapke: 'आपके', aapki: 'आपकी', aapko: 'आपको',
  ab: 'अब', abhi: 'अभी', add: 'ऐड', accept: 'एक्सेप्ट', aisa: 'ऐसा', aloo: 'आलू',
  allergen: 'ऐलर्जेन', apna: 'अपना', aur: 'और', avoid: 'अवॉइड', baar: 'बार',
  baad: 'बाद', baaki: 'बाकी', badalna: 'बदलना', band: 'बंद', bhaji: 'भाजी',
  bhature: 'भटूरे', bhel: 'भेल', biryani: 'बिरयानी', budget: 'बजट', cafe: 'कैफ़े',
  cancel: 'कैंसल', cart: 'कार्ट', chaat: 'चाट', chahiye: 'चाहिए',
  chahenge: 'चाहेंगे', chahte: 'चाहते', chat: 'चैट', check: 'चेक', checkout: 'चेकआउट',
  chikki: 'चिक्की', chole: 'छोले', conditions: 'शर्तों', confirm: 'कन्फ़र्म', confirmation: 'कन्फ़र्मेशन',
  dabeli: 'दाबेली', dal: 'दाल', dekh: 'देख', deliver: 'डिलीवर', delivery: 'डिलीवरी',
  dessert: 'डेज़र्ट', dhoondhun: 'ढूँढूँ', di: 'दी', diet: 'डाइट', dijiye: 'दीजिए',
  dinner: 'डिनर', dish: 'डिश', dishes: 'डिशें', dobara: 'दोबारा',
  doon: 'दूँ', doosri: 'दूसरी', dosa: 'डोसा', ek: 'एक', fit: 'फ़िट',
  gaya: 'गया', gulab: 'गुलाब', haan: 'हाँ', hai: 'है', hain: 'हैं', halwa: 'हलवा', hata: 'हटा',
  hisaab: 'हिसाब', ho: 'हो', hua: 'हुआ', hui: 'हुई', idli: 'इडली', is: 'इस', iska: 'इसका',
  item: 'आइटम', items: 'आइटम', jagah: 'जगह', jaisa: 'जैसा', jamun: 'जामुन',
  jise: 'जिसे', jo: 'जो', ka: 'का', kadai: 'कड़ाही', kar: 'कर', karke: 'करके',
  karna: 'करना', karne: 'करने', kaunsi: 'कौन सी', ke: 'के', khaali: 'खाली', khana: 'खाना',
  khichdi: 'खिचड़ी', kijiye: 'कीजिए', ki: 'की', kis: 'किस', kitni: 'कितनी',
  koi: 'कोई', kulfi: 'कुल्फ़ी', kya: 'क्या', lagega: 'लगेगा', lagenge: 'लगेंगे',
  lagbhag: 'लगभग', lena: 'लेना', liya: 'लिया', liye: 'लिए', lijiye: 'लीजिए',
  likhiye: 'लिखिए', limit: 'लिमिट', lunch: 'लंच', main: 'मैं', makhani: 'मखनी',
  masala: 'मसाला', matching: 'मैचिंग', maximum: 'अधिकतम', medu: 'मेदु', mein: 'में',
  menu: 'मेन्यू', mili: 'मिली', min: 'मिनट', minute: 'मिनट', nahi: 'नहीं', nashta: 'नाश्ता',
  ne: 'ने', nikal: 'निकल', options: 'विकल्प', order: 'ऑर्डर', paneer: 'पनीर',
  pani: 'पानी', paratha: 'पराठा', pav: 'पाव', peanut: 'मूँगफली', pehle: 'पहले',
  place: 'प्लेस', poori: 'पूरी', preview: 'प्रीव्यू', profile: 'प्रोफ़ाइल', puri: 'पूरी',
  quantity: 'क्वांटिटी', raha: 'रहा', rahega: 'रहेगा', rasmalai: 'रसमलाई', rava: 'रवा',
  request: 'रिक्वेस्ट', restaurant: 'रेस्तराँ', review: 'रिव्यू', sakein: 'सकें', saki: 'सकी',
  sakta: 'सकता', sakte: 'सकते', samosa: 'समोसा', sambar: 'सांभर', se: 'से', servings: 'सर्विंग',
  shaam: 'शाम', snack: 'स्नैक', special: 'स्पेशल', status: 'स्टेटस', tadka: 'तड़का',
  taiyaar: 'तैयार', tarah: 'तरह', thali: 'थाली', theek: 'ठीक', time: 'टाइम', tikka: 'टिक्का',
  total: 'टोटल', track: 'ट्रैक', try: 'ट्राई', upma: 'उपमा', vada: 'वड़ा',
  valid: 'वैलिड', veg: 'वेज', waisa: 'वैसा', waqt: 'वक़्त', yahin: 'यहीं', yeh: 'ये', zyada: 'ज़्यादा',
}

export function spokenReplyText(text: string, locale: VoiceLocale): string {
  if (locale === 'en-IN') return text
  return text
    .replace(/₹\s*(\d[\d,]*(?:\.\d+)?)/g, '$1 रुपये')
    .replace(/\s+×\s+/g, ' ')
    .replace(/\s+·\s+/g, ', ')
    .replace(/\b[a-z]+\b/gi, (word) => Object.hasOwn(hindiWords, word.toLowerCase()) ? hindiWords[word.toLowerCase()] : word)
}
