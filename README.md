# Baithak

Seating planner for Indian winter weddings. It keeps Dadi warm, keeps the feuding uncles apart, and re-seats a 400 guest reception in a few seconds when the Guptas call to say six more of them are coming.

**Live app:** https://baithak-dfbi9s.amplify.app
**Demo video:** _(link added at submission)_

Built for WeMakeDevs × AWS WinterHacks, December 2026.

![Planner screenshot](docs/planner.png)

## The problem

Shaadi season peaks in December, and a lot of receptions happen on open lawns at night. At 8°C, where you sit matters. Close to a patio heater it's pleasant. Next to the side gate that opens onto a field it's miserable. The angithi keeps people warm, but its smoke drifts with the wind, which is bad news for anyone with asthma.

Seating is usually done on a printed sheet by one stressed family member. On top of the cold, they're juggling who has a wheelchair, which uncles haven't spoken since the property dispute, and which friend groups will sulk if split up. Then on the day itself the RSVPs keep changing, and redoing the sheet by hand means moving half the hall.

Baithak does that juggling for them.

## What it does

- **Reads the venue like a heat map.** Every heater, angithi, open gate and the wind direction feed a simple micro-climate model. Each table gets a "feels like" temperature (17.9°C at table 4, 9°C by the side gate), and the smoke plume is mapped so asthmatic guests never land in it.
- **Seats everyone with a real optimiser.** Families sit together, wheelchair users get the paved aisle, feuds are hard constraints measured in metres, elders and babies get the warm tables, and friend groups stay together where possible. Under the hood it's a CP-SAT model with about 6,000 yes/no decisions for 400 guests.
- **Takes rules in plain words.** Type "Pappu chacha and Kunal should not be at the same table" and Amazon Nova turns it into a rule with the right two guests. It understands chacha, mama, bua, mausi and friends.
- **Handles last-minute changes without chaos.** When a family is added, someone drops out, or Mausi sprains her ankle at the sangeet and now needs a wheelchair, the plan is repaired, not redone. The solver gets a big reward for leaving people where they were, so it moves as few families as possible. The map then animates exactly who moved.
- **Explains itself.** Click any table to see why each family is there ("Table 4 feels like 17.9°C, 5 m from the stage heater", "✓ 32 m away from Tinku Mama"). If two rules can't both be true, it names the clashing rules instead of just failing.
- **Ask Baithak.** A small chat agent for the host. "Where is Bauji sitting?", "Who among the elders is in the cold?", "Bunty can't come, he has exams" all work. It records the change and starts the re-seat itself.
- **Find my seat.** A QR code for the gate. Guests type their name and see their table, who they're sitting with, and a path from the entrance.

## Where AWS fits

![Architecture](docs/architecture.png)

| Piece | AWS service | What it does here |
|---|---|---|
| Frontend | **AWS Amplify Hosting** | Serves the React app |
| API | **Amazon API Gateway** (HTTP API) + **AWS Lambda** | Events, rules, plans, guest lookup |
| Seating pipeline | **AWS Step Functions** | Check feasibility, then race three solver runs in parallel (Map state), keep the best, score and explain it, write the summary, publish. The UI shows these steps live. |
| Optimiser | **AWS Lambda** (3 GB) | Google OR-Tools CP-SAT, packaged as Linux wheels without Docker |
| Storage | **Amazon DynamoDB** | Events and every plan version (single table, on-demand) |
| Language | **Amazon Bedrock (Amazon Nova 2 Lite)** | Plain-words rules, messy guest lists, and the short host summary |
| Agent | **Strands Agents** on Lambda | "Ask Baithak", with tools for lookups, RSVP changes, rules and re-seating |
| Infra as code | **AWS SAM** | One `template.yaml` for the whole backend |

The last step in the pipeline ("Publish plan") is a direct Step Functions to DynamoDB call, with no Lambda in between.

## How the hard part works

The brief for this idea said the hard part is finding a workable plan when everyone wants the same warm tables, then adjusting it when a family RSVPs at the last minute. Here's what I did:

1. **Families are the unit, not people.** A household always shares a table, so I seat households. That's about 155 decisions instead of 400, and families are never split by construction.
2. **Hard rules stay hard.** Seats per table, wheelchair spots, smoke-free seats for asthmatic guests, pinned VIP tables, and "keep apart by N metres" (turned into banned table pairs). These are never traded off against comfort.
3. **Comfort is a weighted score.** Warmth counts more for infants (8) and elders (6) than for adults (1). There's an extra penalty for leaving any elder or infant at a table that feels below 14°C. Hearing-aid users are kept away from the DJ, kids away from the open fire, and friend groups together.
4. **Three solvers race.** Lambda tops out at 3 GB (about two vCPUs) on this account, so instead of one long solve, Step Functions runs three CP-SAT searches in parallel with different seeds, one of them without the greedy warm start, and keeps whichever scores best.
5. **Repairs are a separate objective.** On a change, the previous plan becomes a starting hint, and every guest who stays put earns a large bonus. In testing, adding the Gupta family (including Bauji, 88, in a wheelchair, and a six-month-old) moves one or two small families and puts the Guptas on a warm aisle table. The result is proven optimal, and the whole pipeline on AWS takes under 10 seconds.
6. **Clashes get explained.** If the model is infeasible, a second pass wraps every hard rule in an assumption and asks CP-SAT for an infeasible subset. You get "These can't all be true at once: Pappu Chacha at table 12; Tinku Mama at table 13; Keep Pappu Chacha and Tinku Mama far apart" instead of "no solution".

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

Without `VITE_API_URL` the frontend runs on bundled demo data, which is handy for offline demos.

Tests (engine: hard rules, warmth, repairs, clash explanations):

```bash
cd backend
uv venv && uv pip install ortools pytest boto3
.venv/bin/python -m pytest -q tests
```

## Repo map

- `backend/src/baithak/venue.py`: micro-climate model (heat, draught, smoke, noise)
- `backend/src/baithak/solver.py`: CP-SAT model, warm start, repair and conflict explanation
- `backend/src/baithak/scoring.py`: scores any plan and writes the "why here" reasons
- `backend/src/baithak/nova.py`: Amazon Nova prompts with structured (tool) outputs
- `backend/src/handlers/`: API, pipeline steps, solver and Strands agent Lambdas
- `backend/template.yaml`: the whole backend in SAM
- `frontend/`: React + Vite app (planner, find-my-seat, printable table cards)

## AI tools used

- **Claude Code** (AI coding assistant) was used to write and debug much of the code, backend and frontend.
- **Amazon Nova 2 Lite** (via Amazon Bedrock) runs inside the product for rule parsing, guest-list parsing, the host summary and the agent.

## Known limits

- The venue in the demo is fixed. There's no layout editor yet, though the model takes any list of tables and features as JSON.
- A first full solve takes about 25 seconds end to end and isn't always proven optimal (the app shows the gap to the best possible plan). Repairs are proven optimal in a few seconds.
- The micro-climate numbers are a model, not a measurement. They're good enough to rank tables, but I wouldn't quote them as a forecast.
