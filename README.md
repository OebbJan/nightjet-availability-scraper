# Nightjet Scout

Kleine lokale PoC-Anwendung für NJ/EN-Nachtzugverbindungen. Das Routing kommt aus dem ÖBB/Scotty-HAFAS-Profil, die Verfügbarkeits-/Preissignale kommen aus Nightjet-Endpunkten von `nightjet.com`.

## Start

```bash
npm install
npm run server
npm run dev
```

Danach die App im Browser unter dem Vite-Port öffnen. Wenn `5173` belegt ist, weicht Vite automatisch aus, z. B. auf `http://127.0.0.1:5175`.

## Konfiguration

Das Backend nutzt `hafas-client` mit dem ÖBB-Profil. Setze für produktive Nutzung unbedingt einen eigenen Kontakt im User-Agent:

```bash
SCOTTY_USER_AGENT="https://dein-projekt.example oder mail@example.com" npm run server
```

Hinweis: `hafas-client` spricht mobile HAFAS-Endpunkte an, wie sie auch offizielle Apps nutzen. Die Nightjet-Prüfung nutzt nicht dokumentierte Web-Endpunkte der Nightjet-Buchungskomponente. Prüfe vor produktiver oder öffentlicher Nutzung die Erlaubnis bzw. Nutzungsbedingungen und vermeide hohe Abfragefrequenzen.

## Nightjet-PoC

Der Endpoint `POST /api/ticket-availability` prüft die erste NJ/EN-Leg einer Scotty-Verbindung gegen Nightjet:

- primär via `/nj-booking-ocp/destinations/offers/...`
- fallbackweise via `/nj-booking-ocp/connection/...` und `/offer/get`

Er macht keine Buchung, loggt sich nicht ein und umgeht keine Schutzmechanismen. Wenn Nightjet keine eindeutigen Preis-/Verfügbarkeitssignale liefert, antwortet der Endpoint bewusst mit `unknown`.
