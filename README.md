# Nightjet Scout

A small local PoC application for NJ/EN night-train connections. Routing data comes from the ÖBB/Scotty HAFAS profile; availability and price signals come from Nightjet endpoints on `nightjet.com`.

## Getting Started

```bash
npm install
npm run server
npm run dev
```

Then open the app in your browser at the Vite port. If `5173` is already in use, Vite will automatically fall back to another port, for example `http://127.0.0.1:5175`.

## Configuration

The backend uses `hafas-client` with the ÖBB profile. For production use, make sure to set your own contact information in the user agent:

```bash
SCOTTY_USER_AGENT="https://your-project.example or mail@example.com" npm run server
```

Note: `hafas-client` talks to mobile HAFAS endpoints, like the ones used by official apps. The Nightjet check uses undocumented web endpoints of the Nightjet booking component. Before using this in production or in a public application, verify the relevant permissions and terms of use, and avoid high request rates.

## Nightjet-PoC

The `POST /api/ticket-availability` endpoint checks the first NJ/EN leg of a Scotty connection against Nightjet:

- primarily via `/nj-booking-ocp/destinations/offers/...`
- with a fallback via `/nj-booking-ocp/connection/...` and `/offer/get`

It does not make a booking, does not log in, and does not bypass protection mechanisms. If Nightjet does not return clear price or availability signals, the endpoint deliberately responds with `unknown`.
