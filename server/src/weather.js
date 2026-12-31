"use strict";
const { Problem, text, today, addDays, wallClock } = require("./util");

/* Weather from Open-Meteo (open-meteo.com, CC BY 4.0, free for a home). It's sent the town's position and nothing else. */
const DAILY = "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_gusts_10m_max,uv_index_max,sunrise,sunset";

/** What sort of sky a WMO weather code is, for the picture and the words. */
function sky(code) {
  if (code === 0 || code === 1) return ["sun", "Sunny"];
  if (code === 2) return ["part", "Some cloud"];
  if (code === 3) return ["cloud", "Cloudy"];
  if (code === 45 || code === 48) return ["cloud", "Foggy"];
  if (code >= 51 && code <= 57) return ["rain", "Drizzle"];
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ["snow", "Snow"];
  if (code >= 95) return ["storm", "Thunderstorms"];
  if (code >= 80) return ["rain", "Showers"];
  if (code >= 61) return ["rain", "Rain"];
  return ["cloud", "Cloudy"];
}
const hourName = (h) => (h === 0 ? "midnight" : h === 12 ? "midday" : `${h % 12} ${h < 12 ? "am" : "pm"}`);

/** What to put in the bags for a day out, from its forecast. */
function packFor(day, hours) {
  const wear = day.max >= 24 ? ["Shorts", "T-shirt"] : day.max >= 18 ? ["Long pants", "T-shirt", "light jumper"] : day.max >= 12 ? ["Long pants", "T-shirt", "jumper"] : ["Warm layers", "thick jumper", "warm jacket"];
  const extra = [];
  const wetHours = hours.filter((h) => h.hour >= 7 && h.hour <= 18 && h.chance >= 50);
  const wet = wetHours.length > 0 || (day.chance >= 50 && day.rain >= 1);
  if (day.sky === "snow") extra.push("gloves", "gumboots", "warm hat");
  else if (wet) extra.push("raincoat", "gumboots");
  if (day.max < 10 && day.sky !== "snow") extra.push("warm hat");
  if (day.uv >= 3) extra.push("sunhat", "sunscreen");
  const notes = [];
  if (wetHours.length) notes.push(wetHours[0].hour <= 8 ? "Rain likely from the morning." : `Rain likely from ${hourName(wetHours[0].hour)}.`);
  else if (wet) notes.push("Rain likely at some point.");
  if (day.gust >= 60) notes.push("Very windy.");
  return { wear: wear.join(", "), extra: extra.join(", "), note: notes.join(" ") };
}

function makeWeather(store, { fetch, onChange }) {
  let tried = 0;
  let running = null;
  async function get(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`weather answered ${response.status}`);
    return response.json();
  }
  async function refresh() {
    const place = store.setting("place");
    if (!place) return;
    tried = Date.now();
    try {
      const w = await get(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,weather_code&hourly=temperature_2m,precipitation_probability,weather_code&daily=${DAILY}&timezone=auto&forecast_days=7`);
      const d = w.daily;
      const days = d.time.map((date, i) => ({
        date, sky: sky(d.weather_code[i])[0], words: sky(d.weather_code[i])[1], max: Math.round(d.temperature_2m_max[i]), min: Math.round(d.temperature_2m_min[i]),
        rain: d.precipitation_sum[i] || 0, chance: d.precipitation_probability_max[i] || 0, gust: d.wind_gusts_10m_max[i] || 0, uv: d.uv_index_max[i] || 0,
        sunrise: (d.sunrise && d.sunrise[i]) || null, sunset: (d.sunset && d.sunset[i]) || null,
      }));
      const hours = w.hourly.time.map((t, i) => ({ date: t.slice(0, 10), hour: +t.slice(11, 13), temp: Math.round(w.hourly.temperature_2m[i]), chance: w.hourly.precipitation_probability[i] || 0, sky: sky(w.hourly.weather_code[i])[0] }));
      if (!days.length || Number.isNaN(days[0].max)) throw new Error("no forecast");
      store.setSetting("weather_cache", { at: Date.now(), place: place.name, now: { temp: Math.round(w.current.temperature_2m), sky: sky(w.current.weather_code)[0], words: sky(w.current.weather_code)[1] }, days, hours });
      onChange();
    } catch (error) {
      console.log(`Weather: ${error.message}`);
    }
  }
  const refreshOnce = () => (running = running || refresh().finally(() => (running = null)));
  return {
    poll() {
      const cache = store.setting("weather_cache");
      const due = !cache || Date.now() - cache.at > 30 * 60000;
      return due && Date.now() - tried > 5 * 60000 ? refreshOnce() : null;
    },
    /** The forecast for a screen, or null when there's no place yet or it's too old to trust (12 hours). */
    view() {
      const w = store.setting("weather_cache");
      if (!w || Date.now() - w.at > 12 * 3600000) return null;
      const day = today();
      const hourNow = `${day}T${wallClock().slice(11, 13)}`;
      const ahead = w.hours.filter((h) => `${h.date}T${String(h.hour).padStart(2, "0")}` > hourNow).filter((_, i) => i % 3 === 2).slice(0, 5);
      const pack = (date) => {
        const d = w.days.find((x) => x.date === date);
        return d ? { ...packFor(d, w.hours.filter((h) => h.date === date)), max: d.max, min: d.min, words: d.words } : null;
      };
      return { at: w.at, place: w.place, now: w.now, days: w.days.filter((d) => d.date >= day), ahead, packToday: pack(day), packTomorrow: pack(addDays(day, 1)) };
    },
    async search(name) {
      const q = text(name, "The town", { max: 80 });
      let found;
      try {
        found = await get(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`);
      } catch {
        throw new Problem(502, "Can't reach the weather service just now. Try again in a minute.");
      }
      return (found.results || []).map((r) => ({ name: r.name, area: [r.admin1, r.country].filter(Boolean).join(", "), lat: r.latitude, lon: r.longitude }));
    },
    async setPlace(input) {
      const name = text(input.name, "The town", { max: 80 });
      const lat = Number(input.lat);
      const lon = Number(input.lon);
      if (input.lat === null || input.lon === null || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) throw new Problem(400, "Pick a town from the list.");
      store.setSetting("place", { name, lat: +lat.toFixed(2), lon: +lon.toFixed(2) });
      store.setSetting("weather_cache", null);
      await refreshOnce();
    },
  };
}
module.exports = { makeWeather, packFor, sky };
