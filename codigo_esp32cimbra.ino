#include <OneWire.h>
#include <DallasTemperature.h>
#include <DHT.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h> // para https
#include "esp_wpa2.h"

// --- Para el proyecto se conecto al internet del TEC, po r el metodo de autenticacion de la red
// se usan las librerias de wpa2 para meterse con matricula y contraseña  ---
const char* ssid = "TEC"; // O el nombre exacto de la red SSID
#define EAP_USERNAME "" // <--- aqui ingresar matricula
#define EAP_PASSWORD ""  // <--- aqui se puso la contraseña de la cuenta TEC

// sse uso mismo codigo anterior para recepcion de datos a thingkspeak, asi que los datos de la ESP32 
// se mandan a ambos servicios
const char* serverName = "http://api.thingspeak.com/update"; // server api de thingspeak 
String apiKey = ""; // la apikey 

// aca colocar la url del puerto publico del ws.py
const char* URL_API_SQL = "https://opulent-bassoon-pjqpxp69q69wc679q-5000.app.github.dev/lecturas";


// --- DECLARAR PINESSSS SEGUN CONEXION REAL ---
const int PIN_DS18B20 = 5;
const int PIN_DHT1    = 4;
const int PIN_DHT2    = 16;
const int PIN_HD38    = 34;

const unsigned long TIEMPO_ESPERA = 20000; // mandar datos cada 20 segundos (milisegundos)
unsigned long tiempoAnterior = 0;

// datos sacados de la calibracion del sensor hd 38
const int VALOR_SECO   = 4095; 
const int VALOR_HUMEDO = 1083; 

OneWire busOneWire(PIN_DS18B20);
DallasTemperature sensorDS18B20(&busOneWire);
DHT dht1(PIN_DHT1, DHT11);
DHT dht2(PIN_DHT2, DHT11);

// --- Si el sensor falló (NaN), manda null ---
String numJSON(float valor, int decimales) {
  if (isnan(valor)) return "null";
  return String(valor, decimales);
}

// por POST se inserta en el SQL SERVER
void enviarASQL(float tempSuelo, float tempDHT1, float humDHT1,
                float tempDHT2, float humDHT2, int crudoHD38, int pctHD38) {
  // para el caso del ds18b20, cuando apenas inicia manda -127 como dato, mejor se manda un null (es lo mismo)
  String tSuelo = (tempSuelo == DEVICE_DISCONNECTED_C) ? "null" : numJSON(tempSuelo, 2);

  String json = "{";
  json += "\"temp_nucleo_DS18B20\":"      + tSuelo                + ",";
  json += "\"temp_aire1_1DHT11\":"      + numJSON(tempDHT1, 1)  + ",";
  json += "\"hum_aire1_1DHT11\":"       + numJSON(humDHT1, 1)   + ",";
  json += "\"temp_aire2_2DHT11\":"      + numJSON(tempDHT2, 1)  + ",";
  json += "\"hum_aire2_2DHT11\":"       + numJSON(humDHT2, 1)   + ",";
  json += "\"hum_nucleo_crudo_HD38\":" + String(crudoHD38)     + ",";
  json += "\"hum_nucleo_calibrado_HD38\":"   + String(pctHD38);
  json += "}";

  WiFiClientSecure clienteSeguro;
  clienteSeguro.setInsecure(); 

  HTTPClient http;
  http.begin(clienteSeguro, URL_API_SQL);
  http.addHeader("Content-Type", "application/json");

  int codigo = http.POST(json);
  if (codigo == 201) {
    Serial.print("SQL: lectura guardada -> ");
    Serial.println(http.getString()); 
  } else {
    Serial.print("SQL: error al enviar. Código HTTP: ");
    Serial.println(codigo); // 400 = datos inválidos, 404 = URL mal, 500 = falla en la base, negativo = sin conexion
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  
  sensorDS18B20.begin();
  dht1.begin();
  dht2.begin();

  // para mostrar en terminal de arduinio IDE las fases del codigo
  Serial.println();
  Serial.print("Conectando a la red WPA2-Enterprise: ");
  Serial.println(ssid);
  
  WiFi.disconnect(true);
  WiFi.mode(WIFI_STA);
  
  // matricula y contraseña para la conexion a la red
  esp_wifi_sta_wpa2_ent_set_identity((uint8_t *)EAP_USERNAME, strlen(EAP_USERNAME));
  esp_wifi_sta_wpa2_ent_set_username((uint8_t *)EAP_USERNAME, strlen(EAP_USERNAME));
  esp_wifi_sta_wpa2_ent_set_password((uint8_t *)EAP_PASSWORD, strlen(EAP_PASSWORD));
  esp_wifi_sta_wpa2_ent_enable();
  
  WiFi.begin(ssid);

  // delay para esperar conexion
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\n¡Conectado al Wi-Fi del Tec!");
  Serial.print("Dirección IP: ");
  Serial.println(WiFi.localIP());
}

void loop() {
  unsigned long tiempoActual = millis();
  // para mostrar en terminal que ya paso 20 seg y se mandan otra vez datos
  if ((tiempoActual - tiempoAnterior >= TIEMPO_ESPERA || tiempoAnterior == 0)) {
    tiempoAnterior = tiempoActual; 

    if(WiFi.status() == WL_CONNECTED) {
      Serial.println("Leyendo sensores y enviando a ThingSpeak...");

      // recibiendo datos de sensores...
      sensorDS18B20.requestTemperatures(); 
      float tempSuelo = sensorDS18B20.getTempCByIndex(0);
      float tempDHT1  = dht1.readTemperature();
      float humDHT1   = dht1.readHumidity();
      float tempDHT2  = dht2.readTemperature();
      float humDHT2   = dht2.readHumidity();
      int crudoHD38   = analogRead(PIN_HD38);
      int pctHD38     = constrain(map(crudoHD38, VALOR_SECO, VALOR_HUMEDO, 0, 100), 0, 100);

      // -- preparar dtos para el thingspeak
      String url = String(serverName) + "?api_key=" + apiKey + 
                   "&field1=" + String(tempSuelo) +
                   "&field2=" + String(tempDHT1) +
                   "&field3=" + String(humDHT1) +
                   "&field4=" + String(tempDHT2) +
                   "&field5=" + String(humDHT2) +
                   "&field6=" + String(crudoHD38) +
                   "&field7=" + String(pctHD38);

      // - enviando a thingspeak --
      HTTPClient http;
      http.begin(url); 
      int codigoRespuestaHTTP = http.GET(); // para ver conexion valida con el servicio de thingspeak

      if (codigoRespuestaHTTP > 0) {
        Serial.print("Código de respuesta ThingSpeak: ");
        Serial.println(codigoRespuestaHTTP); 
      } else {
        Serial.print("Error enviando datos. Código de error HTTP: ");
        Serial.println(codigoRespuestaHTTP);
      }
      
      http.end(); // cerrar conexion (liberar memoria)

      // tambien misma lectura pero ahora para el sql
      enviarASQL(tempSuelo, tempDHT1, humDHT1, tempDHT2, humDHT2, crudoHD38, pctHD38);

      Serial.println("Espera de 20 segundos iniciada...\n");
      
    } else {
      Serial.println("Error: El ESP32 perdió conexión Wi-Fi. Intentando reconectar en el fondo...");
    }
  }
}