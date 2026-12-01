import { obtenerResumen } from '../api';
import { DatosRango, estado, estadoSensor, lecturaHaceUnaHora, suscribir, ultimoValido } from '../estado';
import { fechaApi, horaCorta, numero, valor } from '../formato';
import { GraficaTiempo, pintarLeyenda, sparkline, type DefSerie } from '../graficas';
import { CAMPOS_INFO, COLOR, INTERVALO_NOMINAL_S, RANGOS, SENSORES } from '../sensores';
import type { CampoId, Resumen } from '../tipos';
import { $, esc, indicadorActualizado, limitar, pildora, selectorRango, valorSensor, type Vista } from '../ui';

interface Kpi {
  campo: CampoId;
  titulo: string;
  sub: () => string;
  unidad: string;
  unidadCambio: string;
  color: string;
  decimales: number;
}

const KPIS: Kpi[] = [
  { campo: 'temp_nucleo_DS18B20', titulo: 'Temp. núcleo', sub: () => 'DS18B20 · Última', unidad: '°C', unidadCambio: '°C', color: COLOR.naranja, decimales: 1 },
  { campo: 'temp_aire1_1DHT11', titulo: 'Temp. aire 1', sub: () => 'DHT11 #1 · Última', unidad: '°C', unidadCambio: '°C', color: COLOR.azul, decimales: 1 },
  { campo: 'hum_aire1_1DHT11', titulo: 'Humedad aire 1', sub: () => 'DHT11 #1 · Última', unidad: '% HR', unidadCambio: '%', color: COLOR.azul, decimales: 0 },
  {
    campo: 'hum_nucleo_calibrado_HD38',
    titulo: 'Humedad núcleo',
    sub: () => {
      const crudo = estado.ultima?.hum_nucleo_crudo_HD38 ?? null;
      return `HD-38 · ADC ${crudo === null ? 'sin lectura' : crudo}`;
    },
    unidad: '%',
    unidadCambio: '%',
    color: COLOR.naranja,
    decimales: 0,
  },
];

function serie(campo: CampoId, etiqueta: string, area: boolean): DefSerie {
  const c = CAMPOS_INFO[campo];
  return { campo, etiqueta, color: c.color, unidad: c.unidad, decimales: c.decimales, area, discontinua: c.discontinua };
}

const SERIES_TEMP: DefSerie[] = [
  serie('temp_nucleo_DS18B20', 'Núcleo', true),
  serie('temp_aire1_1DHT11', 'Aire 1', true),
  serie('temp_aire2_2DHT11', 'Aire 2', false),
];

const SERIES_HUM: DefSerie[] = [
  serie('hum_aire1_1DHT11', 'Aire 1', false),
  serie('hum_aire2_2DHT11', 'Aire 2', false),
  serie('hum_nucleo_calibrado_HD38', 'Núcleo calibrado', false),
];

function htmlCambio(k: Kpi): string {
  const ultima = estado.ultima;
  const actual = ultima ? ultima[k.campo] : null;
  if (actual === null) {
    const v = ultimoValido(k.campo);
    return v
      ? `<span class="cambio neutro">Último válido ${valor(v[k.campo], k.decimales)} ${k.unidadCambio} · ${horaCorta(fechaApi(v.fecha))}</span>`
      : '<span class="cambio neutro">Sin lecturas en la última hora</span>';
  }
  const antes = lecturaHaceUnaHora(k.campo);
  if (antes === null) return '<span class="cambio neutro">— sin referencia de hace 1 h</span>';
  const dif = actual - antes;
  const umbral = k.decimales === 0 ? 0.5 : 0.05;
  if (Math.abs(dif) < umbral) return '<span class="cambio neutro">— sin cambio</span>';
  const sube = dif > 0;
  return `<span class="cambio ${sube ? 'sube' : 'baja'}"><span aria-hidden="true">${sube ? '▲' : '▼'}</span><span class="sr-only">${sube ? 'Subió' : 'Bajó'}</span> ${numero(Math.abs(dif), k.decimales)} ${k.unidadCambio} última hora</span>`;
}

function valoresSparkline(campo: CampoId): (number | null)[] {
  const ultima = estado.ultima;
  if (!ultima) return [];
  const desde = fechaApi(ultima.fecha).getTime() - 3_600_000;
  const l = estado.recientes.filter((x) => fechaApi(x.fecha).getTime() >= desde);
  const paso = Math.max(1, Math.ceil(l.length / 90));
  const r: (number | null)[] = [];
  for (let i = 0; i < l.length; i += paso) r.push(l[i]?.[campo] ?? null);
  const ult = l.at(-1);
  if (ult && (l.length - 1) % paso !== 0) r.push(ult[campo]);
  return r;
}

export const vistaPanel: Vista = {
  titulo: 'Panel',
  montar(encabezado, cuerpo) {
    encabezado.innerHTML = `
      <h1>Panel</h1>
      <div class="encabezado-acciones">
        <div id="rango"></div>
        <p id="actualizado"></p>
      </div>`;
    cuerpo.innerHTML = `
      <section class="kpis" aria-label="Indicadores principales">
        ${KPIS.map((k) => `
          <article class="tarjeta kpi" style="--acento:${k.color}" data-campo="${k.campo}">
            <h2>${esc(k.titulo)}</h2>
            <p class="kpi-sub"></p>
            <div class="kpi-fila">
              <p class="kpi-valor"></p>
              <div class="kpi-spark"></div>
            </div>
            <p class="kpi-cambio"></p>
          </article>`).join('')}
      </section>
      <div class="panel-cuerpo">
        <div class="panel-graficas">
          <section class="tarjeta grafica" aria-labelledby="t-temp">
            <header class="grafica-cab"><h2 id="t-temp">Temperaturas</h2><div class="leyenda" id="ley-temp"></div><span class="unidad">°C</span></header>
            <div class="grafica-lienzo"><canvas id="g-temp" role="img" aria-label="Gráfica de temperaturas del núcleo, aire 1 y aire 2"></canvas><p class="grafica-estado"></p></div>
          </section>
          <section class="tarjeta grafica" aria-labelledby="t-hum">
            <header class="grafica-cab"><h2 id="t-hum">Humedad</h2><div class="leyenda" id="ley-hum"></div><span class="unidad">%</span></header>
            <div class="grafica-lienzo"><canvas id="g-hum" role="img" aria-label="Gráfica de humedad del aire 1, aire 2 y núcleo calibrado"></canvas><p class="grafica-estado"></p></div>
          </section>
        </div>
        <aside class="tarjeta panel-lateral" aria-label="Estado y resumen">
          <header class="lateral-cab"><h2>Estado de sensores</h2><span class="tenue">${SENSORES.length} sensores</span></header>
          <ul class="lista-sensores" id="lista-sensores"></ul>
          <section class="resumen-rango" aria-labelledby="t-resumen">
            <h3 id="t-resumen" class="sobretitulo"></h3>
            <dl class="resumen-grid" id="resumen"></dl>
          </section>
        </aside>
      </div>`;

    const quitarRango = selectorRango($(encabezado, '#rango'));
    const quitarAct = indicadorActualizado($(encabezado, '#actualizado'));

    const gTemp = new GraficaTiempo($<HTMLCanvasElement>(cuerpo, '#g-temp'), { series: SERIES_TEMP, sufijoEje: '°' });
    const gHum = new GraficaTiempo($<HTMLCanvasElement>(cuerpo, '#g-hum'), { series: SERIES_HUM, sufijoEje: '%', tope: 100 });

    let datos: DatosRango | null = null;
    let resumen: Resumen | null = null;
    let errorResumen: string | null = null;
    let activo = true;

    const pintarGraficas = (): void => {
      if (!datos) return;
      for (const [g, series, ley] of [[gTemp, SERIES_TEMP, '#ley-temp'], [gHum, SERIES_HUM, '#ley-hum']] as const) {
        g.actualizar(datos);
        pintarLeyenda($(cuerpo, ley), series, datos);
      }
      let msg = '';
      if (datos.cargando) msg = 'Cargando…';
      else if (datos.error) msg = `No se pudieron cargar los datos: ${datos.error}`;
      else if (datos.puntos.length === 0) msg = 'Sin lecturas en este rango.';
      else if (datos.truncado) msg = 'Se muestran las 5 000 lecturas más recientes del rango.';
      for (const p of cuerpo.querySelectorAll<HTMLElement>('.grafica-estado')) {
        p.textContent = msg;
        p.classList.toggle('sobre', datos.cargando || datos.error !== null || datos.puntos.length === 0);
      }
    };

    const pintarKpis = (): void => {
      for (const k of KPIS) {
        const card = $(cuerpo, `.kpi[data-campo="${k.campo}"]`);
        const v = estado.ultima ? estado.ultima[k.campo] : null;
        $(card, '.kpi-sub').textContent = k.sub();
        $(card, '.kpi-valor').innerHTML =
          v === null
            ? '<span class="sin-lectura-grande">Sin lectura</span>'
            : `${valor(v, k.decimales)}<span class="kpi-unidad">${esc(k.unidad)}</span>`;
        $(card, '.kpi-cambio').innerHTML = estado.ultima ? htmlCambio(k) : '';
        $(card, '.kpi-spark').innerHTML = sparkline(valoresSparkline(k.campo), k.color);
      }
    };

    const pintarSensores = (): void => {
      $(cuerpo, '#lista-sensores').innerHTML = SENSORES.map((s) => {
        const e = estadoSensor(s.id);
        const v = valorSensor(s.id);
        return `
          <li class="fila-sensor">
            <span class="insignia ${s.id}" aria-hidden="true">${s.abreviatura}</span>
            <div class="fila-sensor-nombre"><strong>${esc(s.nombre)}</strong><span class="tenue">${esc(s.ubicacion)} · ${s.pin}</span></div>
            <div class="fila-sensor-valor"><span class="${v === 'Sin lectura' ? 'tenue' : ''}">${esc(v)}</span>${pildora(e.estado, e.desde)}</div>
          </li>`;
      }).join('');
    };

    const pintarResumen = (): void => {
      $(cuerpo, '#t-resumen').textContent = RANGOS[estado.rango].titulo;
      const dl = $(cuerpo, '#resumen');
      if (errorResumen) {
        dl.innerHTML = `<p class="tenue">No se pudo cargar el resumen: ${esc(errorResumen)}</p>`;
        return;
      }
      if (!resumen) {
        dl.innerHTML = '<p class="tenue">Cargando…</p>';
        return;
      }
      const esperadas = RANGOS[estado.rango].ms / 1000 / INTERVALO_NOMINAL_S;
      const completitud = Math.min(100, (resumen.total / esperadas) * 100);
      const n = resumen.sensores.temp_nucleo_DS18B20;
      const rangoNucleo = n.min === null || n.max === null ? '—' : `${numero(n.min, 1)}–${numero(n.max, 1)}`;
      dl.innerHTML = `
        <div><dt>lecturas recibidas</dt><dd>${numero(resumen.total)}</dd></div>
        <div><dt>completitud</dt><dd>${numero(completitud, 1)} %</dd></div>
        <div><dt>intervalo promedio</dt><dd>${resumen.intervalo_promedio_s === null ? '—' : `${numero(resumen.intervalo_promedio_s, 1)} s`}</dd></div>
        <div><dt>rango núcleo °C</dt><dd>${rangoNucleo}</dd></div>`;
    };

    const cargarResumen = async (): Promise<void> => {
      const r = estado.rango;
      try {
        const res = await obtenerResumen(new Date(Date.now() - RANGOS[r].ms));
        if (!activo || r !== estado.rango) return;
        resumen = res;
        errorResumen = null;
      } catch (e) {
        errorResumen = e instanceof Error ? e.message : 'Error';
      }
      if (activo) pintarResumen();
    };
    const resumenLimitado = limitar(() => void cargarResumen(), 30_000);

    const cargarRango = (): void => {
      datos?.destruir();
      datos = new DatosRango(estado.rango, pintarGraficas);
      pintarGraficas();
      void datos.cargar();
      resumen = null;
      pintarResumen();
      void cargarResumen();
    };

    const alCambio = (): void => {
      pintarKpis();
      pintarSensores();
    };

    const quitar = [
      suscribir('cambio', alCambio),
      suscribir('nuevas', () => resumenLimitado.llamar()),
      suscribir('rango', cargarRango),
    ];

    alCambio();
    cargarRango();

    return () => {
      activo = false;
      quitar.forEach((q) => q());
      quitarRango();
      quitarAct();
      resumenLimitado.cancelar();
      datos?.destruir();
      gTemp.destruir();
      gHum.destruir();
    };
  },
};
