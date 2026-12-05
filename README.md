# homebridge-philips-ac0850-local

Lokales, cloud-freies Homebridge-Plugin (TypeScript, Node.js v24 & Homebridge v2 kompatibel) für den **Philips Air Purifier Series 800i (`AC0850/11`)** über CoAP (`5683/UDP`).

## Funktionen

- **AirPurifier**: Ein/Aus (`pwr`), Aktivitätsstatus, Modus Auto/Manuell (`mode`/`om`), Lüfterstufen **Sleep (25%)**, **Stufe 1 (50%)**, **Stufe 2 (75%)** und **Turbo (100%)**.
- **AirQualitySensor**: Live-`PM2_5Density` (`pm25`) und automatisch berechnete Apple-Home-Luftqualitätsstufe.
- **FilterMaintenance** (optional): Prozentuale Restlebensdauer aus `fltsts0` und `flttotal0`.
- **Optionale Zusatz-Switches**: Tastenton / Piepen (`dtp` / `sound` / `beep`) und Display-/LED-Licht (`uil` / `aqil`) – fehlende oder von der Firmware ignorierte Keys werden sauber im Log protokolliert, ohne die Hauptsteuerung zu blockieren.
- **Stabiles Polling statt instabilem OBSERVE**: Verhindert `CoapTimeoutError`-Abbrüche (bekannt beim AC0850/11 nach 8–10s OBSERVE) durch kontrolliertes Polling (Standard: 12s) oder den `hybrid`-Modus mit automatischem Fallback & exponentiellem Reconnect-Backoff.
- **Optionaler Netzwerk-Scan** und **`debugRawJson`**-Option zum direkten Inspizieren des entschlüsselten `/sys/dev/status`-JSON im Homebridge-Log.

## Lokaler Build & Installation

```bash
cd homebridge-philips-ac0850-local
npm install
npm run build
npm link
```

Danach Homebridge neu starten und das Plugin über die Homebridge UI konfigurieren (Standard-IP `192.168.178.39`).

## Beispielkonfiguration (`config.json`)

```json
{
  "platform": "PhilipsAC0850Local",
  "name": "Philips AC0850",
  "pollingStrategy": "polling",
  "pollInterval": 12,
  "coapTimeout": 5000,
  "maxConsecutiveFailures": 3,
  "reconnectBackoffMax": 60,
  "enableDiscovery": false,
  "debugRawJson": false,
  "devices": [
    {
      "name": "Philips AC0850/11",
      "host": "192.168.178.39",
      "port": 5683,
      "enableFilterMaintenance": true,
      "enableBeepSwitch": false,
      "beepKey": "auto",
      "enableLightSwitch": false,
      "lightKey": "auto",
      "lightBrightness": 100
    }
  ]
}
```
