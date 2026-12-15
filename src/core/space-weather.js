/**
 * Space weather from NOAA SWPC (the only external service MissionPulse calls).
 * Classification is pure; the network call takes the fetch function as an
 * argument so tests can fake it.
 */

export const NOAA_URL = 'https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json';

/** Standard GOES X-ray flare classes, from the 0.1-0.8 nm flux in W/m^2. */
export function classifyFlux(flux) {
  if (!Number.isFinite(flux) || flux <= 0) return null;
  if (flux >= 1e-4) return { letter: 'X', severity: 'EXTREME', alert: true };
  if (flux >= 1e-5) return { letter: 'M', severity: 'SIGNIFICANT', alert: true };
  if (flux >= 1e-6) return { letter: 'C', severity: 'MINOR', alert: false };
  if (flux >= 1e-7) return { letter: 'B', severity: 'NEGLIGIBLE', alert: false };
  return { letter: 'A', severity: 'QUIET', alert: false };
}

/** Format a flux as the familiar "M1.2" style label. */
export function fluxLabel(flux, cls) {
  const scale = { X: 1e-4, M: 1e-5, C: 1e-6, B: 1e-7, A: 1e-8 }[cls.letter];
  return `${cls.letter}${(flux / scale).toFixed(1)}`;
}

/**
 * Fetch the latest X-ray flux. NOAA publishes two energy bands; flare classes
 * are defined on the long band (0.1-0.8 nm), so we filter to that one.
 * On ANY failure we return status UNAVAILABLE - we never invent "all quiet".
 */
export async function getSpaceWeather(fetchFn, now = () => new Date().toISOString()) {
  return (await getSpaceWeatherWithReadings(fetchFn, now)).weather;
}

/**
 * Same as getSpaceWeather but also returns the compact reading list (last ~24 h, long band)
 * so evidence advisories can look at a test window. readings is [] when NOAA is unavailable.
 */
export async function getSpaceWeatherWithReadings(fetchFn, now = () => new Date().toISOString()) {
  const base = { source: 'NOAA SWPC GOES primary X-ray flux (live)', sourceUrl: NOAA_URL, retrievedAt: now() };
  try {
    const res = await fetchFn(NOAA_URL);
    if (!res.ok) throw new Error(`NOAA returned HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('Unexpected NOAA response shape');
    const longBand = data.filter((d) => d.energy === '0.1-0.8nm' && Number.isFinite(Number(d.flux)));
    if (longBand.length === 0) throw new Error('No 0.1-0.8nm readings in NOAA response');
    const latest = longBand[longBand.length - 1];
    const flux = Number(latest.flux);
    const cls = classifyFlux(flux);
    if (!cls) throw new Error('NOAA flux value was not usable');
    const readings = longBand.map((d) => ({ t: Date.parse(d.time_tag), iso: d.time_tag, flux: Number(d.flux) })).filter((r) => !Number.isNaN(r.t));
    return {
      readings,
      weather: {
        ...base, status: 'OK', alert: cls.alert, severity: cls.severity,
        flareClass: fluxLabel(flux, cls), flux, observedAt: latest.time_tag,
        message: cls.alert
          ? `Flare class ${fluxLabel(flux, cls)} (${cls.severity}). Review radiation-sensitive verification tasks.`
          : `No significant solar flare activity. Current class ${fluxLabel(flux, cls)} (${cls.severity}).`
      }
    };
  } catch (error) {
    return {
      readings: [],
      weather: { ...base, status: 'UNAVAILABLE', alert: false, message: 'Space weather data is temporarily unavailable. This is NOT an all-clear.', error: error.message }
    };
  }
}

const DAY_MS = 86400000;
/**
 * Advisory for radiation-sensitive evidence: was an M or X class flare reported by NOAA during the
 * test window or up to 24 h after it? ADVISORY ONLY - it never changes an evidence status.
 * NOAA's feed here covers about the last 24 h, so older windows simply produce no advisory
 * (absence of an advisory is NOT proof that nothing happened).
 */
export function radiationAdvisory(evidence, readings, now = Date.now()) {
  const w = evidence.testWindow;
  if (!evidence.radiationSensitive || !w || !readings || readings.length === 0) return null;
  const start = Date.parse(w.start);
  const end = Date.parse(w.end);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  const to = Math.min(end + DAY_MS, now);
  const inRange = readings.filter((r) => r.t >= start && r.t <= to);
  if (inRange.length === 0) return null;
  const peak = inRange.reduce((a, b) => (b.flux > a.flux ? b : a));
  const cls = classifyFlux(peak.flux);
  if (!cls || !cls.alert) return null;
  const label = fluxLabel(peak.flux, cls);
  return {
    flareClass: label, observedAt: peak.iso,
    message: `NOAA reported ${label} at ${peak.iso} (UTC), during or within 24 h after this test window. Consider whether the verification is still valid. Advisory only; status unchanged.`
  };
}
