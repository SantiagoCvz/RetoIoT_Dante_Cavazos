// Utilidades de interfaz compartidas por las vistas.
import { cambiarRango, estado, sinDatos, suscribir } from './estado';
import { fechaApi, hora, valor } from './formato';
import { RANGOS, sensorPorId } from './sensores';
import type { EstadoSensor, Rango, SensorId } from './tipos';

export interface Vista {
  titulo: string;
  /** Monta la vista y devuelve la función que la desmonta. */
  montar(encabezado: HTMLElement, cuerpo: HTMLElement, parametro: string | null): () => void;
}

const MAPA_ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function esc(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => MAPA_ESC[c] ?? c);
}

export function $<T extends Element = HTMLElement>(raiz: ParentNode, selector: string): T {
  const el = raiz.querySelector<T>(selector);
  if (!el) throw new Error(`No existe ${selector}`);
  return el;
}

const TEXTO_ESTADO: Record<EstadoSensor, string> = {
  ok: 'OK',
  falla: 'Falla',
  sospechoso: 'Sospechoso',
  'sin-datos': 'Sin datos',
};

/** Píldora de estado: siempre con texto, no solo color. */
export function pildora(e: EstadoSensor, desde: Date | null = null): string {
  const texto = e === 'falla' && desde ? `Falla desde ${hora(desde).slice(0, 5)}` : TEXTO_ESTADO[e];
  return `<span class="pildora ${e}">${esc(texto)}</span>`;
}

export function pildoraSinLectura(grave = false): string {
  return `<span class="pildora sin-lectura${grave ? ' grave' : ''}">Sin lectura</span>`;
}

/** Último valor de un sensor como texto: "21.4 °C · 64 %", o "Sin lectura". */
export function valorSensor(id: SensorId): string {
  const l = estado.ultima;
  if (!l) return 'Sin lectura';
  switch (id) {
    case 'DS18B20':
      return l.temp_nucleo_DS18B20 === null ? 'Sin lectura' : `${valor(l.temp_nucleo_DS18B20, 1)} °C`;
    case 'DHT11_1':
    case 'DHT11_2': {
      const [ct, ch] = sensorPorId(id).campos;
      const t = ct ? l[ct] : null;
      const h = ch ? l[ch] : null;
      if (t === null && h === null) return 'Sin lectura';
      return `${t === null ? 'Sin lectura' : `${valor(t, 1)} °C`} · ${h === null ? 'Sin lectura' : `${valor(h, 0)} %`}`;
    }
    case 'HD38':
      return l.hum_nucleo_calibrado_HD38 === null ? 'Sin lectura' : `${valor(l.hum_nucleo_calibrado_HD38, 0)} %`;
  }
}

/** Selector 1H / 6H / 24H / 7D ligado al rango global. */
export function selectorRango(cont: HTMLElement): () => void {
  cont.className = 'segmentado';
  cont.setAttribute('role', 'group');
  cont.setAttribute('aria-label', 'Rango de tiempo');
  const pintar = (): void => {
    cont.innerHTML = (Object.keys(RANGOS) as Rango[])
      .map((r) => `<button type="button" data-rango="${r}" aria-pressed="${r === estado.rango}" title="${RANGOS[r].titulo}">${RANGOS[r].etiqueta}</button>`)
      .join('');
  };
  pintar();
  const clic = (e: Event): void => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-rango]');
    const r = b?.dataset.rango;
    if (r === '1H' || r === '6H' || r === '24H' || r === '7D') cambiarRango(r);
  };
  cont.addEventListener('click', clic);
  const quitar = suscribir('rango', pintar);
  return () => {
    cont.removeEventListener('click', clic);
    quitar();
  };
}

/** "● Actualizado 09:44:16" o "● Sin datos nuevos". */
export function indicadorActualizado(el: HTMLElement): () => void {
  el.classList.add('actualizado');
  const pintar = (): void => {
    const malo = sinDatos() || estado.errorApi !== null;
    el.classList.toggle('malo', malo);
    let texto = 'Conectando…';
    if (estado.errorApi) texto = 'Sin conexión con la API';
    else if (sinDatos()) texto = 'Sin datos nuevos';
    else if (estado.ultima) texto = `Actualizado ${hora(fechaApi(estado.ultima.fecha))}`;
    el.innerHTML = `<i class="punto" aria-hidden="true"></i><span>${esc(texto)}</span>`;
  };
  pintar();
  const q1 = suscribir('cambio', pintar);
  const q2 = suscribir('tick', pintar);
  return () => {
    q1();
    q2();
  };
}

/** Ejecuta `fn` como máximo una vez cada `ms` (con una última llamada diferida). */
export function limitar(fn: () => void, ms: number): { llamar: () => void; cancelar: () => void } {
  let ultima = 0;
  let pendiente: number | undefined;
  return {
    llamar: () => {
      const resta = ms - (Date.now() - ultima);
      if (resta <= 0) {
        ultima = Date.now();
        fn();
      } else if (pendiente === undefined) {
        pendiente = window.setTimeout(() => {
          pendiente = undefined;
          ultima = Date.now();
          fn();
        }, resta);
      }
    },
    cancelar: () => window.clearTimeout(pendiente),
  };
}
