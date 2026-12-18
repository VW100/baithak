# Baithak frontend

Vite + React 18 + TypeScript, plain CSS. Hash routing, so it deploys as static files (AWS Amplify Hosting).

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # -> dist/
```

## Config

| Variable | Meaning |
|---|---|
| `VITE_API_URL` | API Gateway base URL (see `docs/API.md`). **Unset = mock mode**: the app runs fully offline on `public/mock/*.json`. |

Add `?mock=1` to any URL (before the `#`) to force mock mode against a deployed build, e.g. `https://…/?mock=1#/`.

## Routes

- `#/`: landing page, "Open the demo wedding"
- `#/e/{id}`: planner (venue heat-map, solver pipeline, score, last-minute RSVP repair, rules, care policies, Ask Baithak)
- `#/e/{id}/seat`: guest "find my seat" page (mobile, opened from the QR)
- `#/e/{id}/print`: printable table cards
