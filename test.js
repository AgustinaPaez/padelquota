const assert = require('assert');
const { registrar, precios } = require('./ocupacion');
const fecha = '2026-12-29', canchas = { 1: 'C1', 2: 'C2' };
const respuesta = { business_hours_for_given_date: { open: true, open_time: '18:00', close_time: '25:00' },
  available_courts: [{ id: '1', available_slots: [{ start: `${fecha}T19:00-03:00`, duration: 90 }] }] };
const ahora = Date.parse('2026-12-28T12:00-03:00');
const dia = registrar({ respuesta, fecha, canchas, ahora });
assert.equal(Object.keys(dia[1]).length, 14);          // 18 h hasta el cierre (01 h)
assert.equal(dia[1][1140][0], 0);                      // 19:00 libre
assert.equal(dia[1][1230][0], 1);                      // 20:30 ocupado
assert.equal(dia[2][1140][0], 1);                      // cancha ausente = llena
const tarde = registrar({ respuesta: { ...respuesta, available_courts: [] }, fecha, canchas, previo: dia,
  ahora: Date.parse(`${fecha}T18:55-03:00`) });
assert.equal(tarde[1][1140][0], 0);                    // recién leído: sigue libre
assert.equal(tarde[1][1230][0], 1);
assert.equal(registrar({ respuesta: { ...respuesta, available_courts: [] }, fecha, canchas, ahora }), undefined);
assert.deepEqual(precios({ available_courts: [{ is_roofed: true, sport_ids: ['7'], available_slots: [{ start: `${fecha}T19:00-03:00`, duration: 90, price: { cents: 5000000 } }] },
  { is_roofed: false, sport_ids: ['7'], available_slots: [{ start: `${fecha}T19:00-03:00`, duration: 90, price: { cents: 1 } }] }] }, fecha), [[1140, 90, 50000]]);
console.log('OK');
