import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatUpdateBody,
  getLeaderboardValuesByUserId,
  isUpdateMessageType,
} from '../src/updateMessage.js'

test('replaces every TwistScore placeholder with the recipient score', () => {
  assert.equal(
    formatUpdateBody('Du har [twistscore] twistscore ([twistscore])', 56),
    'Du har 56 twistscore (56)'
  )

  assert.equal(
    formatUpdateBody('Du har [twistscore] twistscore', 929),
    'Du har 929 twistscore'
  )
})

test('leaves update text without a TwistScore placeholder unchanged', () => {
  assert.equal(
    formatUpdateBody('En vanlig uppdatering.', 56),
    'En vanlig uppdatering.'
  )
})

test('replaces twistscoreleft with the gap to the user directly above', () => {
  const leaderboardValuesByUserId = getLeaderboardValuesByUserId([
    { userId: 'current', username: 'Current', twistscore: 50 },
    { userId: 'above', username: 'Above', twistscore: 60 },
    { userId: 'below', username: 'Below', twistscore: 20 },
  ])

  assert.equal(
    leaderboardValuesByUserId.get('current').twistscoreleft,
    10
  )
  assert.equal(
    leaderboardValuesByUserId.get('above').twistscoreleft,
    0
  )
  assert.equal(
    formatUpdateBody(
      'Du har [twistscore], [twistscoreleft] kvar till [userabove]',
      50,
      leaderboardValuesByUserId.get('current').twistscoreleft,
      leaderboardValuesByUserId.get('current').userabove
    ),
    'Du har 50, 10 kvar till @Above'
  )
  assert.equal(leaderboardValuesByUserId.get('above').userabove, 'Ingen')
})

test('accepts both update message type spellings', () => {
  assert.equal(isUpdateMessageType('plot_twist_update'), true)
  assert.equal(isUpdateMessageType('plot-twist-update'), true)
  assert.equal(isUpdateMessageType('text'), false)
})
