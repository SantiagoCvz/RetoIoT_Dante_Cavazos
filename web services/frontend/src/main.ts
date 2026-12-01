import '@fontsource-variable/inter';
import './estilos/tokens.css';
import './estilos/base.css';
import './estilos/componentes.css';

import { estado, iniciarPolling, intervaloMuestreo, reintentarAhora, segundosDesdeUltima, sinDatos, suscribir } from './estado';
import { duracion, fechaApi, hora } from './formato';
import { INTERVALO_NOMINAL_S } from './sensores';
import { $, esc, type Vista } from './ui';
import { vistaLecturas } from './vistas/lecturas';
import { vistaPanel } from './vistas/panel';
import { vistaSensores } from './vistas/sensores';

const VISTAS: Record<string, Vista> = {
  panel: vistaPanel,
  lecturas: vistaLecturas,
  sensores: vistaSensores,
};

const ICONOS: Record<string, string> = {
  panel: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>',
  lecturas: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14"/></svg>',
  sensores: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2.2"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/></svg>',
};

const app = document.getElementById('app');
if (!app) throw new Error('Falta #app');

app.innerHTML = `
  <a class="saltar" href="#cuerpo">Saltar al contenido</a>
  <aside class="lateral">
    <a class="marca" href="#/panel"><span class="logo" aria-hidden="true"><span></span></span>Cimbra Monitor</a>
    <nav class="nav" aria-label="Secciones">
      ${Object.entries(VISTAS)
        .map(([id, v]) => `<a href="#/${id}" data-vista="${id}">${ICONOS[id] ?? ''}<span>${esc(v.titulo)}</span></a>`)
        .join('')}
    </nav>
    <div class="esp32" id="esp32">
      <p class="esp32-titulo"><i class="punto" aria-hidden="true"></i><span></span></p>
      <p class="esp32-hace"></p>
      <p class="esp32-muestreo"></p>
    </div>
  </aside>
  <main class="principal">
    <header class="encabezado" id="encabezado"></header>
    <div id="aviso-sin-datos" class="aviso-sin-datos" hidden>
      <span class="aviso-icono" aria-hidden="true">!</span>
      <p><strong></strong> <span class="aviso-detalle"></span></p>
      <button type="button" class="boton">Reintentar ahora</button>
    </div>
    <div id="cuerpo" class="cuerpo" tabindex="-1"></div>
  </main>
  <div id="toast" class="toast" hidden>
    <p><strong>No se pudo consultar la API.</strong> <span class="toast-msg"></span> <span class="toast-cuenta"></span></p>
    <button type="button" class="boton">Reintentar ahora</button>
  </div>
  <p id="anuncio" class="sr-only" aria-live="assertive"></p>
`;

const encabezado = $(app, '#encabezado');
const cuerpo = $(app, '#cuerpo');
const esp32 = $(app, '#esp32');
const aviso = $(app, '#aviso-sin-datos');
const toast = $(app, '#toast');
const anuncio = $(app, '#anuncio');

$(aviso, 'button').addEventListener('click', reintentarAhora);
$(toast, 'button').addEventListener('click', reintentarAhora);

// --- Router por hash ---

let desmontar: (() => void) | null = null;

function navegar(): void {
  const [ruta = '', parametro] = window.location.hash.replace(/^#\/?/, '').split('/');
  const vista = VISTAS[ruta];
  if (!vista) {
    window.location.replace('#/panel');
    return;
  }
  desmontar?.();
  encabezado.replaceChildren();
  cuerpo.replaceChildren();
  desmontar = vista.montar(encabezado, cuerpo, parametro ?? null);
  document.title = `${vista.titulo} · Cimbra Monitor`;
  for (const a of app?.querySelectorAll<HTMLAnchorElement>('.nav a') ?? []) {
    if (a.dataset.vista === ruta) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

window.addEventListener('hashchange', navegar);

// --- Estado del ESP32, aviso "Sin datos" y errores de la API ---

let anunciadoSinDatos = false;

function pintarEstadoGlobal(): void {
  const s = segundosDesdeUltima();
  const malo = sinDatos();
  esp32.classList.toggle('malo', malo);
  esp32.classList.toggle('cargando', !estado.cargado);
  $(esp32, '.esp32-titulo span').textContent = !estado.cargado ? 'Conectando…' : malo ? 'ESP32 sin datos' : 'ESP32 en línea';
  $(esp32, '.esp32-hace').textContent = s === null ? (estado.cargado ? 'Sin lecturas registradas' : '') : `Última lectura hace ${duracion(s)}`;
  const m = intervaloMuestreo();
  $(esp32, '.esp32-muestreo').textContent = `Muestreo: cada ${m === null ? INTERVALO_NOMINAL_S : Math.round(m)} s`;

  aviso.hidden = !malo;
  if (malo) {
    const u = estado.ultima;
    $(aviso, 'strong').textContent = u && s !== null ? `Sin datos desde hace ${duracion(s)}.` : 'Aún no hay lecturas.';
    $(aviso, '.aviso-detalle').textContent = u
      ? `La última lectura (#${u.id}) llegó a las ${hora(fechaApi(u.fecha))}. Se esperaba una cada ${INTERVALO_NOMINAL_S} s; revisa el Wi-Fi del ESP32 o que el puerto 5000 siga en Public.`
      : 'Enciende el ESP32 o ejecuta scripts/simular.py para enviar lecturas.';
    if (!anunciadoSinDatos) anuncio.textContent = 'Sin datos del ESP32 en más de 60 segundos.';
    anunciadoSinDatos = true;
  } else {
    if (anunciadoSinDatos) anuncio.textContent = 'Llegaron datos nuevos del ESP32.';
    anunciadoSinDatos = false;
  }

  toast.hidden = estado.errorApi === null;
  if (estado.errorApi !== null) {
    $(toast, '.toast-msg').textContent = estado.errorApi;
    const resta = estado.proximoIntento === null ? null : Math.max(0, Math.ceil((estado.proximoIntento - Date.now()) / 1000));
    $(toast, '.toast-cuenta').textContent = resta === null ? '' : `Reintentando en ${resta} s.`;
  }
}

suscribir('cambio', pintarEstadoGlobal);
suscribir('tick', pintarEstadoGlobal);

navegar();
pintarEstadoGlobal();
iniciarPolling();
