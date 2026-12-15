import { functions } from './appwrite.js'

const ADMIN_DELETIONS_FUNCTION_ID =
  import.meta.env.VITE_APPWRITE_ADMIN_DELETIONS_FUNCTION_ID

export const ADMIN_DELETIONS_PER_DAY = 3

export async function executeAdminDeletions(action, messageId) {
  if (!ADMIN_DELETIONS_FUNCTION_ID) {
    throw new Error('Adminborttagningar är inte konfigurerade.')
  }

  const execution = await functions.createExecution({
    functionId: ADMIN_DELETIONS_FUNCTION_ID,
    body: JSON.stringify({ action, messageId }),
    async: false,
  })

  let response
  try {
    response = JSON.parse(execution.responseBody || '{}')
  } catch {
    throw new Error('Adminborttagningarna gav ett ogiltigt svar.')
  }

  if (
    execution.responseStatusCode < 200 ||
    execution.responseStatusCode >= 300 ||
    response.success !== true
  ) {
    throw new Error(response.message || 'Adminborttagningen misslyckades.')
  }

  return response
}
