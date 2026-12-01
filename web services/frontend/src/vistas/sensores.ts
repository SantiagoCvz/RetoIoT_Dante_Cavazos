import { obtenerResumen } from '../api';
import { DatosRango, estado, estadoSensor, eventosSensor, suscribir, type TipoEvento } from '../estado';
import { fechaApi, fechaHoraCorta, hora, numero, valor } from '../formato';
import { GraficaTiempo, pintarLeyenda, type DefSerie } from '../graficas';
import { CAMPOS_INFO, HD38, RANGOS, SENSORES, esSensorId, sensorPorId } from '../sensores';
import type { CampoId, Resumen, SensorId } from '../tipos';
import { $, esc, indicadorActualizado, limitar, pildora, selectorRango, type Vista } from '../ui';

const NOMBRE_CAMPO: Record<CampoId, string> = {
  temp_nucleo_DS18B20: 'Temperatura °C',
  temp_aire1_1DHT11: 'Temperatura °C',
  hum_aire1_1DHT11: 'Humedad %',
  temp_aire2_2DHT11: 'Temperatura °C',
  hum_aire2_2DHT11: 'Humedad %',
  hum_nucleo_crudo_HD38: 'Crudo ADC',
  hum_nucleo_calibrado_HD38: 'Calibrado %',
};

const TITULO_DETALLE: Record<SensorId, string> = {
  DS18B20: 'Temperatura del núcleo',
  DHT11_1: 'Aire · DHT11 #1',
  DHT11_2: 'Aire · DHT11 #2',
  HD38: 'Humedad del núcleo · calibrada',
};

const TEXTO_EVENTO: Record<TipoEvento, string> = {
  'sin-datos': 'Sin datos',
  hueco: 'Hueco',
  falla: 'Falla',
  sospechoso: 'Sospechoso',
};

function sufijoEje(campo: CampoId): string {
  const u = CAMPOS_INFO[campo].unidad;
  return u === '°C' ? '°' : u === '%' ? '%' : '';
}

function anillo(pct: number | null): string {
  const r = 52;
  const c = 2 * Math.PI * r;
  const p = pct === null ? 0 : Math.max(0, Math.min(100, pct));
  return `<svg class="anillo" viewBox="0 0 128 128" aria-hidden="true">
    <circle cx="64" cy="64" r="${r}" class="anillo-pista"/>
    <circle cx="64" cy="64" r="${r}" class="anillo-valor" stroke-dasharray="${((p / 100) * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 64 64)"/>
  </svg>`;
}

function detalleHtml(id: SensorId): string {
  const s = sensorPorId(id);
  const l = estado.ultima;
  const aLas = l ? `a las ${hora(fechaApi(l.fecha))}` : 'sin lecturas';
  const grande = (v: number | null, dec: number, unidad: string): string =>
    v === null ? '<span class="sin-lectura-grande">Sin lectura</span>' : `${valor(v, dec)}<span class="kpi-unidad">${unidad}</span>`;

  let cuerpo = '';
  if (id === 'HD38') {
    const cal = l?.hum_nucleo_calibrado_HD38 ?? null;
    const crudo = l?.hum_nucleo_crudo_HD38 ?? null;
    const pos = (x: number): string => `${((x / HD38.maximo) * 100).toFixed(2)}%`;
    cuerpo = `
      <div class="anillo-caja" role="img" aria-label="Humedad del núcleo ${cal === null ? 'sin lectura' : `${cal} %`}">
        ${anillo(cal)}
        <div class="anillo-texto"><p class="anillo-valor-txt">${grande(cal, 0, '%')}</p><p class="tenue">${aLas}</p></div>
      </div>
      <div class="adc">
        <p class="adc-cab"><span>Valor crudo (ADC)</span><span><strong>${crudo === null ? 'Sin lectura' : crudo}</strong> / ${HD38.maximo}</span></p>
        <div class="adc-barra" role="meter" aria-label="Valor crudo del ADC" aria-valuemin="0" aria-valuemax="${HD38.maximo}" ${crudo === null ? '' : `aria-valuenow="${crudo}"`}>
          <span class="adc-marca-cal" style="left:${pos(HD38.humedo)}" aria-hidden="true"></span>
          ${crudo === null ? '' : `<span class="adc-cursor" style="left:${pos(crudo)}"></span>`}
        </div>
        <div class="adc-escala" aria-hidden="true">
          <span>0</span>
          <span>Húmedo ${HD38.humedo} (100 %)</span>
          <span>Seco ${HD38.seco} (0 %)</span>
        </div>
      </div>`;
  } else {
    const valores = s.campos
      .map((c) => {
        const info = CAMPOS_INFO[c];
        const titulo = s.campos.length > 1 ? `<p class="sobretitulo">${esc(NOMBRE_CAMPO[c].replace(/ (°C|%)$/, ''))}</p>` : '';
        return `<div class="detalle-valor">${titulo}<p class="valor-grande">${grande(l ? l[c] : null, info.decimales, info.unidad)}</p></div>`;
      })
      .join('');
    cuerpo = `<div class="detalle-valores">${valores}</div><p class="tenue">${aLas}</p>`;
  }

  const e = estadoSensor(id);
  return `
    <header class="detalle-cab"><h2 class="sobretitulo">${esc(TITULO_DETALLE[id])}</h2>${pildora(e.estado, e.desde)}</header>
    ${cuerpo}
    <p class="nota">${esc(s.nota)}</p>`;
}

export const vistaSensores: Vista = {
  titulo: 'Sensores',
  montar(encabezado, cuerpo, parametro) {
    let sensor: SensorId = parametro && esSensorId(parametro) ? parametro : 'DS18B20';
    const campoSel = new Map<SensorId, CampoId>(SENSORES.map((s) => [s.id, s.campos[0] as CampoId]));

    encabezado.innerHTML = `
      <h1>Sensores</h1>
      <div class="encabezado-acciones">
        <div id="rango"></div>
        <p id="actualizado"></p>
      </div>`;
    cuerpo.innerHTML = `
      <div class="pestanas" role="tablist" aria-label="Sensores" id="pestanas"></div>
      <div class="sensor-grid" role="tabpanel" id="panel-sensor">
        <section class="tarjeta detalle" id="detalle" aria-live="polite"></section>
        <section class="tarjeta sensor-grafica">
          <header class="grafica-cab">
            <h2 id="t-grafica"></h2>
            <div class="leyenda" id="leyenda"></div>
            <div class="segmentado pequeno" id="campos" role="group" aria-label="Variable"></div>
            <span class="unidad" id="unidad"></span>
          </header>
          <div class="grafica-lienzo"><canvas id="g-sensor" role="img"></canvas><p class="grafica-estado"></p></div>
          <dl class="estadisticas" id="estadisticas"></dl>
          <section class="eventos" aria-labelledby="t-eventos">
            <h3 id="t-eventos">Eventos recientes</h3>
            <ul id="eventos"></ul>
          </section>
        </section>
      </div>`;

    const quitarRango = selectorRango($(encabezado, '#rango'));
    const quitarAct = indicadorActualizado($(encabezado, '#actualizado'));

    let datos: DatosRango | null = null;
    let grafica: GraficaTiempo | null = null;
    let serie: DefSerie | null = null;
    let resumen: Resumen | null = null;
    let activo = true;

    const campo = (): CampoId => campoSel.get(sensor) ?? (sensorPorId(sensor).campos[0] as CampoId);

    const pintarPestanas = (): void => {
      $(cuerpo, '#pestanas').innerHTML = SENSORES.map((s) => {
        const e = estadoSensor(s.id);
        const sel = s.id === sensor;
        return `<button type="button" role="tab" id="tab-${s.id}" aria-controls="panel-sensor" aria-selected="${sel}" tabindex="${sel ? 0 : -1}" data-sensor="${s.id}">
          <span>${esc(s.nombre)}${sel && s.id === 'HD38' ? '<span class="tab-extra"> · Humedad núcleo</span>' : ''}</span>${pildora(e.estado)}</button>`;
      }).join('');
      $(cuerpo, '#panel-sensor').setAttribute('aria-labelledby', `tab-${sensor}`);
    };

    const pintarDetalle = (): void => {
      $(cuerpo, '#detalle').innerHTML = detalleHtml(sensor);
    };

    const pintarGrafica = (): void => {
      if (!datos || !grafica || !serie) return;
      grafica.actualizar(datos);
      pintarLeyenda($(cuerpo, '#leyenda'), [serie], datos, ['Hueco sin datos']);
      const p = $(cuerpo, '.grafica-estado');
      let msg = '';
      if (datos.cargando) msg = 'Cargando…';
      else if (datos.error) msg = `No se pudieron cargar los datos: ${datos.error}`;
      else if (datos.puntos.length === 0) msg = 'Sin lecturas en este rango.';
      else if (!datos.puntos.some((x) => x.v[serie?.campo ?? 'temp_nucleo_DS18B20'] !== null)) msg = 'Sin lectura en todo el rango.';
      p.textContent = msg;
      p.classList.toggle('sobre', msg !== '');
    };

    const pintarEstadisticas = (): void => {
      const c = campo();
      const info = CAMPOS_INFO[c];
      const dl = $(cuerpo, '#estadisticas');
      if (!resumen) {
        dl.innerHTML = '<div><dt>Cargando…</dt><dd>—</dd></div>';
        return;
      }
      const s = resumen.sensores[c];
      const u = info.unidad === 'ADC' ? '' : ` ${info.unidad}`;
      const f = (v: number | null, dec: number): string => (v === null ? '—' : `${numero(v, dec)}${u}`);
      dl.innerHTML = `
        <div><dt>Mínimo</dt><dd>${f(s.min, info.decimales)}</dd></div>
        <div><dt>Máximo</dt><dd>${f(s.max, info.decimales)}</dd></div>
        <div><dt>Promedio</dt><dd>${f(s.promedio, 1)}</dd></div>
        <div><dt>Lecturas válidas</dt><dd>${numero(resumen.total - s.nulos)} <span class="tenue">/ ${numero(resumen.total)}</span></dd></div>`;
    };

    const pintarEventos = (): void => {
      const ul = $(cuerpo, '#eventos');
      if (!datos || datos.cargando) {
        ul.innerHTML = '<li class="tenue">Cargando…</li>';
        return;
      }
      const ev = eventosSensor(datos, sensor);
      ul.innerHTML = ev.length
        ? ev.map((e) => `<li><time datetime="${e.t.toISOString()}">${fechaHoraCorta(e.t)}</time><span class="pildora evento ${e.tipo}">${TEXTO_EVENTO[e.tipo]}</span><span>${esc(e.texto)}</span></li>`).join('')
        : `<li class="tenue">Sin eventos en ${RANGOS[estado.rango].titulo.toLowerCase()}.</li>`;
    };

    const crearGrafica = (): void => {
      grafica?.destruir();
      const c = campo();
      const info = CAMPOS_INFO[c];
      serie = { campo: c, etiqueta: NOMBRE_CAMPO[c], color: info.color, unidad: info.unidad, decimales: info.decimales, area: true, discontinua: info.discontinua };
      const canvas = $<HTMLCanvasElement>(cuerpo, '#g-sensor');
      canvas.setAttribute('aria-label', `Gráfica de ${info.etiqueta.toLowerCase()} del sensor ${sensorPorId(sensor).nombre}`);
      grafica = new GraficaTiempo(canvas, {
        series: [serie],
        sufijoEje: sufijoEje(c),
        sombrearHuecos: true,
        ...(info.unidad === '%' ? { tope: 100 } : info.unidad === 'ADC' ? { tope: HD38.maximo } : {}),
      });
      $(cuerpo, '#unidad').textContent = info.unidad;
      const campos = sensorPorId(sensor).campos;
      const grupo = $(cuerpo, '#campos');
      grupo.hidden = campos.length < 2;
      grupo.innerHTML = campos.map((x) => `<button type="button" data-campo="${x}" aria-pressed="${x === c}">${esc(NOMBRE_CAMPO[x].replace(/ (°C|%|ADC)$/, ''))}</button>`).join('');
      pintarGrafica();
    };

    const alCambiarDatos = (): void => {
      pintarGrafica();
      pintarEventos();
    };

    const cargarResumen = async (): Promise<void> => {
      const r = estado.rango;
      try {
        const res = await obtenerResumen(new Date(Date.now() - RANGOS[r].ms));
        if (r === estado.rango) resumen = res;
      } catch {
        /* se reintenta con el siguiente lote de lecturas */
      }
      if (activo) pintarEstadisticas();
    };
    const resumenLimitado = limitar(() => void cargarResumen(), 30_000);

    const cargarRango = (): void => {
      $(cuerpo, '#t-grafica').textContent = RANGOS[estado.rango].titulo;
      datos?.destruir();
      datos = new DatosRango(estado.rango, alCambiarDatos);
      resumen = null;
      pintarEstadisticas();
      alCambiarDatos();
      void datos.cargar();
      void cargarResumen();
    };

    const seleccionar = (id: SensorId, enfocar: boolean): void => {
      sensor = id;
      // Actualiza la URL sin volver a montar la vista
      history.replaceState(null, '', `#/sensores/${id}`);
      pintarPestanas();
      pintarDetalle();
      crearGrafica();
      pintarEstadisticas();
      pintarEventos();
      if (enfocar) $(cuerpo, `#tab-${id}`).focus();
    };

    const pestanas = $(cuerpo, '#pestanas');
    pestanas.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-sensor]');
      const id = b?.dataset.sensor;
      if (id && esSensorId(id)) seleccionar(id, false);
    });
    pestanas.addEventListener('keydown', (e) => {
      const i = SENSORES.findIndex((s) => s.id === sensor);
      let j = -1;
      if (e.key === 'ArrowRight') j = (i + 1) % SENSORES.length;
      else if (e.key === 'ArrowLeft') j = (i - 1 + SENSORES.length) % SENSORES.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = SENSORES.length - 1;
      const s = SENSORES[j];
      if (s) {
        e.preventDefault();
        seleccionar(s.id, true);
      }
    });
    $(cuerpo, '#campos').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-campo]');
      const c = b?.dataset.campo;
      if (c && sensorPorId(sensor).campos.some((x) => x === c)) {
        campoSel.set(sensor, c as CampoId);
        crearGrafica();
        pintarEstadisticas();
      }
    });

    const quitar = [
      suscribir('cambio', () => {
        pintarPestanas();
        pintarDetalle();
        pintarEventos();
      }),
      suscribir('nuevas', () => resumenLimitado.llamar()),
      suscribir('rango', cargarRango),
    ];

    pintarPestanas();
    pintarDetalle();
    crearGrafica();
    cargarRango();

    return () => {
      activo = false;
      quitar.forEach((q) => q());
      quitarRango();
      quitarAct();
      resumenLimitado.cancelar();
      datos?.destruir();
      grafica?.destruir();
    };
  },
};
