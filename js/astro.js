/* Меридиан — астрономическое ядро.
   Расчёты по алгоритмам NOAA (положение Солнца) и усечённой теории Луны (фаза).
   Все функции чистые: на вход время и координаты, на выход — числа и даты. */

const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const SYNODIC_MONTH = 29.530588853;

export function julianDay(ms) {
  return ms / DAY_MS + 2440587.5;
}

/* Прямое восхождение/склонение Солнца и уравнение времени (минуты). */
export function solarEphemeris(ms) {
  const T = (julianDay(ms) - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);

  const C =
    Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * M * RAD) * 0.000289;

  const trueLong = L0 + C;
  const omega = 125.04 - 1934.136 * T;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * RAD);

  const eps0 =
    23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * RAD);

  const declination =
    Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD)) / RAD;

  const y = Math.tan((eps / 2) * RAD) ** 2;
  const eqTime =
    (4 *
      (y * Math.sin(2 * L0 * RAD) -
        2 * e * Math.sin(M * RAD) +
        4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) -
        0.5 * y * y * Math.sin(4 * L0 * RAD) -
        1.25 * e * e * Math.sin(2 * M * RAD))) /
    RAD;

  return { declination, eqTime, lambda };
}

/* Положение Солнца для наблюдателя. */
export function sunPosition(ms, lat, lon) {
  const { declination, eqTime } = solarEphemeris(ms);
  const utcMinutes = (ms % DAY_MS) / 60000;
  let tst = (utcMinutes + eqTime + 4 * lon) % 1440;
  if (tst < 0) tst += 1440;
  const hourAngle = tst / 4 - 180;

  const sinAlt =
    Math.sin(lat * RAD) * Math.sin(declination * RAD) +
    Math.cos(lat * RAD) * Math.cos(declination * RAD) * Math.cos(hourAngle * RAD);
  const altitude = Math.asin(Math.max(-1, Math.min(1, sinAlt))) / RAD;

  // Азимут от севера, по часовой стрелке.
  let azimuth = 0;
  const cosAz =
    (Math.sin(declination * RAD) - Math.sin(lat * RAD) * sinAlt) /
    (Math.cos(lat * RAD) * Math.cos(altitude * RAD));
  azimuth = Math.acos(Math.max(-1, Math.min(1, cosAz))) / RAD;
  if (hourAngle > 0) azimuth = 360 - azimuth;

  return { altitude, azimuth, declination, eqTime };
}

/* Восход, закат и солнечный полдень для календарного дня (UTC-дата начала дня).
   Возвращает миллисекунды UTC либо null для полярного дня/ночи. */
export function solarDay(utcDayStartMs, lat, lon) {
  const noonProbe = utcDayStartMs + 12 * 3600000;
  const { declination, eqTime } = solarEphemeris(noonProbe);

  const solarNoonMin = 720 - 4 * lon - eqTime; // минуты от 00:00 UTC
  const cosH =
    Math.cos(90.833 * RAD) / (Math.cos(lat * RAD) * Math.cos(declination * RAD)) -
    Math.tan(lat * RAD) * Math.tan(declination * RAD);

  let sunrise = null;
  let sunset = null;
  if (cosH >= -1 && cosH <= 1) {
    const ha = Math.acos(cosH) / RAD;
    sunrise = utcDayStartMs + (solarNoonMin - 4 * ha) * 60000;
    sunset = utcDayStartMs + (solarNoonMin + 4 * ha) * 60000;
  }
  return {
    sunrise,
    sunset,
    noon: utcDayStartMs + solarNoonMin * 60000,
    declination,
    eqTime,
  };
}

/* Фаза Луны: 0 — новолуние, 0.5 — полнолуние. */
export function moonPhase(ms) {
  const knownNewMoon = Date.UTC(2000, 0, 6, 18, 14); // эталонное новолуние
  const days = (ms - knownNewMoon) / DAY_MS;
  let phase = (days % SYNODIC_MONTH) / SYNODIC_MONTH;
  if (phase < 0) phase += 1;
  const illumination = (1 - Math.cos(2 * Math.PI * phase)) / 2;
  const age = phase * SYNODIC_MONTH;
  return { phase, illumination, age };
}

export function moonPhaseName(phase) {
  if (phase < 0.02 || phase >= 0.98) return 'новолуние';
  if (phase < 0.24) return 'молодой серп';
  if (phase < 0.26) return 'первая четверть';
  if (phase < 0.48) return 'растущая луна';
  if (phase < 0.51) return 'полнолуние';
  if (phase < 0.73) return 'убывающая луна';
  if (phase < 0.76) return 'последняя четверть';
  return 'старый серп';
}

/* Локальная полночь для заданного часового пояса. */
export function startOfLocalDay(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (t) => parts.find((p) => p.type === t).value;
  const stamp = `${get('year')}-${get('month')}-${get('day')}T00:00:00`;
  // Смещение зоны в этот момент.
  const asUtc = Date.parse(stamp + 'Z');
  const offset = timeZoneOffset(ms, timeZone);
  return asUtc - offset;
}

export function timeZoneOffset(ms, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = dtf.formatToParts(new Date(ms));
  const map = {};
  for (const p of parts) if (p.type !== 'literal') map[p.type] = p.value;
  const asUtc = Date.UTC(
    +map.year,
    +map.month - 1,
    +map.day,
    +map.hour % 24,
    +map.minute,
    +map.second
  );
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/* Солнечные события для местного календарного дня. */
export function localSolarDay(ms, timeZone, lat, lon) {
  const localMidnight = startOfLocalDay(ms, timeZone);
  const offset = timeZoneOffset(ms, timeZone);
  return solarDay(localMidnight + offset, lat, lon);
}
