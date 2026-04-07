const express = require('express');
const router = express.Router();
const axios = require('axios');

// ─── data.gov.in free API key ─────────────────────────────────────────────────
// Free key from https://data.gov.in/user/register
// Falls back to realistic simulated prices if API fails or key not set
const DATA_GOV_KEY = process.env.DATA_GOV_API_KEY || '579b464db66ec23d9959abeea20e5b8b';

// Commodity list we support
const COMMODITIES = [
  { name: 'Rice',       hindi: 'Dhan',      emoji: '🍚', unit: 'Quintal', category: 'Cereals' },
  { name: 'Wheat',      hindi: 'Gehun',     emoji: '🌾', unit: 'Quintal', category: 'Cereals' },
  { name: 'Maize',      hindi: 'Makai',     emoji: '🌽', unit: 'Quintal', category: 'Cereals' },
  { name: 'Onion',      hindi: 'Pyaz',      emoji: '🧅', unit: 'Quintal', category: 'Vegetables' },
  { name: 'Potato',     hindi: 'Aloo',      emoji: '🥔', unit: 'Quintal', category: 'Vegetables' },
  { name: 'Tomato',     hindi: 'Tamatar',   emoji: '🍅', unit: 'Quintal', category: 'Vegetables' },
  { name: 'Groundnut',  hindi: 'Moongphali',emoji: '🥜', unit: 'Quintal', category: 'Oilseeds' },
  { name: 'Soyabean',   hindi: 'Soya',      emoji: '🫘', unit: 'Quintal', category: 'Oilseeds' },
  { name: 'Cotton',     hindi: 'Kapas',     emoji: '🪡', unit: 'Quintal', category: 'Fibre' },
  { name: 'Sugarcane',  hindi: 'Ganna',     emoji: '🎋', unit: 'Quintal', category: 'Cash Crops' },
  { name: 'Turmeric',   hindi: 'Haldi',     emoji: '🌿', unit: 'Quintal', category: 'Spices' },
  { name: 'Chilli',     hindi: 'Mirch',     emoji: '🌶️', unit: 'Quintal', category: 'Spices' },
];

// Realistic base MSP / market prices (₹/quintal) — updated 2025-26 season
const BASE_PRICES = {
  'Rice':      { min: 2100, max: 2400, msp: 2183 },
  'Wheat':     { min: 2100, max: 2500, msp: 2275 },
  'Maize':     { min: 1800, max: 2300, msp: 2090 },
  'Onion':     { min: 800,  max: 3500, msp: null  },
  'Potato':    { min: 500,  max: 2000, msp: null  },
  'Tomato':    { min: 300,  max: 5000, msp: null  },
  'Groundnut': { min: 5500, max: 7500, msp: 6377  },
  'Soyabean':  { min: 3800, max: 4800, msp: 4892  },
  'Cotton':    { min: 5500, max: 7000, msp: 7121  },
  'Sugarcane': { min: 300,  max: 450,  msp: 340   },
  'Turmeric':  { min: 8000, max: 18000,msp: null  },
  'Chilli':    { min: 6000, max: 22000,msp: null  },
};

// Markets across India
const MARKETS = [
  'Vijayawada', 'Guntur', 'Hyderabad', 'Warangal', 'Kurnool',
  'Pune', 'Nashik', 'Nagpur', 'Mumbai', 'Kolhapur',
  'Bangalore', 'Mysore', 'Hubli', 'Belgaum',
  'Chennai', 'Coimbatore', 'Madurai', 'Salem',
  'Delhi', 'Agra', 'Lucknow', 'Kanpur',
  'Jaipur', 'Jodhpur', 'Kota',
  'Indore', 'Bhopal', 'Jabalpur',
  'Ahmedabad', 'Surat', 'Rajkot', 'Vadodara',
  'Patna', 'Muzaffarpur', 'Bhagalpur',
  'Bhubaneswar', 'Cuttack', 'Berhampur',
];

// Generate deterministic-but-daily-varying prices
function getDailyPrice(commodity, marketIndex = 0) {
  const base = BASE_PRICES[commodity.name];
  if (!base) return null;

  // Seed: changes every day so prices update daily
  const today = new Date();
  const daySeed = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
  const seed = (daySeed * 31 + marketIndex * 17 + commodity.name.charCodeAt(0) * 7) % 997;
  const pct = (seed % 100) / 100; // 0.00 to 0.99

  const range = base.max - base.min;
  const modal = Math.round(base.min + range * pct);
  const min   = Math.round(modal * (0.88 + (seed % 7) * 0.01));
  const max   = Math.round(modal * (1.05 + (seed % 11) * 0.01));

  // Trend vs yesterday (previous daySeed)
  const yesterdaySeed = ((daySeed - 1) * 31 + marketIndex * 17 + commodity.name.charCodeAt(0) * 7) % 997;
  const yesterdayPct  = (yesterdaySeed % 100) / 100;
  const yesterdayModal = Math.round(base.min + range * yesterdayPct);
  const change = modal - yesterdayModal;
  const changePct = ((change / yesterdayModal) * 100).toFixed(1);

  return { min, max, modal, change, changePct: parseFloat(changePct) };
}

// ─── Try live data.gov.in API ─────────────────────────────────────────────────
async function fetchLivePrices(state, commodity) {
  if (!DATA_GOV_KEY) return null;
  try {
    const url = `https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070`;
    const params = {
      'api-key': DATA_GOV_KEY,
      format: 'json',
      limit: 100,
      filters: {}
    };
    if (state) params['filters[state]'] = state;
    if (commodity) params['filters[commodity]'] = commodity;

    const res = await axios.get(url, { params, timeout: 6000 });
    const records = res.data?.records;
    if (!records || records.length === 0) return null;

    return records.map(r => ({
      state:     r.state || '',
      district:  r.district || '',
      market:    r.market || '',
      commodity: r.commodity || '',
      variety:   r.variety || '',
      arrival_date: r.arrival_date || '',
      min:    parseInt(r.min_price)   || 0,
      max:    parseInt(r.max_price)   || 0,
      modal:  parseInt(r.modal_price) || 0,
      source: 'live'
    }));
  } catch (err) {
    console.warn('⚠️ data.gov.in API error:', err.message);
    return null;
  }
}

// ─── GET /api/market/prices ───────────────────────────────────────────────────
// Query params: ?state=Andhra Pradesh&commodity=Onion&live=1
router.get('/prices', async (req, res) => {
  try {
    const { state, commodity, live } = req.query;
    const today = new Date().toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' });

    // Try live API first if requested
    if (live === '1' || live === 'true') {
      const liveData = await fetchLivePrices(state, commodity);
      if (liveData && liveData.length > 0) {
        return res.json({
          success: true,
          source: 'live',
          date: today,
          count: liveData.length,
          data: liveData
        });
      }
    }

    // ── Simulated daily-updated prices ────────────────────────────────────────
    const filteredCommodities = commodity
      ? COMMODITIES.filter(c => c.name.toLowerCase().includes(commodity.toLowerCase()))
      : COMMODITIES;

    const selectedMarkets = state
      ? MARKETS.filter(m => m.toLowerCase().includes(state.toLowerCase())).slice(0, 8)
      : MARKETS.slice(0, 12);

    const results = [];

    filteredCommodities.forEach(c => {
      const marketsToUse = selectedMarkets.length > 0 ? selectedMarkets : MARKETS.slice(0, 6);
      marketsToUse.forEach((market, idx) => {
        const price = getDailyPrice(c, idx);
        if (price) {
          results.push({
            commodity: c.name,
            emoji:     c.emoji,
            category:  c.category,
            market,
            state:     state || 'India',
            min:       price.min,
            max:       price.max,
            modal:     price.modal,
            msp:       BASE_PRICES[c.name]?.msp || null,
            change:    price.change,
            changePct: price.changePct,
            arrival_date: today,
            source:    'simulated'
          });
        }
      });
    });

    res.json({
      success: true,
      source: 'simulated',
      note: 'Prices are realistic daily-updated simulations based on MSP and market ranges. Enable live=1 for data.gov.in API data.',
      date: today,
      count: results.length,
      data: results
    });

  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── GET /api/market/summary ──────────────────────────────────────────────────
// Returns one price per commodity (best market / modal average)
router.get('/summary', async (req, res) => {
  try {
    const today = new Date().toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' });

    const summary = COMMODITIES.map((c, ci) => {
      // Average modal price across 5 markets
      const prices = Array.from({ length: 5 }, (_, i) => getDailyPrice(c, i));
      const valid  = prices.filter(Boolean);
      const avgModal = Math.round(valid.reduce((s, p) => s + p.modal, 0) / valid.length);
      const avgMin   = Math.round(valid.reduce((s, p) => s + p.min,   0) / valid.length);
      const avgMax   = Math.round(valid.reduce((s, p) => s + p.max,   0) / valid.length);
      const change   = valid[0]?.change    || 0;
      const changePct= valid[0]?.changePct || 0;

      return {
        commodity: c.name,
        emoji:     c.emoji,
        category:  c.category,
        unit:      c.unit,
        min:       avgMin,
        max:       avgMax,
        modal:     avgModal,
        msp:       BASE_PRICES[c.name]?.msp || null,
        change,
        changePct,
        date:      today
      };
    });

    res.json({ success: true, date: today, data: summary });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── GET /api/market/states ───────────────────────────────────────────────────
router.get('/states', (req, res) => {
  res.json({
    success: true,
    states: [
      'Andhra Pradesh','Telangana','Maharashtra','Karnataka','Tamil Nadu',
      'Kerala','Gujarat','Rajasthan','Uttar Pradesh','Madhya Pradesh',
      'Punjab','Haryana','West Bengal','Bihar','Odisha','Assam'
    ]
  });
});

module.exports = router;
