import { createPortal } from 'react-dom'

export function getAdminDeletionAnimationDuration() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 2800
}

export default function AdminDeletionEffects({ animation, notice, onDismiss }) {
  const animationDuration = getAdminDeletionAnimationDuration()
  const trashWidth = animation
    ? Math.min(180, window.innerWidth - 24, (window.innerHeight - 24) * 1169 / 1920)
    : 0
  const trashHeight = trashWidth * 1920 / 1169
  const clamp = (value, min, max) => Math.min(Math.max(value, min), max)
  const startTrashX = animation
    ? clamp(
        animation.startX + animation.width / 2 - trashWidth / 2,
        12,
        window.innerWidth - trashWidth - 12
      )
    : 0
  const startTrashY = animation
    ? clamp(
        animation.startY + animation.height / 2 - trashHeight / 2,
        12,
        window.innerHeight - trashHeight - 12
      )
    : 0
  const targetTrashX = (window.innerWidth - trashWidth) / 2
  const targetTrashY = (window.innerHeight - trashHeight) / 2
  const messageTargetX = animation
    ? window.innerWidth / 2 - animation.width / 2
    : 0
  const messageTargetY = animation
    ? targetTrashY + trashHeight * 0.39 - animation.height / 2
    : 0
  const messageTopTargetX = animation
    ? window.innerWidth / 2 - animation.width / 2
    : 0
  const messageTopTargetY = 16

  return createPortal(
    <>
      {animation && (
        <>
          <div
            className="admin-deletion-trash"
            style={{
              left: startTrashX,
              top: startTrashY,
              width: trashWidth,
              height: trashHeight,
              '--admin-trash-dx': `${targetTrashX - startTrashX}px`,
              '--admin-trash-dy': `${targetTrashY - startTrashY}px`,
              '--admin-deletion-animation-duration': `${animationDuration}ms`,
            }}
            aria-hidden="true"
          >
            <img src="/skräp.png" alt="" draggable="false" />
          </div>
          <div
            className={`admin-deletion-flight${animation.image ? ' admin-deletion-flight-pet' : ''}`}
            style={{
              left: animation.startX,
              top: animation.startY,
              width: animation.width,
              height: animation.height,
              '--admin-trash-dx': `${messageTargetX - animation.startX}px`,
              '--admin-trash-dy': `${messageTargetY - animation.startY}px`,
              '--admin-trash-top-dx': `${messageTopTargetX - animation.startX}px`,
              '--admin-trash-top-dy': `${messageTopTargetY - animation.startY}px`,
              '--admin-deletion-animation-duration': `${animationDuration}ms`,
            }}
            aria-hidden="true"
          >
            {animation.image && <img src={animation.image} alt="" draggable="false" />}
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
