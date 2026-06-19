import {useEffect, useMemo, useState} from 'react';

const products = [
  ['nationalExpress', 'Railjet/ICE'],
  ['national', 'Fernzug'],
  ['interregional', 'Interregio'],
  ['regional', 'Regional'],
  ['suburban', 'S-Bahn'],
  ['subway', 'U-Bahn'],
  ['tram', 'Tram'],
  ['bus', 'Bus'],
  ['ferry', 'Fähre'],
  ['onCall', 'Rufverkehr'],
];

const defaultProducts = Object.fromEntries(products.map(([key]) => [key, true]));
const defaultFrom = {type: 'stop', id: '8103000', name: 'Wien Hbf (Bahnsteige 3-12)'};
const defaultTo = {type: 'stop', id: '8002549', name: 'Hamburg Hbf'};

const formatTime = (value) => {
  if (!value) return '--:--';
  return new Intl.DateTimeFormat('de-AT', {hour: '2-digit', minute: '2-digit'}).format(new Date(value));
};

const formatDuration = (start, end) => {
  if (!start || !end) return '';
  const minutes = Math.round((new Date(end) - new Date(start)) / 60000);
  if (!Number.isFinite(minutes)) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
};

const delayText = (seconds) => {
  if (!seconds) return null;
  const minutes = Math.round(seconds / 60);
  return minutes > 0 ? `+${minutes}` : `${minutes}`;
};

const ticketStatusLabel = {
  idle: 'Nightjet prüfen',
  loading: 'Prüfung läuft...',
  bookable: 'Buchbar',
  not_bookable: 'Nicht buchbar',
  unknown: 'Unbekannt',
  error: 'Unbekannt',
};

const LocationSearch = ({label, value, selected, onInput, onSelect}) => {
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (value.trim().length < 2 || selected?.name === value) {
      setOptions([]);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/locations?q=${encodeURIComponent(value)}`, {
          signal: controller.signal,
        });
        setOptions(await response.json());
      } catch (error) {
        if (error.name !== 'AbortError') setOptions([]);
      } finally {
        setLoading(false);
      }
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [value, selected]);

  return (
    <label className="field">
      <span>{label}</span>
      <input
        value={value}
        onChange={(event) => onInput(event.target.value)}
        placeholder="Bahnhof, Adresse oder POI"
        autoComplete="off"
      />
      {(options.length > 0 || loading) && (
        <div className="suggestions">
          {loading && <div className="suggestion muted">Suche...</div>}
          {options.map((option) => (
            <button
              type="button"
              className="suggestion"
              key={`${option.type}-${option.id || option.name}-${option.latitude}`}
              onClick={() => onSelect(option)}
            >
              <strong>{option.name}</strong>
              <small>{option.type === 'stop' || option.type === 'station' ? 'Haltestelle' : option.poi ? 'POI' : 'Adresse'}</small>
            </button>
          ))}
        </div>
      )}
    </label>
  );
};

const JourneyCard = ({journey, ticketStatus, onCheckTickets}) => (
  <article className="journey">
    <header>
      <div>
        <strong>{formatTime(journey.departure)} - {formatTime(journey.arrival)}</strong>
        <span>{formatDuration(journey.departure, journey.arrival)}</span>
      </div>
      <div className="journey-actions">
        {journey.isNightTrain && <div className="night-pill">NJ/EN</div>}
        <div className="pill">{journey.transfers} Umstieg{journey.transfers === 1 ? '' : 'e'}</div>
        <button
          type="button"
          className={`ticket-check ${ticketStatus?.status || 'idle'}`}
          onClick={onCheckTickets}
          disabled={ticketStatus?.status === 'loading'}
        >
          {ticketStatusLabel[ticketStatus?.status || 'idle']}
        </button>
      </div>
    </header>

    {ticketStatus?.status && ticketStatus.status !== 'idle' && (
      <div className="ticket-result">
        <strong>{ticketStatusLabel[ticketStatus.status]}</strong>
        <span>{ticketStatus.message || ticketStatus.reason}</span>
        {ticketStatus.prices?.length > 0 && (
          <small>Gefundene Preissignale: {ticketStatus.prices.join(', ')}</small>
        )}
        {ticketStatus.shopUrl && (
          <a href={ticketStatus.shopUrl} target="_blank" rel="noreferrer">Auf nightjet.com öffnen</a>
        )}
      </div>
    )}

    <div className="legs">
      {journey.legs.map((leg, index) => (
        <section className="leg" key={`${leg.departure}-${leg.arrival}-${index}`}>
          <div className="time">
            <strong>{formatTime(leg.departure)}</strong>
            <span>{formatTime(leg.arrival)}</span>
          </div>
          <div className="route-line" />
          <div className="leg-body">
            <div className="leg-top">
              <strong>{leg.walking ? 'Fußweg' : leg.line?.name || 'Verbindung'}</strong>
              {delayText(leg.departureDelay || leg.arrivalDelay) && (
                <span className="delay">{delayText(leg.departureDelay || leg.arrivalDelay)}</span>
              )}
            </div>
            <p>
              {leg.origin?.name} {'->'} {leg.destination?.name}
            </p>
            <small>
              {leg.walking
                ? `${leg.distance || 0} m`
                : [leg.direction && `Richtung ${leg.direction}`, leg.departurePlatform && `Gleis ${leg.departurePlatform}`]
                  .filter(Boolean)
                  .join(' · ')}
            </small>
            {leg.remarks?.length > 0 && (
              <ul className="remarks">
                {leg.remarks.map((remark) => <li key={`${remark.code}-${remark.text}`}>{remark.text}</li>)}
              </ul>
            )}
          </div>
        </section>
      ))}
    </div>
  </article>
);

export default function App() {
  const defaultWhen = useMemo(() => {
    const date = new Date();
    if (date.getHours() >= 18) date.setDate(date.getDate() + 1);
    date.setHours(18, 0, 0, 0);
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 16);
  }, []);

  const [fromText, setFromText] = useState(defaultFrom.name);
  const [toText, setToText] = useState(defaultTo.name);
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [when, setWhen] = useState(defaultWhen);
  const [isArrival, setIsArrival] = useState(false);
  const [nightTrainsOnly, setNightTrainsOnly] = useState(true);
  const [selectedProducts, setSelectedProducts] = useState(defaultProducts);
  const [journeys, setJourneys] = useState([]);
  const [ticketStatuses, setTicketStatuses] = useState({});
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');

  const canSearch = from && to;

  const search = async (event) => {
    event.preventDefault();
    if (!canSearch) {
      setError('Bitte Start und Ziel aus der Liste auswählen.');
      return;
    }

    setStatus('loading');
    setError('');
    try {
      const response = await fetch('/api/journeys', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          from,
          to,
          when,
          isArrival,
          products: selectedProducts,
          results: 5,
          nightTrainsOnly,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail || payload.error || 'Routing fehlgeschlagen');
      setJourneys(payload.journeys || []);
      setTicketStatuses({});
      setStatus('done');
    } catch (searchError) {
      setJourneys([]);
      setError(searchError.message);
      setStatus('error');
    }
  };

  const pickFrom = (location) => {
    setFrom(location);
    setFromText(location.name);
  };

  const pickTo = (location) => {
    setTo(location);
    setToText(location.name);
  };

  const checkTickets = async (journey) => {
    setTicketStatuses((current) => ({
      ...current,
      [journey.id]: {status: 'loading', message: 'Nightjet.com wird für diese NJ/EN-Verbindung geprüft.'},
    }));

    try {
      const response = await fetch('/api/ticket-availability', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({journey}),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail || payload.error || 'Ticketprüfung fehlgeschlagen');
      setTicketStatuses((current) => ({
        ...current,
        [journey.id]: payload,
      }));
    } catch (ticketError) {
      setTicketStatuses((current) => ({
        ...current,
        [journey.id]: {
          status: 'unknown',
          reason: 'request_error',
          message: ticketError.message,
        },
      }));
    }
  };

  return (
    <main>
      <section className="panel">
        <div className="title">
          <p>Nightjet Scout</p>
          <h1>NJ/EN-Verbindungen mit Nightjet-Check</h1>
        </div>

        <form onSubmit={search}>
          <div className="grid two">
            <LocationSearch label="Von" value={fromText} selected={from} onInput={(value) => { setFromText(value); setFrom(null); }} onSelect={pickFrom} />
            <LocationSearch label="Nach" value={toText} selected={to} onInput={(value) => { setToText(value); setTo(null); }} onSelect={pickTo} />
          </div>

          <div className="grid controls">
            <label className="field">
              <span>Zeit</span>
              <input type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} />
            </label>
            <div className="segmented" aria-label="Zeitmodus">
              <button type="button" className={!isArrival ? 'active' : ''} onClick={() => setIsArrival(false)}>Abfahrt</button>
              <button type="button" className={isArrival ? 'active' : ''} onClick={() => setIsArrival(true)}>Ankunft</button>
            </div>
          </div>

          <div className="products">
            <label className="wide-toggle">
              <input
                type="checkbox"
                checked={nightTrainsOnly}
                onChange={(event) => setNightTrainsOnly(event.target.checked)}
              />
              <span>nur NJ/EN aus Scotty</span>
            </label>
            {products.map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={selectedProducts[key]}
                  onChange={(event) => setSelectedProducts((current) => ({
                    ...current,
                    [key]: event.target.checked,
                  }))}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <button className="primary" type="submit" disabled={status === 'loading'}>
            {status === 'loading' ? 'Suche läuft...' : 'Route suchen'}
          </button>
        </form>
      </section>

      <section className="results">
        {error && <div className="notice error">{error}</div>}
        {status === 'idle' && <div className="notice">Start und Ziel auswählen, dann NJ/EN-Verbindungen suchen.</div>}
        {status === 'done' && journeys.length === 0 && <div className="notice">Keine NJ/EN-Verbindung gefunden. Versuche eine Abendzeit oder eine klassische Nightjet-Relation.</div>}
        {journeys.map((journey) => (
          <JourneyCard
            journey={journey}
            key={journey.id}
            ticketStatus={ticketStatuses[journey.id] || {status: 'idle'}}
            onCheckTickets={() => checkTickets(journey)}
          />
        ))}
      </section>
    </main>
  );
}
