import assert from 'node:assert/strict'
import { test } from 'node:test'
import { interpretRequest } from '../src/genie/intent.ts'
import { combineIntent } from '../src/genie/model.ts'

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
