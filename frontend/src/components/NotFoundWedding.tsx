import { navigate } from '../lib/router'
import Logo from './Logo'

/** One friendly page for any link to a wedding that doesn't exist (old, mistyped or deleted). */
export default function NotFoundWedding({ guest = false }: { guest?: boolean }) {
  return (
    <div className="center-page">
      <Logo size={40} />
      <h2>We couldn't find that wedding</h2>
      <p className="muted">
        {guest
          ? 'The link may be old or mistyped. Ask the family at the gate for the QR code.'
          : 'The link may be old or mistyped, or the wedding was removed.'}
      </p>
      <button className="btn" onClick={() => navigate('/')}>Go to the home page</button>
    </div>
  )
}
