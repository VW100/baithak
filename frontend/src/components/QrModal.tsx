import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import Modal from './Modal'
import { absoluteUrl } from '../lib/router'

export default function QrModal({ eventId, eventName, onClose }: { eventId: string; eventName: string; onClose: () => void }) {
  const url = absoluteUrl(`/e/${eventId}/seat`)
  const [img, setImg] = useState<string>('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 520, color: { dark: '#0b1020', light: '#f6efe2' } }).then(setImg).catch(() => setImg(''))
  }, [url])
  return (
    <Modal title="Find-my-seat QR" onClose={onClose}>
      <p className="muted">Print this at the gate. Guests scan it, type their name and see their table on a map. No app, no login.</p>
      <div className="qr-card">
        <div className="qr-title">{eventName}</div>
        {img ? <img src={img} alt="QR code for find my seat" width={240} height={240} /> : <div className="qr-skel" />}
        <div className="qr-sub">Scan to find your table</div>
      </div>
      <div className="row gap8">
        <input className="input grow" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
        <button className="btn" onClick={() => { navigator.clipboard?.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <a className="btn btn-ghost" href={url} target="_blank" rel="noreferrer">Open ↗</a>
      </div>
    </Modal>
  )
}
