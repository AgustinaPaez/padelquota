// Cálculo puro: convierte la respuesta de ATC en bloques de 30 min libres/ocupados.
const BLOQUE = 30;
const aMin = h => { const [a, b] = h.split(':').map(Number); return a * 60 + b; };
const inicioDia = f => Date.parse(`${f}T00:00:00-03:00`);
const esPadelCubierta = c => c.is_roofed === true && (c.sport_ids || []).includes('7');

// Horario del club en minutos hasta el cierre real (puede pasar las 24:00).
function horario(h) {
  if (!h || !h.open) return null;
  const abre = aMin(h.open_time); let cierra = aMin(h.close_time);
  if (cierra <= abre) cierra += 1440;
  return [abre, cierra];
}

// Guarda en dia[cancha][minuto] = [ocupado 0/1, minutos de anticipación de la lectura].
// Un bloque se congela cuando faltan menos de `margen` minutos: los turnos que ya
// no se pueden reservar desaparecen de ATC y parecerían ocupados.
function registrar({ respuesta, fecha, canchas, previo, ahora, margen = 10 }) {
  const h = horario(respuesta.business_hours_for_given_date);
  if (!h) return previo;
  const actuales = respuesta.available_courts || [];
  // Sin ningún turno libre y sin historia: puede ser cerrado o sin publicar. No se inventa.
  if (!previo && !actuales.some(c => c.available_slots?.length)) return previo;
  const dia = structuredClone(previo || {});
  for (const id of Object.keys(canchas)) {
    const libres = (actuales.find(c => String(c.id) === id)?.available_slots || []).map(s => {
      const i = (Date.parse(s.start) - inicioDia(fecha)) / 60000;
      return [i, i + s.duration];
    });
    for (let m = h[0]; m + BLOQUE <= h[1]; m += BLOQUE) {
      const falta = (inicioDia(fecha) + m * 60000 - ahora) / 60000;
      if (falta < margen) continue;
      const libre = libres.some(([a, b]) => a <= m && b >= m + BLOQUE);
      (dia[id] ||= {})[m] = [libre ? 0 : 1, Math.round(falta)];
    }
  }
  return dia;
}
// Precios de los turnos libres en canchas cubiertas: [minuto de inicio, duración, pesos].
function precios(respuesta, fecha) {
  const vistos = new Map();
  for (const c of (respuesta.available_courts || []).filter(esPadelCubierta)) {
    for (const s of c.available_slots || []) {
      if (!s.price?.cents) continue;
      const p = [(Date.parse(s.start) - inicioDia(fecha)) / 60000, s.duration, s.price.cents / 100];
      vistos.set(p.join(), p);
    }
  }
  return [...vistos.values()];
}

module.exports = { BLOQUE, precios, registrar, horario, esPadelCubierta, inicioDia };
