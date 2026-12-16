// Weather without web search: Open-Meteo is a free weather service that needs no key.
// "Here" is found from the device's location (if allowed), else roughly from the internet
// connection; a named place ("weather in Chicago") is looked up by name.

const PLACE_STORAGE = 'jarvis.lastPlace';
const WAIT_MS = 8000;

export interface Place {
  name: string;
  latitude: number;
  longitude: number;
}

const WORDS: Record<number, string> = {
  0: 'clear sky',
  1: 'mostly clear',
  2: 'partly cloudy',
  3: 'overcast',
  45: 'fog',
  48: 'freezing fog',
  51: 'light drizzle',
  53: 'drizzle',
  55: 'heavy drizzle',
  56: 'freezing drizzle',
  57: 'freezing drizzle',
  61: 'light rain',
  63: 'rain',
  65: 'heavy rain',
  66: 'freezing rain',
  67: 'freezing rain',
  71: 'light snow',
  73: 'snow',
  75: 'heavy snow',
  77: 'snow grains',
  80: 'light showers',
  81: 'showers',
  82: 'heavy showers',
  85: 'snow showers',
  86: 'heavy snow showers',
  95: 'thunderstorms',
  96: 'thunderstorms with hail',
  99: 'thunderstorms with hail',
};

async function getJson(url: string): Promise<any> {
  const stop = new AbortController();
  const timer = window.setTimeout(() => stop.abort(), WAIT_MS);
  try {
    const res = await fetch(url, {signal: stop.signal});
    if (!res.ok) throw new Error(`error ${res.status}`);
    return await res.json();
  } finally {
    window.clearTimeout(timer);
  }
}

/** A place by name, e.g. "Chicago" or "Paris, France". */
async function findPlace(name: string): Promise<Place | null> {
  const town = name.split(',')[0].trim();
  const data = await getJson(
    `https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=${encodeURIComponent(town)}`,
  );
  const hit = data?.results?.[0];
  if (!hit) return null;
  const label = [hit.name, hit.admin1, hit.country_code === 'US' ? '' : hit.country].filter(Boolean).join(', ');
  return {name: label, latitude: hit.latitude, longitude: hit.longitude};
}

function fromDevice(): Promise<Place | null> {
  if (!('geolocation' in navigator)) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({name: '', latitude: pos.coords.latitude, longitude: pos.coords.longitude}),
      () => resolve(null),
      {timeout: 6000, maximumAge: 30 * 60 * 1000, enableHighAccuracy: false},
    );
  });
}

/** Roughly where the internet connection is (city level). */
async function fromConnection(): Promise<Place | null> {
  try {
    const d = await getJson('https://ipapi.co/json/');
    if (typeof d?.latitude === 'number')
      return {name: [d.city, d.region].filter(Boolean).join(', '), latitude: d.latitude, longitude: d.longitude};
  } catch {
    /* try the next */
  }
  try {
    const d = await getJson('https://ipwho.is/');
    if (typeof d?.latitude === 'number')
      return {name: [d.city, d.region].filter(Boolean).join(', '), latitude: d.latitude, longitude: d.longitude};
  } catch {
    /* give up */
  }
  return null;
}

/** Where the user is: the device location if allowed, else the connection's, else the last one found. */
async function here(): Promise<Place | null> {
  const saved = localStorage.getItem(PLACE_STORAGE);
  const last: Place | null = saved ? JSON.parse(saved) : null;
  const [device, connection] = await Promise.all([fromDevice(), fromConnection().catch(() => null)]);
  const found = device ? {...device, name: connection?.name || last?.name || ''} : connection;
  if (found) localStorage.setItem(PLACE_STORAGE, JSON.stringify(found));
  return found ?? last;
}

export class WeatherError extends Error {}

/** A plain-English weather report for Jarvis to answer from. */
export async function weatherReport(placeName: string): Promise<{report: string; place: string}> {
  const place = placeName.trim() ? await findPlace(placeName) : await here();
  if (!place) {
    throw new WeatherError(
      placeName.trim()
        ? `I couldn't find a place called ${placeName}, sir.`
        : "I couldn't work out where you are, sir.",
    );
  }
  const d = await getJson(
    'https://api.open-meteo.com/v1/forecast?' +
      `latitude=${place.latitude}&longitude=${place.longitude}` +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,precipitation' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset' +
      '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=auto&forecast_days=4',
  );
  const c = d.current ?? {};
  const days: string[] = (d.daily?.time ?? []).map(
    (day: string, i: number) =>
      `${i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : day}: ${WORDS[d.daily.weather_code[i]] ?? 'mixed'}, ` +
      `high ${Math.round(d.daily.temperature_2m_max[i])}°F, low ${Math.round(d.daily.temperature_2m_min[i])}°F, ` +
      `${d.daily.precipitation_probability_max[i] ?? 0}% chance of rain or snow` +
      (i === 0
        ? `, sunrise ${String(d.daily.sunrise[0]).slice(11)}, sunset ${String(d.daily.sunset[0]).slice(11)}`
        : ''),
  );
  const where = place.name || 'your location';
  const report = [
    `Weather for ${where} (local time ${String(c.time ?? '').slice(11)}):`,
    `Now: ${WORDS[c.weather_code] ?? 'mixed'}, ${Math.round(c.temperature_2m)}°F (feels like ${Math.round(c.apparent_temperature)}°F),`,
    `humidity ${c.relative_humidity_2m}%, wind ${Math.round(c.wind_speed_10m)} mph, precipitation ${c.precipitation} in.`,
    ...days,
  ].join('\n');
  return {report, place: where};
}
