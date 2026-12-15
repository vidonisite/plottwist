import { Trash2 } from 'lucide-react'
import { createPortal } from 'react-dom'

export default function AdminDeletionEffects({ animation, notice, onDismiss }) {
  return createPortal(
    <>
      {animation && (
        <>
          <div
            className="admin-deletion-trash"
            style={{
              left: animation.startTrashX,
              top: animation.startTrashY,
              '--admin-trash-dx': `${animation.targetX - animation.startTrashX}px`,
              '--admin-trash-dy': `${animation.targetY - animation.startTrashY}px`,
            }}
            aria-hidden="true"
          >
            <Trash2 />
          </div>
          <div
            className="admin-deletion-flight"
            style={{
              left: animation.startX,
              top: animation.startY,
              width: animation.width,
              '--admin-trash-dx': `${animation.targetX - animation.startX}px`,
              '--admin-trash-dy': `${animation.targetY - animation.startY}px`,
              '--admin-trash-rise': `${-animation.startY}px`,
            }}
            aria-hidden="true"
          >
            <span>{animation.label}</span>
          </div>
        </>
      )}

      {notice && (
        <div className="admin-deletion-notice-backdrop">
          <section
            className="admin-deletion-notice"
            role={notice.error ? 'alert' : 'status'}
            aria-live="polite"
          >
            <span aria-hidden="true">{notice.error ? '!' : '✓'}</span>
            <p>
              {notice.error
                ? notice.error
                : notice.message
                  ? notice.message
                  : Number.isInteger(notice.remaining)
                    ? `Du har ${notice.remaining} adminborttagningar kvar idag.`
                    : 'Borttaget. Kvoten kunde inte uppdateras, kontrollera adminpanelen.'}
            </p>
            <button type="button" onClick={onDismiss}>Okej</button>
          </section>
        </div>
      )}
    </>,
    document.body
  )
}
