const fs = require('fs'), path = require('path');
const { registrar, esPadelCubierta } = require('./ocupacion');
const DESTACADOS = require('./clubes.json');

const API = process.env.ATC_API || 'https://atcsports.io/api/v3';
const ARCHIVO = process.env.DATOS || path.join(__dirname, 'docs/datos.json');

const db = fs.existsSync(ARCHIVO) ? JSON.parse(fs.readFileSync(ARCHIVO)) : { clubes: {}, dias: {}, ultima: null, errores: [] };
const guardar = () => { fs.writeFileSync(ARCHIVO + '.tmp', JSON.stringify(db)); fs.renameSync(ARCHIVO + '.tmp', ARCHIVO); };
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

// Zona oeste: recuadro que abarca desde Morón/Ituzaingó hasta General Rodríguez.
const ZONA = { latMin: -34.80, latMax: -34.45, lngMin: -59.05, lngMax: -58.55 };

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

// Barre una grilla de puntos en varios horarios y dos fechas. Los clubes encontrados quedan guardados.
async function descubrir() {
  const puntos = [];
  for (const lat of [-34.52, -34.63, -34.74]) for (const lng of [-58.62, -58.77, -58.93]) puntos.push(geohash(lat, lng));
  for (const fecha of [fechas()[1], fechas()[4]]) for (const geo of puntos) for (const hora of ['09:30', '12:30', '15:30', '18:30', '21:30']) {
    try {
      const res = await atc('availability/sportclubs', { date_time: `${fecha}T${hora}`, sport_id: 7, geohash_9: geo });
      for (const c of res.sportclubs || []) {
        const { lat, lng } = c.location || {};
        if (!(lat >= ZONA.latMin && lat <= ZONA.latMax && lng >= ZONA.lngMin && lng <= ZONA.lngMax)) continue;
        const canchas = Object.values(c.courts || {}).filter(esPadelCubierta);
        if (!canchas.length) continue;
        const club = db.clubes[c.id] ||= { canchas: {}, leido: {} };
        Object.assign(club, { nombre: c.name.trim(), direccion: c.location.name || '', localidad: c.location.zone?.name || '' });
        for (const k of canchas) club.canchas[k.id] = k.name;
      }
    } catch (e) {
      db.errores.push(`Búsqueda de clubes: ${e.message}`);
      if (db.errores.length >= 5 && !Object.keys(db.clubes).length) return; // ATC no responde: no insistir
    }
  }
}

async function recolectar() {
  db.errores = [];
  // La búsqueda de clubes se repite una vez por día.
  if (!Object.keys(db.clubes).length || Date.now() - (db.buscado || 0) > 864e5) { await descubrir(); db.buscado = Date.now(); }
  let seguidos = 0;
  for (const [id, club] of Object.entries(db.clubes)) {
    for (const [i, fecha] of fechas().entries()) {
      // Hoy y mañana en cada corrida; el resto de la semana cada 12 horas.
      if (i > 1 && Date.now() - (club.leido[fecha] || 0) < 432e5) continue;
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
        seguidos++;
      } catch (e) { db.errores.push(`${club.nombre} ${fecha}: ${e.message}`); }
      if (db.errores.length > 30 && !seguidos) return false; // bloqueo o caída: cortar
    }
  }
  if (seguidos) db.ultima = new Date().toISOString();
  return seguidos > 0 && db.errores.length <= seguidos / 10;
}

recolectar().then(ok => {
  const limite = fechaAR(Date.now() - 56 * 864e5); // 8 semanas de historial
  for (const dias of Object.values(db.dias)) for (const f of Object.keys(dias)) if (f < limite) delete dias[f];
  for (const c of Object.values(db.clubes)) for (const f of Object.keys(c.leido)) if (f < limite) delete c.leido[f];
  db.fechas = fechas();
  db.destacados = DESTACADOS;
  guardar();
  console.log('Clubes:', Object.values(db.clubes).map(c => c.nombre).join(', ') || 'ninguno');
  console.log('Errores:', db.errores.length, db.errores.slice(0, 5));
  if (!ok) process.exitCode = 1;
});
