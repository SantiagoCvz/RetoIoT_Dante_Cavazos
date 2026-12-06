# Diagrama de la base de datos

La base de datos del proyecto tiene **una sola tabla**, `LecturasCimbra`, en la base `master` de SQL Server 2022. Cada fila es una lectura completa que el ESP32 envía cada 20 s con `POST /lecturas`.

```mermaid
erDiagram
    LecturasCimbra {
        INT       id PK "IDENTITY(1,1)"
        DATETIME2 fecha "NOT NULL, DEFAULT SYSUTCDATETIME() (UTC)"
        FLOAT     temp_nucleo_DS18B20 "°C, NULL"
        FLOAT     temp_aire1_1DHT11 "°C, NULL"
        FLOAT     hum_aire1_1DHT11 "% HR, NULL"
        FLOAT     temp_aire2_2DHT11 "°C, NULL"
        FLOAT     hum_aire2_2DHT11 "% HR, NULL"
        INT       hum_nucleo_crudo_HD38 "ADC 0-4095, NULL"
        INT       hum_nucleo_calibrado_HD38 "% 0-100, NULL"
    }
```

Índice adicional: `IX_LecturasCimbra_fecha` sobre `fecha`, para las consultas por rango del dashboard.

## Relaciones

| Tipo | ¿Corresponde? | Motivo |
|-|-|-|
| 1 a 1 | No | Solo existe una tabla; no hay otra entidad con la que emparejar cada lectura. |
| 1 a n | No | No hay tablas de dispositivos ni de sensores: los 4 sensores son columnas fijas de la misma fila, no registros de otra tabla. |
| m a n | No | No hay dos entidades que se relacionen entre sí, así que no se necesita tabla intermedia. |

Es un diseño de una sola tabla (*flat*) intencional: hay un solo ESP32 y siempre los mismos 4 sensores, y cada envío trae todos los valores juntos. Una lectura fallida se guarda como `NULL` en la columna de ese sensor.

## Modelo conceptual (no implementado)

Si el sistema creciera a varias placas o sensores intercambiables, el modelo normalizado tendría relaciones **1 a n**. Este esquema es solo una referencia y **no existe** en la base de datos actual.

```mermaid
erDiagram
    Dispositivo ||--o{ Sensor : "tiene (1 a n)"
    Sensor ||--o{ Medicion : "registra (1 a n)"
    Dispositivo {
        INT id PK
        VARCHAR nombre "p. ej. ESP32 cimbra"
    }
    Sensor {
        INT id PK
        INT dispositivo_id FK
        VARCHAR modelo "DS18B20, DHT11, HD-38"
        VARCHAR pin "GPIO5, GPIO4, GPIO16, GPIO34"
    }
    Medicion {
        BIGINT id PK
        INT sensor_id FK
        DATETIME2 fecha
        VARCHAR magnitud "temperatura, humedad, adc"
        FLOAT valor "NULL si falló"
    }
```
