import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFlux, getSpaceWeather } from '../src/core/space-weather.js';

test('NOAA flare classification boundaries', () => {
  assert.equal(classifyFlux(5e-9).letter, 'A');
  assert.equal(classifyFlux(1e-7).letter, 'B');
  assert.equal(classifyFlux(1e-6).letter, 'C');
  assert.equal(classifyFlux(1e-5).letter, 'M');
  assert.equal(classifyFlux(1e-5).alert, true);
  assert.equal(classifyFlux(2e-4).letter, 'X');
  assert.equal(classifyFlux(0), null);
  assert.equal(classifyFlux(NaN), null);
});

const feed = (rows) => async () => ({ ok: true, status: 200, json: async () => rows });

test('uses the latest 0.1-0.8nm reading (ignores the short band)', async () => {
  const w = await getSpaceWeather(feed([
    { time_tag: 't1', energy: '0.1-0.8nm', flux: 2.4e-6 },
    { time_tag: 't2', energy: '0.05-0.4nm', flux: 9e-4 },
    { time_tag: 't3', energy: '0.1-0.8nm', flux: 1.2e-5 }
  ]), () => 'now');
  assert.equal(w.status, 'OK');
  assert.equal(w.flareClass, 'M1.2');
  assert.equal(w.alert, true);
  assert.equal(w.observedAt, 't3');
  assert.equal(w.retrievedAt, 'now');
});

test('quiet sun is not an alert', async () => {
  const w = await getSpaceWeather(feed([{ time_tag: 't', energy: '0.1-0.8nm', flux: 3e-7 }]));
  assert.equal(w.alert, false);
  assert.equal(w.flareClass, 'B3.0');
});

test('fallbacks: HTTP error, network error, bad shape and empty data are UNAVAILABLE, never an all-clear', async () => {
  const cases = [
    async () => ({ ok: false, status: 503 }),
    async () => { throw new Error('network down'); },
    async () => ({ ok: true, json: async () => ({ not: 'array' }) }),
    feed([]),
    feed([{ energy: '0.05-0.4nm', flux: 1e-6 }])
  ];
  for (const c of cases) {
    const w = await getSpaceWeather(c);
    assert.equal(w.status, 'UNAVAILABLE');
    assert.equal(w.alert, false);
    assert.match(w.message, /NOT an all-clear/);
  }
});
