import express from 'express';
import cors from 'cors';
import {createClient} from 'hafas-client';
import {profile as oebbProfile} from 'hafas-client/p/oebb/index.js';
import {checkNightjetAvailability, isNightTrainJourney} from './providers/nightjetAvailability.js';

const app = express();
const port = Number(process.env.PORT || 5174);
const userAgent = process.env.SCOTTY_USER_AGENT || 'local-scotty-routing-app/contact@example.invalid';

const client = createClient(oebbProfile, userAgent);

app.use(cors());
app.use(express.json({limit: '200kb'}));

const productDefaults = {
  nationalExpress: true,
  national: true,
  interregional: true,
  regional: true,
  suburban: true,
  bus: true,
  ferry: true,
  subway: true,
  tram: true,
  onCall: true,
};

const toIsoDate = (value) => {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return undefined;
  return date;
};

const publicLocation = (location) => ({
  type: location.type,
  id: location.id,
  name: location.name || location.address || 'Unbenannter Ort',
  address: location.address,
  poi: Boolean(location.poi),
  latitude: location.latitude ?? location.location?.latitude,
  longitude: location.longitude ?? location.location?.longitude,
  products: location.products,
});

const formatLocationForHafas = (location) => {
  if (!location) return null;
  if (typeof location === 'string') return location;
  if (location.type === 'stop' || location.type === 'station') return location.id || location;
  return location;
};

const summarizeLeg = (leg) => ({
  walking: Boolean(leg.walking),
  distance: leg.distance ?? null,
  line: leg.line ? {
    name: leg.line.name,
    product: leg.line.product,
    mode: leg.line.mode,
    operator: leg.line.operator?.name,
  } : null,
  direction: leg.direction ?? null,
  origin: publicLocation(leg.origin || {}),
  destination: publicLocation(leg.destination || {}),
  departure: leg.departure,
  plannedDeparture: leg.plannedDeparture,
  departureDelay: leg.departureDelay,
  departurePlatform: leg.departurePlatform,
  plannedDeparturePlatform: leg.plannedDeparturePlatform,
  arrival: leg.arrival,
  plannedArrival: leg.plannedArrival,
  arrivalDelay: leg.arrivalDelay,
  arrivalPlatform: leg.arrivalPlatform,
  plannedArrivalPlatform: leg.plannedArrivalPlatform,
  remarks: (leg.remarks || []).slice(0, 4).map((remark) => ({
    type: remark.type,
    text: remark.text,
    code: remark.code,
  })),
});

const summarizeJourney = (journey) => {
  const legs = (journey.legs || []).map(summarizeLeg);
  const first = legs[0];
  const last = legs.at(-1);
  return {
    id: journey.refreshToken || `${first?.departure}-${last?.arrival}-${legs.length}`,
    legs,
    departure: first?.departure,
    arrival: last?.arrival,
    plannedDeparture: first?.plannedDeparture,
    plannedArrival: last?.plannedArrival,
    transfers: Math.max(0, legs.filter((leg) => !leg.walking && leg.line).length - 1),
    isNightTrain: isNightTrainJourney({legs}),
    trainNames: legs.map((leg) => leg.line?.name).filter(Boolean),
    remarks: (journey.remarks || []).slice(0, 5).map((remark) => ({
      type: remark.type,
      text: remark.text,
      code: remark.code,
    })),
  };
};

app.get('/api/health', (_req, res) => {
  res.json({ok: true, provider: 'oebb-hafas', userAgent});
});

app.get('/api/locations', async (req, res, next) => {
  try {
    const query = String(req.query.q || '').trim();
    if (query.length < 2) {
      return res.json([]);
    }

    const locations = await client.locations(query, {
      results: Number(req.query.results || 8),
      language: 'de',
      stops: true,
      addresses: true,
      poi: true,
    });

    res.json(locations.map(publicLocation));
  } catch (error) {
    next(error);
  }
});

app.post('/api/journeys', async (req, res, next) => {
  try {
    const {
      from,
      to,
      when,
      isArrival,
      results = 5,
      products = productDefaults,
      accessibility = 'none',
      bike = false,
      nightTrainsOnly = true,
    } = req.body || {};

    const hafasFrom = formatLocationForHafas(from);
    const hafasTo = formatLocationForHafas(to);
    if (!hafasFrom || !hafasTo) {
      return res.status(400).json({error: 'Start und Ziel sind erforderlich.'});
    }

    const selectedTime = toIsoDate(when);
    const opts = {
      results: nightTrainsOnly ? 10 : Math.min(Math.max(Number(results) || 5, 1), 10),
      language: 'de',
      remarks: true,
      stopovers: false,
      transfers: -1,
      products: {...productDefaults, ...products},
      accessibility,
      bike: Boolean(bike),
    };

    if (isArrival) opts.arrival = selectedTime || new Date();
    else opts.departure = selectedTime || new Date();

    const response = await client.journeys(hafasFrom, hafasTo, opts);
    const journeys = (response.journeys || []).map(summarizeJourney);
    const filteredJourneys = nightTrainsOnly
      ? journeys.filter((journey) => journey.isNightTrain)
      : journeys;

    res.json({
      realtimeDataUpdatedAt: response.realtimeDataUpdatedAt,
      journeys: filteredJourneys.slice(0, Math.min(Math.max(Number(results) || 5, 1), 10)),
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/ticket-availability', async (req, res, next) => {
  try {
    const {journey} = req.body || {};
    if (!journey?.legs?.length) {
      return res.status(400).json({error: 'Eine Journey mit Legs ist erforderlich.'});
    }

    const availability = await checkNightjetAvailability(journey);
    res.json(availability);
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(502).json({
    error: 'Scotty/HAFAS konnte nicht abgefragt werden.',
    detail: error.message,
  });
});

app.listen(port, '127.0.0.1', () => {
  console.log(`Scotty routing API listening on http://127.0.0.1:${port}`);
});
