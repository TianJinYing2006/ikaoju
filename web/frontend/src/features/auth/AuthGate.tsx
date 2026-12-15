import Modal from '../../components/Modal'
import { Icon, Scenery, Signature } from '../../components/Scenery'
import type { SessionUser } from '../../types/api'
import AuthForm from './AuthForm'

type Props = {
  notice?: string
  onAuthed: (user: SessionUser) => void
  onOpenLegal: (doc: 'privacy' | 'terms') => void
  onBack?: () => void
  passkeyEnabled?: boolean
}

export default function AuthGate({ notice, onAuthed, onOpenLegal, onBack, passkeyEnabled = false }: Props) {
  return (
    <Modal onClose={() => {}} labelledBy="auth-title" testId="auth-gate" dismissible={false}
           overlayClassName="auth-scene z-50 overflow-y-auto" panelClassName="auth-page">
      <Scenery />
      <div className="auth-sheet">
        <div className="auth-top">
          <Signature />
          {onBack && <button type="button" className="quiet-action" data-testid="auth-back" onClick={onBack}>
            <Icon name="back" size={16} />返回
          </button>}
        </div>
        <AuthForm idPrefix="auth" titleId="auth-title" notice={notice} passkeyEnabled={passkeyEnabled}
                  onAuthed={onAuthed} onOpenLegal={onOpenLegal} />
      </div>
    </Modal>
  )
}
