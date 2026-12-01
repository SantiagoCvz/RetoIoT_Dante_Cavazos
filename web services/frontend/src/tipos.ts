// Nombres idénticos a la lista CAMPOS de ws.py y a las columnas de LecturasCimbra.
export const CAMPOS = [
  'temp_nucleo_DS18B20',
  'temp_aire1_1DHT11',
  'hum_aire1_1DHT11',
  'temp_aire2_2DHT11',
  'hum_aire2_2DHT11',
  'hum_nucleo_crudo_HD38',
  'hum_nucleo_calibrado_HD38',
] as const;

export type CampoId = (typeof CAMPOS)[number];

export type SensorId = 'DS18B20' | 'DHT11_1' | 'DHT11_2' | 'HD38';

export type ValoresSensores = Record<CampoId, number | null>;

/** Fila de LecturasCimbra. `fecha` es UTC sin zona ("2026-12-01T09:44:16"). */
export interface Lectura extends ValoresSensores {
  id: number;
  fecha: string;
}

/** Promedio por intervalo de /lecturas/serie; `n` = lecturas en el intervalo. */
export interface PuntoSerie extends ValoresSensores {
  fecha: string;
  n: number;
}

export interface EstadisticaCampo {
  nulos: number;
  min: number | null;
  max: number | null;
  promedio: number | null;
}

export interface Resumen {
  desde: string;
  hasta: string | null;
  total: number;
  con_nulos: number;
  huecos: number;
  intervalo_promedio_s: number | null;
  primera: string | null;
  ultima: string | null;
  ultimo_id: number | null;
  sensores: Record<CampoId, EstadisticaCampo>;
}

export type Rango = '1H' | '6H' | '24H' | '7D';

export type EstadoSensor = 'ok' | 'falla' | 'sospechoso' | 'sin-datos';
