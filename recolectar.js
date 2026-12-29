const fs = require('fs'), path = require('path');
const { registrar, esPadelCubierta } = require('./ocupacion');
const DESTACADOS = require('./clubes.json');

const API = process.env.ATC_API || 'https://atcsports.io/api/v3';
const CARPETA = process.env.CARPETA || path.join(__dirname, 'docs');
const ZONAS = require('./zonas.json'); // el orden importa: un club queda en la primera zona que lo contiene
const LIMITE_MS = 25 * 60000;
const inicio = Date.now();

const espera = ms => new Promise(r => setTimeout(r, ms));
const fechaAR = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(d);
const fechas = () => [...Array(7)].map((_, i) => fechaAR(Date.now() + i * 864e5));

async function atc(ruta, params) {
  await espera(600); // llamadas espaciadas para no cargar el sitio
  const r = await fetch(`${API}/${ruta}?${new URLSearchParams(params)}`,
    { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`ATC respondió ${r.status} en ${ruta}`);
  return r.json();
}

function geohash(lat, lng) {
  const abc = '0123456789bcdefghjkmnpqrstuvwxyz', r = [[-180, 180], [-90, 90]];
  let out = '', bits = 0, ch = 0, turno = 0;
  while (out.length < 9) {
    const [lo, hi] = r[turno], medio = (lo + hi) / 2, v = turno ? lat : lng;
    ch = ch * 2 + (v >= medio ? 1 : 0);
    r[turno] = v >= medio ? [medio, hi] : [lo, medio];
    turno ^= 1;
    if (++bits === 5) { out += abc[ch]; bits = 0; ch = 0; }
  }
  return out;
}

const dentro = (z, lat, lng) => lat >= z.lat[0] && lat <= z.lat[1] && lng >= z.lng[0] && lng <= z.lng[1];
const rango = ([a, b]) => { const r = []; for (let v = a + 0.04; v < b + 0.04; v += 0.1) r.push(Math.min(v, b)); return r; };

function abrir(z) {
  const archivo = path.join(CARPETA, z.archivo);
  const db = fs.existsSync(archivo) ? JSON.parse(fs.readFileSync(archivo)) : { clubes: {}, dias: {}, ultima: null };
  db.errores = [];
  return { z, db, archivo, ok: 0 };
}
function guardar({ db, archivo }) {
  fs.writeFileSync(archivo + '.tmp', JSON.stringify(db));
  fs.renameSync(archivo + '.tmp', archivo);
}

// Barre una grilla de puntos en varios horarios (una vez por día). Los clubes encontrados quedan guardados.
async function descubrir({ z, db }) {
  if (Object.keys(db.clubes).length && Date.now() - (db.buscado || 0) < 864e5) return;
  for (const lat of rango(z.lat)) for (const lng of rango(z.lng)) for (const hora of ['09:30', '12:30', '15:30', '18:30', '21:30']) {
    if (Date.now() - inicio > LIMITE_MS) return;
    try {
      const res = await atc('availability/sportclubs', { date_time: `${fechas()[1]}T${hora}`, sport_id: 7, geohash_9: geohash(lat, lng) });
      for (const c of res.sportclubs || []) {
        const p = c.location || {};
        if (ZONAS.find(x => dentro(x, p.lat, p.lng)) !== z) continue;
        const canchas = Object.values(c.courts || {}).filter(esPadelCubierta);
        if (!canchas.length) continue;
        const club = db.clubes[c.id] ||= { canchas: {}, leido: {} };
        Object.assign(club, { nombre: c.name.trim(), direccion: p.name || '', localidad: p.zone?.name || '' });
        for (const k of canchas) club.canchas[k.id] = k.name;
      }
    } catch (e) {
      db.errores.push(`Búsqueda de clubes: ${e.message}`);
      if (db.errores.length >= 5 && !Object.keys(db.clubes).length) return; // ATC no responde: no insistir
    }
  }
  db.buscado = Date.now();
}

async function leer(zona, id, fecha) {
  const { db } = zona, club = db.clubes[id];
  try {
    const respuesta = await atc(`availability/sportclubs/${id}`, { date: fecha });
    for (const c of respuesta.available_courts || []) {
      if (esPadelCubierta(c)) club.canchas[c.id] = c.name;
      else if (c.is_roofed === false) { // pasó a descubierta: se borra también del historial
        delete club.canchas[c.id];
        for (const d of Object.values(db.dias[id] || {})) delete d[c.id];
      }
    }
    const dia = registrar({ respuesta, fecha, canchas: club.canchas, previo: db.dias[id]?.[fecha], ahora: Date.now() });
    if (dia) (db.dias[id] ||= {})[fecha] = dia;
    club.leido[fecha] = Date.now();
    db.ultima = new Date().toISOString();
    zona.ok++;
  } catch (e) { db.errores.push(`${club.nombre} ${fecha}: ${e.message}`); }
}

// La zona principal se lee completa en cada corrida; las demás, solo el día de hoy cada 6 horas.
function pendientes({ z, db }) {
  const lista = [];
  for (const [id, club] of Object.entries(db.clubes)) {
    for (const [i, fecha] of fechas().entries()) {
      const hace = Date.now() - (club.leido[fecha] || 0);
      if (z.principal ? i < 2 || hace > 432e5 : i === 0 && hace > 216e5) lista.push({ id, fecha, hace });
    }
  }
  return lista.sort((a, b) => b.hace - a.hace);
}

async function main() {
  const zonas = ZONAS.map(abrir); // la principal va primera: nunca se queda sin tiempo
  for (const zona of zonas) {
    await descubrir(zona);
    for (const { id, fecha } of pendientes(zona)) {
      if (Date.now() - inicio > LIMITE_MS) break;
      await leer(zona, id, fecha);
      if (zona.db.errores.length > 30 && !zona.ok) break; // bloqueo o caída: cortar
    }
    const limite = fechaAR(Date.now() - 56 * 864e5); // 8 semanas de historial
    for (const dias of Object.values(zona.db.dias)) for (const f of Object.keys(dias)) if (f < limite) delete dias[f];
    for (const c of Object.values(zona.db.clubes)) for (const f of Object.keys(c.leido)) if (f < limite) delete c.leido[f];
    Object.assign(zona.db, { fechas: fechas(), destacados: zona.z.principal ? DESTACADOS : [] });
    guardar(zona);
    console.log(`${zona.z.nombre}: ${Object.keys(zona.db.clubes).length} clubes, ${zona.ok} lecturas, ${zona.db.errores.length} errores`, zona.db.errores.slice(0, 3));
  }
  const p = zonas[0];
  if (!Object.keys(p.db.clubes).length || p.db.errores.length > p.ok / 10) process.exitCode = 1;
}
main();
