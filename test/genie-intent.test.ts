import assert from 'node:assert/strict'
import { test } from 'node:test'
import { interpretRequest } from '../src/genie/intent.ts'
import { combineIntent } from '../src/genie/model.ts'

test('Hinglish ordering keeps explicit limits even when Gemini suggests a looser plan', () => {
  const message = '₹300 ke andar kuch teekha chahiye, 30 minute mein, moongfali mat daalna, main vegetarian hoon'
  const local = interpretRequest(message)
  const intent = combineIntent({ action: 'browse', diet: 'nonveg', maxTotal: 600, maxEtaMinutes: 45 }, local, message)
  assert.equal(intent.action, 'order')
  assert.equal(intent.diet, 'veg')
  assert.equal(intent.maxTotal, 300)
  assert.equal(intent.maxEtaMinutes, 30)
  assert.equal(intent.minSpiceLevel, 4)
  assert.deepEqual(intent.allergens, ['peanut'])

  const browse = interpretRequest('250 rupaye se kam Jain khana dikhao, zyada teekha nahi, peanuts aur dairy nahi chahiye')
  assert.equal(browse.action, 'browse')
  assert.equal(browse.diet, 'jain')
  assert.equal(browse.maxTotal, 250)
  assert.equal(browse.maxSpiceLevel, 2)
  assert.deepEqual(browse.allergens?.sort(), ['dairy', 'peanut'])

  const named = interpretRequest('mujhe do masala dosa chahiye')
  assert.equal(named.action, 'order')
  assert.equal(named.dishQuery, 'masala dosa')
  assert.equal(named.quantity, 2)
  assert.deepEqual(interpretRequest('paneer biryani ko teen kar dijiye'), {
    action: 'quantity', dishReference: 'paneer biryani', quantity: 3,
  })
})

test('Gemini browse classifications and invented names preserve clear ordering requests', () => {
  const dinner = 'a vegetarian dinner without dairy under 350'
  const vegetarian = combineIntent({ action: 'browse', dishQuery: 'vegetarian dinner', cuisine: 'South Indian' }, interpretRequest(dinner), dinner)
  assert.equal(vegetarian.action, 'order')
  assert.equal(vegetarian.dishQuery, undefined)
  assert.equal(vegetarian.cuisine, undefined)
  assert.equal(vegetarian.diet, 'veg')
  assert.deepEqual(vegetarian.allergens, ['dairy'])
  assert.equal(vegetarian.maxTotal, 350)

  const lunch = 'get me a light Jain lunch'
  const jain = combineIntent({ action: 'clarify', dishQuery: 'light Jain lunch' }, interpretRequest(lunch), lunch)
  assert.equal(jain.action, 'order')
  assert.equal(jain.dishQuery, undefined)
  assert.equal(jain.diet, 'jain')
  assert.equal(combineIntent({ action: 'order', maxTotal: 500 }, interpretRequest(lunch), lunch).maxTotal, undefined)

  const dessert = 'a dessert under 150'
  const sweet = combineIntent({ action: 'browse', dishQuery: 'dessert' }, interpretRequest(dessert), dessert)
  assert.equal(sweet.action, 'order')
  assert.equal(sweet.category, 'dessert')
  assert.equal(sweet.dishQuery, undefined)
  assert.equal(sweet.maxTotal, 150)
})

test('explicit shopping requests preserve names and quantity while browsing stays read-only', () => {
  const named = 'chicken biryani for two from Tadka Junction 7'
  const planned = combineIntent({ action: 'browse', dishQuery: 'roll', quantity: 1 }, interpretRequest(named), named)
  assert.equal(planned.action, 'order')
  assert.equal(planned.quantity, 2)
  assert.equal(planned.dishQuery, 'chicken biryani')
  assert.equal(planned.restaurantQuery, 'tadka junction 7')

  const browse = 'show me Jain food under 400'
  assert.equal(combineIntent({ action: 'order' }, interpretRequest(browse), browse).action, 'browse')
  const question = 'how much is the chicken biryani?'
  assert.equal(combineIntent({ action: 'order' }, interpretRequest(question), question).action, 'browse')
  const vague = 'something nice'
  assert.equal(combineIntent({ action: 'order' }, interpretRequest(vague), vague).action, 'clarify')
})
