# Cimbra Monitor · Reto IoT (TC1004B)

Sistema IoT para monitorear el curado del concreto dentro de una cimbra. Un **ESP32** mide cada 20 s la temperatura del núcleo (DS18B20), la temperatura y humedad del aire (dos DHT11) y la humedad del núcleo (HD-38), y envía las lecturas a un **servicio web Flask** que las guarda en **SQL Server**. Un **dashboard web** en tiempo real (TypeScript + Chart.js, publicado en Vercel) muestra indicadores, gráficas, estado de cada sensor, huecos sin datos y una tabla exportable a CSV.

```
ESP32 ──POST /lecturas──►  ws.py (Flask, puerto 5000, Codespaces)  ──►  SQL Server 2022 (Docker)
                                  ▲
Dashboard (Vercel) ──GET /lecturas/...── (cada 5 s)
```

- Dashboard: https://retoiot-dante-cavazos.vercel.app
- Diagrama de la base de datos: [docs/diagrama_bd.md](docs/diagrama_bd.md)
- Enunciado y rúbrica del reto: [docs/enunciado_reto.md](docs/enunciado_reto.md)

## Estructura

```
.devcontainer/devcontainer.json   Codespace con Python 3.12, Node 20 y Docker
web services/
├── ws.py                         API REST (CRUD + endpoints del dashboard)
├── requirements.txt              flask, pymssql
├── scripts/simular.py            simulador del ESP32 para pruebas
└── frontend/                     dashboard (Vite + TypeScript + Chart.js)
vercel.json                       compilación del dashboard en Vercel
docs/                             diagrama de BD, maquetas y enunciado
```

## Cómo correrlo

Todo se ejecuta en un **GitHub Codespace** del repositorio (Code → Codespaces → Create codespace on main).

### 1. SQL Server en Docker (solo la primera ocasión)

```bash
docker run -e 'ACCEPT_EULA=Y' -e 'SA_PASSWORD=YourPassword123!' -p 1433:1433 --name sqlserver -d mcr.microsoft.com/mssql/server:2022-latest
```

Instalar `sqlcmd` (una línea a la vez):

```bash
curl https://packages.microsoft.com/keys/microsoft.asc | sudo tee /etc/apt/trusted.gpg.d/microsoft.asc
curl https://packages.microsoft.com/config/ubuntu/20.04/prod.list | sudo tee /etc/apt/sources.list.d/mssql-release.list
sudo apt update
sudo apt install mssql-tools unixodbc-dev
echo 'export PATH="$PATH:/opt/mssql-tools/bin"' >> ~/.bashrc
source ~/.bashrc
```

### 2. Crear la tabla (solo la primera vez, antes de enviar datos)

Esperar ~30 s a que SQL Server termine de iniciar y ejecutar:

```bash
sqlcmd -S localhost -U sa -P 'YourPassword123!' -C -Q "CREATE TABLE LecturasCimbra (id INT IDENTITY(1,1) PRIMARY KEY, fecha DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), temp_nucleo_DS18B20 FLOAT NULL, temp_aire1_1DHT11 FLOAT NULL, hum_aire1_1DHT11 FLOAT NULL, temp_aire2_2DHT11 FLOAT NULL, hum_aire2_2DHT11 FLOAT NULL, hum_nucleo_crudo_HD38 INT NULL, hum_nucleo_calibrado_HD38 INT NULL); CREATE INDEX IX_LecturasCimbra_fecha ON LecturasCimbra (fecha);"
```

### 3. Levantar la API

```bash
cd "/workspaces/RetoIoT_Dante_Cavazos/web services"
pip install -r requirements.txt
CORS_ORIGEN=https://retoiot-dante-cavazos.vercel.app python ws.py
```

`CORS_ORIGEN` es el dominio del dashboard en Vercel, **sin** `/` ni `#/panel` al final.

### 4. Publicar el puerto

En la pestaña **Puertos**, clic derecho en el **5000** → **Visibilidad del puerto** → **Public**. Copiar su URL (`https://<nombre>-5000.app.github.dev`) y comprobar en el navegador que `<URL>/lecturas/ultima` responde JSON.

### 5. Enviar datos

- **ESP32:** configurar en el firmware `POST <URL>/lecturas`.
- **Sin la placa:** en otra terminal (botón **+**):

  ```bash
  cd "/workspaces/RetoIoT_Dante_Cavazos/web services"
  python scripts/simular.py --url <URL>/lecturas
  ```

### 6. Abrir el dashboard

**Opción A: Vercel.** Si la URL del puerto es nueva (Codespace nuevo), actualizarla y publicar:

```bash
cd /workspaces/RetoIoT_Dante_Cavazos
echo "VITE_API_URL=<URL>" > "web services/frontend/.env.production"
git add -f "web services/frontend/.env.production" && git commit -m "Nueva URL de Codespaces" && git push
```

Esperar a que el deployment diga **Ready** en Vercel y abrir https://retoiot-dante-cavazos.vercel.app (recargar con Cmd/Ctrl+Shift+R). El commit debe hacerlo el dueño de la cuenta de Vercel; en el plan Hobby, Vercel bloquea los deployments de commits de otros autores.

**Opción B: servido por Flask (sin Vercel).**

```bash
cd "/workspaces/RetoIoT_Dante_Cavazos/web services/frontend"
npm install
npm run build
```

Reiniciar `ws.py` y abrir `<URL>/` (la misma URL del puerto 5000).

### Al reabrir un Codespace pausado

La URL y la base de datos se conservan. Solo hay que arrancar SQL Server y la API, y volver a poner el puerto 5000 en **Public**:

```bash
docker start sqlserver && until sqlcmd -S localhost -U sa -P 'YourPassword123!' -C -Q "SELECT 1" >/dev/null 2>&1; do echo "Esperando SQL Server..."; sleep 5; done && cd "/workspaces/RetoIoT_Dante_Cavazos/web services" && CORS_ORIGEN=https://retoiot-dante-cavazos.vercel.app python ws.py
```

Consultar la base desde otra terminal:

```bash
sqlcmd -S localhost -U sa -P 'YourPassword123!' -C -Q "SELECT TOP 10 * FROM LecturasCimbra ORDER BY id DESC"
```

Si se **borra** el Codespace se pierden la base de datos y la URL: repetir todo desde el paso 1 y actualizar la URL en Vercel y en el ESP32.

## Desarrollo del dashboard

Con `ws.py` corriendo en otra terminal:

```bash
cd "web services/frontend"
npm install
npm run dev
```

Abrir `http://localhost:5173/app/`. Vite redirige `/lecturas` a `http://localhost:5000`. `npm run typecheck` revisa los tipos.

## API

Fechas en ISO 8601 UTC; errores como `{"mensaje": ...}` con 400, 404 o 500.

| Método y ruta | Descripción |
|-|-|
| `POST /lecturas` | Crea una lectura (la usa el ESP32). |
| `GET /lecturas?limite=&despues_de=&desde=&hasta=` | Lista lecturas (máx. 5000); `despues_de` devuelve solo `id` mayores, en orden ascendente. |
| `GET /lecturas/<id>` · `PUT` · `DELETE` | CRUD de una lectura. |
| `GET /lecturas/ultima` | Lectura más reciente (404 si no hay). |
| `GET /lecturas/serie?desde=&hasta=&bucket=` | Promedios por intervalo de `bucket` segundos (máx. 2000 puntos). |
| `GET /lecturas/resumen?desde=&hasta=` | Totales, nulos, mín/máx/promedio por sensor y huecos > 60 s. |

## Solución de problemas

| Síntoma | Causa y solución |
|-|-|
| Dashboard: "No se pudo conectar con la API" | El puerto 5000 está en Private o `ws.py` no corre. Ponerlo en Public y revisar la terminal. |
| Dashboard: "Error HTTP 404" | El deployment de Vercel no tiene la URL del Codespace: actualizar `.env.production` (paso 6). |
| La API responde pero el dashboard no muestra datos | `CORS_ORIGEN` mal escrito: debe ser exactamente `https://retoiot-dante-cavazos.vercel.app`. |
| `sqlcmd`: "error during handshakes before login" | SQL Server sigue iniciando; esperar 30–60 s. Si persiste: `docker logs sqlserver --tail 20`. |
| API: "Error de conexión a la base de datos" | El contenedor está apagado: `docker start sqlserver`. |
