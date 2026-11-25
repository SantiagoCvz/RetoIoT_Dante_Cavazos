# pip install pymssql flask flask-cors requests
# pip install pymssql flask flask-cors requests
from flask import Flask, jsonify, request
import pymssql

app = Flask(__name__)

# --- Configuración de la Conexión a SQL  ---
SERVER = 'localhost'
DATABASE = 'master'
USERNAME = 'sa'
PASSWORD = 'YourPassword123!'

# Columnas de la tabla LecturasCimbra que se pueden escribir
# (id y fecha las genera SQL Server solo)
CAMPOS = ['temp_nucleo_DS18B20', 'temp_aire1_1DHT11', 'hum_aire1_1DHT11', 'temp_aire2_2DHT11',
          'hum_aire2_2DHT11', 'hum_nucleo_crudo_HD38', 'hum_nucleo_calibrado_HD38']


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


def formatear(lectura):
    # La fecha viene como datetime de Python; se manda como texto ISO (2026-11-25T18:30:00)
    if lectura and lectura.get('fecha') is not None:
        lectura['fecha'] = lectura['fecha'].isoformat()
    return lectura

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
    conn = get_db_connection()
    if conn is None:
        return jsonify({"mensaje": "Error de conexión a la base de datos"}), 500

    cursor = conn.cursor(as_dict=True)  # Retorna resultados como diccionarios
    try:
        sql = f"SELECT id, fecha, {', '.join(CAMPOS)} FROM LecturasCimbra ORDER BY id DESC"
        cursor.execute(sql)
        lecturas = [formatear(l) for l in cursor.fetchall()]
        return jsonify(lecturas), 200
    except Exception as e:
        return jsonify({"mensaje": f"Error al leer: {e}"}), 500
    finally:
        conn.close()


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

if __name__ == '__main__':
    # debug=False: con el puerto público, el modo debug expone una consola que ejecuta código
    app.run(debug=False, host='0.0.0.0', port=5000)
