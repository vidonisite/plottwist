const UPDATE_MESSAGE_TYPES = new Set([
  'plot_twist_update',
  'plot-twist-update',
])

export function formatUpdateBody(
  body,
  twistscore,
  twistscoreleft = 0,
  userabove = 'Ingen'
) {
  return body
    .replaceAll('[twistscore]', String(twistscore))
    .replaceAll('[twistscoreleft]', String(twistscoreleft))
    .replaceAll('[userabove]', String(userabove))
}

function getSafeTwistScore(profile) {
  const score = Number(profile?.twistscore)
  return Number.isSafeInteger(score) && score >= 0 ? score : 0
}

export function getLeaderboardValuesByUserId(profiles) {
  const sortedProfiles = [...profiles].sort((a, b) => (
    getSafeTwistScore(b) - getSafeTwistScore(a) ||
    (a.username || '').localeCompare(b.username || '')
  ))
  const valuesByUserId = new Map()

  sortedProfiles.forEach((profile, index) => {
    if (!profile.userId) return

    const userAbove = index > 0
      ? sortedProfiles[index - 1].username || 'Okänd användare'
      : 'Ingen'
    const scoreAbove = index > 0
      ? getSafeTwistScore(sortedProfiles[index - 1])
      : getSafeTwistScore(profile)

    valuesByUserId.set(
      profile.userId,
      {
        twistscoreleft: Math.max(
          0,
          scoreAbove - getSafeTwistScore(profile)
        ),
        userabove: index > 0 ? `@${userAbove}` : userAbove,
      }
    )
  })

  return valuesByUserId
}

export function isUpdateMessageType(type) {
  return UPDATE_MESSAGE_TYPES.has(type)
}
