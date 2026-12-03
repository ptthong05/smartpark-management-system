#include <HTTPClient.h>
#include <WiFi.h>

#define NUM_SLOTS 6

// Thong so tran ham xe & nguong phat hien o to (cm)
#define CEILING_HEIGHT_CM 250   // Khoang cach tu cam bien tran xuong mat dat (2.5m)
#define MIN_CAR_HEIGHT_CM 100   // Chieu cao toi thieu tinh la xe o to (1.0m)
#define DETECT_THRESHOLD_CM (CEILING_HEIGHT_CM - MIN_CAR_HEIGHT_CM) // d < 150cm => Co xe

// WiFi credentials
const char *ssid = "Wokwi-GUEST";
const char *password = "";

// ThingSpeak configuration (2-way sync)
String writeApiKey = "2Y54O69A6Z59DWPC";
String channelId = "3317554";

// Pin configuration
int trigPins[NUM_SLOTS] = {13, 14, 26, 4, 5, 18};
int echoPins[NUM_SLOTS] = {12, 27, 25, 16, 17, 19};
int ledPins[NUM_SLOTS] = {33, 32, 23, 22, 21, 2};

int currentStatus[NUM_SLOTS] = {0, 0, 0, 0, 0, 0};
int lastSensorStatus[NUM_SLOTS] = {0, 0, 0, 0, 0, 0};
bool initialized = false;
bool pendingPush = false;
unsigned long lastPushTime = 0;

// Measure ultrasonic distance (cm)
int getDistance(int trigPin, int echoPin) {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);

  long duration = pulseIn(echoPin, HIGH, 30000);
  if (duration == 0) return 999;
  return duration * 0.034 / 2;
}

// Parse `"field1":"1"` from the `"feeds"` section of ThingSpeak JSON (use lastIndexOf to skip `"channel":{"field1":"Slot 1"}`)
int parseFieldValue(const String &json, int fieldNum, int fallback) {
  String key = "\"field" + String(fieldNum) + "\":\"";
  int idx = json.lastIndexOf(key);
  if (idx < 0) return fallback;
  char c = json.charAt(idx + key.length());
  if (c == '1') return 1;
  if (c == '0') return 0;
  return fallback;
}

void applyLeds() {
  for (int i = 0; i < NUM_SLOTS; i++) {
    digitalWrite(ledPins[i], currentStatus[i] == 1 ? HIGH : LOW);
  }
}

bool pushToThingSpeak() {
  if (WiFi.status() != WL_CONNECTED) return false;
  HTTPClient http;
  String url = "http://api.thingspeak.com/update?api_key=" + writeApiKey;
  for (int i = 0; i < NUM_SLOTS; i++) {
    url += "&field" + String(i + 1) + "=" + String(currentStatus[i]);
  }
  Serial.println("[SENSOR -> CLOUD] " + url);
  http.begin(url);
  int code = http.GET();
  String body = (code == 200) ? http.getString() : "";
  body.trim();
  Serial.print("[PUSH RESPONSE] HTTP ");
  Serial.print(code);
  Serial.print(" | Entry: ");
  Serial.println(body);
  http.end();
  lastPushTime = millis();
  return (code == 200 && body.length() > 0 && body != "0");
}

void pullFromThingSpeak() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  String url = "http://api.thingspeak.com/channels/" + channelId + "/feeds.json?results=1";
  http.begin(url);
  int code = http.GET();
  if (code == 200) {
    String payload = http.getString();
    bool changed = false;
    for (int i = 0; i < NUM_SLOTS; i++) {
      int val = parseFieldValue(payload, i + 1, currentStatus[i]);
      if (val != currentStatus[i]) {
        currentStatus[i] = val;
        changed = true;
      }
    }
    if (changed) {
      applyLeds();
      Serial.print("[WEB -> WOKWI SYNC] Slots: ");
      for (int i = 0; i < NUM_SLOTS; i++) {
        Serial.print(currentStatus[i]);
        if (i < NUM_SLOTS - 1) Serial.print(",");
      }
      Serial.println();
    }
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < NUM_SLOTS; i++) {
    pinMode(trigPins[i], OUTPUT);
    pinMode(echoPins[i], INPUT);
    pinMode(ledPins[i], OUTPUT);
  }

  WiFi.begin(ssid, password, 6); // Channel 6 = Wokwi-GUEST fast connect
  Serial.print("Connecting to WiFi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nConnected! 2-Way Sync Ready.");
}

void loop() {
  bool sensorChanged = false;

  for (int i = 0; i < NUM_SLOTS; i++) {
    int dist = getDistance(trigPins[i], echoPins[i]);
    int detected = (dist > 0 && dist < DETECT_THRESHOLD_CM) ? 1 : 0;

    if (!initialized) {
      lastSensorStatus[i] = detected;
      currentStatus[i] = detected;
    } else if (detected != lastSensorStatus[i]) {
      lastSensorStatus[i] = detected;
      currentStatus[i] = detected;
      sensorChanged = true;
      int objHeight = (dist <= CEILING_HEIGHT_CM) ? (CEILING_HEIGHT_CM - dist) : 0;
      Serial.print("[SENSOR CHANGED] Slot ");
      Serial.print(i + 1);
      Serial.print(" | d=");
      Serial.print(dist);
      Serial.print("cm | h_xe~");
      Serial.print(objHeight);
      Serial.print("cm -> ");
      Serial.println(detected == 1 ? "OCCUPIED" : "FREE");
    }
  }

  if (!initialized) {
    initialized = true;
    int bootSensors[NUM_SLOTS];
    for (int i = 0; i < NUM_SLOTS; i++) bootSensors[i] = currentStatus[i];
    pullFromThingSpeak();
    bool bootNeedsPush = false;
    for (int i = 0; i < NUM_SLOTS; i++) {
      if (bootSensors[i] == 1 && currentStatus[i] == 0) {
        currentStatus[i] = 1;
        bootNeedsPush = true;
      }
    }
    applyLeds();
    if (bootNeedsPush) {
      pendingPush = true;
    }
  } else {
    if (sensorChanged) {
      applyLeds();
      pendingPush = true;
    }

    if (pendingPush) {
      // Wait for ThingSpeak 15s cooldown, retry if ThingSpeak returns "0" (rate-limited)
      if (millis() - lastPushTime >= 16000 || lastPushTime == 0) {
        bool ok = pushToThingSpeak();
        if (ok) {
          pendingPush = false;
        } else {
          Serial.println("[RETRY 16s] ThingSpeak busy, retrying push...");
        }
      } else {
        Serial.println("[WAITING 16s] Will push sensor change to Web shortly...");
      }
    } else {
      // No pending sensor push -> pull latest state from Web/ThingSpeak every 4s
      pullFromThingSpeak();
    }
  }

  delay(4000);
}
