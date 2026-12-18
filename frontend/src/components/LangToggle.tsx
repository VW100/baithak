import type { Lang } from '../lib/i18n'

/** English | हिंदी */
export default function LangToggle({ lang, onChange }: { lang: Lang; onChange: (l: Lang) => void }) {
  return (
    <div className="seg lang-toggle" role="radiogroup" aria-label="Language">
      <button role="radio" aria-checked={lang === 'en'} className={lang === 'en' ? 'is-on' : undefined} onClick={() => onChange('en')}>English</button>
      <button role="radio" aria-checked={lang === 'hi'} className={lang === 'hi' ? 'is-on' : undefined} onClick={() => onChange('hi')} lang="hi">हिंदी</button>
    </div>
  )
}
