const desserts = /\b(desserts?|kulfi|gulab jamun|rasmalai|halwa|kheer|payasam|ice cream|brownies?|cheesecake|pudding|jalebi|rasgulla|cake|falooda|rabri|shahi tukda|fruit custard|chikki|burfi|barfi|laddu|ladoo|shrikhand|sandesh)\b/i

export function nameTokens(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

export function isDessert(name: string): boolean {
  return desserts.test(name)
}
