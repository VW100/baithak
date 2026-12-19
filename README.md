# Baithak

[![CI](https://github.com/VW100/baithak/actions/workflows/ci.yml/badge.svg)](https://github.com/VW100/baithak/actions/workflows/ci.yml)

Seating planner for Indian winter weddings. It keeps Dadi warm, keeps the feuding uncles apart, and handles the night itself: the cold creeping in at 11 pm, the smoke changing direction, the WhatsApp RSVPs that keep arriving, and Bauji who needs a wheelchair escort from the gate.

**Live app:** https://baithak-dfbi9s.amplify.app
**Demo video:** _(link added at submission)_

Built for WeMakeDevs × AWS WinterHacks, December 2026.

![Planner screenshot](docs/planner.png)

## The problem

Shaadi season peaks in December, and a lot of receptions happen on open lawns at night. At 8°C, where you sit matters. Near a patio heater it's pleasant. By the gate that opens onto a field it's miserable. The angithi keeps people warm, but its smoke drifts with the wind, which is bad news for anyone with asthma.

Seating is usually done on a printed sheet by one stressed family member. On top of the cold, they're juggling who has a wheelchair, which uncles haven't spoken since the property dispute, and which friend groups will sulk if split up. Then the RSVPs keep changing in the family WhatsApp group, the tent house places heaters by feel, and on the night itself it gets colder than anyone planned for.

There are good tools for sending invites on WhatsApp, and drag-and-drop seating charts. I couldn't find anything that thinks about the physical night: the cold, the smoke, the distances, the changes after the plan is printed. That's the gap Baithak tries to fill.

## Who it's for

- **The family member holding the seating sheet.** Usually a mama, bua or the bride's brother, doing it on paper the week before. Baithak is free for them: open the demo, swap in your lawn photo and guest list, and seat everyone.
- **Wedding planners and tent houses.** One tent house sets up dozens of receptions in a season, and the heaters and angithis are theirs. The heater planner and the caterer sheet speak to their costs. A per-wedding fee or a seasonal plan would fit here.
- **Lawn and farmhouse owners.** The same lawn hosts wedding after wedding, so a layout read once from a photo is reused every time.

Why this season: India has roughly 8–10 million weddings a year, and about 4.6 million of them fall in the 45-day winter peak ([Kotak MF](https://www.kotakmf.com/Information/blogs/indias-fourth-largest-industry-wedding-blitz_), [Ken Research](https://www.kenresearch.com/industry-reports/india-wedding-market)). Many of those receptions are outdoors at night.

Where it fits: tools like [Weddingkart](https://www.thequint.com/brandstudio/partner-weddingkart-ai-wedding-guest-management-india) handle WhatsApp invites and RSVPs, and seating apps like [GuestyList](https://www.capterra.in/software/1097101/GuestyList) do drag-and-drop charts. I couldn't find one that plans for the cold, the smoke and the changes on the night itself.

## What it does

**Before the wedding**
- **Reads the venue like a heat map.** Every heater, angithi, open gate and the wind feed a small micro-climate model, so each table gets a "feels like" temperature and a smoke level.
- **Seats everyone with a real optimiser.** Families sit together, wheelchair users get the paved aisle, feuds are kept apart by real distances, elders and babies get the warm tables, and friend groups stay together where possible. Three CP-SAT searches run in parallel and the best plan wins.
- **Rules in plain words.** "Pappu chacha and Kunal should not be at the same table" becomes a rule with the right two guests. Amazon Nova understands chacha, mama, bua and mausi.
- **Plans for the real forecast.** The demo wedding is in Amritsar on 23 Dec, and the plan uses that night's live forecast for the dinner hour. (On 18 Dec the forecast said 11.5°C at 9 pm, dropping to 8.6°C with dense fog by 11 pm; by that evening it had changed to a milder 12.4°C. Real forecasts move, which is exactly why Night Watch exists.)
- **Heater planner.** "Do we have enough heaters?" Baithak sizes them for the coldest hour of the night. It sizes them for the coldest forecast hour minus a safety margin (2°C by default, because forecasts move). On the evening of 18 Dec the forecast said 12.4°C at 11 pm. Sized for 10.4°C, the demo lawn's 9 heaters placed by feel left 15 guests at chilly tables, while 4 heaters in the planned spots left nobody below 14°C and kept every elder and baby cozy. I checked both with the full solver, not just the quick estimate. You enter the tent house's quote and see the cost.
- **Venue from a photo.** Snap the tent house's hand-drawn layout. Nova turns it into tables, gates, stage, heaters and angithis, ready to seat.

**When things change**
- **RSVP inbox.** Paste the family group's messages or drop a screenshot. "Dinesh ji ki mummy bhi aayengi, chalne mein dikkat hai" becomes "+1 with Rekha Bua's family (walker)"; "Pinky ko khaansi hai, dhuen se door rakhna" becomes "Pinky: smoke-sensitive". You approve, and only the people affected move.
- **Repairs, not redos.** The solver gets a big reward for every guest it leaves alone. Adding the Gupta family (+6, with 88-year-old Bauji in a wheelchair and a 6-month-old) moves one or two small families, and the result is proven optimal.
- **Shows what it changed.** Every plan is scored next to the usual paper chart (families in list order, front tables first). On the demo that chart leaves 7 elders and babies without a cozy seat, 4 feuds too close and 8 wheelchair users off the paved aisle; Baithak's plan has none of those.
- **Explains itself.** Click any table to see why each family is there. If two rules can't both be true, it names exactly which ones clash.
- **Ask Baithak.** A chat agent for the host, which you can type or talk to (English or Hindi): "Where is Dadi?", "Do we have enough heaters? Tent wala charges 2500", "Anyone waiting at the gate?", "Bunty can't come".

**On the night**
- **Night Watch.** Every hour from 5 pm to 2 am, Baithak looks an hour ahead in the forecast. If it will turn colder or the smoke will drift onto someone, it re-seats only the guests who'd be affected and emails the host. You can also rehearse: "what if it's 3°C colder than forecast at 11?" On the demo, that drill catches that the groom's Nani and her 4-month-old grandson would lose their cozy table, and moves just them. It also warns about fog for the drive home.
- **Control room.** A big-screen view for the wedding night. "Play the night" runs the real forecast hour by hour: the lawn cools, the angithi smoke swings with the wind, and it lists exactly who would feel it and when, with one click to re-seat them. Live panels show the escort queue, the next chai round and fog for the drive home.
- **Find my seat.** One QR code at the gate. Guests type their name and see their table, who they're sitting with, and the way from the entrance, in English or Hindi. A 🔊 button has Amazon Polly read it out loud in Hindi for elders who can't read small text, and they can share it on WhatsApp.
- **Send everyone their table.** One page lists every family with a ready WhatsApp message ("Namaste Sharma ji! Your family's table is 12…"), so the host can send seats before the night.
- **Escort help.** From that same page, a guest (or Dadi's grandson) can ask for a wheelchair escort. Volunteers at the gate get a live queue with the table and the path.
- **Caterer sheet, chai rounds and the shawl desk.** Veg, Jain and non-veg counts per table, hot drinks sent to the coldest tables first, and how many shawls to keep at which tables for the coldest hour.

## Try it in two minutes

There's also a built-in **✦ Tour** in the planner's top bar that points at each of these.

1. Open the live app, then **Open the demo wedding**, then **Seat everyone**. Watch the Step Functions pipeline run, then click on Dadi's table.
2. **Night watch** tab: run the real check for **11 pm**, then the **3°C colder** drill. The drill finds who would get cold and re-seats just them. Plan history can undo it.
3. **RSVP inbox** (top bar): **Try the demo screenshot**, then **Read messages**, then **Apply & re-seat**.
4. **Heaters** tab: **Plan heaters**. Click a bar to preview the layout on the map.
5. Back on the home page: **Plan your own lawn from a photo**, then try the sample sketch.
6. **Find-my-seat QR**: open it on your phone, tap 🔊 to hear your table in Hindi, ask for an escort, then open the volunteer queue.
7. **⋯ → Control room**: press **Play the night**.

## Where AWS fits

![Architecture](docs/architecture.png)

| Piece | AWS service | What it does here |
|---|---|---|
| Frontend | **AWS Amplify Hosting** | Serves the React app |
| API | **Amazon API Gateway** (HTTP API) + **AWS Lambda** | Events, plans, rules, heater planner, inbox, venue import, escort queue |
| Seating pipeline | **AWS Step Functions** | Check feasibility, three CP-SAT runs in parallel (Map state), score and explain, Nova summary, publish (direct DynamoDB write). The UI shows the steps live. |
| Optimiser | **AWS Lambda** (3 GB, ×3 in parallel) | Google OR-Tools CP-SAT, packaged as Linux wheels without Docker |
| Night Watch | **Amazon EventBridge Scheduler** + **AWS Lambda** + **Amazon SNS** | Hourly checks on the wedding night, minimal re-seat, email to the host |
| Storage | **Amazon DynamoDB** | Events, every plan version, the watch log, escort requests |
| Voice | **Amazon Polly** (Kajal, Indian voice) | Reads a guest's table out loud in Hindi or English |
| Language and vision | **Amazon Bedrock (Amazon Nova 2 Lite)** | Plain-word rules, WhatsApp texts and screenshots, layout sketches, guest lists, host summaries |
| Agent | **Strands Agents** on Lambda | "Ask Baithak", with 11 tools |
| Monitoring | **Amazon CloudWatch** | A `Baithak` dashboard: seating runs, solver runs, Nova calls and tokens, API traffic and latency, DynamoDB use |
| Infra as code | **AWS SAM** | One `template.yaml` for the whole backend, dashboard included |

The weather comes from Open-Meteo (free, no key).

## What it costs

About **$1.04 (≈ ₹97) for a whole 400-guest wedding**, from the first seating weeks before to the last escort on the night, at Sydney on-demand prices and before any free tier. The heater plan alone saved ₹12,000 in the demo.

| One wedding | AWS cost |
|---|---|
| 29,160 API calls, mostly six volunteer phones refreshing every 5 s for 4 hours (API Gateway + Lambda + DynamoDB) | $0.49 |
| 100 table read-outs in Hindi or English (Polly) | $0.36 |
| 120 Amazon Nova calls: rules, WhatsApp messages, summaries, a sketch, agent turns (Bedrock) | $0.15 |
| 13 seating runs: first plan, repairs as RSVPs change, one on the night (Step Functions + CP-SAT on Lambda) | $0.03 |
| 410 phones loading the app (Amplify) | $0.01 |
| 20 agent questions, 9 Night Watch checks, 3 emails | under $0.01 |

How much each action uses was measured on the live stack (CloudWatch and Step Functions history, 17–19 Dec): a seating run is 12 state transitions and about 112 GB-seconds of Lambda ($0.002), and a Nova call averages 2,600 tokens in and 160 out ($0.0013). How many of each a wedding needs is my estimate. The model and its numbers are in [`backend/scripts/cost_per_wedding.py`](backend/scripts/cost_per_wedding.py).

The whole AWS bill for building and testing this, 181 seating runs and 331 Nova calls so far, was **$0.59** on 19 Dec (Cost Explorer, before credits). Most of it is Polly reading out the demo video's narration.

## How the hard parts work

1. **Families are the unit, not people.** A household always shares a table, so I seat households. That's about 155 decisions instead of 400, and families are never split.
2. **Hard rules stay hard.** Seats, wheelchair spots, smoke-free seats for asthmatic guests, pinned VIP tables, and "keep apart by N metres" (turned into banned table pairs) are never traded for comfort.
3. **Comfort matches what the host sees.** Warmth counts more for babies and elders. There's a bonus for every elder or baby at a cozy table (17°C and up) and a big penalty for any at a chilly one (below 14°C).
4. **Three solvers race.** Lambda tops out at 3 GB (about two vCPUs) on this account, so Step Functions runs three CP-SAT searches in parallel with different seeds, one without the greedy warm start, and keeps the best. The warm start seats friend groups as one block first, which the search finds hard to do one person at a time.
5. **Repairs are a separate objective.** The previous plan becomes the starting hint, and every guest who stays put earns a large bonus. During a repair, keeping an elder or baby cozy is worth more than leaving a family of adults where they were.
6. **Night Watch only acts when someone is hurt.** "It's 3°C colder" isn't enough on its own. It re-seats only if an elder or baby would lose their cozy table, or the smoke would reach an asthmatic guest. Otherwise it logs "the plan holds".
7. **Heater planner works backwards.** It adds heaters one at a time where they create the most useful warm seats at the coldest forecast hour (minus the safety margin). It checks every option by seating everyone, and recommends the smallest number that leaves nobody chilly. Heaters never go in the wheelchair aisle or next to an angithi.
8. **Sketches get cleaned up.** Nova places tables roughly right. Then they snap to the rows and columns they clearly belong to, get nudged apart until no two tables' chairs touch, nothing is left on the stage or by the washrooms, gates move onto the boundary, and the tables beside the paved path get wheelchair spots.
9. **Clashes get explained.** If the model is infeasible, a second pass puts every hard rule behind an assumption and asks CP-SAT for the clashing subset.
10. **The AI doesn't get the last word.** A wish in plain words comes back as a preview listing exactly who it covers. If a first name is shared ("there are 6 guests called Kamla"), it asks which one. Nova's host summary is checked against the scorecards: if it says "all wishes granted" when one wasn't, it's rewritten or replaced with the plain numbers.
11. **Only the planner can change a wedding.** Creating a wedding returns a private key that stays in the planner's browser. Every change needs it. The QR link guests scan can only look up seats and ask for help.

## Run it yourself

Backend (needs AWS CLI v2, SAM CLI, uv and Python 3.13; no Docker):

```bash
cd backend
AWS_PROFILE=<your-profile> ./deploy.sh      # builds Linux wheels with uv, then sam deploy
```

Frontend:

```bash
cd frontend
npm install
echo "VITE_API_URL=<ApiUrl from the stack outputs>" > .env.production
npm run build
aws amplifygen3 deploy --prebuilt dist --app baithak
```

Without `VITE_API_URL` the frontend runs on bundled demo data, which is handy offline.

Tests (hard rules, warmth, repairs, clash explanations, Night Watch decisions, heater planner, sketch cleanup, Hinglish needs):

```bash
cd backend
uv venv && uv pip install ortools pytest boto3
.venv/bin/python -m pytest -q tests
```

## Repo map

- `backend/src/baithak/venue.py`: micro-climate model (heat, draught, smoke, noise)
- `backend/src/baithak/solver.py`, `greedy.py`, `weights.py`: CP-SAT model, warm start, repairs, clash explanation
- `backend/src/baithak/weather.py`, `watch.py`, `nightwatch.py`: forecast, the "who would get hurt" check, scheduling and alerts
- `backend/src/baithak/heaters.py`: heater planner
- `backend/src/baithak/layout.py`: sketch to venue clean-up
- `backend/src/baithak/nova.py`: Amazon Nova prompts with structured (tool) outputs
- `backend/src/baithak/escort.py`: escort queue
- `backend/src/handlers/`: API, pipeline steps, solver, Night Watch and Strands agent Lambdas
- `backend/template.yaml`: the whole backend in SAM
- `frontend/`: React + Vite app
- `video/`: scripts that recorded and cut the demo video

## AI tools used

- **Claude Code** (AI coding assistant) was used to write and debug much of the code, backend and frontend.
- **Amazon Nova 2 Lite** (via Amazon Bedrock) runs inside the product: rules, inbox, sketches, guest lists, summaries and the agent.

## Known limits

- A first full solve takes about 25 seconds end to end and isn't always proven optimal; the app shows when it stopped at the time limit. Repairs are proven optimal in a few seconds.
- It scales, with a trade-off. In a test with 1,004 guests on 110 tables, every hard rule still held inside the 20-second limit (everyone seated, feuds apart, wheelchair and smoke-free seats), but soft wishes got less attention: a score of about 90, against 98 at 400 guests.
- The micro-climate numbers are a model, not a measurement. They're good for ranking tables, not a forecast you'd quote.
- Reading a sketch gets most tables within a couple of metres. Unusual layouts may need a second photo or a manual fix.
- Email alerts go through Amazon SNS, so the host has to confirm the subscription email first. SMS isn't available on this AWS account.
