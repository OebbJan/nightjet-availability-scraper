import {chromium} from 'playwright';

const shopUrl = 'https://shop.oebbtickets.at/de/ticket';
const timeoutMs = Number(process.env.OEBB_TICKET_SCRAPER_TIMEOUT_MS || 45000);

const unavailablePatterns = [
  /keine angebote/i,
  /nicht buchbar/i,
  /nicht verfügbar/i,
  /ausverkauft/i,
  /keine verbindung/i,
  /no offers/i,
  /not available/i,
  /sold out/i,
];

const blockedPatterns = [
  /403 forbidden/i,
  /access denied/i,
  /captcha/i,
  /\bbot\b/i,
  /automated/i,
];

const bookableActionPatterns = [
  /zum warenkorb/i,
  /in den warenkorb/i,
];

const normalizeText = (text) => text.replace(/\s+/g, ' ').trim();

export const buildOebbTicketShopUrl = ({from, to, departure}) => {
  const params = new URLSearchParams();
  if (from?.name) params.set('from', from.name);
  if (to?.name) params.set('to', to.name);
  if (departure) params.set('dateTime', departure);
  return `${shopUrl}?${params.toString()}`;
};

const firstTrainLeg = (journey) => (journey.legs || []).find((leg) => !leg.walking && leg.line);
const lastTrainLeg = (journey) => [...(journey.legs || [])].reverse().find((leg) => !leg.walking && leg.line);

const tryFillTextbox = async (page, labels, value) => {
  if (!value) return false;

  for (const label of labels) {
    const locator = page.getByRole('textbox', {name: label}).first();
    try {
      await locator.fill(value, {timeout: 2500});
      await page.keyboard.press('Enter');
      await page.waitForTimeout(800);
      return true;
    } catch {
      // Keep trying less specific selectors; the shop UI changes fairly often.
    }
  }

  return false;
};

const tryFillDatetime = async (page, departure) => {
  if (!departure) return false;
  const date = new Date(departure);
  if (Number.isNaN(date.valueOf())) return false;

  const day = new Intl.DateTimeFormat('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
  const time = new Intl.DateTimeFormat('de-AT', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);

  const filledDate = await tryFillTextbox(page, [/datum/i, /date/i], day);
  const filledTime = await tryFillTextbox(page, [/zeit/i, /time/i], time);
  return filledDate || filledTime;
};

const trySubmitSearch = async (page) => {
  const buttons = [
    page.getByRole('button', {name: /suchen|verbindung|tickets suchen|search|find/i}).first(),
    page.locator('button[type="submit"]').first(),
  ];

  for (const button of buttons) {
    try {
      await button.click({timeout: 3500});
      await page.waitForLoadState('networkidle', {timeout: 15000}).catch(() => {});
      await page.waitForTimeout(2500);
      return true;
    } catch {
      // Try the next likely search control.
    }
  }

  return false;
};

const classifyShopText = (bodyText) => {
  const text = normalizeText(bodyText);
  const prices = [...text.matchAll(/(?:€\s?\d+(?:[,.]\d{2})?|\d+(?:[,.]\d{2})\s?€)/g)]
    .map((match) => match[0])
    .slice(0, 6);

  if (blockedPatterns.some((pattern) => pattern.test(text))) {
    return {status: 'unknown', reason: 'blocked', prices, excerpt: text.slice(0, 260)};
  }

  if (unavailablePatterns.some((pattern) => pattern.test(text))) {
    return {status: 'not_bookable', reason: 'no_offer_signal', prices, excerpt: text.slice(0, 260)};
  }

  if (prices.length > 0 || bookableActionPatterns.some((pattern) => pattern.test(text))) {
    return {status: 'bookable', reason: prices.length > 0 ? 'price_signal' : 'cart_signal', prices, excerpt: text.slice(0, 260)};
  }

  return {status: 'unknown', reason: 'no_clear_signal', prices, excerpt: text.slice(0, 260)};
};

export const checkOebbTicketAvailability = async (journey) => {
  const firstLeg = firstTrainLeg(journey);
  const lastLeg = lastTrainLeg(journey);
  const from = firstLeg?.origin;
  const to = lastLeg?.destination;
  const departure = firstLeg?.plannedDeparture || firstLeg?.departure || journey.departure;
  const trainNames = (journey.legs || [])
    .map((leg) => leg.line?.name)
    .filter(Boolean);

  const resultBase = {
    checkedAt: new Date().toISOString(),
    provider: 'oebb-ticketshop-playwright',
    shopUrl: buildOebbTicketShopUrl({from, to, departure}),
    matchedTrains: trainNames,
  };

  if (!from?.name || !to?.name || !departure) {
    return {
      ...resultBase,
      status: 'unknown',
      reason: 'missing_journey_data',
      confidence: 'low',
      message: 'Nicht genug Verbindungsdaten fuer die Shop-Pruefung.',
    };
  }

  let browser;
  try {
    browser = await chromium.launch({headless: true});
    const page = await browser.newPage({
      locale: 'de-AT',
      timezoneId: 'Europe/Vienna',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36',
    });

    await page.goto(shopUrl, {waitUntil: 'domcontentloaded', timeout: timeoutMs});
    await page.waitForTimeout(3500);

    const initialText = await page.locator('body').innerText({timeout: 10000});
    const initialClassification = classifyShopText(initialText);
    if (initialClassification.reason === 'blocked') {
      return {
        ...resultBase,
        ...initialClassification,
        confidence: 'low',
        message: 'Der Ticketshop blockiert den automatisierten PoC-Browser.',
      };
    }

    await tryFillTextbox(page, [/von/i, /abfahrt/i, /from/i], from.name);
    await tryFillTextbox(page, [/nach/i, /ziel/i, /to/i], to.name);
    await tryFillDatetime(page, departure);
    await trySubmitSearch(page);

    const finalText = await page.locator('body').innerText({timeout: 10000});
    const classification = classifyShopText(finalText);

    return {
      ...resultBase,
      ...classification,
      confidence: classification.status === 'unknown' ? 'low' : 'medium',
      message: classification.status === 'bookable'
        ? 'Der Shop zeigt Angebotssignale fuer diese Relation.'
        : classification.status === 'not_bookable'
          ? 'Der Shop zeigt ein Nicht-buchbar- oder Kein-Angebot-Signal.'
          : 'Der Shop konnte nicht eindeutig ausgewertet werden.',
    };
  } catch (error) {
    return {
      ...resultBase,
      status: 'unknown',
      reason: error.name === 'TimeoutError' ? 'timeout' : 'scraper_error',
      confidence: 'low',
      message: error.message,
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
};
