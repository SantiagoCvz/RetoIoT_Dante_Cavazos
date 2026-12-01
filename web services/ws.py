# pip install -r requirements.txt
import math
import os
from datetime import datetime, timedelta, timezone

from flask import Flask, jsonify, request, send_from_directory
import pymssql

# static_folder=None: los archivos del dashboard se sirven con rutas propias (ver final del archivo)
app = Flask(__name__, static_folder=None)

# --- Configuración de la Conexión a SQL  ---
SERVER = 'localhost'
DATABASE = 'master'
USERNAME = 'sa'
PASSWORD = 'YourPassword123!'

# Columnas de la tabla LecturasCimbra que se pueden escribir
# (id y fecha las genera SQL Server solo)
CAMPOS = ['temp_nucleo_DS18B20', 'temp_aire1_1DHT11', 'hum_aire1_1DHT11', 'temp_aire2_2DHT11',
          'hum_aire2_2DHT11', 'hum_nucleo_crudo_HD38', 'hum_nucleo_calibrado_HD38']

# Carpeta donde Vite deja el build del dashboard (web services/static/app)
APP_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'static', 'app')

LIMITE_DEFECTO = 200
LIMITE_MAXIMO = 5000
MAX_PUNTOS_SERIE = 2000
HUECO_SEGUNDOS = 60


# CORS opcional: solo si el dashboard se sirve desde otro dominio (p. ej. Vercel).
# Ejemplo: CORS_ORIGEN=https://mi-dashboard.vercel.app python ws.py
CORS_ORIGEN = os.environ.get('CORS_ORIGEN')


@app.after_request
def agregar_cors(respuesta):
    if CORS_ORIGEN:
        respuesta.headers['Access-Control-Allow-Origin'] = CORS_ORIGEN
        respuesta.headers['Vary'] = 'Origin'
    return respuesta


class ParametroInvalido(Exception):
    """Error de validación de un parámetro de la URL; se responde con 400."""


@app.errorhandler(ParametroInvalido)
def parametro_invalido(e):
    return jsonify({"mensaje": str(e)}), 400


@app.errorhandler(404)
def no_encontrado(e):
    return jsonify({"mensaje": "Ruta no encontrada"}), 404


@app.errorhandler(405)
def metodo_no_permitido(e):
    return jsonify({"mensaje": "Método no permitido"}), 405


@app.errorhandler(500)
def error_interno(e):
    return jsonify({"mensaje": "Error interno del servidor"}), 500


def get_db_connection():
    try:
        conn = pymssql.connect(
            server=SERVER,
            user=USERNAME,
            password=PASSWORD,
            database=DATABASE,
            charset='utf8'
        )
        return conn
    except Exception as e:
        print(f"Error al conectar a la DB: {e}")
        return None


def es_numero_o_null(valor):
    # Acepta números (int/float) o null; rechaza texto, listas, true/false, etc.
    return valor is None or (isinstance(valor, (int, float)) and not isinstance(valor, bool))


def redondear(valor):
    # Los FLOAT de SQL Server llegan como 21.399999999999999; se mandan con 1 decimal
    if isinstance(valor, float):
        return None if math.isnan(valor) else round(valor, 1)
    return valor


def formatear(lectura):
    # La fecha viene como datetime de Python (UTC, sin zona); se manda como texto ISO (2026-11-25T18:30:00)
    if lectura and lectura.get('fecha') is not None:
        lectura['fecha'] = lectura['fecha'].isoformat(timespec='seconds')
    if lectura:
        for campo in CAMPOS:
            if campo in lectura:
                lectura[campo] = redondear(lectura[campo])
    return lectura


# --- Validación de parámetros ---

def param_entero(nombre, defecto=None, minimo=1, maximo=None):
    texto = request.args.get(nombre)
    if texto is None or texto == '':
        return defecto
    try:
        valor = int(texto)
    except ValueError:
        raise ParametroInvalido(f"'{nombre}' debe ser un número entero")
    if valor < minimo:
        raise ParametroInvalido(f"'{nombre}' debe ser mayor o igual a {minimo}")
    if maximo is not None and valor > maximo:
        raise ParametroInvalido(f"'{nombre}' debe ser menor o igual a {maximo}")
    return valor


def param_fecha(nombre, obligatorio=False):
    # Acepta ISO 8601 (2026-12-01T10:00:00Z, ...+00:00 o sin zona = UTC) y la devuelve en UTC sin zona
    texto = request.args.get(nombre)
    if texto is None or texto == '':
        if obligatorio:
            raise ParametroInvalido(f"Falta el parámetro '{nombre}' (fecha ISO 8601 en UTC)")
        return None
    try:
        valor = datetime.fromisoformat(texto.strip().replace('Z', '+00:00').replace('z', '+00:00'))
    except ValueError:
        raise ParametroInvalido(f"'{nombre}' debe ser una fecha ISO 8601, por ejemplo 2026-12-01T10:00:00Z")
    if valor.tzinfo is not None:
        valor = valor.astimezone(timezone.utc).replace(tzinfo=None)
    return valor


def rango_fechas(desde_obligatorio=False, desde_defecto=None):
    desde = param_fecha('desde', obligatorio=desde_obligatorio) or desde_defecto
    hasta = param_fecha('hasta')
    if desde and hasta and desde >= hasta:
        raise ParametroInvalido("'desde' debe ser anterior a 'hasta'")
    return desde, hasta


def ahora_utc():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def consultar(sql, params=(), uno=False):
    """Ejecuta un SELECT y regresa (resultado, None) o (None, respuesta_de_error)."""
    conn = get_db_connection()
    if conn is None:
        return None, (jsonify({"mensaje": "Error de conexión a la base de datos"}), 500)
    cursor = conn.cursor(as_dict=True)
    try:
        cursor.execute(sql, params)
        return (cursor.fetchone() if uno else cursor.fetchall()), None
    except Exception as e:
        return None, (jsonify({"mensaje": f"Error al leer: {e}"}), 500)
    finally:
        conn.close()


COLUMNAS = f"id, fecha, {', '.join(CAMPOS)}"

# --- Seccion de servicios CRUD ---

@app.route('/lecturas', methods=['POST'])
def crear_lectura():
    data = request.get_json(silent=True)
    if not data:
        return jsonify({"mensaje": "Faltan datos (JSON vacío o inválido)"}), 400

    valores = []
    for campo in CAMPOS:
        valor = data.get(campo)
        if not es_numero_o_null(valor):
            return jsonify({"mensaje": f"'{campo}' debe ser número o null"}), 400
        valores.append(valor)

    if all(v is None for v in valores):
        return jsonify({"mensaje": "La lectura no trae ningún dato de sensor"}), 400

    conn = get_db_connection()
    if conn is None:
        return jsonify({"mensaje": "Error de conexión a la base de datos"}), 500

    cursor = conn.cursor()
    try:
        # La tabla tiene IDENTITY(1,1) para id; OUTPUT INSERTED.id regresa el id creado
        sql = (f"INSERT INTO LecturasCimbra ({', '.join(CAMPOS)}) "
               f"OUTPUT INSERTED.id VALUES ({', '.join(['%s'] * len(CAMPOS))})")
        cursor.execute(sql, tuple(valores))
        nuevo_id = cursor.fetchone()[0]
        conn.commit()
        print(f"Lectura #{nuevo_id} guardada: {dict(zip(CAMPOS, valores))}")
        return jsonify({"mensaje": "Lectura creada con éxito", "id": nuevo_id}), 201
    except Exception as e:
        conn.rollback()
        return jsonify({"mensaje": f"Error al crear: {e}"}), 500
    finally:
        conn.close()


@app.route('/lecturas', methods=['GET'])
def obtener_lecturas():
    # Parámetros opcionales:
    #   limite=N        máximo de filas (1..5000). Sin ningún parámetro se usa 5000 (comportamiento
    #                   anterior, ahora acotado); con otros filtros, 200 por defecto.
    #   despues_de=ID   solo id > ID, en orden ascendente (polling incremental del dashboard)
    #   desde, hasta    rango de fechas ISO en UTC (hasta es exclusivo)
    hay_filtros = any(request.args.get(p) for p in ('despues_de', 'desde', 'hasta'))
    limite = param_entero('limite', LIMITE_DEFECTO if hay_filtros else LIMITE_MAXIMO, 1, LIMITE_MAXIMO)
    despues_de = param_entero('despues_de', None, minimo=0)
    desde, hasta = rango_fechas()

    condiciones, params = [], [limite]
    if despues_de is not None:
        condiciones.append("id > %s")
        params.append(despues_de)
    if desde is not None:
        condiciones.append("fecha >= %s")
        params.append(desde)
    if hasta is not None:
        condiciones.append("fecha < %s")
        params.append(hasta)
    where = f"WHERE {' AND '.join(condiciones)}" if condiciones else ""
    orden = "ASC" if despues_de is not None else "DESC"

    sql = f"SELECT TOP (%s) {COLUMNAS} FROM LecturasCimbra {where} ORDER BY id {orden}"
    filas, error = consultar(sql, tuple(params))
    if error:
        return error
    return jsonify([formatear(l) for l in filas]), 200


# Debe declararse antes de /lecturas/<int:id>
@app.route('/lecturas/ultima', methods=['GET'])
def obtener_ultima():
    lectura, error = consultar(f"SELECT TOP (1) {COLUMNAS} FROM LecturasCimbra ORDER BY id DESC", uno=True)
    if error:
        return error
    if not lectura:
        return jsonify({"mensaje": "Todavía no hay lecturas"}), 404
    return jsonify(formatear(lectura)), 200


@app.route('/lecturas/serie', methods=['GET'])
def obtener_serie():
    # Promedios por intervalo de 'bucket' segundos. AVG ignora NULL; si todo el intervalo
    # es NULL para un sensor, el promedio es null. 'n' = lecturas en el intervalo.
    desde, hasta = rango_fechas(desde_obligatorio=True)
    hasta = hasta or ahora_utc()
    if desde >= hasta:
        raise ParametroInvalido("'desde' debe ser anterior a 'hasta'")
    bucket = param_entero('bucket', None, minimo=1)
    if bucket is None:
        raise ParametroInvalido("Falta el parámetro 'bucket' (segundos)")
    puntos = math.ceil((hasta - desde).total_seconds() / bucket)
    if puntos > MAX_PUNTOS_SERIE:
        raise ParametroInvalido(
            f"El rango genera {puntos} puntos; el máximo es {MAX_PUNTOS_SERIE}. Usa un bucket mayor.")

    promedios = ', '.join(f"AVG(CAST({c} AS FLOAT)) AS {c}" for c in CAMPOS)
    sql = (f"SELECT b AS fecha, COUNT(*) AS n, {promedios} FROM ("
           f"  SELECT DATEADD(SECOND, DATEDIFF(SECOND, '2000-01-01', fecha) / %s * %s, '2000-01-01') AS b, "
           f"         {', '.join(CAMPOS)} "
           f"  FROM LecturasCimbra WHERE fecha >= %s AND fecha < %s"
           f") t GROUP BY b ORDER BY b")
    filas, error = consultar(sql, (bucket, bucket, desde, hasta))
    if error:
        return error
    return jsonify([formatear(f) for f in filas]), 200


@app.route('/lecturas/resumen', methods=['GET'])
def obtener_resumen():
    # Sin 'desde' se resumen las últimas 24 h
    desde, hasta = rango_fechas(desde_defecto=ahora_utc() - timedelta(hours=24))
    condiciones, params = ["fecha >= %s"], [desde]
    if hasta is not None:
        condiciones.append("fecha < %s")
        params.append(hasta)
    where = ' AND '.join(condiciones)

    alguno_nulo = ' OR '.join(f"{c} IS NULL" for c in CAMPOS)
    por_sensor = ', '.join(
        f"SUM(CASE WHEN {c} IS NULL THEN 1 ELSE 0 END) AS nulos__{c}, "
        f"MIN({c}) AS min__{c}, MAX({c}) AS max__{c}, AVG(CAST({c} AS FLOAT)) AS prom__{c}"
        for c in CAMPOS)
    sql = (f"SELECT COUNT(*) AS total, "
           f"SUM(CASE WHEN {alguno_nulo} THEN 1 ELSE 0 END) AS con_nulos, "
           f"MIN(fecha) AS primera, MAX(fecha) AS ultima, MAX(id) AS ultimo_id, "
           f"DATEDIFF_BIG(MILLISECOND, MIN(fecha), MAX(fecha)) AS duracion_ms, {por_sensor}, "
           f"(SELECT COUNT(*) FROM ("
           f"   SELECT DATEDIFF(SECOND, LAG(fecha) OVER (ORDER BY fecha), fecha) AS d "
           f"   FROM LecturasCimbra WHERE {where}) g WHERE d > {HUECO_SEGUNDOS}) AS huecos "
           f"FROM LecturasCimbra WHERE {where}")
    fila, error = consultar(sql, tuple(params) * 2, uno=True)
    if error:
        return error

    total = fila['total'] or 0
    intervalo = None
    if total > 1 and fila['duracion_ms'] is not None:
        intervalo = round(fila['duracion_ms'] / (total - 1) / 1000, 1)
    resumen = {
        "desde": desde.isoformat(timespec='seconds'),
        "hasta": hasta.isoformat(timespec='seconds') if hasta else None,
        "total": total,
        "con_nulos": fila['con_nulos'] or 0,
        "huecos": fila['huecos'] or 0,
        "intervalo_promedio_s": intervalo,
        "primera": fila['primera'].isoformat(timespec='seconds') if fila['primera'] else None,
        "ultima": fila['ultima'].isoformat(timespec='seconds') if fila['ultima'] else None,
        "ultimo_id": fila['ultimo_id'],
        "sensores": {
            c: {
                "nulos": fila[f'nulos__{c}'] or 0,
                "min": redondear(fila[f'min__{c}']),
                "max": redondear(fila[f'max__{c}']),
                "promedio": redondear(fila[f'prom__{c}']),
            } for c in CAMPOS
        },
    }
    return jsonify(resumen), 200


@app.route('/lecturas/<int:id>', methods=['GET'])
def obtener_lectura(id):
    conn = get_db_connection()
    if conn is None:
        return jsonify({"mensaje": "Error de conexión a la base de datos"}), 500

    cursor = conn.cursor(as_dict=True)
    try:
        sql = f"SELECT id, fecha, {', '.join(CAMPOS)} FROM LecturasCimbra WHERE id = %s"
        cursor.execute(sql, (id,))
        lectura = cursor.fetchone()

        if lectura:
            return jsonify(formatear(lectura)), 200
        return jsonify({"mensaje": "Lectura no encontrada"}), 404
    except Exception as e:
        return jsonify({"mensaje": f"Error al leer: {e}"}), 500
    finally:
        conn.close()


@app.route('/lecturas/<int:id>', methods=['PUT'])
def actualizar_lectura(id):
    data = request.get_json(silent=True)
    if not data:
        return jsonify({"mensaje": "No hay datos para actualizar"}), 400

    # Prepara la consulta para actualizar solo los campos proporcionados
    updates = []
    params = []
    for campo in CAMPOS:
        if campo in data:
            if not es_numero_o_null(data[campo]):
                return jsonify({"mensaje": f"'{campo}' debe ser número o null"}), 400
            updates.append(f"{campo} = %s")
            params.append(data[campo])

    if not updates:
        return jsonify({"mensaje": "No hay campos válidos para actualizar"}), 400

    conn = get_db_connection()
    if conn is None:
        return jsonify({"mensaje": "Error de conexión a la base de datos"}), 500

    cursor = conn.cursor()
    try:
        sql = f"UPDATE LecturasCimbra SET {', '.join(updates)} WHERE id = %s"
        params.append(id)

        cursor.execute(sql, tuple(params))
        conn.commit()

        if cursor.rowcount == 0:
            return jsonify({"mensaje": "Lectura no encontrada o sin cambios"}), 404

        return jsonify({"mensaje": "Lectura actualizada con éxito"}), 200
    except Exception as e:
        conn.rollback()
        return jsonify({"mensaje": f"Error al actualizar: {e}"}), 500
    finally:
        conn.close()


@app.route('/lecturas/<int:id>', methods=['DELETE'])
def eliminar_lectura(id):
    conn = get_db_connection()
    if conn is None:
        return jsonify({"mensaje": "Error de conexión a la base de datos"}), 500

    cursor = conn.cursor()
    try:
        sql = "DELETE FROM LecturasCimbra WHERE id = %s"
        cursor.execute(sql, (id,))
        conn.commit()

        if cursor.rowcount == 0:
            return jsonify({"mensaje": "Lectura no encontrada"}), 404

        return jsonify({"mensaje": "Lectura eliminada con éxito"}), 200
    except Exception as e:
        conn.rollback()
        return jsonify({"mensaje": f"Error al eliminar: {e}"}), 500
    finally:
        conn.close()


# --- Dashboard (build de Vite en static/app) ---

@app.route('/', methods=['GET'])
def dashboard():
    if not os.path.isfile(os.path.join(APP_DIR, 'index.html')):
        return jsonify({"mensaje": "El dashboard no está compilado: ejecuta 'npm run build' en web services/frontend"}), 404
    return send_from_directory(APP_DIR, 'index.html')


@app.route('/app/<path:ruta>', methods=['GET'])
def dashboard_assets(ruta):
    # send_from_directory rechaza rutas fuera de APP_DIR (../) con 404
    return send_from_directory(APP_DIR, ruta)


if __name__ == '__main__':
    # debug=False: con el puerto público, el modo debug expone una consola que ejecuta código
    app.run(debug=False, host='0.0.0.0', port=5000)
