const express = require('express');
const router = express.Router();
const axios = require('axios');

// WMO weather code → description + emoji
function decodeWMO(code) {
  const map = {
    0:  { desc: 'Clear Sky',           emoji: '☀️'  },
    1:  { desc: 'Mainly Clear',        emoji: '🌤️'  },
    2:  { desc: 'Partly Cloudy',       emoji: '⛅'  },
    3:  { desc: 'Overcast',            emoji: '☁️'  },
    45: { desc: 'Foggy',               emoji: '🌫️'  },
    48: { desc: 'Icy Fog',             emoji: '🌫️'  },
    51: { desc: 'Light Drizzle',       emoji: '🌦️'  },
    53: { desc: 'Drizzle',             emoji: '🌦️'  },
    55: { desc: 'Heavy Drizzle',       emoji: '🌧️'  },
    61: { desc: 'Light Rain',          emoji: '🌧️'  },
    63: { desc: 'Rain',                emoji: '🌧️'  },
    65: { desc: 'Heavy Rain',          emoji: '🌧️'  },
    71: { desc: 'Light Snow',          emoji: '🌨️'  },
    73: { desc: 'Snow',                emoji: '❄️'  },
    75: { desc: 'Heavy Snow',          emoji: '❄️'  },
    77: { desc: 'Snow Grains',         emoji: '🌨️'  },
    80: { desc: 'Light Showers',       emoji: '🌦️'  },
    81: { desc: 'Showers',             emoji: '🌧️'  },
    82: { desc: 'Heavy Showers',       emoji: '⛈️'  },
    85: { desc: 'Snow Showers',        emoji: '🌨️'  },
    86: { desc: 'Heavy Snow Showers',  emoji: '❄️'  },
    95: { desc: 'Thunderstorm',        emoji: '⛈️'  },
    96: { desc: 'Thunderstorm & Hail', emoji: '⛈️'  },
    99: { desc: 'Heavy Thunderstorm',  emoji: '⛈️'  },
  };
  return map[code] || { desc: 'Unknown', emoji: '🌡️' };
}

function toTimeStr(isoStr) {
  if (!isoStr) return '--';
  const d = new Date(isoStr);
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// GET /api/weather?city=Hyderabad  OR  ?lat=17.38&lon=78.48
// Auth optional — if no token, still works (for hero badge on homepage)
router.get('/', async (req, res) => {
  try {
    let { city, lat, lon } = req.query;

    // ── Step 1: Resolve city name → lat/lon via Open-Meteo Geocoding ──────────
    let resolvedCity = city || 'Unknown';
    let resolvedCountry = '';

    if ((!lat || !lon) && city) {
      const geoRes = await axios.get(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`,
        { timeout: 8000 }
      );
      const results = geoRes.data.results;
      if (!results || results.length === 0)
        return res.status(404).json({ success: false, message: `City "${city}" not found. Try another name.` });

      lat = results[0].latitude;
      lon = results[0].longitude;
      resolvedCity = results[0].name;
      resolvedCountry = results[0].country_code || '';
    } else if (lat && lon && !city) {
      // Reverse geocode using Open-Meteo (approximate)
      resolvedCity = `${parseFloat(lat).toFixed(2)}°N, ${parseFloat(lon).toFixed(2)}°E`;
    }

    if (!lat || !lon)
      return res.status(400).json({ success: false, message: 'Provide city name or lat/lon coordinates.' });

    // ── Step 2: Fetch live weather from Open-Meteo (NO API KEY needed) ────────
    const weatherRes = await axios.get('https://api.open-meteo.com/v1/forecast', {
      timeout: 10000,
      params: {
        latitude: lat,
        longitude: lon,
        current: [
          'temperature_2m', 'relative_humidity_2m', 'apparent_temperature',
          'weather_code', 'wind_speed_10m', 'visibility', 'surface_pressure',
          'precipitation', 'is_day'
        ].join(','),
        daily: [
          'weather_code', 'temperature_2m_max', 'temperature_2m_min',
          'sunrise', 'sunset', 'precipitation_sum', 'wind_speed_10m_max'
        ].join(','),
        timezone: 'auto',
        forecast_days: 6
      }
    });

    const curr = weatherRes.data.current;
    const daily = weatherRes.data.daily;

    const wmo = decodeWMO(curr.weather_code);

    // Build 5-day forecast (skip index 0 = today, show next 5)
    const forecast = [];
    for (let i = 0; i < Math.min(6, daily.time.length); i++) {
      const d = new Date(daily.time[i]);
      const w = decodeWMO(daily.weather_code[i]);
      forecast.push({
        day: i === 0 ? 'Today' : DAYS[d.getDay()],
        date: daily.time[i],
        high: Math.round(daily.temperature_2m_max[i]),
        low: Math.round(daily.temperature_2m_min[i]),
        desc: w.desc,
        emoji: w.emoji,
        rain: daily.precipitation_sum[i] || 0
      });
    }

    res.json({
      success: true,
      isMock: false,
      data: {
        city: resolvedCity,
        country: resolvedCountry,
        latitude: parseFloat(lat),
        longitude: parseFloat(lon),
        temperature: Math.round(curr.temperature_2m),
        feels_like: Math.round(curr.apparent_temperature),
        description: wmo.desc,
        emoji: wmo.emoji,
        humidity: curr.relative_humidity_2m,
        wind_speed: Math.round(curr.wind_speed_10m),
        visibility: curr.visibility ? (curr.visibility / 1000).toFixed(1) : '--',
        pressure: curr.surface_pressure ? Math.round(curr.surface_pressure) : '--',
        precipitation: curr.precipitation || 0,
        is_day: curr.is_day,
        sunrise: toTimeStr(daily.sunrise?.[0]),
        sunset: toTimeStr(daily.sunset?.[0]),
        forecast
      }
    });

  } catch (err) {
    if (err.code === 'ECONNABORTED') return res.status(504).json({ success: false, message: 'Weather API timeout. Try again.' });
    if (err.response?.status === 400) return res.status(400).json({ success: false, message: 'Invalid location data.' });
    res.status(500).json({ success: false, message: 'Weather fetch failed: ' + err.message });
  }
});

module.exports = router;
