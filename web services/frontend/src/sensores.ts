import type { CampoId, Rango, SensorId } from './tipos';

export const COLOR = {
  naranja: '#EA6A1F',
  azul: '#6FB7E0',
  piedra: '#A79B90',
} as const;

export interface InfoCampo {
  campo: CampoId;
  sensor: SensorId;
  etiqueta: string;
  /** Encabezado corto para tablas y leyendas. */
  corta: string;
  unidad: string;
  color: string;
  decimales: number;
  /** Línea discontinua: codificación secundaria para no depender solo del color. */
  discontinua: boolean;
}

export interface InfoSensor {
  id: SensorId;
  nombre: string;
  abreviatura: string;
  ubicacion: string;
  pin: string;
  campos: readonly CampoId[];
  nota: string;
}

export const CAMPOS_INFO: Record<CampoId, InfoCampo> = {
  temp_nucleo_DS18B20: {
    campo: 'temp_nucleo_DS18B20', sensor: 'DS18B20', etiqueta: 'Temperatura del núcleo',
    corta: 'Temp. núcleo', unidad: '°C', color: COLOR.naranja, decimales: 1, discontinua: false,
  },
  temp_aire1_1DHT11: {
    campo: 'temp_aire1_1DHT11', sensor: 'DHT11_1', etiqueta: 'Temperatura del aire 1',
    corta: 'Temp. aire 1', unidad: '°C', color: COLOR.azul, decimales: 1, discontinua: false,
  },
  hum_aire1_1DHT11: {
    campo: 'hum_aire1_1DHT11', sensor: 'DHT11_1', etiqueta: 'Humedad del aire 1',
    corta: 'Hum. aire 1', unidad: '%', color: COLOR.azul, decimales: 0, discontinua: false,
  },
  temp_aire2_2DHT11: {
    campo: 'temp_aire2_2DHT11', sensor: 'DHT11_2', etiqueta: 'Temperatura del aire 2',
    corta: 'Temp. aire 2', unidad: '°C', color: COLOR.piedra, decimales: 1, discontinua: true,
  },
  hum_aire2_2DHT11: {
    campo: 'hum_aire2_2DHT11', sensor: 'DHT11_2', etiqueta: 'Humedad del aire 2',
    corta: 'Hum. aire 2', unidad: '%', color: COLOR.piedra, decimales: 0, discontinua: true,
  },
  hum_nucleo_crudo_HD38: {
    campo: 'hum_nucleo_crudo_HD38', sensor: 'HD38', etiqueta: 'Humedad del núcleo (crudo)',
    corta: 'HD-38 crudo', unidad: 'ADC', color: COLOR.naranja, decimales: 0, discontinua: false,
  },
  hum_nucleo_calibrado_HD38: {
    campo: 'hum_nucleo_calibrado_HD38', sensor: 'HD38', etiqueta: 'Humedad del núcleo (calibrada)',
    corta: 'HD-38 calib.', unidad: '%', color: COLOR.naranja, decimales: 0, discontinua: false,
  },
};

export const SENSORES: readonly InfoSensor[] = [
  {
    id: 'DS18B20', nombre: 'DS18B20', abreviatura: 'DS', ubicacion: 'Núcleo', pin: 'GPIO5',
    campos: ['temp_nucleo_DS18B20'],
    nota: 'GPIO5 · bus 1-Wire. Cuando el sensor no responde, el ESP32 envía null y se muestra "Sin lectura".',
  },
  {
    id: 'DHT11_1', nombre: 'DHT11 #1', abreviatura: 'D1', ubicacion: 'Aire', pin: 'GPIO4',
    campos: ['temp_aire1_1DHT11', 'hum_aire1_1DHT11'],
    nota: 'GPIO4. Resolución de 1 °C y 1 % HR; una lectura fallida (checksum o tiempo agotado) llega como null.',
  },
  {
    id: 'DHT11_2', nombre: 'DHT11 #2', abreviatura: 'D2', ubicacion: 'Aire', pin: 'GPIO16',
    campos: ['temp_aire2_2DHT11', 'hum_aire2_2DHT11'],
    nota: 'GPIO16. Si todas sus lecturas son null, revisa la alimentación, la resistencia pull-up y el cable de datos.',
  },
  {
    id: 'HD38', nombre: 'HD-38', abreviatura: 'HD', ubicacion: 'Núcleo', pin: 'GPIO34',
    campos: ['hum_nucleo_calibrado_HD38', 'hum_nucleo_crudo_HD38'],
    nota: 'GPIO34 · ADC1. El HD-38 no tiene detección de fallo: un valor crudo fijo en 0 o 4095 durante más de 3 lecturas seguidas se marca como sospechoso.',
  },
];

export function sensorPorId(id: SensorId): InfoSensor {
  const s = SENSORES.find((x) => x.id === id);
  if (!s) throw new Error(`Sensor desconocido: ${id}`);
  return s;
}

export function esSensorId(texto: string): texto is SensorId {
  return SENSORES.some((s) => s.id === texto);
}

/** Calibración del HD-38 (la misma del firmware): húmedo 1083 = 100 %, seco 4095 = 0 %. */
export const HD38 = { humedo: 1083, seco: 4095, maximo: 4095 } as const;

/** Intervalo nominal de envío del ESP32. */
export const INTERVALO_NOMINAL_S = 20;
/** Segundos sin lecturas para considerar que el ESP32 dejó de enviar. */
export const UMBRAL_SIN_DATOS_S = 60;

export const RANGOS: Record<Rango, { etiqueta: string; titulo: string; ms: number; bucket: number | null }> = {
  '1H': { etiqueta: '1H', titulo: 'Última hora', ms: 3_600_000, bucket: null },
  '6H': { etiqueta: '6H', titulo: 'Últimas 6 horas', ms: 6 * 3_600_000, bucket: null },
  '24H': { etiqueta: '24H', titulo: 'Últimas 24 horas', ms: 24 * 3_600_000, bucket: 300 },
  '7D': { etiqueta: '7D', titulo: 'Últimos 7 días', ms: 7 * 24 * 3_600_000, bucket: 1800 },
};
