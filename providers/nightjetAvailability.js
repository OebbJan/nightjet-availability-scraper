const nightjetBaseUrl = 'https://www.nightjet.com/nj-booking-ocp';
const nightjetBookingUrl = 'https://www.nightjet.com/de/ticket-buchen#/home?continue=true';
const nightTrainPattern = /\b(NJ|EN)\s*\d+/i;

const unavailableCodes = new Set([
  'noAvailability',
  'temporarilyUnavailable',
  'insufficientAvailability',
]);

const firstNightTrainLeg = (journey) => (journey.legs || [])
  .find((leg) => !leg.walking && nightTrainPattern.test(leg.line?.name || ''));

const lastNightTrainLeg = (journey) => [...(journey.legs || [])]
  .reverse()
  .find((leg) => !leg.walking && nightTrainPattern.test(leg.line?.name || ''));

const lineNumber = (lineName = '') => {
  const match = lineName.match(/\b(?:NJ|EN)\s*(\d+)/i);
  return match?.[1] || null;
};

const normalizedTrainName = (lineName = '') => {
  const match = lineName.match(/\b(NJ|EN)\s*(\d+)/i);
  return match ? `${match[1].toUpperCase()} ${match[2]}` : null;
};

const ymd = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Vienna',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  return `${parts.find((part) => part.type === 'year').value}-${parts.find((part) => part.type === 'month').value}-${parts.find((part) => part.type === 'day').value}`;
};

const stationNumber = (location) => {
  const id = String(location?.id || '').trim();
  return /^\d{7}$/.test(id) ? id : null;
};

const requestJson = async (path, {method = 'GET', body, token} = {}) => {
  const response = await fetch(`${nightjetBaseUrl}${path}`, {
    method,
    headers: {
      accept: 'application/json',
      ...(token ? {'X-Token': token} : {}),
      ...(body ? {'content-type': 'application/json'} : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = {message: text};
    }
  }

  if (!response.ok) {
    const error = new Error(payload?.njCode || payload?.message || response.statusText);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
};

const startSession = async () => requestJson('/init/start', {
  method: 'POST',
  body: {lang: 'de'},
});

const adultPassengerPayload = () => ({
  objects: [{
    type: 'person',
    birthDate: '1996-01-01',
    cards: [],
  }],
  relations: [],
});

const flattenPrices = (offersResponse) => {
  const prices = [];
  const stack = [offersResponse];
  while (stack.length) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;
    if (typeof current.price === 'number') prices.push(current.price);
    if (Array.isArray(current.objects)) {
      for (const object of current.objects) {
        if (typeof object?.price === 'number') prices.push(object.price);
      }
    }
    for (const value of Object.values(current)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return [...new Set(prices)].sort((a, b) => a - b).slice(0, 8);
};

const bestOfferPrices = (offersResponse) => {
  const rows = Array.isArray(offersResponse) ? offersResponse : [];
  const labels = {
    se: 'Sitzwagen',
    le: 'Liegewagen',
    be: 'Schlafwagen',
  };

  return rows.flatMap((row) => Object.entries(row.bestOffers || {})
    .filter(([, offer]) => typeof offer?.price === 'number')
    .map(([category, offer]) => ({
      category,
      label: labels[category] || category.toUpperCase(),
      name: offer.name,
      price: offer.price,
      formatted: `${labels[category] || category.toUpperCase()}: € ${offer.price.toFixed(2).replace('.', ',')}`,
    })));
};

const warningsFromOffers = (offersResponse) => {
  const warnings = [];
  const stack = [offersResponse];
  while (stack.length) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;
    if (Array.isArray(current.warnings)) warnings.push(...current.warnings);
    for (const value of Object.values(current)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return warnings;
};

export const isNightTrainJourney = (journey) => (journey.legs || [])
  .some((leg) => !leg.walking && nightTrainPattern.test(leg.line?.name || ''));

export const checkNightjetAvailability = async (journey) => {
  const firstLeg = firstNightTrainLeg(journey);
  const lastLeg = lastNightTrainLeg(journey) || firstLeg;
  const trainNames = (journey.legs || [])
    .map((leg) => leg.line?.name)
    .filter((name) => nightTrainPattern.test(name || ''));

  const resultBase = {
    checkedAt: new Date().toISOString(),
    provider: 'nightjet-nj-booking-ocp',
    shopUrl: nightjetBookingUrl,
    matchedTrains: trainNames,
  };

  if (!firstLeg) {
    return {
      ...resultBase,
      status: 'unknown',
      reason: 'not_night_train',
      confidence: 'low',
      message: 'Keine NJ/EN-Leg in dieser Verbindung gefunden.',
    };
  }

  const from = stationNumber(firstLeg.origin);
  const to = stationNumber(lastLeg.destination);
  const date = ymd(firstLeg.plannedDeparture || firstLeg.departure || journey.departure);
  const train = lineNumber(firstLeg.line?.name);
  const trainName = normalizedTrainName(firstLeg.line?.name);
  const departureTime = Date.parse(firstLeg.plannedDeparture || firstLeg.departure || journey.departure);

  if (!from || !to || !date || !train || !trainName || Number.isNaN(departureTime)) {
    return {
      ...resultBase,
      status: 'unknown',
      reason: 'missing_nightjet_data',
      confidence: 'low',
      message: 'Nicht genug Nightjet-Daten für die Verfügbarkeitsprüfung.',
    };
  }

  try {
    const session = await startSession();
    try {
      const destinationOffers = await requestJson(
        `/destinations/offers/${encodeURIComponent(trainName)}/${from}/${to}/${departureTime}?forward=true`,
        {token: session.token},
      );
      const directPrices = bestOfferPrices(destinationOffers);

      if (directPrices.length > 0) {
        return {
          ...resultBase,
          status: 'bookable',
          reason: 'nightjet_destination_offer_signal',
          confidence: 'medium',
          prices: directPrices.map((price) => price.formatted),
          offers: directPrices,
          message: 'Nightjet liefert direkte Verfügbarkeits- und Preissignale für diese NJ/EN-Leg.',
        };
      }
    } catch {
      // Fall through to the stricter booking connection flow.
    }

    const connectionsResponse = await requestJson(`/connection/${from}/${to}/${date}`, {
      token: session.token,
    });
    const connections = connectionsResponse?.connections || [];
    const candidates = connections.flatMap((connection) => (connection.trains || [])
      .map((connectionTrain) => ({connection, connectionTrain})));
    const match = candidates.find(({connectionTrain}) => String(connectionTrain.train || '').includes(train))
      || candidates[0];

    if (!match) {
      return {
        ...resultBase,
        status: 'not_bookable',
        reason: 'no_nightjet_connection',
        confidence: 'medium',
        message: 'Nightjet findet für diese Relation kein buchbares NJ/EN-Angebot.',
      };
    }

    const {objects, relations} = adultPassengerPayload();
    const offersRequest = {
      njFrom: Number(from),
      njDep: match.connectionTrain.departure?.utc,
      njTo: Number(to),
      maxChanges: 0,
      connections: match.connection.trains?.length || 1,
      filter: {
        njTrain: match.connectionTrain.train,
        njDeparture: match.connectionTrain.departure?.utc,
      },
      objects,
      relations,
      lang: 'de',
      token: match.connectionTrain.token,
    };

    const offers = await requestJson('/offer/get', {
      method: 'POST',
      token: session.token,
      body: offersRequest,
    });
    const prices = flattenPrices(offers);
    const warnings = warningsFromOffers(offers);
    const unavailable = warnings.some((warning) => unavailableCodes.has(warning?.status));

    if (prices.length > 0) {
      return {
        ...resultBase,
        status: 'bookable',
        reason: 'nightjet_price_signal',
        confidence: 'medium',
        prices: prices.map((price) => `€ ${price.toFixed(2).replace('.', ',')}`),
        message: 'Nightjet liefert Preissignale für diese NJ/EN-Verbindung.',
      };
    }

    if (unavailable) {
      return {
        ...resultBase,
        status: 'not_bookable',
        reason: 'nightjet_unavailable_warning',
        confidence: 'medium',
        prices: [],
        message: 'Nightjet meldet für diese Verbindung keine ausreichende Verfügbarkeit.',
      };
    }

    return {
      ...resultBase,
      status: 'unknown',
      reason: 'no_offer_signal',
      confidence: 'low',
      prices: [],
      message: 'Nightjet liefert keine eindeutigen Preis- oder Nichtverfügbarkeitsdaten.',
    };
  } catch (error) {
    return {
      ...resultBase,
      status: 'unknown',
      reason: error.payload?.njCode || error.message || 'nightjet_request_error',
      confidence: 'low',
      prices: [],
      message: `Nightjet konnte nicht eindeutig ausgewertet werden (${error.payload?.njCode || error.message}).`,
    };
  }
};
