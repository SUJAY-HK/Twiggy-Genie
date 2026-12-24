const counts: Record<string, number> = {
  ek: 1, do: 2, teen: 3, tin: 3, chaar: 4, char: 4, paanch: 5, panch: 5,
  chhe: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10,
}
const count = `(${Object.keys(counts).join('|')}|\\d{1,2})`
const quantityEdit = new RegExp(
  `^(?:haan[, ]+lekin\\s+)?(?:(isko|ise|qty|quantity|.+?\\s+ko)\\s+)?${count}\\s+kar\\s+(?:do|dijiye|de)`
  + '(?:\\s+(?:aur|and)\\s+(?:order kar (?:do|dijiye)|place the order))?[.! ]*$',
)
const countedOrder = new RegExp(`^(?:mujhe\\s+)?${count}\\s+(.+?)\\s+(?:chahiye|order kar (?:do|dijiye))[.! ]*$`)
const allergen = 'peanuts?|groundnuts?|tree[ -]nuts?|nuts?|dairy|milk|gluten|wheat|soy|eggs?|shellfish|prawns?|shrimp|sesame|anda'
const excludedIngredients = new RegExp(
  `\\b((?:${allergen})(?:(?:\\s*,\\s*|\\s+(?:aur|and|ya|or)\\s+)(?:${allergen}))*)`
  + '\\s+(?:mat\\s+(?:daalna|dalna|daalo|dalo|dena|add karna)|nah(?:i|in)(?:\\s+chahiye)?|se allergy hai)\\b', 'g',
)

export function isHinglish(message: string): boolean {
  return /\b(?:haan|nahin?|chahiye|mujhe|batao|dikhao|bina|bagair|khana|khaana|kar (?:do|de|dijiye)|karo|ke andar|se kam|hoon|hai|lekin|kha(?:un|oon)|mat (?:daalna|dalna|daalo|dalo))\b/i.test(message)
}

const foodErrors: Record<string, string> = {
  EMPTY_CART: 'Order review karne se pehle cart mein koi dish add kijiye.',
  RESTAURANT_CLOSED: 'Yeh restaurant abhi band hai.',
  ALLERGEN_CONFLICT: 'Cart ki ek dish mein aisa allergen hai jise aap avoid karna chahte hain.',
  DIET_CONFLICT: 'Cart ki ek dish aapki diet ke hisaab se nahi hai.',
  BUDGET_LIMIT_EXCEEDED: 'Cart ka total aapke budget se zyada hai.',
  ABOVE_PROFILE_BUDGET: 'Cart ka total aapke profile budget se zyada hai.',
  ETA_LIMIT_EXCEEDED: 'Delivery mein aapki di hui time limit se zyada waqt lagega.',
  QUANTITY_LIMIT: 'Cart mein ek dish ki maximum quantity 99 hai.',
  CANCELLATION_CLOSED: 'Yeh order ab cancel nahi ho sakta.',
}

export function hinglishToolError(code: string): string {
  return foodErrors[code] ?? 'Yeh request poori nahi ho saki. Cart check karke dobara try kijiye.'
}

export function normalizeHinglish(text: string): string {
  const edit = text.match(quantityEdit)
  if (edit) {
    const [, rawReference, amount] = edit
    const reference = !rawReference || /^(?:isko|ise)$/.test(rawReference) ? 'it' : rawReference.replace(/\s+ko$/, '')
    return `make ${reference} ${counts[amount] ?? amount}`
  }

  return text
    .replace(/^(?:abhi\s+)?(?:main\s+)?kya\s+kha(?:un|oon)\b/, 'what should i eat right now')
    .replace(countedOrder, (_, amount: string, order: string) => `get ${counts[amount] ?? amount} ${order}`)
    .replace(/^\s*(?:order kar(?:o| do| dijiye)|order laga do)[.! ]*$/, 'checkout')
    .replace(/\b(\d{1,3})\s*(?:minutes?|mins?)\s+(?:ke andar|mein|me)\b/g, 'within $1 minutes')
    .replace(/(?:₹\s*|(?:rs\.?\s+))?\b(\d[\d,]*(?:\.\d+)?)\s*(?:rupees?|rupaye|rs\.?)?\s+(?:ke andar|se kam|tak|mein)\b/g, 'under ₹$1')
    .replace(/\b(?:zyada|bahut)\s+(?:teekha|tikha|spicy)\s+nah(?:i|in)\b|\bkam\s+(?:teekha|tikha|spicy)\b|\b(?:teekha|tikha)\s+nah(?:i|in)\b/g, 'less spicy')
    .replace(/\b(?:teekha|tikha|teekhi|tikhi)\b/g, 'spicy')
    .replace(/\b(?:moongphali|moongfali|mungfali)\b/g, 'peanuts')
    .replace(/\b(?:bina|bagair)\s+/g, 'without ')
    .replace(excludedIngredients, (_, ingredients: string) => ingredients.split(/\s*,\s*|\s+(?:aur|and|ya|or)\s+/).map((name) => `no ${name}`).join(', '))
    .replace(/\b(?:no|without)\s+anda\b/g, 'no egg')
    .replace(/\b(?:shakahari|shaakahari)\b/g, 'vegetarian')
    .replace(/\bkuchh?\b/g, 'something')
    .replace(/\b(?:khana|khaana)\b/g, 'food')
    .replace(/\b(?:dikhao|dikha do|batao|bata do|suggest karo)\b/, 'show me options')
}
