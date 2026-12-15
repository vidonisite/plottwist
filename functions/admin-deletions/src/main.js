import { createHash } from 'node:crypto'
import {
  Client,
  Permission,
  Query,
  Role,
  TablesDB,
} from 'node-appwrite'

const DATABASE_ID = process.env.APPWRITE_DATABASE_ID
const USERS_TABLE_ID = process.env.APPWRITE_USERS_TABLE_ID
const MESSAGES_TABLE_ID = process.env.APPWRITE_MESSAGES_TABLE_ID
const ADMIN_DELETIONS_TABLE_ID = process.env.APPWRITE_ADMIN_DELETIONS_TABLE_ID
const DAILY_LIMIT = 3
const ALLOWED_MESSAGE_TYPES = new Set([
  'text',
  'photo',
  'video',
  'twist',
  'game_invite',
  'christmas-tree-photo',
])

function getLocalDayKey() {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}

function getQuotaRowId(userId, dayKey, slot) {
  return createHash('sha256')
    .update(`${userId}:${dayKey}:${slot}`)
    .digest('hex')
    .slice(0, 32)
}

function getMessageDeletionRowId(messageId) {
  return createHash('sha256')
    .update(`message:${messageId}`)
    .digest('hex')
    .slice(0, 32)
}

function isNotFound(error) {
  return error.code === 404
}

async function getQuotaRows(tablesDB, userId, dayKey) {
  const rows = await Promise.all(
    Array.from({ length: DAILY_LIMIT }, async (_, index) => {
      try {
        return await tablesDB.getRow({
          databaseId: DATABASE_ID,
          tableId: ADMIN_DELETIONS_TABLE_ID,
          rowId: getQuotaRowId(userId, dayKey, index + 1),
        })
      } catch (error) {
        if (isNotFound(error)) return null
        throw error
      }
    })
  )

  return rows.filter(Boolean)
}

async function acquireQuotaSlot(tablesDB, userId, dayKey, messageId) {
  for (let slot = 1; slot <= DAILY_LIMIT; slot += 1) {
    const rowId = getQuotaRowId(userId, dayKey, slot)

    try {
      await tablesDB.getRow({
        databaseId: DATABASE_ID,
        tableId: ADMIN_DELETIONS_TABLE_ID,
        rowId,
      })
      continue
    } catch (error) {
      if (!isNotFound(error)) throw error
    }

    try {
      const row = await tablesDB.createRow({
        databaseId: DATABASE_ID,
        tableId: ADMIN_DELETIONS_TABLE_ID,
        rowId,
        data: {
          adminId: userId,
          dayKey,
          messageId,
        },
        permissions: [Permission.read(Role.user(userId))],
      })
      return row
    } catch (error) {
      if (error.code === 409) continue
      throw error
    }
  }

  return null
}

export default async ({ req, res, log, error }) => {
  const userId = req.headers['x-appwrite-user-id']
  if (!userId) {
    return res.json({ success: false, message: 'Du måste vara inloggad.' }, 401)
  }

  try {
    const client = new Client()
      .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
      .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
      .setKey(process.env.APPWRITE_API_KEY)
    const tablesDB = new TablesDB(client)
    const userRows = await tablesDB.listRows({
      databaseId: DATABASE_ID,
      tableId: USERS_TABLE_ID,
      queries: [
        Query.equal('userId', [userId]),
        Query.limit(1),
      ],
    })
    const profile = userRows.rows[0]

    if (profile?.admin !== true) {
      return res.json(
        { success: false, message: 'Endast administratörer kan göra detta.' },
        403
      )
    }

    const { action, messageId } = req.bodyJson ?? {}
    if (!['status', 'delete'].includes(action)) {
      return res.json(
        { success: false, message: 'Ogiltig adminborttagning.' },
        400
      )
    }

    const dayKey = getLocalDayKey()
    if (action === 'status') {
      const quotaRows = await getQuotaRows(tablesDB, userId, dayKey)
      return res.json({
        success: true,
        limit: DAILY_LIMIT,
        remaining: DAILY_LIMIT - quotaRows.length,
      })
    }

    if (typeof messageId !== 'string' || !messageId || messageId.length > 64) {
      return res.json(
        { success: false, message: 'Ogiltigt meddelande.' },
        400
      )
    }

    let message
    try {
      message = await tablesDB.getRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        rowId: messageId,
      })
    } catch (caughtError) {
      if (isNotFound(caughtError)) {
        return res.json(
          { success: false, message: 'Meddelandet kunde inte hittas.' },
          404
        )
      }
      throw caughtError
    }

    if (!ALLOWED_MESSAGE_TYPES.has(message.type)) {
      return res.json(
        { success: false, message: 'Den här typen av meddelande kan inte tas bort.' },
        400
      )
    }

    let deletionLock
    try {
      deletionLock = await tablesDB.createRow({
        databaseId: DATABASE_ID,
        tableId: ADMIN_DELETIONS_TABLE_ID,
        rowId: getMessageDeletionRowId(messageId),
        data: {
          adminId: userId,
          dayKey,
          messageId,
        },
        permissions: [Permission.read(Role.user(userId))],
      })
    } catch (caughtError) {
      if (caughtError.code === 409) {
        return res.json(
          { success: false, message: 'Meddelandet har redan tagits bort.' },
          409
        )
      }
      throw caughtError
    }

    let quotaRow
    try {
      quotaRow = await acquireQuotaSlot(tablesDB, userId, dayKey, messageId)
    } catch (caughtError) {
      await tablesDB.deleteRow({
        databaseId: DATABASE_ID,
        tableId: ADMIN_DELETIONS_TABLE_ID,
        rowId: deletionLock.$id,
      }).catch((rollbackError) => {
        error(`Borttagningslåset kunde inte återställas: ${rollbackError.message}`)
      })
      throw caughtError
    }

    if (!quotaRow) {
      await tablesDB.deleteRow({
        databaseId: DATABASE_ID,
        tableId: ADMIN_DELETIONS_TABLE_ID,
        rowId: deletionLock.$id,
      }).catch((rollbackError) => {
        error(`Borttagningslåset kunde inte återställas: ${rollbackError.message}`)
      })
      return res.json(
        { success: false, message: 'Du har använt dagens tre adminborttagningar.' },
        429
      )
    }

    const deletion = {
      deletedByName: profile.username || 'admin',
      originalType: message.type,
    }
    if (message.type === 'christmas-tree-photo') {
      deletion.originalText = message.text
    }

    try {
      await tablesDB.updateRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        rowId: messageId,
        data: {
          type: 'admin_deleted',
          text: JSON.stringify(deletion),
        },
      })
    } catch (caughtError) {
      try {
        await tablesDB.deleteRow({
          databaseId: DATABASE_ID,
          tableId: ADMIN_DELETIONS_TABLE_ID,
          rowId: quotaRow.$id,
        })
      } catch (rollbackError) {
        error(`Kvotposten kunde inte återställas: ${rollbackError.message}`)
      }
      try {
        await tablesDB.deleteRow({
          databaseId: DATABASE_ID,
          tableId: ADMIN_DELETIONS_TABLE_ID,
          rowId: deletionLock.$id,
        })
      } catch (rollbackError) {
        error(`Borttagningslåset kunde inte återställas: ${rollbackError.message}`)
      }
      throw caughtError
    }

    let remaining = null
    try {
      const used = (await getQuotaRows(tablesDB, userId, dayKey)).length
      remaining = DAILY_LIMIT - used
    } catch (statusError) {
      log(`Kvoten kunde inte läsas efter borttagning: ${statusError.message}`)
    }
    log(`Admin ${userId} tog bort meddelande ${messageId}.`)
    return res.json({
      success: true,
      limit: DAILY_LIMIT,
      remaining,
    })
  } catch (caughtError) {
    error(`Adminborttagningen misslyckades: ${caughtError.message}`)
    return res.json(
      { success: false, message: 'Adminborttagningen kunde inte genomföras.' },
      500
    )
  }
}
