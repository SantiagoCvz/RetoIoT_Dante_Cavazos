import {
  CategoryScale,
  Chart,
  Filler,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  TimeScale,
  Tooltip,
  type ChartDataset,
  type Plugin,
  type ScriptableContext,
  type TooltipItem,
} from 'chart.js';
import 'chartjs-adapter-date-fns';
import { es } from 'date-fns/locale';
import type { DatosRango, Hueco } from './estado';
import { fechaHoraCorta, valor } from './formato';
import type { CampoId } from './tipos';

Chart.register(LineController, LineElement, PointElement, LinearScale, TimeScale, CategoryScale, Filler, Tooltip);

const TINTA = '#211B16';
const TENUE = '#6F665E';
const REJILLA = '#ECE6DF';

Chart.defaults.font.family = "'Inter Variable', Inter, system-ui, sans-serif";
Chart.defaults.font.size = 12;
Chart.defaults.color = TENUE;

export interface PuntoXY {
  x: number;
  y: number | null;
}

export interface DefSerie {
  campo: CampoId;
  etiqueta: string;
  color: string;
  unidad: string;
  decimales: number;
  area: boolean;
  discontinua: boolean;
}

export interface OpcionesGrafica {
  series: DefSerie[];
  /** Sufijo de las marcas del eje Y ("°", "%"). */
  sufijoEje: string;
  sombrearHuecos?: boolean;
  /** Máximo del eje Y cuando los datos se acercan a él (100 en porcentajes). */
  tope?: number;
}

function conAlfa(hex: string, alfa: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alfa})`;
}

/** Convierte los puntos de un rango en {x, y}, con un null a mitad de cada hueco para cortar la línea. */
export function puntosDe(datos: DatosRango, campo: CampoId, huecos: Hueco[]): PuntoXY[] {
  const cortes = huecos.filter((h) => !h.parcial).map((h) => (h.ini + h.fin) / 2);
  const r: PuntoXY[] = [];
  let k = 0;
  for (const p of datos.puntos) {
    while (k < cortes.length && (cortes[k] as number) < p.t) {
      r.push({ x: cortes[k] as number, y: null });
      k++;
    }
    r.push({ x: p.t, y: p.n > 0 ? p.v[campo] : null });
  }
  return r;
}

export function tieneDatos(datos: DatosRango, campo: CampoId): boolean {
  return datos.puntos.some((p) => p.v[campo] !== null);
}

/** Leyenda HTML: una serie sin datos aparece atenuada con "sin lectura". */
export function pintarLeyenda(cont: HTMLElement, series: DefSerie[], datos: DatosRango | null, extra: string[] = []): void {
  cont.replaceChildren();
  for (const s of series) {
    const vacia = datos !== null && !datos.cargando && !tieneDatos(datos, s.campo);
    const item = document.createElement('span');
    item.className = `leyenda-item${vacia ? ' atenuada' : ''}${s.discontinua ? ' discontinua' : ''}`;
    item.style.setProperty('--serie', s.color);
    item.innerHTML = `<i aria-hidden="true"></i>`;
    item.append(`${s.etiqueta}${vacia ? ' · sin lectura' : ''}`);
    cont.append(item);
  }
  for (const e of extra) {
    const item = document.createElement('span');
    item.className = 'leyenda-item hueco';
    item.innerHTML = `<i aria-hidden="true"></i>`;
    item.append(e);
    cont.append(item);
  }
}

export class GraficaTiempo {
  private readonly chart: Chart<'line', PuntoXY[]>;
  private huecos: Hueco[] = [];
  private ultimos: number[] = [];

  constructor(canvas: HTMLCanvasElement, private readonly op: OpcionesGrafica) {
    const huecosPlugin: Plugin<'line'> = {
      id: 'huecos',
      beforeDatasetsDraw: (chart) => {
        if (!this.op.sombrearHuecos) return;
        const { ctx, chartArea: a, scales } = chart;
        const x = scales.x;
        if (!x) return;
        ctx.save();
        ctx.fillStyle = 'rgba(167, 155, 144, 0.2)';
        for (const h of this.huecos) {
          const x1 = Math.max(a.left, x.getPixelForValue(h.ini));
          const x2 = Math.min(a.right, x.getPixelForValue(h.fin));
          if (x2 > x1) ctx.fillRect(x1, a.top, Math.max(2, x2 - x1), a.bottom - a.top);
        }
        ctx.restore();
      },
    };
    const cruz: Plugin<'line'> = {
      id: 'cruz',
      afterDatasetsDraw: (chart) => {
        const activo = chart.tooltip?.getActiveElements()[0];
        if (!activo) return;
        const { ctx, chartArea: a } = chart;
        ctx.save();
        ctx.strokeStyle = '#C9BFB5';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(activo.element.x, a.top);
        ctx.lineTo(activo.element.x, a.bottom);
        ctx.stroke();
        ctx.restore();
      },
    };

    const datasets: ChartDataset<'line', PuntoXY[]>[] = op.series.map((s, i) => ({
      label: s.etiqueta,
      data: [],
      parsing: false,
      borderColor: s.color,
      borderWidth: 2,
      borderDash: s.discontinua ? [6, 4] : [],
      tension: 0.25,
      spanGaps: false,
      fill: s.area ? 'start' : false,
      backgroundColor: (ctx: ScriptableContext<'line'>) => {
        const area = ctx.chart.chartArea;
        if (!s.area || !area) return 'transparent';
        const g = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
        g.addColorStop(0, conAlfa(s.color, 0.24));
        g.addColorStop(1, conAlfa(s.color, 0));
        return g;
      },
      // Solo se marca el último punto válido (círculo hueco, como en las maquetas)
      pointRadius: (ctx: ScriptableContext<'line'>) => (ctx.dataIndex === this.ultimos[i] ? 4 : 0),
      pointHoverRadius: 5,
      pointBackgroundColor: '#FFFFFF',
      pointBorderColor: s.color,
      pointBorderWidth: 2,
      pointHitRadius: 8,
    }));

    this.chart = new Chart<'line', PuntoXY[]>(canvas, {
      type: 'line',
      data: { datasets },
      plugins: [huecosPlugin, cruz],
      options: {
        animation: false,
        maintainAspectRatio: false,
        responsive: true,
        normalized: true,
        interaction: { mode: 'nearest', axis: 'x', intersect: false },
        layout: { padding: { right: 6 } },
        scales: {
          x: {
            type: 'time',
            adapters: { date: { locale: es } },
            time: { displayFormats: { minute: 'HH:mm', hour: 'HH:mm', day: 'dd MMM' }, tooltipFormat: 'PPpp' },
            grid: { display: false },
            border: { display: false },
            ticks: { maxRotation: 0, autoSkipPadding: 24, color: TENUE },
          },
          y: {
            grace: '8%',
            grid: { color: REJILLA },
            border: { display: false },
            ticks: { maxTicksLimit: 5, color: TENUE, callback: (v) => `${v}${op.sufijoEje}` },
          },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            mode: 'index',
            intersect: false,
            backgroundColor: '#FFFFFF',
            titleColor: TINTA,
            bodyColor: TINTA,
            borderColor: REJILLA,
            borderWidth: 1,
            padding: 10,
            boxPadding: 4,
            usePointStyle: true,
            callbacks: {
              title: (items: TooltipItem<'line'>[]) => {
                const x = items[0]?.parsed.x;
                return typeof x === 'number' ? fechaHoraCorta(new Date(x)) : '';
              },
              label: (item: TooltipItem<'line'>) => {
                const s = op.series[item.datasetIndex];
                if (!s) return '';
                const y = item.parsed.y;
                return `${s.etiqueta}: ${valor(y ?? null, s.decimales)}${y === null ? '' : ` ${s.unidad}`}`;
              },
            },
          },
        },
      },
    });
  }

  actualizar(datos: DatosRango): void {
    this.huecos = datos.huecos();
    const sets = this.chart.data.datasets;
    this.op.series.forEach((s, i) => {
      const pts = puntosDe(datos, s.campo, this.huecos);
      let ultimo = -1;
      for (let k = pts.length - 1; k >= 0; k--) {
        if ((pts[k] as PuntoXY).y !== null) {
          ultimo = k;
          break;
        }
      }
      this.ultimos[i] = ultimo;
      const ds = sets[i];
      if (ds) ds.data = pts;
    });
    const y = this.chart.options.scales?.y;
    if (y && this.op.tope !== undefined) {
      const max = Math.max(...sets.flatMap((d) => d.data.map((p) => p.y ?? -Infinity)));
      y.max = max >= this.op.tope * 0.9 ? this.op.tope : undefined;
    }
    const x = this.chart.options.scales?.x;
    if (x) {
      x.min = datos.desde.getTime();
      x.max = Math.max(Date.now(), datos.puntos.at(-1)?.t ?? 0);
    }
    this.chart.update('none');
  }

  destruir(): void {
    this.chart.destroy();
  }
}

/** Sparkline SVG; los null cortan la línea. */
export function sparkline(valores: (number | null)[], color: string, ancho = 120, alto = 40): string {
  const nums = valores.filter((v): v is number => v !== null);
  if (nums.length < 2) return `<svg class="sparkline" viewBox="0 0 ${ancho} ${alto}" aria-hidden="true"></svg>`;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const rango = max - min || 1;
  const paso = ancho / Math.max(1, valores.length - 1);
  let d = '';
  let nuevo = true;
  valores.forEach((v, i) => {
    if (v === null) {
      nuevo = true;
      return;
    }
    const x = (i * paso).toFixed(1);
    const y = (alto - 3 - ((v - min) / rango) * (alto - 6)).toFixed(1);
    d += `${nuevo ? 'M' : 'L'}${x} ${y} `;
    nuevo = false;
  });
  return `<svg class="sparkline" viewBox="0 0 ${ancho} ${alto}" preserveAspectRatio="none" aria-hidden="true"><path d="${d.trim()}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}
