import { Permission, Query, Role } from 'appwrite'
import {
  account,
  tablesDB,
  ADMIN_DELETIONS_TABLE_ID,
  ADMIN_TEAM_ID,
  DATABASE_ID,
  MESSAGES_TABLE_ID,
  USERS_TABLE_ID,
} from './appwrite.js'

export const ADMIN_DELETIONS_PER_DAY = 3

const ADMIN_DELETABLE_TYPES = new Set([
  'text',
  'photo',
  'video',
  'twist',
  'game_invite',
  'christmas-tree-photo',
])

function getStockholmDayKey() {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value])
  )

  return `${values.year}-${values.month}-${values.day}`
}

async function getStableRowId(value) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Säker ID-generering är inte tillgänglig i den här webbläsaren.')
  }

  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  )

  return Array.from(new Uint8Array(digest).slice(0, 16))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function assertAdminDeletionsConfigured() {
  if (!ADMIN_DELETIONS_TABLE_ID || !ADMIN_TEAM_ID) {
    throw new Error(
      'Adminborttagningar kräver VITE_APPWRITE_ADMIN_DELETIONS_TABLE_ID och VITE_APPWRITE_ADMIN_TEAM_ID.'
    )
  }
}

async function getAdminUser() {
  const user = await account.get()
  const profileRowId = user.name?.trim().toLowerCase()
  if (!profileRowId) {
    throw new Error('Ditt Appwrite-konto saknar användarnamn.')
  }

  const profile = await tablesDB.getRow({
    databaseId: DATABASE_ID,
    tableId: USERS_TABLE_ID,
    rowId: profileRowId,
  })

  if (profile?.userId !== user.$id || profile.admin !== true) {
    throw new Error('Endast administratörer kan göra detta.')
  }

  return {
    userId: user.$id,
    username: profile.username || user.name || 'admin',
  }
}

async function getQuotaRows(userId, dayKey) {
  const response = await tablesDB.listRows({
    databaseId: DATABASE_ID,
    tableId: ADMIN_DELETIONS_TABLE_ID,
    queries: [
      Query.equal('recordType', ['quota']),
      Query.equal('adminId', [userId]),
      Query.equal('dayKey', [dayKey]),
      Query.limit(ADMIN_DELETIONS_PER_DAY),
    ],
  })

  return response.rows
}

async function reserveQuotaSlot(userId, dayKey) {
  for (let slot = 1; slot <= ADMIN_DELETIONS_PER_DAY; slot += 1) {
    const rowId = await getStableRowId(
      `admin-deletion-quota:${userId}:${dayKey}:${slot}`
    )

    try {
      return await tablesDB.createRow({
        databaseId: DATABASE_ID,
        tableId: ADMIN_DELETIONS_TABLE_ID,
        rowId,
        data: {
          recordType: 'quota',
          adminId: userId,
          dayKey,
          messageId: '',
        },
        permissions: [
          Permission.read(Role.team(ADMIN_TEAM_ID)),
          Permission.delete(Role.team(ADMIN_TEAM_ID)),
        ],
      })
    } catch (error) {
      if (error.code !== 409) throw error
    }
  }

  throw new Error('Du har använt dagens tre adminborttagningar.')
}

export async function executeAdminDeletions(action, messageId) {
  assertAdminDeletionsConfigured()
  const { userId, username } = await getAdminUser()
  const dayKey = getStockholmDayKey()

  if (action === 'status') {
    const rows = await getQuotaRows(userId, dayKey)
    return {
      success: true,
      limit: ADMIN_DELETIONS_PER_DAY,
      remaining: ADMIN_DELETIONS_PER_DAY - rows.length,
    }
  }

  if (typeof messageId !== 'string' || !messageId || messageId.length > 64) {
    throw new Error('Ogiltigt meddelande.')
  }

  const markerId = await getStableRowId(`admin-deletion:${messageId}`)

  if (action === 'restore') {
    const marker = await tablesDB.getRow({
      databaseId: DATABASE_ID,
      tableId: ADMIN_DELETIONS_TABLE_ID,
      rowId: markerId,
    })

    if (marker.recordType !== 'deletion' || marker.messageId !== messageId) {
      throw new Error('Adminborttagningen kunde inte hittas.')
    }

    await tablesDB.deleteRow({
      databaseId: DATABASE_ID,
      tableId: ADMIN_DELETIONS_TABLE_ID,
      rowId: markerId,
    })

    return { success: true }
  }

  if (action !== 'delete') {
    throw new Error('Ogiltig adminborttagning.')
  }

  const message = await tablesDB.getRow({
    databaseId: DATABASE_ID,
    tableId: MESSAGES_TABLE_ID,
    rowId: messageId,
  })

  if (!ADMIN_DELETABLE_TYPES.has(message.type)) {
    throw new Error('Den här typen av meddelande kan inte tas bort.')
  }

  const quotaRow = await reserveQuotaSlot(userId, dayKey)
  let marker
  try {
    marker = await tablesDB.createRow({
      databaseId: DATABASE_ID,
      tableId: ADMIN_DELETIONS_TABLE_ID,
      rowId: markerId,
      data: {
        recordType: 'deletion',
        adminId: userId,
        dayKey,
        messageId,
        conversationId: message.conversationId,
        deletedByName: username,
      },
      permissions: [
        Permission.read(Role.users()),
        Permission.delete(Role.team(ADMIN_TEAM_ID)),
      ],
    })
  } catch (error) {
    await tablesDB.deleteRow({
      databaseId: DATABASE_ID,
      tableId: ADMIN_DELETIONS_TABLE_ID,
      rowId: quotaRow.$id,
    }).catch((rollbackError) => {
      console.error('Adminborttagningens kvotpost kunde inte återställas:', rollbackError)
    })

    if (error.code === 409) {
      throw new Error('Meddelandet har redan tagits bort av en administratör.')
    }
    throw error
  }

  let remaining = null
  try {
    const quotaRows = await getQuotaRows(userId, dayKey)
    remaining = ADMIN_DELETIONS_PER_DAY - quotaRows.length
  } catch (error) {
    console.error('Adminborttagningarnas kvot kunde inte uppdateras:', error)
  }

  return {
    success: true,
    remaining,
    marker,
  }
}
