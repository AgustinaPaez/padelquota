const fs = require('fs'), path = require('path');
const { registrar, precios, esPadelCubierta } = require('./ocupacion');
const DESTACADOS = require('./clubes.json');

const API = process.env.ATC_API || 'https://atcsports.io/api/v3';
const CARPETA = process.env.CARPETA || path.join(__dirname, 'docs');
const ZONAS = require('./zonas.json'); // el orden importa: un club queda en la primera zona que lo contiene
const LIMITE_MS = 50 * 60000;
const PEDIDA = process.env.ZONA || ''; // número de zona a leer
const AUTO = process.env.AUTO === '1'; // corrida programada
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
    (db.precios ||= {})[id] ||= {};
    const libres = precios(respuesta, fecha);
    if (libres.length) db.precios[id][fecha] = libres; // si está todo lleno queda el último precio visto
    club.leido[fecha] = Date.now();
    db.ultima = new Date().toISOString();
    zona.ok++;
  } catch (e) { db.errores.push(`${club.nombre} ${fecha}: ${e.message}`); }
}

// Primero hoy (es lo que está por empezar). En las corridas automáticas, del tercer día en adelante cada 6 h.
function pendientes({ db }) {
  const lista = [];
  for (const [i, fecha] of fechas().entries()) {
    for (const [id, club] of Object.entries(db.clubes)) {
      const hace = Date.now() - (club.leido[fecha] || 0);
      if (hace > (AUTO && i > 1 ? 216e5 : 6e5)) lista.push({ id, fecha, hace });
    }
  }
  return lista;
}

async function main() {
  if (PEDIDA === '' || !ZONAS[PEDIDA]) return console.log('Sin zona pedida: no se consulta ATC.');
  const zona = abrir(ZONAS[PEDIDA]);
  await descubrir(zona);
  const lista = pendientes(zona);
  let faltan = lista.length;
  for (const { id, fecha } of lista) {
    if (Date.now() - inicio > LIMITE_MS) break;
    await leer(zona, id, fecha);
    faltan--;
    if (zona.db.errores.length > 30 && !zona.ok) break; // bloqueo o caída: cortar
  }
  const desde = fechaAR(Date.now() - 7 * 864e5); // historial de una semana
  for (const dias of [...Object.values(zona.db.dias), ...Object.values(zona.db.precios || {})]) {
    for (const f of Object.keys(dias)) if (f < desde) delete dias[f];
  }
  for (const c of Object.values(zona.db.clubes)) for (const f of Object.keys(c.leido)) if (f < desde) delete c.leido[f];
  Object.assign(zona.db, { fechas: fechas(), destacados: zona.z.principal ? DESTACADOS : [], corrida: Date.now(), faltan });
  guardar(zona);
  console.log(`${zona.z.nombre}: ${Object.keys(zona.db.clubes).length} clubes, ${zona.ok} lecturas, ${faltan} pendientes, ${zona.db.errores.length} errores`, zona.db.errores.slice(0, 3));
  if (!Object.keys(zona.db.clubes).length || zona.db.errores.length > zona.ok / 10) process.exitCode = 1;
}
main();
