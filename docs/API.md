# Baithak HTTP API (v1)

Base URL: API Gateway HTTP API (`VITE_API_URL` in the frontend). JSON in, JSON out. CORS open.
IDs: events `ev_xxxxxxxx`, guests `G001…`, households `H001…`, tables `T01…`, rules `R1…`.

**Who can change a wedding.** `POST /events` returns `{id, hostKey}`. Every call that changes the wedding
(`PUT /events/{id}`, `solve`, `plan`, `weather/plan`, `watch`, `watch/check`, `heaters/apply`, `inbox`,
`plans/{v}/restore`, `ai/rule`, `ask`) needs that key in the `x-host-key` header, or it gets a 403.
The frontend keeps the key in the creator's browser. The guests' find-my-seat link, the escort queue
and the read-only views (`GET /events/{id}`, `seat`, `check`, `heaters/plan`, `plans`, `say`) don't need it.

## Shapes

```ts
type Venue = { name: string; ambientC: number; nightOf: string; wind: {fromDeg:number; kmh:number; label:string};
  width: number; height: number;                        // metres, +x east, +y south (screen space)
  tables: {id:string; label:string; x:number; y:number; seats:number; accessible:boolean; wheelchairSlots:number; vip:boolean}[];
  features: Feature[] };
type Feature =
  | {id:string; type:'stage'|'dj'|'buffet'|'washroom'|'aisle'|'ramp'; label:string; x:number; y:number; w:number; h:number; noiseRadius?:number}
  | {id:string; type:'gate'; label:string; x:number; y:number; radius:number; strength:number}
  | {id:string; type:'heater'; label:string; x:number; y:number; radius:number; strength:number}
  | {id:string; type:'angithi'; label:string; x:number; y:number; radius:number; strength:number; smokeRadius:number};
type Guest = { id:string; name:string; household:string; side:'bride'|'groom'|'both';
  age:'elder'|'adult'|'teen'|'child'|'infant'; needs:('wheelchair'|'walker'|'hearing'|'smoke_sensitive'|'cold_sensitive')[];
  relation:string; rsvp:'yes'|'no'; late?:boolean };
type Household = { id:string; label:string; side:'bride'|'groom'|'both' };
type Rule =
  | {id; type:'apart'; a:string[]; b:string[]; minMeters:number; hard:boolean; text:string; reason?:string; enabled?:boolean}
  | {id; type:'together'; who:string[]; hard:boolean; text:string}
  | {id; type:'near'|'far'; who:string[]; feature:'stage'|'washroom'|'buffet'|'dj'|'ramp'|'heater'; hard:boolean; text:string}
  | {id; type:'pin'; who:string[]; table:string; hard:boolean; text:string};
type Policies = { wheelchairAccess; smokeFree; keepWarm; quietForHearing; kidsAwayFromFire; sideHarmony: boolean };

type TableMetric = { warmth:number; feelsC:number; band:'cozy'|'okay'|'chilly'; draught:number; smoke:number; noise:number;
  nearestHeat:{id:string|null; m:number}; nearestGate:{id:string|null; m:number};
  dist:{stage:number; buffet:number; washroom:number; dj:number; ramp:number} };
type HeatGrid = { step:number; nx:number; ny:number; feelsC:number[] /* row-major: index = j*nx + i, point (i*step, j*step) */; smoke:(0|1)[] };

type Evaluation = { score:number /*0-100*/;
  cards:{key:'seated'|'warm'|'feuds'|'wheelchair'|'smoke'|'hearing'|'wishes'|'harmony'; label:string; value:number; total:number; extra?:string}[];
  violations:{kind:string; text:string; table?:string; guest?:string; rule?:string; unit?:string}[];   // hard-rule breaks (manual edits)
  rules: Record<ruleId, {ok:boolean; detail:string; meters?:number; tables?:string[]; na?:boolean}>;
  tables: Record<tableId, {guests:string[]; used:number; seats:number; feelsC:number; band:string; smoke:boolean; sides:string[]}>;
  reasons: Record<unitId /* = household id, or "H012#2" for a split family */, string[]>;   // "why here" bullets, ✓/✗ prefixed for rules
  unseated: string[] };

type Plan = { version:number; createdAt:string; mode:'fresh'|'repair'|'manual'; eventVersion:number;
  changeSummary:string|null; status:'OPTIMAL'|'FEASIBLE'|'MANUAL';
  assignment: Record<guestId, tableId>; unitOfGuest: Record<guestId, unitId>;
  moves:{guest:string; from:string; to:string}[]; newlySeated:string[];
  gapPct:number; solveMs:number; stats:{families:number; tables:number; variables:number; constraints:number};
  evaluation: Evaluation; narrative: string|null };
type Scenario = { id:string; title:string; detail:string; add?|update?|remove?: object };   // canned last-minute RSVP changes
```

## Endpoints

| Method & path | Body | Returns |
|---|---|---|
| `POST /events` | `{sample:true}` or `{name, subtitle?, venue, households, guests, rules, policies}` | `201 {id}` |
| `GET /events/{id}` | | `{event:{id,name,subtitle,venue,households,guests,rules,policies,version}, derived:{tableMetrics:Record<tableId,TableMetric>, heatGrid}, plan:Plan\|null, scenarios:Scenario[]}` |
| `PUT /events/{id}` | any of `{name, guests, households, rules, policies}` | same as GET (version bumped; `plan.eventVersion < event.version` means "plan is stale") |
| `POST /events/{id}/solve` | `{mode:'fresh'}` or `{mode:'repair', change?: Scenario-like {add\|update\|remove}}` | `202 {jobId}`: runs the Step Functions pipeline. With `change`, the change is applied to the event first. |
| `GET /jobs/{jobId}` | | `{status:'RUNNING'\|'SUCCEEDED'\|'FAILED', steps:{name:string; status:'pending'\|'running'\|'done'\|'failed'\|'skipped'; ms?:number}[], planVersion?:number, conflicts?:{kind,text}[], error?:string}` |
| `POST /events/{id}/check` | `{assignment}` | `Evaluation` (instant score of a hand-edited plan) |
| `PUT /events/{id}/plan` | `{assignment}` | `Plan` (saved as mode `manual`) |
| `GET /events/{id}/seat?q=<name>` | | `{event:{name,subtitle}, venue, matches:{guestId,name,relation,table:{id,label,x,y},feelsC,band,tablemates:string[]}[]}` (public guest lookup) |
| `POST /ai/rule` | `{eventId, text}` | `{rule:Rule\|null, interpretation:string, unresolved:string[]}` (Amazon Nova turns plain words into a rule) |
| `POST /ai/guests` | `{text}` | `{households:Household[], guests:Guest[], notes:string}` (Amazon Nova parses a messy WhatsApp-style list) |
| `POST /events/{id}/ask` | `{message, history?:{role:'user'\|'assistant', text}[]}` | `{reply:string, actions:{type:string, detail:string}[], jobId?:string}` (Strands agent "Ask Baithak") |

Pipeline step names (in order): `Check feasibility`, `Optimise seating`, `Score & explain`, `Write host summary`, `Publish plan`.

## Night Watch (live forecast + hourly checks on the wedding night)

Event docs now carry `weather: {date, startHour, endHour, planHour, planned, hours, fog, fetchedAt?, error?}` and `venue.location: {lat, lon, place}`. Hours use a "night clock": 23 = 11 pm, 24 = midnight, 25 = 1 am. `planned` is the condition the seating assumes: `{hour, time, ambientC (apparent temp), wind:{fromDeg, kmh, label}, visibilityM}`. `GET /events/{id}` also returns `watch: {enabled, schedule:{name,from,to,every}|null, alertsTo, alertsNote, log:[{at, source, hour, changed, jobId, text}]}`.

| Method & path | Body | Returns |
|---|---|---|
| `GET /events/{id}/weather` | | `{location, date, startHour, endHour, planned, hours:[{time, hour, tempC, feelsC, windKmh, windFromDeg, visibilityM}], fog:{hour, visibilityM, text}\|null, watch, error?}` (live Open-Meteo forecast, 5 pm to 2 am) |
| `POST /events/{id}/weather/plan` | `{hour}` | same as GET event. The venue now assumes that hour's feels-like temperature and wind (event version bumps, so the plan goes stale) |
| `POST /events/{id}/watch` | `{enabled, email?}` | watch state. Enabling creates an EventBridge Scheduler schedule (hourly, 2 h before start until 2 am) and optionally subscribes the email to SNS alerts (the recipient must confirm) |
| `POST /events/{id}/watch/check` | `{hour?, whatIf?: {deltaC?: -10..10, windFromDeg?: 0..360, windKmh?: 0..60}}` (whatIf = a labelled drill: "what if it's 3°C colder than forecast / the wind swings round?"; the result carries `drill` and its summary starts with "Drill (…)") | `{changed, hour, reasons:[{kind,text}], impact:[{kind:'cold'\|'smoke', table, guests:[names], text}], conditions, planned, fog, summary?\|text?, jobId:string\|null, log}`. With `changed`, a minimal-move re-seat has started: poll `/jobs/{jobId}` like any solve. |

Examples: `frontend/public/mock/weather.json`, `watch_check_22.json` (holds), `watch_check_23.json` (re-seats), `event_after_night_watch.json`.

## Heater planner

Sizes patio heaters for the coldest forecast hour of the event (`design`), adding them one at a time where they create the most useful warm seats; each option is checked by seating everyone (greedy) and counting elders/babies at cozy tables and guests at chilly ones. Heaters never go in the wheelchair aisle, on the stage or within 4 m of an angithi.

| Method & path | Body | Returns |
|---|---|---|
| `POST /events/{id}/heaters/plan` | `{pricePerHeater?: number (₹/night, default 2000), maxHeaters?: 1..20, marginC?: 0..6 (default 2: size for a bit colder than the forecast)}` | `{design:{hour, forecastC, marginC, ambientC (= forecastC − marginC), source}, pricePerHeater, current: Option, options: Option[] (n = 0..max, nested: option n+1 = option n plus one heater, except the recommended one which is polished), recommended: n, saving: ₹, note: string, candidates:[{x,y}]}` where `Option = {n, positions:[{x,y}], cost, vulnerableCozy, vulnerableTotal, chillyGuests, cozyTables, seated}` |
| `POST /events/{id}/heaters/apply` | `{positions:[{x,y}]}` | same as GET event: venue now has exactly these patio heaters (angithis kept); version bumps, so re-seat |

Examples: `frontend/public/mock/heaters_plan.json`, `event_after_heaters.json`.

## RSVP inbox (WhatsApp messages or a screenshot)

| Method & path | Body | Returns |
|---|---|---|
| `POST /events/{id}/inbox` | `{text?: string (≤6000 chars), image?: {format:'png'\|'jpeg'\|'webp', data: base64 (≤3.5 MB decoded)}}` | `{summary, proposals:[{id, kind:'cancel'\|'needs'\|'join_family'\|'new_family'\|'not_seating', title, detail, from, evidence, confidence, change: object\|null}]}`. Amazon Nova reads Hinglish text or the screenshot and matches people to the guest list. |
| `POST /events/{id}/solve` | `{mode:'repair', changes:[change, …]}` | `202 {jobId}`: applies the approved proposals' `change` objects in order, then re-seats with minimal moves. `change` is one of `{remove:{match}}`, `{update:{match, addNeeds}}`, `{addTo:{household, guests}}`, `{add:{household:{label, side}, guests}}`. |

Examples: `frontend/public/mock/inbox.json`, `event_after_inbox.json`; demo screenshot `video/assets/family_group_chat.png`.

## Venue from a photo (tent-house sketch → venue)

| Method & path | Body | Returns |
|---|---|---|
| `POST /ai/venue` | `{image:{format:'jpeg'\|'png', data: base64 ≤3.5 MB}, name?, widthM?, heightM?}` | `{venue: Venue, derived:{tableMetrics, heatGrid}, stats:{tables, seats, features:{type:count}, accessibleTables}, notes}` (Amazon Nova reads the drawing; tables snap to rows/columns, rectangles get sizes, gates sit on the boundary, tables beside the paved path get wheelchair spots, the two nearest the stage are VIP). ~8 s |
| `POST /events` | `{fromPhoto:true, venue, name?, place?: "Ludhiana", date?: "2026-12-26", guests?, households?, rules?}` | `201 {id}`. Without guests the demo families come along (their VIP pins move to this venue's front tables). `place` is geocoded so Night Watch gets that town's forecast. |

Examples: `frontend/public/mock/venue_from_photo.json`; demo sketch `video/assets/layout_sketch.jpg`.

## Escort help on the night (guests ask, volunteers see a queue)

| Method & path | Body | Returns |
|---|---|---|
| `POST /events/{id}/help` | `{guestId, kind:'wheelchair'\|'walker'\|'elder'\|'other', note?}` | `201 HelpRequest` (`{id, guestId, name, relation, needs, kind, label, note, table:{id,label,x,y}\|null, status:'open', createdAt, updatedAt, by}`); a guest with an open request gets the same one back. Also emails the host via SNS if Night Watch alerts are on. |
| `GET /events/{id}/help` | | `{requests: HelpRequest[] (open first, oldest first), expected:[{guestId, name, relation, needs, table}] (wheelchair/walker guests, by table), counts:{open, on_the_way, done}}` |
| `POST /events/{id}/help/{requestId}` | `{status:'on_the_way'\|'done'\|'open', by?: volunteer name}` | `HelpRequest` |

Guests now also carry `diet: 'veg'\|'jain'\|'nonveg'\|'baby'` (demo data; parsed from guest lists when mentioned). Example: `frontend/public/mock/help_queue.json`.

## Plan history / undo

| Method & path | Body | Returns |
|---|---|---|
| `GET /events/{id}/plans` | | `{plans:[{version, createdAt, mode:'fresh'\|'repair'\|'manual', changeSummary, status, score, moves, newlySeated, eventVersion, current}]}` newest first |
| `POST /events/{id}/plans/{version}/restore` | | same as GET event: a NEW plan version copying that plan's seats, re-scored against the current guest list (guests added since then show as unseated: re-seat with minimal moves to place them). Plans store `conditions:{ambientC, wind, planned}`; restoring also puts those back on the venue (so undoing a Night Watch drill reverts the weather too). |

Example: `frontend/public/mock/plans.json`.

## Read it out (Amazon Polly) and the hand-made baseline

| Method & path | Body | Returns |
|---|---|---|
| `POST /events/{id}/say` | `{guestId, lang:'hi'\|'en'}` | `{text, voice, audio: base64 mp3}`: Amazon Polly (Kajal, Indian voice) reads "Kamla जी, नमस्ते! आपकी टेबल नंबर 4 है। वहाँ हीटर के पास, गरम जगह है।" for elders who can't read small text |

Every plan now carries `vsHandMade: {label, score, rows:[{key, label, handMade, baithak}]}`: the same wedding seated the usual paper way (families in list order, front tables first) scored side by side with Baithak's plan. Only rows that differ are listed.
