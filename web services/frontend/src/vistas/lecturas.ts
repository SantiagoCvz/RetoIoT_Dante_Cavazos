import { obtenerLecturas, obtenerResumen } from '../api';
import { estado, suscribir } from '../estado';
import { aInputLocal, fechaApi, fechaHora, hora, inicioDelDia, numero, valor } from '../formato';
import { CAMPOS_INFO, SENSORES, esSensorId, sensorPorId } from '../sensores';
import type { CampoId, Lectura, Resumen, SensorId } from '../tipos';
import { $, esc, limitar, pildoraSinLectura, type Vista } from '../ui';

interface Columna {
  campo: CampoId;
  titulo: string;
  sub: string;
  fuerte?: boolean;
}

const COLUMNAS: Columna[] = [
  { campo: 'temp_nucleo_DS18B20', titulo: 'Temp. núcleo', sub: 'DS18B20 · °C' },
  { campo: 'temp_aire1_1DHT11', titulo: 'Temp. aire 1', sub: 'DHT11 #1 · °C' },
  { campo: 'hum_aire1_1DHT11', titulo: 'Hum. aire 1', sub: 'DHT11 #1 · %' },
  { campo: 'temp_aire2_2DHT11', titulo: 'Temp. aire 2', sub: 'DHT11 #2 · °C' },
  { campo: 'hum_aire2_2DHT11', titulo: 'Hum. aire 2', sub: 'DHT11 #2 · %' },
  { campo: 'hum_nucleo_crudo_HD38', titulo: 'HD-38 crudo', sub: 'ADC' },
  { campo: 'hum_nucleo_calibrado_HD38', titulo: 'HD-38 calib.', sub: '%', fuerte: true },
];

const LIMITE = 5000;
const RESALTE_MS = 6000;

/** Páginas a mostrar: 1 … actual-1 actual actual+1 … última */
function paginas(actual: number, total: number): (number | null)[] {
  const set = new Set([1, total, actual - 1, actual, actual + 1].filter((p) => p >= 1 && p <= total));
  if (actual <= 3) [2, 3].forEach((p) => p <= total && set.add(p));
  const orden = [...set].sort((a, b) => a - b);
  const r: (number | null)[] = [];
  orden.forEach((p, i) => {
    const prev = orden[i - 1];
    if (prev !== undefined && p - prev > 1) r.push(null);
    r.push(p);
  });
  return r;
}

export const vistaLecturas: Vista = {
  titulo: 'Lecturas',
  montar(encabezado, cuerpo) {
    encabezado.innerHTML = `
      <h1>Lecturas</h1>
      <div class="encabezado-acciones">
        <button type="button" class="boton" id="b-pausa" aria-pressed="false">Pausar en vivo</button>
        <button type="button" class="boton primario" id="b-csv">Exportar CSV</button>
      </div>`;
    cuerpo.innerHTML = `
      <section class="kpis resumen-cards" id="cards" aria-label="Resumen del rango"></section>
      <form class="filtros" id="filtros" aria-label="Filtros de la tabla">
        <label class="filtro"><span>Desde</span><input type="datetime-local" id="f-desde" required></label>
        <span class="filtro"><label for="f-hasta-modo">Hasta</label>
          <select id="f-hasta-modo"><option value="ahora">Ahora</option><option value="fecha">Fecha…</option></select>
          <input type="datetime-local" id="f-hasta" aria-label="Fecha hasta" hidden>
        </span>
        <label class="filtro"><span>Sensor</span>
          <select id="f-sensor"><option value="todos">Todos</option>${SENSORES.map((s) => `<option value="${s.id}">${esc(s.nombre)}</option>`).join('')}</select>
        </label>
        <label class="filtro"><span>Mostrar</span>
          <select id="f-filas">${[10, 25, 50, 100].map((n) => `<option value="${n}">${n} filas</option>`).join('')}</select>
        </label>
        <label class="filtro casilla"><input type="checkbox" id="f-fallas"><span>Solo lecturas con fallas</span></label>
        <p class="en-vivo" id="en-vivo" aria-live="polite"></p>
      </form>
      <section class="tarjeta tabla-tarjeta" aria-label="Tabla de lecturas">
        <p class="tabla-aviso" id="tabla-aviso" hidden></p>
        <div class="tabla-scroll" tabindex="0" role="region" aria-label="Tabla de lecturas, desplazable">
          <table class="tabla">
            <caption class="sr-only">Lecturas de LecturasCimbra en hora local; "Sin lectura" indica null.</caption>
            <thead id="thead"></thead>
            <tbody id="tbody"></tbody>
          </table>
        </div>
        <footer class="tabla-pie">
          <p id="mostrando" class="tenue"></p>
          <nav class="paginacion" id="paginacion" aria-label="Paginación"></nav>
        </footer>
      </section>`;

    // --- Estado de la vista ---
    let desde = inicioDelDia();
    let hasta: Date | null = null;
    let sensor: SensorId | 'todos' = 'todos';
    let porPagina = 10;
    let soloFallas = false;
    let pagina = 1;
    let pausado = false;
    let filas: Lectura[] = []; // descendente por id
    let pendientes: Lectura[] = [];
    let truncado = false;
    let cargando = true;
    let error: string | null = null;
    let resumen: Resumen | null = null;
    const nuevas = new Map<number, number>();
    let peticion = 0;
    let activo = true;

    const fDesde = $<HTMLInputElement>(cuerpo, '#f-desde');
    const fHastaModo = $<HTMLSelectElement>(cuerpo, '#f-hasta-modo');
    const fHasta = $<HTMLInputElement>(cuerpo, '#f-hasta');
    const fSensor = $<HTMLSelectElement>(cuerpo, '#f-sensor');
    const fFilas = $<HTMLSelectElement>(cuerpo, '#f-filas');
    const fFallas = $<HTMLInputElement>(cuerpo, '#f-fallas');
    const bPausa = $<HTMLButtonElement>(encabezado, '#b-pausa');
    fDesde.value = aInputLocal(desde);

    const columnas = (): Columna[] =>
      sensor === 'todos' ? COLUMNAS : COLUMNAS.filter((c) => sensorPorId(sensor as SensorId).campos.includes(c.campo));

    const filtradas = (): Lectura[] => {
      if (!soloFallas) return filas;
      const cols = columnas();
      return filas.filter((l) => cols.some((c) => l[c.campo] === null));
    };

    const enVivo = (): boolean => hasta === null;

    // --- Pintado ---

    const pintarCards = (): void => {
      const hoy = desde.getTime() === inicioDelDia().getTime() && hasta === null;
      const sufijo = hoy ? 'hoy' : 'en el rango';
      const u = estado.ultima;
      let peor = '';
      if (resumen && resumen.con_nulos > 0) {
        let max = 0;
        for (const s of SENSORES) {
          const n = Math.max(...s.campos.map((c) => resumen?.sensores[c].nulos ?? 0));
          if (n > max) {
            max = n;
            peor = s.nombre;
          }
        }
      }
      const r = resumen;
      $(cuerpo, '#cards').innerHTML = `
        <article class="tarjeta card-resumen"><h2>Lecturas ${sufijo}</h2><p class="card-valor">${r ? numero(r.total) : '—'}</p></article>
        <article class="tarjeta card-resumen"><h2>Con algún sensor nulo</h2><p class="card-valor"><span class="acento">${r ? numero(r.con_nulos) : '—'}</span>${peor ? `<span class="card-extra">${esc(peor)}</span>` : ''}</p></article>
        <article class="tarjeta card-resumen"><h2>Última lectura</h2><p class="card-valor">${u ? `<span>#${u.id}</span><span class="card-extra">${hora(fechaApi(u.fecha))}</span>` : '—'}</p></article>
        <article class="tarjeta card-resumen"><h2>Huecos &gt; 60 s ${sufijo}</h2><p class="card-valor">${r ? numero(r.huecos) : '—'}</p></article>`;
    };

    const pintarEnVivo = (): void => {
      const p = $(cuerpo, '#en-vivo');
      if (!enVivo()) {
        p.className = 'en-vivo detenido';
        p.innerHTML = '<i class="punto" aria-hidden="true"></i>Rango cerrado · sin actualización';
      } else if (pausado) {
        p.className = 'en-vivo pausado';
        p.innerHTML = `<i class="punto" aria-hidden="true"></i>En pausa${pendientes.length ? ` · ${numero(pendientes.length)} nuevas sin mostrar` : ''}`;
      } else {
        p.className = 'en-vivo';
        p.innerHTML = '<i class="punto" aria-hidden="true"></i>En vivo · consulta cada 5 s';
      }
      bPausa.textContent = pausado ? 'Reanudar en vivo' : 'Pausar en vivo';
      bPausa.setAttribute('aria-pressed', String(pausado));
      bPausa.disabled = !enVivo();
    };

    const pintarTabla = (): void => {
      const cols = columnas();
      $(cuerpo, '#thead').innerHTML = `<tr>
        <th scope="col">ID</th><th scope="col">Fecha (hora local)</th>
        ${cols.map((c) => `<th scope="col" class="num">${esc(c.titulo)}<span>${esc(c.sub)}</span></th>`).join('')}
      </tr>`;

      // Gris si la columna nunca trae dato (sensor apagado); rojo si es una falla intermitente
      const intermitente = new Set(cols.filter((c) => filas.some((l) => l[c.campo] !== null)).map((c) => c.campo));
      const lista = filtradas();
      const totalPaginas = Math.max(1, Math.ceil(lista.length / porPagina));
      pagina = Math.min(pagina, totalPaginas);
      const ini = (pagina - 1) * porPagina;
      const visibles = lista.slice(ini, ini + porPagina);
      const ahora = Date.now();

      const tbody = $(cuerpo, '#tbody');
      if (cargando || error || lista.length === 0) {
        const msg = cargando ? 'Cargando…' : error ? `No se pudieron cargar las lecturas: ${error}` : 'No hay lecturas con estos filtros.';
        tbody.innerHTML = `<tr><td colspan="${cols.length + 2}" class="tabla-vacia">${esc(msg)}</td></tr>`;
      } else {
        tbody.innerHTML = visibles
          .map((l) => {
            const t = nuevas.get(l.id);
            const esNueva = t !== undefined && ahora - t < RESALTE_MS;
            return `<tr class="${esNueva ? 'nueva' : ''}">
              <td class="id">#${l.id}</td>
              <td class="fecha">${fechaHora(fechaApi(l.fecha))}${esNueva ? ' <span class="etiqueta-nueva">Nueva</span>' : ''}</td>
              ${cols
                .map((c) => {
                  const v = l[c.campo];
                  const contenido = v === null ? pildoraSinLectura(intermitente.has(c.campo)) : valor(v, CAMPOS_INFO[c.campo].decimales);
                  return `<td class="num${c.fuerte ? ' fuerte' : ''}">${contenido}</td>`;
                })
                .join('')}
            </tr>`;
          })
          .join('');
      }

      $(cuerpo, '#mostrando').textContent =
        lista.length === 0 ? 'Sin resultados' : `Mostrando ${numero(ini + 1)}–${numero(ini + visibles.length)} de ${numero(lista.length)}`;

      const pag = $(cuerpo, '#paginacion');
      pag.innerHTML = `
        <button type="button" data-pag="${pagina - 1}" aria-label="Página anterior" ${pagina <= 1 ? 'disabled' : ''}>‹</button>
        ${paginas(pagina, totalPaginas)
          .map((p) =>
            p === null
              ? '<span class="elipsis" aria-hidden="true">…</span>'
              : `<button type="button" data-pag="${p}" ${p === pagina ? 'aria-current="page"' : ''} aria-label="Página ${p}">${p}</button>`,
          )
          .join('')}
        <button type="button" data-pag="${pagina + 1}" aria-label="Página siguiente" ${pagina >= totalPaginas ? 'disabled' : ''}>›</button>`;

      const aviso = $(cuerpo, '#tabla-aviso');
      aviso.hidden = !truncado;
      aviso.textContent = truncado ? `El rango tiene más de ${numero(LIMITE)} lecturas; se muestran las ${numero(LIMITE)} más recientes. Acota "Desde" para ver el resto.` : '';
    };

    const pintar = (): void => {
      pintarCards();
      pintarEnVivo();
      pintarTabla();
    };

    // --- Datos ---

    const cargarResumen = async (): Promise<void> => {
      try {
        resumen = await obtenerResumen(desde, hasta ?? undefined);
      } catch {
        resumen = null;
      }
      if (activo) pintarCards();
    };
    const resumenLimitado = limitar(() => void cargarResumen(), 15_000);

    const cargar = async (): Promise<void> => {
      const id = ++peticion;
      cargando = true;
      error = null;
      pendientes = [];
      nuevas.clear();
      pintar();
      void cargarResumen();
      try {
        const r = await obtenerLecturas({ desde, hasta: hasta ?? undefined, limite: LIMITE });
        if (id !== peticion) return;
        filas = r;
        truncado = r.length >= LIMITE;
      } catch (e) {
        if (id !== peticion) return;
        error = e instanceof Error ? e.message : 'Error';
      }
      cargando = false;
      pintar();
    };

    const insertar = (lista: Lectura[]): void => {
      const ultimoId = filas[0]?.id ?? 0;
      const t = Date.now();
      const agregar = lista.filter((l) => l.id > ultimoId && fechaApi(l.fecha) >= desde);
      if (agregar.length === 0) return;
      for (const l of agregar) nuevas.set(l.id, t);
      filas = [...agregar.reverse(), ...filas];
    };

    const quitar = [
      suscribir('nuevas', (lista) => {
        if (!enVivo() || cargando) {
          pintarCards();
          return;
        }
        if (pausado) pendientes.push(...lista);
        else insertar(lista);
        resumenLimitado.llamar();
        pintar();
      }),
      suscribir('tick', () => {
        // Quita el resalte "Nueva" cuando vence
        const ahora = Date.now();
        let vencio = false;
        for (const [id, t] of nuevas) {
          if (ahora - t >= RESALTE_MS) {
            nuevas.delete(id);
            vencio = true;
          }
        }
        if (vencio) pintarTabla();
      }),
    ];

    // --- Eventos de la interfaz ---

    const leerFechas = (): boolean => {
      const d = fDesde.value ? new Date(fDesde.value) : null;
      const h = fHastaModo.value === 'fecha' && fHasta.value ? new Date(fHasta.value) : null;
      if (!d || Number.isNaN(d.getTime())) return false;
      if (h && h <= d) {
        fHasta.setCustomValidity('"Hasta" debe ser posterior a "Desde"');
        fHasta.reportValidity();
        return false;
      }
      fHasta.setCustomValidity('');
      desde = d;
      hasta = h;
      return true;
    };

    fDesde.addEventListener('change', () => {
      if (leerFechas()) void cargar();
    });
    fHastaModo.addEventListener('change', () => {
      const conFecha = fHastaModo.value === 'fecha';
      fHasta.hidden = !conFecha;
      if (conFecha && !fHasta.value) fHasta.value = aInputLocal(new Date());
      if (conFecha) fHasta.focus();
      if (leerFechas()) void cargar();
    });
    fHasta.addEventListener('change', () => {
      if (leerFechas()) void cargar();
    });
    fSensor.addEventListener('change', () => {
      sensor = esSensorId(fSensor.value) ? fSensor.value : 'todos';
      pagina = 1;
      pintarTabla();
    });
    fFilas.addEventListener('change', () => {
      porPagina = Number(fFilas.value) || 10;
      pagina = 1;
      pintarTabla();
    });
    fFallas.addEventListener('change', () => {
      soloFallas = fFallas.checked;
      pagina = 1;
      pintarTabla();
    });
    $(cuerpo, '#filtros').addEventListener('submit', (e) => e.preventDefault());
    $(cuerpo, '#paginacion').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-pag]');
      if (!b || b.disabled) return;
      pagina = Number(b.dataset.pag) || 1;
      pintarTabla();
    });

    bPausa.addEventListener('click', () => {
      pausado = !pausado;
      if (!pausado && pendientes.length) {
        insertar(pendientes);
        pendientes = [];
      }
      pintar();
    });

    $(encabezado, '#b-csv').addEventListener('click', () => {
      const cols = columnas();
      const lineas = [['id', 'fecha_utc', ...cols.map((c) => c.campo)].join(',')];
      for (const l of filtradas()) {
        // Fechas en ISO UTC; null → celda vacía
        lineas.push([l.id, `${l.fecha}Z`, ...cols.map((c) => (l[c.campo] === null ? '' : String(l[c.campo])))].join(','));
      }
      const blob = new Blob([`${lineas.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const sello = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
      a.href = url;
      a.download = `lecturas_cimbra_${sello}Z.csv`;
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    void cargar();

    return () => {
      activo = false;
      peticion++;
      quitar.forEach((q) => q());
      resumenLimitado.cancelar();
    };
  },
};
