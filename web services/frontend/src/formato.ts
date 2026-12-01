// Las fechas de la API son UTC sin zona: se interpretan con "Z" y se muestran en la zona del navegador.

const LOCALE = 'es-MX';

const fmtHora = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const fmtHoraCorta = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const fmtFecha = new Intl.DateTimeFormat(LOCALE, { day: '2-digit', month: 'short', year: 'numeric' });
const fmtDiaCorto = new Intl.DateTimeFormat(LOCALE, { day: '2-digit', month: 'short' });

export const SIN_LECTURA = 'Sin lectura';

export function fechaApi(fecha: string): Date {
  return new Date(fecha.endsWith('Z') ? fecha : `${fecha}Z`);
}

export function hora(d: Date): string {
  return fmtHora.format(d);
}

export function horaCorta(d: Date): string {
  return fmtHoraCorta.format(d);
}

function sinPunto(texto: string): string {
  return texto.replace(/\./g, '');
}

/** "01 dic 2026 · 09:44:16" */
export function fechaHora(d: Date): string {
  return `${sinPunto(fmtFecha.format(d)).replace(/ de /g, ' ')} · ${hora(d)}`;
}

/** "01 dic · 09:44" (para eventos fuera del día actual) */
export function fechaHoraCorta(d: Date): string {
  const hoy = new Date();
  if (d.toDateString() === hoy.toDateString()) return hora(d);
  return `${sinPunto(fmtDiaCorto.format(d)).replace(/ de /g, ' ')} · ${horaCorta(d)}`;
}

const cacheNumeros = new Map<number, Intl.NumberFormat>();

export function numero(valor: number, decimales = 0): string {
  let fmt = cacheNumeros.get(decimales);
  if (!fmt) {
    fmt = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: decimales, maximumFractionDigits: decimales });
    cacheNumeros.set(decimales, fmt);
  }
  return fmt.format(valor);
}

/** null → "Sin lectura"; nunca 0. */
export function valor(v: number | null | undefined, decimales = 0): string {
  return v === null || v === undefined || Number.isNaN(v) ? SIN_LECTURA : numero(v, decimales);
}

/** 102 → "1 min 42 s" */
export function duracion(segundos: number): string {
  const s = Math.max(0, Math.round(segundos));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min ${s % 60} s`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ${min % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** Fecha → "2026-12-01T10:00:00.000Z" para la API. */
export function isoUtc(d: Date): string {
  return d.toISOString();
}

/** Valor para <input type="datetime-local"> en hora local. */
export function aInputLocal(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function inicioDelDia(d = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
