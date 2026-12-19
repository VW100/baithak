// English | हिंदी for the pages guests and volunteers open on their phones.
// Guest names stay as they are; only Baithak's own words change.
import { useEffect, useState } from 'react'
import type { HelpKind, Need } from '../types'

export type Lang = 'en' | 'hi'
const KEY = 'baithak-lang'

const EN = {
  welcome: 'Welcome to',
  findTitle: 'Aaiye! Find your table',
  namePlaceholder: 'Type your name',
  looking: 'Looking…',
  noMatch: 'No one by that name yet. Try your first name, or ask the family at the gate. 🙏',
  table: 'Table',
  notComing: (name: string) => `${name} is marked as not coming. Ask the family if that's changed.`,
  feelsLike: (c: string) => `feels like ${c}`,
  band: { cozy: 'cozy', okay: 'okay', chilly: 'chilly' } as Record<string, string>,
  youAreHere: 'You are here',
  sharing: 'Sharing your table',
  footer: 'Seating by Baithak · keeps you warm, and keeps the uncles apart',
  share: 'Share on WhatsApp',
  shareText: (name: string, table: string, event: string, url: string) => `${name}: Table ${table} at ${event}. ${url}`,
  needHelp: 'Need help getting there?',
  helpOpt: {
    wheelchair: ['Wheelchair escort', 'Someone pushes you along the paved path'],
    walker: ['An arm to lean on', 'Someone walks with you, slowly'],
    elder: ['Help for an elder', 'For Dadi, Nani or anyone who needs care'],
    other: ['Needs a hand', 'Someone comes to help'],
  } as Record<HelpKind, [string, string]>,
  notePlaceholder: 'Anything we should know? e.g. at the main gate with my grandson',
  ask: 'Ask a volunteer',
  sending: 'Sending…',
  helpOpen: "We've told the volunteers. Someone will accept in a moment.",
  helpOnWay: (by: string) => `${by} is on the way to you.`,
  someone: 'A volunteer',
  helpDone: "You're at your table. Enjoy the evening!",
  stay: (table: string) => `Stay where you are. We'll take you to Table ${table}.`,
  stepAsked: 'Asked',
  stepOnWay: 'On the way',
  stepOnWayBy: (by: string) => `${by} on the way`,
  stepDone: 'At your table',
  live: 'Updates by itself, no need to refresh',
  // volunteer queue
  queue: 'Volunteer queue',
  waiting: 'waiting',
  onTheWay: 'on the way',
  done: 'done',
  liveQueue: 'Live, refreshes every 5 s',
  youAre: "You're",
  change: 'change',
  tapHint: 'Tap "I\'m on it" to take a request.',
  imOnIt: "I'm on it",
  doneSeated: "Done, they're seated",
  takeOver: "I'll take over",
  reopen: 'Reopen',
  takeThem: ['Take them to', ''] as [string, string],
  tableWord: 'Table',
  noTable: 'No table yet: ask the host',
  waitingFor: (t: string) => `waiting ${t}`,
  byOnWay: (by: string) => `${by} on the way`,
  justNow: 'just now',
  mins: (n: number) => (n === 1 ? '1 min' : `${n} min`),
  hours: (h: number, m: number) => `${h} h ${m} min`,
  loadingQueue: 'Loading the queue…',
  nobodyWaiting: 'No one is waiting right now',
  nobodyHint: 'When a guest taps "Need help getting there?" on find-my-seat, it shows up here.',
  showDone: (n: number) => `Show done tonight (${n})`,
  hideDone: (n: number) => `Hide done tonight (${n})`,
  expected: 'Expected arrivals who may need help',
  expectedHint: 'Wheelchair and walker users, by table. Keep an eye out for them at the gate.',
  nobodyListed: 'Nobody on the list.',
  yourName: 'Your name',
  nameHint: "So the guest and the other volunteers know who's coming. Asked once, saved on this phone.",
  namePh: 'e.g. Arjun',
  save: 'Save',
  need: {
    wheelchair: 'Wheelchair', walker: 'Uses a walker', hearing: 'Hearing aid',
    smoke_sensitive: 'Asthma: keep away from smoke', cold_sensitive: 'Feels the cold',
  } as Record<Need, string>,
  kindLabel: { wheelchair: 'Wheelchair escort', walker: 'Arm to lean on', elder: 'Help for an elder', other: 'Needs a hand' } as Record<HelpKind, string>,
}

type Dict = typeof EN

const HI: Dict = {
  welcome: 'स्वागत है',
  findTitle: 'आइए! अपनी टेबल ढूँढिए',
  namePlaceholder: 'अपना नाम लिखिए',
  looking: 'ढूँढ रहे हैं…',
  noMatch: 'इस नाम से अभी कोई नहीं मिला। सिर्फ़ पहला नाम लिखकर देखिए, या गेट पर घरवालों से पूछ लीजिए। 🙏',
  table: 'आपकी टेबल',
  notComing: (name: string) => `${name} का नाम "नहीं आ रहे" में लिखा है। अगर प्लान बदला है तो घरवालों से पूछ लीजिए।`,
  feelsLike: (c: string) => `${c} जैसा महसूस होगा`,
  band: { cozy: 'गरमाहट भरी', okay: 'ठीक-ठाक', chilly: 'थोड़ी ठंडी' },
  youAreHere: 'आप यहाँ हैं',
  sharing: 'आपकी टेबल पर साथ में',
  footer: 'बैठक की सीटिंग · आपको गरम रखे, और रूठे चाचा-मामा को दूर',
  share: 'WhatsApp पर भेजें',
  shareText: (name: string, table: string, event: string, url: string) => `${name}: ${event} में टेबल ${table}। ${url}`,
  needHelp: 'वहाँ तक पहुँचने में मदद चाहिए?',
  helpOpt: {
    wheelchair: ['व्हीलचेयर के साथ कोई ले चले', 'कोई पक्के रास्ते से व्हीलचेयर लेकर चलेगा'],
    walker: ['सहारे के लिए किसी का हाथ', 'कोई आपके साथ धीरे-धीरे चलेगा'],
    elder: ['बुज़ुर्गों के लिए मदद', 'दादी, नानी या जिन्हें भी देखभाल चाहिए'],
    other: ['थोड़ी मदद चाहिए', 'कोई मदद के लिए आएगा'],
  },
  notePlaceholder: 'कुछ बताना हो तो लिखिए, जैसे: मेन गेट पर पोते के साथ हूँ',
  ask: 'वॉलंटियर को बुलाइए',
  sending: 'भेज रहे हैं…',
  helpOpen: 'वॉलंटियर्स को ख़बर कर दी है। कोई एक पल में जवाब देगा।',
  helpOnWay: (by: string) => `${by} आपके पास आ रहे हैं।`,
  someone: 'एक वॉलंटियर',
  helpDone: 'आप अपनी टेबल पर पहुँच गए। शाम का मज़ा लीजिए!',
  stay: (table: string) => `जहाँ हैं वहीं रहिए, आपको टेबल ${table} तक ले चलेंगे।`,
  stepAsked: 'मदद माँगी',
  stepOnWay: 'रास्ते में',
  stepOnWayBy: (by: string) => `${by} रास्ते में`,
  stepDone: 'टेबल पर',
  live: 'अपने-आप अपडेट होता है, रीफ़्रेश की ज़रूरत नहीं',
  queue: 'वॉलंटियर लिस्ट',
  waiting: 'इंतज़ार में',
  onTheWay: 'रास्ते में',
  done: 'हो गया',
  liveQueue: 'लाइव, हर 5 सेकंड में अपडेट',
  youAre: 'आप हैं',
  change: 'बदलें',
  tapHint: 'किसी की मदद लेने के लिए "ये मेरे ज़िम्मे" दबाइए।',
  imOnIt: 'ये मेरे ज़िम्मे',
  doneSeated: 'हो गया, बैठा दिया',
  takeOver: 'अब मेरे ज़िम्मे',
  reopen: 'फिर से खोलें',
  takeThem: ['इन्हें', 'तक ले जाइए'],
  tableWord: 'टेबल',
  noTable: 'अभी टेबल तय नहीं: होस्ट से पूछिए',
  waitingFor: (t: string) => `${t} से इंतज़ार`,
  byOnWay: (by: string) => `${by} रास्ते में`,
  justNow: 'अभी-अभी',
  mins: (n: number) => `${n} मिनट`,
  hours: (h: number, m: number) => `${h} घंटे ${m} मिनट`,
  loadingQueue: 'लिस्ट आ रही है…',
  nobodyWaiting: 'अभी कोई इंतज़ार में नहीं है',
  nobodyHint: 'जब कोई मेहमान find-my-seat पर "मदद चाहिए?" दबाएगा, वो यहाँ दिखेगा।',
  showDone: (n: number) => `आज के पूरे हुए दिखाएँ (${n})`,
  hideDone: (n: number) => `आज के पूरे हुए छिपाएँ (${n})`,
  expected: 'आने वाले मेहमान जिन्हें मदद लग सकती है',
  expectedHint: 'व्हीलचेयर और वॉकर वाले मेहमान, टेबल के हिसाब से। गेट पर इनका ध्यान रखिए।',
  nobodyListed: 'लिस्ट में कोई नहीं।',
  yourName: 'आपका नाम',
  nameHint: 'ताकि मेहमान और बाकी वॉलंटियर जानें कि कौन आ रहा है। एक बार पूछेंगे, इसी फ़ोन में याद रहेगा।',
  namePh: 'जैसे: अर्जुन',
  save: 'सेव करें',
  need: {
    wheelchair: 'व्हीलचेयर', walker: 'वॉकर से चलते हैं', hearing: 'कम सुनाई देता है',
    smoke_sensitive: 'दमा: धुएँ से दूर रखें', cold_sensitive: 'ठंड जल्दी लगती है',
  },
  kindLabel: { wheelchair: 'व्हीलचेयर से ले चलना', walker: 'सहारा देकर ले चलना', elder: 'बुज़ुर्ग की मदद', other: 'थोड़ी मदद' },
}

export function readLang(): Lang {
  try { return localStorage.getItem(KEY) === 'hi' ? 'hi' : 'en' } catch { return 'en' }
}

/** The chosen language, remembered on this phone, shared by find-my-seat and the volunteer queue. */
export function useLang(): [Lang, (l: Lang) => void, Dict] {
  const [lang, setLang] = useState<Lang>(readLang)
  useEffect(() => {
    document.documentElement.lang = lang === 'hi' ? 'hi' : 'en'
    return () => { document.documentElement.lang = 'en' }
  }, [lang])
  const set = (l: Lang) => {
    setLang(l)
    try { localStorage.setItem(KEY, l) } catch { /* fine */ }
  }
  return [lang, set, lang === 'hi' ? HI : EN]
}
