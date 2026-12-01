import { ErrorApi, obtenerLecturas, obtenerSerie, obtenerUltima } from './api';
import { duracion, fechaApi, hora } from './formato';
import { HD38, INTERVALO_NOMINAL_S, RANGOS, UMBRAL_SIN_DATOS_S, sensorPorId } from './sensores';
import type { CampoId, EstadoSensor, Lectura, Rango, SensorId, ValoresSensores } from './tipos';

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

interface Eventos {
  /** Lecturas nuevas (ascendentes) recibidas por el polling. */
  nuevas: Lectura[];
  /** Cambió el estado de conexión, la última lectura o un error. */
  cambio: undefined;
  /** Cada segundo (contadores "hace 1 min 42 s"); se detiene con la pestaña oculta. */
  tick: undefined;
  rango: Rango;
}

type Oyentes = { [K in keyof Eventos]: Set<(p: Eventos[K]) => void> };

const oyentes: Oyentes = { nuevas: new Set(), cambio: new Set(), tick: new Set(), rango: new Set() };

export function suscribir<K extends keyof Eventos>(evento: K, fn: (p: Eventos[K]) => void): () => void {
  oyentes[evento].add(fn);
  return () => {
    oyentes[evento].delete(fn);
  };
}

function emitir<K extends keyof Eventos>(evento: K, p: Eventos[K]): void {
  for (const fn of oyentes[evento]) {
    try {
      fn(p);
    } catch (e) {
      console.error(e);
    }
  }
}

// ---------------------------------------------------------------------------
// Estado global
// ---------------------------------------------------------------------------

/** Ventana de lecturas crudas que se mantiene en memoria (KPIs, sparklines, estado de sensores). */
const VENTANA_RECIENTES_MS = 70 * 60_000;
const POLLING_S = 5;
const ESPERAS_ERROR_S = [5, 10, 20, 40, 60];

interface EstadoGlobal {
  ultima: Lectura | null;
  recientes: Lectura[];
  rango: Rango;
  cargado: boolean;
  errorApi: string | null;
  proximoIntento: number | null;
  ultimaConsulta: Date | null;
}

function rangoGuardado(): Rango {
  try {
    const r = localStorage.getItem('cimbra.rango');
    if (r === '1H' || r === '6H' || r === '24H' || r === '7D') return r;
  } catch {
    /* almacenamiento no disponible */
  }
  return '6H';
}

export const estado: EstadoGlobal = {
  ultima: null,
  recientes: [],
  rango: rangoGuardado(),
  cargado: false,
  errorApi: null,
  proximoIntento: null,
  ultimaConsulta: null,
};

export function cambiarRango(r: Rango): void {
  if (r === estado.rango) return;
  estado.rango = r;
  try {
    localStorage.setItem('cimbra.rango', r);
  } catch {
    /* sin almacenamiento */
  }
  emitir('rango', r);
}

// ---------------------------------------------------------------------------
// Polling incremental
// ---------------------------------------------------------------------------

let temporizador: number | undefined;
let reloj: number | undefined;
let enCurso = false;
let fallos = 0;

async function cargaInicial(): Promise<void> {
  const desde = new Date(Date.now() - VENTANA_RECIENTES_MS);
  const lecturas = (await obtenerLecturas({ desde, limite: 5000 })).reverse();
  estado.recientes = lecturas;
  estado.ultima = lecturas.at(-1) ?? (await obtenerUltima());
  estado.cargado = true;
}

async function consultarNuevas(): Promise<void> {
  const LOTE = 1000;
  const nuevas: Lectura[] = [];
  let ultimoId = estado.ultima?.id ?? 0;
  for (;;) {
    const lote = await obtenerLecturas({ despuesDe: ultimoId, limite: LOTE });
    nuevas.push(...lote);
    const ultimo = lote.at(-1);
    if (ultimo) ultimoId = ultimo.id;
    if (lote.length < LOTE) break;
  }
  if (nuevas.length === 0) return;
  const ultima = nuevas[nuevas.length - 1] as Lectura;
  estado.ultima = ultima;
  const limite = fechaApi(ultima.fecha).getTime() - VENTANA_RECIENTES_MS;
  estado.recientes = [...estado.recientes, ...nuevas].filter((l) => fechaApi(l.fecha).getTime() >= limite);
  emitir('nuevas', nuevas);
}

async function consultar(): Promise<void> {
  if (enCurso) return;
  enCurso = true;
  window.clearTimeout(temporizador);
  let espera = POLLING_S;
  try {
    if (estado.cargado) await consultarNuevas();
    else await cargaInicial();
    fallos = 0;
    estado.errorApi = null;
    estado.proximoIntento = null;
    estado.ultimaConsulta = new Date();
  } catch (e) {
    fallos += 1;
    espera = ESPERAS_ERROR_S[Math.min(fallos, ESPERAS_ERROR_S.length) - 1] ?? 60;
    estado.errorApi = e instanceof ErrorApi ? e.message : 'Error inesperado al consultar la API';
    estado.proximoIntento = Date.now() + espera * 1000;
  } finally {
    enCurso = false;
    programar(espera);
    emitir('cambio', undefined);
  }
}

function programar(segundos: number): void {
  window.clearTimeout(temporizador);
  if (document.hidden) return;
  temporizador = window.setTimeout(() => void consultar(), segundos * 1000);
}

function iniciarReloj(): void {
  window.clearInterval(reloj);
  reloj = window.setInterval(() => emitir('tick', undefined), 1000);
}

/** Consulta ya mismo (botón "Reintentar ahora"). */
export function reintentarAhora(): void {
  void consultar();
}

export function iniciarPolling(): void {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      // Pestaña oculta: sin consultas ni contadores
      window.clearTimeout(temporizador);
      window.clearInterval(reloj);
    } else {
      iniciarReloj();
      emitir('tick', undefined);
      void consultar();
    }
  });
  iniciarReloj();
  void consultar();
}

// ---------------------------------------------------------------------------
// Derivados
// ---------------------------------------------------------------------------

export function segundosDesdeUltima(): number | null {
  if (!estado.ultima) return null;
  return (Date.now() - fechaApi(estado.ultima.fecha).getTime()) / 1000;
}

/** true si pasaron más de 60 s desde la última lectura (o si no hay ninguna). */
export function sinDatos(): boolean {
  if (!estado.cargado) return false;
  const s = segundosDesdeUltima();
  return s === null || s > UMBRAL_SIN_DATOS_S;
}

/** Mediana del intervalo entre las últimas lecturas, en segundos. */
export function intervaloMuestreo(): number | null {
  const ult = estado.recientes.slice(-31);
  if (ult.length < 2) return null;
  const difs: number[] = [];
  for (let i = 1; i < ult.length; i++) {
    const a = ult[i - 1] as Lectura;
    const b = ult[i] as Lectura;
    difs.push((fechaApi(b.fecha).getTime() - fechaApi(a.fecha).getTime()) / 1000);
  }
  difs.sort((x, y) => x - y);
  return difs[Math.floor(difs.length / 2)] ?? null;
}

export function lecturaHaceUnaHora(campo: CampoId): number | null {
  const ultima = estado.ultima;
  if (!ultima) return null;
  const objetivo = fechaApi(ultima.fecha).getTime() - 3_600_000;
  let mejor: Lectura | null = null;
  let mejorDif = Infinity;
  for (const l of estado.recientes) {
    if (l[campo] === null) continue;
    const dif = Math.abs(fechaApi(l.fecha).getTime() - objetivo);
    if (dif < mejorDif) {
      mejor = l;
      mejorDif = dif;
    }
  }
  // Sin una lectura a ±5 min de hace una hora no hay referencia
  return mejor && mejorDif <= 5 * 60_000 ? mejor[campo] : null;
}

export function ultimoValido(campo: CampoId): Lectura | null {
  for (let i = estado.recientes.length - 1; i >= 0; i--) {
    const l = estado.recientes[i] as Lectura;
    if (l[campo] !== null) return l;
  }
  return null;
}

function esSaturado(l: Lectura): boolean {
  const c = l.hum_nucleo_crudo_HD38;
  return c === 0 || c === HD38.maximo;
}

export interface EstadoDeSensor {
  estado: EstadoSensor;
  /** Inicio de la falla o del valor sospechoso, si se conoce dentro de la ventana. */
  desde: Date | null;
}

/**
 * Falla: la última lectura del sensor es null.
 * Sospechoso (HD-38): el crudo lleva más de 3 lecturas seguidas en 0 o 4095.
 */
export function estadoSensor(id: SensorId): EstadoDeSensor {
  const lecturas = estado.recientes.length > 0 ? estado.recientes : estado.ultima ? [estado.ultima] : [];
  const ultima = lecturas.at(-1);
  if (!ultima) return { estado: 'sin-datos', desde: null };
  const campos = sensorPorId(id).campos;
  const falla = (l: Lectura): boolean => campos.some((c) => l[c] === null);

  const inicioRacha = (cond: (l: Lectura) => boolean): { n: number; desde: Date | null } => {
    let i = lecturas.length - 1;
    while (i >= 0 && cond(lecturas[i] as Lectura)) i--;
    const n = lecturas.length - 1 - i;
    // Si la racha cubre toda la ventana, no se sabe cuándo empezó
    const primera = n > 0 && i >= 0 ? lecturas[i + 1] : undefined;
    const desde = primera ? fechaApi(primera.fecha) : null;
    return { n, desde };
  };

  if (falla(ultima)) return { estado: 'falla', desde: inicioRacha(falla).desde };
  if (id === 'HD38') {
    const r = inicioRacha(esSaturado);
    if (r.n > 3) return { estado: 'sospechoso', desde: r.desde };
  }
  return { estado: 'ok', desde: null };
}

// ---------------------------------------------------------------------------
// Datos de un rango (crudos para 1H/6H, promedios para 24H/7D)
// ---------------------------------------------------------------------------

export interface PuntoGrafica {
  t: number;
  n: number;
  v: ValoresSensores;
}

export interface Hueco {
  ini: number;
  fin: number;
  faltantes: number;
  /** true si el intervalo existe pero tiene muchas menos lecturas de las esperadas. */
  parcial: boolean;
}

const LIMITE_CRUDAS = 5000;
const RECARGA_SERIE_MS = 60_000;

export class DatosRango {
  puntos: PuntoGrafica[] = [];
  cargando = true;
  error: string | null = null;
  truncado = false;
  readonly crudo: boolean;
  readonly bucketMs: number;
  private ultimaCarga = 0;
  private pendiente: number | undefined;
  private readonly quitar: () => void;
  private destruido = false;

  constructor(readonly rango: Rango, private readonly alCambiar: () => void) {
    const bucket = RANGOS[rango].bucket;
    this.crudo = bucket === null;
    this.bucketMs = (bucket ?? INTERVALO_NOMINAL_S) * 1000;
    this.quitar = suscribir('nuevas', (n) => this.agregar(n));
  }

  get desde(): Date {
    return new Date(Date.now() - RANGOS[this.rango].ms);
  }

  async cargar(): Promise<void> {
    window.clearTimeout(this.pendiente);
    this.ultimaCarga = Date.now();
    try {
      const desde = this.desde;
      if (this.crudo) {
        const l = await obtenerLecturas({ desde, limite: LIMITE_CRUDAS });
        this.truncado = l.length >= LIMITE_CRUDAS;
        this.puntos = l.reverse().map((x) => ({ t: fechaApi(x.fecha).getTime(), n: 1, v: x }));
      } else {
        const bucket = RANGOS[this.rango].bucket ?? 300;
        const s = await obtenerSerie(desde, bucket);
        this.truncado = false;
        this.puntos = s.map((x) => ({ t: fechaApi(x.fecha).getTime(), n: x.n, v: x }));
      }
      this.error = null;
    } catch (e) {
      this.error = e instanceof ErrorApi ? e.message : 'Error al cargar los datos';
      this.pendiente = window.setTimeout(() => void this.cargar(), 15_000);
    } finally {
      this.cargando = false;
      if (!this.destruido) this.alCambiar();
    }
  }

  private agregar(nuevas: Lectura[]): void {
    if (this.cargando || this.destruido) return;
    if (this.crudo) {
      const ultimoT = this.puntos.at(-1)?.t ?? 0;
      const limite = Date.now() - RANGOS[this.rango].ms;
      const extra = nuevas
        .map((x) => ({ t: fechaApi(x.fecha).getTime(), n: 1, v: x as ValoresSensores }))
        .filter((p) => p.t > ultimoT);
      this.puntos = [...this.puntos, ...extra].filter((p) => p.t >= limite);
      this.alCambiar();
      return;
    }
    // Promedios: se vuelven a pedir como máximo una vez por minuto
    const restante = RECARGA_SERIE_MS - (Date.now() - this.ultimaCarga);
    if (restante <= 0) void this.cargar();
    else if (this.pendiente === undefined) {
      this.pendiente = window.setTimeout(() => {
        this.pendiente = undefined;
        void this.cargar();
      }, restante);
    }
  }

  destruir(): void {
    this.destruido = true;
    window.clearTimeout(this.pendiente);
    this.quitar();
  }

  /** Intervalos sin datos: saltos > 60 s entre lecturas, o intervalos faltantes / casi vacíos. */
  huecos(): Hueco[] {
    const r: Hueco[] = [];
    const p = this.puntos;
    const nominal = INTERVALO_NOMINAL_S * 1000;
    if (this.crudo) {
      for (let i = 1; i < p.length; i++) {
        const a = p[i - 1] as PuntoGrafica;
        const b = p[i] as PuntoGrafica;
        const dif = b.t - a.t;
        if (dif > UMBRAL_SIN_DATOS_S * 1000) {
          r.push({ ini: a.t, fin: b.t, faltantes: Math.max(1, Math.round(dif / nominal) - 1), parcial: false });
        }
      }
      return r;
    }
    const esperadas = this.bucketMs / nominal;
    for (let i = 0; i < p.length; i++) {
      const b = p[i] as PuntoGrafica;
      const a = p[i - 1];
      if (a && b.t - a.t > this.bucketMs) {
        const ini = a.t + this.bucketMs;
        r.push({ ini, fin: b.t, faltantes: Math.round((b.t - ini) / nominal), parcial: false });
      }
      // El primer y el último intervalo pueden estar incompletos por el corte del rango
      if (i > 0 && i < p.length - 1 && b.n < esperadas * 0.5) {
        r.push({ ini: b.t, fin: b.t + this.bucketMs, faltantes: Math.round(esperadas - b.n), parcial: true });
      }
    }
    return r;
  }
}

// ---------------------------------------------------------------------------
// Eventos recientes de un sensor (calculados en el cliente)
// ---------------------------------------------------------------------------

export type TipoEvento = 'sin-datos' | 'hueco' | 'falla' | 'sospechoso';

export interface EventoSensor {
  t: Date;
  tipo: TipoEvento;
  texto: string;
}

export function eventosSensor(datos: DatosRango, id: SensorId, maximo = 8): EventoSensor[] {
  const sensor = sensorPorId(id);
  const ev: EventoSensor[] = [];

  const s = segundosDesdeUltima();
  if (sinDatos() && estado.ultima && s !== null) {
    ev.push({
      t: fechaApi(estado.ultima.fecha),
      tipo: 'sin-datos',
      texto: `No ha llegado una lectura nueva en más de ${UMBRAL_SIN_DATOS_S} s.`,
    });
  }

  for (const h of datos.huecos()) {
    const dur = duracion((h.fin - h.ini) / 1000);
    ev.push({
      t: new Date(h.ini),
      tipo: 'hueco',
      texto: h.parcial
        ? `Faltaron unas ${h.faltantes} lecturas en el intervalo de ${hora(new Date(h.ini))} a ${hora(new Date(h.fin))}.`
        : `Faltaron ${h.faltantes} ${h.faltantes === 1 ? 'lectura' : 'lecturas'} (${dur}). Posible corte de Wi-Fi o reinicio del Codespace.`,
    });
  }

  // Rachas de null del sensor (y de crudo saturado en el HD-38)
  const rachas = (cond: (p: PuntoGrafica) => boolean, tipo: TipoEvento, describir: (k: number, ini: number, fin: number, todo: boolean) => string): void => {
    const p = datos.puntos;
    let i = 0;
    while (i < p.length) {
      if (!cond(p[i] as PuntoGrafica)) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < p.length && cond(p[j + 1] as PuntoGrafica)) j++;
      const ini = (p[i] as PuntoGrafica).t;
      const fin = (p[j] as PuntoGrafica).t;
      const k = datos.crudo ? j - i + 1 : p.slice(i, j + 1).reduce((acc, x) => acc + x.n, 0);
      const texto = describir(k, ini, fin, i === 0 && j === p.length - 1);
      if (texto) ev.push({ t: new Date(ini), tipo, texto });
      i = j + 1;
    }
  };

  rachas(
    (p) => p.n > 0 && sensor.campos.some((c) => p.v[c] === null),
    'falla',
    (k, ini, fin, todo) => {
      if (todo) return `${sensor.nombre} sin lectura en todo el rango (${k} ${k === 1 ? 'lectura' : 'lecturas'}).`;
      const tramo = k === 1 ? '1 lectura' : `${k} lecturas seguidas (${hora(new Date(ini))}–${hora(new Date(fin))})`;
      return `${sensor.nombre} envió null en ${tramo}.`;
    },
  );

  if (id === 'HD38') {
    rachas(
      (p) => p.v.hum_nucleo_crudo_HD38 === 0 || p.v.hum_nucleo_crudo_HD38 === HD38.maximo,
      'sospechoso',
      (k, ini) => (datos.crudo && k <= 3 ? '' : `Crudo fijo en ${datos.puntos.find((x) => x.t === ini)?.v.hum_nucleo_crudo_HD38 ?? ''} durante ${k} lecturas: posible saturación o desconexión.`),
    );
  }

  return ev.sort((a, b) => b.t.getTime() - a.t.getTime()).slice(0, maximo);
}
