import { CAMPOS, type CampoId, type EstadisticaCampo, type Lectura, type PuntoSerie, type Resumen, type ValoresSensores } from './tipos';
import { isoUtc } from './formato';

const TIMEOUT_MS = 10_000;

// URL de la API. Vacía = mismo origen (Flask sirve el dashboard). En Vercel se define VITE_API_URL
// con la URL pública del puerto 5000 (por ejemplo, la de Codespaces).
const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

export class ErrorApi extends Error {
  constructor(mensaje: string, readonly status: number | null) {
    super(mensaje);
    this.name = 'ErrorApi';
  }
}

// --- Validación mínima de la respuesta (la API devuelve JSON sin tipos) ---

type Objeto = Record<string, unknown>;

function esObjeto(v: unknown): v is Objeto {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function numeroONull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function valores(o: Objeto): ValoresSensores {
  const r = {} as ValoresSensores;
  for (const c of CAMPOS) r[c] = numeroONull(o[c]);
  return r;
}

function aLectura(v: unknown): Lectura {
  if (!esObjeto(v) || typeof v.id !== 'number' || typeof v.fecha !== 'string') {
    throw new ErrorApi('Respuesta inesperada: lectura inválida', null);
  }
  return { id: v.id, fecha: v.fecha, ...valores(v) };
}

function aPunto(v: unknown): PuntoSerie {
  if (!esObjeto(v) || typeof v.fecha !== 'string' || typeof v.n !== 'number') {
    throw new ErrorApi('Respuesta inesperada: punto de serie inválido', null);
  }
  return { fecha: v.fecha, n: v.n, ...valores(v) };
}

function aArreglo<T>(v: unknown, f: (x: unknown) => T): T[] {
  if (!Array.isArray(v)) throw new ErrorApi('Respuesta inesperada: se esperaba una lista', null);
  return v.map(f);
}

function aResumen(v: unknown): Resumen {
  if (!esObjeto(v) || typeof v.total !== 'number' || !esObjeto(v.sensores)) {
    throw new ErrorApi('Respuesta inesperada: resumen inválido', null);
  }
  const sensores = {} as Record<CampoId, EstadisticaCampo>;
  for (const c of CAMPOS) {
    const s = v.sensores[c];
    const o: Objeto = esObjeto(s) ? s : {};
    sensores[c] = {
      nulos: numeroONull(o.nulos) ?? 0,
      min: numeroONull(o.min),
      max: numeroONull(o.max),
      promedio: numeroONull(o.promedio),
    };
  }
  const texto = (x: unknown): string | null => (typeof x === 'string' ? x : null);
  return {
    desde: texto(v.desde) ?? '',
    hasta: texto(v.hasta),
    total: v.total,
    con_nulos: numeroONull(v.con_nulos) ?? 0,
    huecos: numeroONull(v.huecos) ?? 0,
    intervalo_promedio_s: numeroONull(v.intervalo_promedio_s),
    primera: texto(v.primera),
    ultima: texto(v.ultima),
    ultimo_id: numeroONull(v.ultimo_id),
    sensores,
  };
}

// --- Petición base con timeout y errores {"mensaje": ...} ---

async function pedir(ruta: string, params: Record<string, string | number | undefined> = {}): Promise<{ status: number; datos: unknown }> {
  const url = new URL(`${API_URL}${ruta}`, window.location.origin);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  const control = new AbortController();
  const temporizador = window.setTimeout(() => control.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, { signal: control.signal, headers: { Accept: 'application/json' } });
  } catch (e) {
    const abortado = e instanceof DOMException && e.name === 'AbortError';
    throw new ErrorApi(abortado ? 'La API no respondió a tiempo' : 'No se pudo conectar con la API', null);
  } finally {
    window.clearTimeout(temporizador);
  }
  let datos: unknown = null;
  try {
    datos = (await res.json()) as unknown;
  } catch {
    if (res.ok) throw new ErrorApi('La API devolvió una respuesta que no es JSON', res.status);
  }
  if (!res.ok) {
    const mensaje = esObjeto(datos) && typeof datos.mensaje === 'string' ? datos.mensaje : `Error HTTP ${res.status}`;
    throw new ErrorApi(mensaje, res.status);
  }
  return { status: res.status, datos };
}

// --- Endpoints ---

export interface FiltroLecturas {
  limite?: number | undefined;
  despuesDe?: number | undefined;
  desde?: Date | undefined;
  hasta?: Date | undefined;
}

/** GET /lecturas. Orden descendente por id, salvo con `despuesDe` (ascendente). */
export async function obtenerLecturas(f: FiltroLecturas = {}): Promise<Lectura[]> {
  const { datos } = await pedir('/lecturas', {
    limite: f.limite,
    despues_de: f.despuesDe,
    desde: f.desde ? isoUtc(f.desde) : undefined,
    hasta: f.hasta ? isoUtc(f.hasta) : undefined,
  });
  return aArreglo(datos, aLectura);
}

/** GET /lecturas/ultima; null si la tabla está vacía (404). */
export async function obtenerUltima(): Promise<Lectura | null> {
  try {
    const { datos } = await pedir('/lecturas/ultima');
    return aLectura(datos);
  } catch (e) {
    if (e instanceof ErrorApi && e.status === 404) return null;
    throw e;
  }
}

export async function obtenerSerie(desde: Date, bucket: number, hasta?: Date): Promise<PuntoSerie[]> {
  const { datos } = await pedir('/lecturas/serie', {
    desde: isoUtc(desde),
    hasta: hasta ? isoUtc(hasta) : undefined,
    bucket,
  });
  return aArreglo(datos, aPunto);
}

export async function obtenerResumen(desde: Date, hasta?: Date): Promise<Resumen> {
  const { datos } = await pedir('/lecturas/resumen', {
    desde: isoUtc(desde),
    hasta: hasta ? isoUtc(hasta) : undefined,
  });
  return aResumen(datos);
}
