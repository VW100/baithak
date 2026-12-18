import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import Modal from './Modal'
import { absoluteUrl, navigate } from '../lib/router'

export default function QrModal({ eventId, eventName, onClose }: { eventId: string; eventName: string; onClose: () => void }) {
  const url = absoluteUrl(`/e/${eventId}/seat`)
  const ushers = absoluteUrl(`/e/${eventId}/ushers`)
  const [img, setImg] = useState<string>('')
  const [usImg, setUsImg] = useState<string>('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 520, color: { dark: '#0b1020', light: '#f6efe2' } }).then(setImg).catch(() => setImg(''))
    QRCode.toDataURL(ushers, { margin: 1, width: 220, color: { dark: '#0b1020', light: '#f6efe2' } }).then(setUsImg).catch(() => setUsImg(''))
  }, [url, ushers])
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
      <div className="qr-ushers">
        {usImg ? <img src={usImg} alt="QR code for the volunteer queue" width={84} height={84} /> : <div className="qr-skel qr-skel-small" />}
        <div>
          <b>Volunteer queue</b>
          <span className="muted small">For cousins helping at the gate: guests who tap "Need help getting there?" show up here with their table and the way to it.</span>
          <a className="btn-link" href={ushers} target="_blank" rel="noreferrer">Open the volunteer queue ↗</a>
        </div>
      </div>
      <button className="qr-send" onClick={() => { onClose(); navigate(`/e/${eventId}/send`) }}>
        <span aria-hidden="true">✉</span>
        <span><b>Send everyone their table</b><span className="muted small">One WhatsApp message per family, or one list for the family group.</span></span>
        <span className="qr-send-go" aria-hidden="true">→</span>
      </button>
    </Modal>
  )
}
