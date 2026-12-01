"""Simulador del ESP32: hace POST /lecturas con valores realistas para probar el dashboard sin la placa.

Uso:
    python scripts/simular.py                      # cada 2 s contra http://localhost:5000
    python scripts/simular.py --intervalo 20       # mismo ritmo que el ESP32
    python scripts/simular.py --pausa-cada 60      # pausa de 70 s cada 60 envíos (aviso "Sin datos")

- DHT11 #2 siempre manda null (como la placa real).
- DS18B20 manda null ocasionalmente.
- HD-38 de vez en cuando reporta crudo 0 → calibrado 100 varias lecturas seguidas (estado "Sospechoso").
"""
import argparse
import json
import math
import random
import time
import urllib.error
import urllib.request

HUMEDO, SECO = 1083, 4095  # misma calibración que el firmware


def calibrar(crudo):
    return max(0, min(100, round((SECO - crudo) * 100 / (SECO - HUMEDO))))


def lectura(t, saturado):
    fase = math.sin(t / 900)  # ciclo lento de ~95 min para que las gráficas se muevan
    crudo = 0 if saturado else int(2300 + 180 * fase + random.gauss(0, 12))
    return {
        "temp_nucleo_DS18B20": None if random.random() < 0.05 else round(20.4 + 1.2 * fase + random.gauss(0, 0.08), 2),
        "temp_aire1_1DHT11": float(round(21.5 + 2 * fase + random.gauss(0, 0.3))),
        "hum_aire1_1DHT11": float(round(64 - 5 * fase + random.gauss(0, 0.8))),
        "temp_aire2_2DHT11": None,
        "hum_aire2_2DHT11": None,
        "hum_nucleo_crudo_HD38": crudo,
        "hum_nucleo_calibrado_HD38": calibrar(crudo),
    }


def enviar(url, datos):
    req = urllib.request.Request(url, data=json.dumps(datos).encode(), method="POST",
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return r.status, json.loads(r.read().decode())


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--url", default="http://localhost:5000/lecturas")
    p.add_argument("--intervalo", type=float, default=2.0, help="segundos entre envíos (por defecto 2)")
    p.add_argument("--pausa-cada", type=int, default=60, help="envíos antes de una pausa de 70 s (0 = nunca)")
    p.add_argument("--pausa", type=float, default=70.0, help="duración de la pausa en segundos")
    a = p.parse_args()

    enviados = 0
    saturado_restante = 0
    print(f"Enviando a {a.url} cada {a.intervalo} s (Ctrl+C para salir)")
    try:
        while True:
            if saturado_restante == 0 and random.random() < 0.01:
                saturado_restante = random.randint(4, 6)
            datos = lectura(time.time(), saturado_restante > 0)
            saturado_restante = max(0, saturado_restante - 1)
            try:
                status, cuerpo = enviar(a.url, datos)
                enviados += 1
                print(f"[{time.strftime('%H:%M:%S')}] {status} #{cuerpo.get('id')} {datos}")
            except (urllib.error.URLError, TimeoutError) as e:
                print(f"[{time.strftime('%H:%M:%S')}] Error: {e}")
            if a.pausa_cada and enviados and enviados % a.pausa_cada == 0:
                print(f"Pausa de {a.pausa:.0f} s para probar el aviso 'Sin datos'…")
                time.sleep(a.pausa)
            else:
                time.sleep(a.intervalo)
    except KeyboardInterrupt:
        print(f"\n{enviados} lecturas enviadas.")


if __name__ == "__main__":
    main()
