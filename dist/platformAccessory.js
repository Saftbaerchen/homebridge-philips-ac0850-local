import { buildBeepCommand, buildFanSpeedCommand, buildLightCommand, buildPowerCommand, buildTargetModeCommand, detectAutoModeValue, mapAC0850Status, } from './ac0850Mapper.js';
import { isCoapTimeoutError, PhilipsCoapClient } from './coapClient.js';
const BEEP_SUBTYPE = 'beep-switch';
const LIGHT_SUBTYPE = 'light-switch';
export class PhilipsAC0850Accessory {
    api;
    log;
    accessory;
    deviceConfig;
    settings;
    client;
    infoService;
    purifierService;
    airQualityService;
    filterService;
    beepService;
    lightService;
    rawReported = {};
    mappedState = {
        active: false,
        isAuto: true,
        fanLevel: '1',
        rotationSpeed: 0,
        pm25: 0,
        airQualityLevel: 1,
        filterLifeLevel: 100,
        filterChangeNeeded: false,
        hasExpectedAC0850Keys: false,
    };
    lastManualFanLevel = '1';
    learnedAutoMode = 'AG';
    pollTimer;
    verifyTimer;
    observeRetryTimer;
    disposed = false;
    consecutiveFailures = 0;
    observeBackoffSeconds = 15;
    observeActive = false;
    missingKeysWarned = false;
    beepMissingWarned = false;
    lightMissingWarned = false;
    pendingBeepVerification;
    pendingLightVerification;
    constructor(api, log, accessory, deviceConfig, settings) {
        this.api = api;
        this.log = log;
        this.accessory = accessory;
        this.deviceConfig = deviceConfig;
        this.settings = settings;
        this.client = new PhilipsCoapClient({
            host: this.deviceConfig.host,
            port: this.deviceConfig.port,
            transport: this.deviceConfig.transport,
            timeoutMs: this.settings.coapTimeoutMs,
            dtlsIdentity: this.deviceConfig.dtlsIdentity,
            dtlsPsk: this.deviceConfig.dtlsPsk,
            log: this.log,
        });
        const { Service, Characteristic } = this.api.hap;
        // 1. AccessoryInformation
        this.infoService =
            this.accessory.getService(Service.AccessoryInformation) ??
                this.accessory.addService(Service.AccessoryInformation);
        this.infoService
            .setCharacteristic(Characteristic.Manufacturer, 'Philips')
            .setCharacteristic(Characteristic.Model, 'AC0850/11')
            .setCharacteristic(Characteristic.SerialNumber, this.deviceConfig.serialNumber || this.deviceConfig.host);
        // 2. Haupt-Service: AirPurifier
        this.purifierService =
            this.accessory.getService(Service.AirPurifier) ??
                this.accessory.addService(Service.AirPurifier, this.deviceConfig.name);
        this.purifierService.setCharacteristic(Characteristic.Name, this.deviceConfig.name);
        this.purifierService
            .getCharacteristic(Characteristic.Active)
            .onGet(() => (this.mappedState.active ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE))
            .onSet(this.handleSetActive.bind(this));
        this.purifierService
            .getCharacteristic(Characteristic.CurrentAirPurifierState)
            .onGet(() => this.getCurrentAirPurifierState());
        this.purifierService
            .getCharacteristic(Characteristic.TargetAirPurifierState)
            .onGet(() => this.mappedState.isAuto
            ? Characteristic.TargetAirPurifierState.AUTO
            : Characteristic.TargetAirPurifierState.MANUAL)
            .onSet(this.handleSetTargetState.bind(this));
        this.purifierService
            .getCharacteristic(Characteristic.RotationSpeed)
            .setProps({
            minValue: 0,
            maxValue: 100,
            minStep: 25,
        })
            .onGet(() => this.mappedState.rotationSpeed)
            .onSet(this.handleSetRotationSpeed.bind(this));
        // 3. Sensor-Service: AirQualitySensor
        this.airQualityService =
            this.accessory.getService(Service.AirQualitySensor) ??
                this.accessory.addService(Service.AirQualitySensor, `${this.deviceConfig.name} Luftqualität`);
        this.airQualityService
            .getCharacteristic(Characteristic.AirQuality)
            .onGet(() => this.mappedState.airQualityLevel);
        this.airQualityService
            .getCharacteristic(Characteristic.PM2_5Density)
            .onGet(() => this.mappedState.pm25);
        this.airQualityService
            .getCharacteristic(Characteristic.StatusFault)
            .onGet(() => this.mappedState.errorCode && this.mappedState.errorCode > 0
            ? Characteristic.StatusFault.GENERAL_FAULT
            : Characteristic.StatusFault.NO_FAULT);
        this.purifierService.addLinkedService(this.airQualityService);
        // 4. Optional: FilterMaintenance
        this.configureFilterService();
        // 5. Optional: Tastenton / Piepen Switch
        this.configureBeepSwitch();
        // 6. Optional: Display-Licht Switch
        this.configureLightSwitch();
        // Start der gewählten Abfragestrategie
        this.startCommunicationLoop();
    }
    shutdown() {
        this.disposed = true;
        if (this.pollTimer) {
            clearTimeout(this.pollTimer);
            this.pollTimer = undefined;
        }
        if (this.verifyTimer) {
            clearTimeout(this.verifyTimer);
            this.verifyTimer = undefined;
        }
        if (this.observeRetryTimer) {
            clearTimeout(this.observeRetryTimer);
            this.observeRetryTimer = undefined;
        }
        this.observeActive = false;
        this.client.resetConnection();
    }
    configureFilterService() {
        const { Service, Characteristic } = this.api.hap;
        const existing = this.accessory.getService(Service.FilterMaintenance);
        if (!this.deviceConfig.enableFilterMaintenance) {
            if (existing) {
                this.accessory.removeService(existing);
            }
            this.filterService = undefined;
            return;
        }
        this.filterService =
            existing ??
                this.accessory.addService(Service.FilterMaintenance, `${this.deviceConfig.name} Filter`);
        this.filterService
            .getCharacteristic(Characteristic.FilterLifeLevel)
            .onGet(() => this.mappedState.filterLifeLevel);
        this.filterService
            .getCharacteristic(Characteristic.FilterChangeIndication)
            .onGet(() => this.mappedState.filterChangeNeeded
            ? Characteristic.FilterChangeIndication.CHANGE_FILTER
            : Characteristic.FilterChangeIndication.FILTER_OK);
        this.purifierService.addLinkedService(this.filterService);
    }
    configureBeepSwitch() {
        const { Service, Characteristic } = this.api.hap;
        const existing = this.accessory.getServiceById(Service.Switch, BEEP_SUBTYPE);
        if (!this.deviceConfig.enableBeepSwitch) {
            if (existing) {
                this.accessory.removeService(existing);
            }
            this.beepService = undefined;
            return;
        }
        this.beepService =
            existing ??
                this.accessory.addService(Service.Switch, `${this.deviceConfig.name} Tastenton`, BEEP_SUBTYPE);
        this.beepService.setCharacteristic(Characteristic.Name, `${this.deviceConfig.name} Tastenton`);
        this.beepService
            .getCharacteristic(Characteristic.On)
            .onGet(() => this.mappedState.beepOn ?? false)
            .onSet(this.handleSetBeep.bind(this));
    }
    configureLightSwitch() {
        const { Service, Characteristic } = this.api.hap;
        const existing = this.accessory.getServiceById(Service.Switch, LIGHT_SUBTYPE);
        if (!this.deviceConfig.enableLightSwitch) {
            if (existing) {
                this.accessory.removeService(existing);
            }
            this.lightService = undefined;
            return;
        }
        this.lightService =
            existing ??
                this.accessory.addService(Service.Switch, `${this.deviceConfig.name} Display-Licht`, LIGHT_SUBTYPE);
        this.lightService.setCharacteristic(Characteristic.Name, `${this.deviceConfig.name} Display-Licht`);
        this.lightService
            .getCharacteristic(Characteristic.On)
            .onGet(() => this.mappedState.lightOn ?? false)
            .onSet(this.handleSetLight.bind(this));
    }
    startCommunicationLoop() {
        this.log.info(`[${this.deviceConfig.name}] Initialisiere lokale CoAP-Verbindung (${this.deviceConfig.transport}://${this.deviceConfig.host}:${this.deviceConfig.port}, Strategie: ${this.settings.pollingStrategy}, Intervall: ${this.settings.pollIntervalSeconds}s).`);
        if (this.settings.pollingStrategy === 'polling') {
            void this.runPollingCycle();
            return;
        }
        if (this.settings.pollingStrategy === 'hybrid') {
            void this.runPollingCycle();
            void this.tryStartObserve();
            return;
        }
        // 'observe': Primär OBSERVE, bei Fehler Backoff-Reconnect + Sicherheits-Status-Sync
        void this.pollOnce().then(() => this.tryStartObserve());
    }
    async runPollingCycle() {
        if (this.disposed) {
            return;
        }
        const ok = await this.pollOnce();
        if (this.disposed) {
            return;
        }
        const delayMs = ok
            ? this.settings.pollIntervalSeconds * 1000
            : this.computeFailureBackoffMs();
        this.pollTimer = setTimeout(() => {
            void this.runPollingCycle();
        }, delayMs);
    }
    async pollOnce() {
        if (this.disposed) {
            return false;
        }
        try {
            const result = await this.client.getStatus();
            if (this.disposed) {
                return false;
            }
            if (this.consecutiveFailures > 0) {
                this.log.info(`[${this.deviceConfig.name}] Verbindung zu ${this.deviceConfig.host} nach ${this.consecutiveFailures} Fehlversuch(en) wiederhergestellt.`);
            }
            this.consecutiveFailures = 0;
            this.applyStatusResult(result);
            return true;
        }
        catch (error) {
            this.consecutiveFailures += 1;
            const errMsg = error instanceof Error ? error.message : String(error);
            if (isCoapTimeoutError(error)) {
                if (this.consecutiveFailures >= this.settings.maxConsecutiveFailures) {
                    this.log.warn(`[${this.deviceConfig.name}] CoAP-Timeout (${this.consecutiveFailures}x in Folge): ${errMsg}. Verwende Backoff (${Math.round(this.computeFailureBackoffMs() / 1000)}s).`);
                }
                else {
                    this.log.debug(`[${this.deviceConfig.name}] Vorübergehender CoAP-Timeout (${this.consecutiveFailures}/${this.settings.maxConsecutiveFailures}): ${errMsg}`);
                }
            }
            else if (this.consecutiveFailures >= this.settings.maxConsecutiveFailures) {
                this.log.warn(`[${this.deviceConfig.name}] Statusabfrage fehlgeschlagen (${this.consecutiveFailures}x): ${errMsg}`);
            }
            else {
                this.log.debug(`[${this.deviceConfig.name}] Statusfehler: ${errMsg}`);
            }
            return false;
        }
    }
    async tryStartObserve() {
        if (this.disposed || this.observeActive) {
            return;
        }
        this.observeActive = true;
        try {
            await this.client.startObserve((status) => {
                if (this.disposed) {
                    return;
                }
                this.consecutiveFailures = 0;
                this.observeBackoffSeconds = 15;
                this.applyStatusResult(status);
            }, (err) => {
                this.handleObserveInterruption(err);
            });
            this.log.debug(`[${this.deviceConfig.name}] CoAP OBSERVE-Stream auf /sys/dev/status aktiv.`);
        }
        catch (error) {
            this.handleObserveInterruption(error);
        }
    }
    handleObserveInterruption(error) {
        if (this.disposed) {
            return;
        }
        this.observeActive = false;
        this.client.stopObserve();
        this.client.resetConnection();
        const msg = error instanceof Error ? error.message : String(error);
        if (this.settings.pollingStrategy === 'hybrid') {
            this.log.debug(`[${this.deviceConfig.name}] OBSERVE unterbrochen (${msg}) – kontrolliertes Polling übernimmt nahtlos; erneuter OBSERVE-Versuch in ${this.observeBackoffSeconds}s.`);
        }
        else {
            this.log.warn(`[${this.deviceConfig.name}] OBSERVE-Stream abgebrochen (${msg}) – Reconnect-Backoff ${this.observeBackoffSeconds}s.`);
        }
        if (this.observeRetryTimer) {
            clearTimeout(this.observeRetryTimer);
        }
        const waitMs = this.observeBackoffSeconds * 1000;
        this.observeBackoffSeconds = Math.min(this.settings.reconnectBackoffMaxSeconds, this.observeBackoffSeconds * 2);
        this.observeRetryTimer = setTimeout(() => {
            if (this.disposed) {
                return;
            }
            if (this.settings.pollingStrategy === 'observe') {
                void this.pollOnce().then(() => this.tryStartObserve());
            }
            else if (this.settings.pollingStrategy === 'hybrid') {
                void this.tryStartObserve();
            }
        }, waitMs);
    }
    computeFailureBackoffMs() {
        const base = Math.min(5 * Math.pow(2, Math.max(0, this.consecutiveFailures - 1)), this.settings.reconnectBackoffMaxSeconds);
        return Math.max(this.settings.pollIntervalSeconds, base) * 1000;
    }
    applyStatusResult(result) {
        if (this.settings.debugRawJson) {
            this.log.info(`[${this.deviceConfig.name}] RAW /sys/dev/status: ${JSON.stringify(result.rawEnvelope)}`);
        }
        this.rawReported = result.reported;
        const mapped = mapAC0850Status(result.reported, this.deviceConfig.beepKey, this.deviceConfig.lightKey);
        if (!mapped.hasExpectedAC0850Keys && !this.missingKeysWarned) {
            this.missingKeysWarned = true;
            this.log.warn(`[${this.deviceConfig.name}] ${mapped.unknownOnlyWarning}`);
        }
        if (!mapped.isAuto && mapped.active) {
            this.lastManualFanLevel = mapped.fanLevel;
        }
        if ('mode' in result.reported && mapped.isAuto) {
            this.learnedAutoMode = detectAutoModeValue(result.reported);
        }
        // Verifikation ausstehender optionaler Zusatz-Switches (Piepen / Licht)
        this.verifyOptionalCommands(result.reported, mapped);
        // Logge fehlende optionale Keys genau einmal sauber im Debug/Info-Log
        if (this.deviceConfig.enableBeepSwitch && !mapped.beepKeyDetected && !this.beepMissingWarned) {
            this.beepMissingWarned = true;
            this.log.debug(`[${this.deviceConfig.name}] Zusatz-Switch 'Tastenton': Keiner der Keys (dtp, sound, beep) in /sys/dev/status gefunden. Hauptsteuerung bleibt davon unberührt.`);
        }
        if (this.deviceConfig.enableLightSwitch && !mapped.lightKeyDetected && !this.lightMissingWarned) {
            this.lightMissingWarned = true;
            this.log.debug(`[${this.deviceConfig.name}] Zusatz-Switch 'Display-Licht': Weder 'uil' noch 'aqil' in /sys/dev/status gefunden. Hauptsteuerung bleibt davon unberührt.`);
        }
        this.mappedState = mapped;
        this.pushCharacteristicsToHomeKit(mapped);
    }
    verifyOptionalCommands(reported, mapped) {
        if (this.pendingBeepVerification) {
            const { key, expected } = this.pendingBeepVerification;
            this.pendingBeepVerification = undefined;
            if (!(key in reported)) {
                this.log.debug(`[${this.deviceConfig.name}] Tastenton-POST mit Key '${key}' wurde vom AC0850/11 in /sys/dev/status nicht zurückgemeldet (vermutlich von Firmware ignoriert).`);
            }
            else if (mapped.beepOn !== undefined && mapped.beepOn !== expected) {
                this.log.debug(`[${this.deviceConfig.name}] Tastenton-POST (${key}=${expected}) wurde vom Gerät auf ${String(reported[key])} belassen.`);
            }
        }
        if (this.pendingLightVerification) {
            const { key, expected } = this.pendingLightVerification;
            this.pendingLightVerification = undefined;
            if (!(key in reported)) {
                this.log.debug(`[${this.deviceConfig.name}] Licht-POST mit Key '${key}' wurde vom AC0850/11 in /sys/dev/status nicht zurückgemeldet (vermutlich von Firmware ignoriert).`);
            }
            else if (mapped.lightOn !== undefined && mapped.lightOn !== expected) {
                this.log.debug(`[${this.deviceConfig.name}] Licht-POST (${key}=${expected}) wurde vom Gerät auf ${String(reported[key])} belassen.`);
            }
        }
    }
    pushCharacteristicsToHomeKit(mapped) {
        const { Characteristic } = this.api.hap;
        if (mapped.modelId) {
            this.infoService.updateCharacteristic(Characteristic.Model, mapped.modelId);
        }
        if (mapped.swVersion) {
            this.infoService.updateCharacteristic(Characteristic.FirmwareRevision, mapped.swVersion);
        }
        if (!this.deviceConfig.serialNumber && mapped.deviceId) {
            this.infoService.updateCharacteristic(Characteristic.SerialNumber, mapped.deviceId);
        }
        this.purifierService.updateCharacteristic(Characteristic.Active, mapped.active ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE);
        this.purifierService.updateCharacteristic(Characteristic.CurrentAirPurifierState, this.getCurrentAirPurifierState());
        this.purifierService.updateCharacteristic(Characteristic.TargetAirPurifierState, mapped.isAuto
            ? Characteristic.TargetAirPurifierState.AUTO
            : Characteristic.TargetAirPurifierState.MANUAL);
        this.purifierService.updateCharacteristic(Characteristic.RotationSpeed, mapped.rotationSpeed);
        this.airQualityService.updateCharacteristic(Characteristic.AirQuality, mapped.airQualityLevel);
        this.airQualityService.updateCharacteristic(Characteristic.PM2_5Density, mapped.pm25);
        this.airQualityService.updateCharacteristic(Characteristic.StatusFault, mapped.errorCode && mapped.errorCode > 0
            ? Characteristic.StatusFault.GENERAL_FAULT
            : Characteristic.StatusFault.NO_FAULT);
        if (this.filterService) {
            this.filterService.updateCharacteristic(Characteristic.FilterLifeLevel, mapped.filterLifeLevel);
            this.filterService.updateCharacteristic(Characteristic.FilterChangeIndication, mapped.filterChangeNeeded
                ? Characteristic.FilterChangeIndication.CHANGE_FILTER
                : Characteristic.FilterChangeIndication.FILTER_OK);
        }
        if (this.beepService && mapped.beepOn !== undefined) {
            this.beepService.updateCharacteristic(Characteristic.On, mapped.beepOn);
        }
        if (this.lightService && mapped.lightOn !== undefined) {
            this.lightService.updateCharacteristic(Characteristic.On, mapped.lightOn);
        }
    }
    getCurrentAirPurifierState() {
        const { Characteristic } = this.api.hap;
        if (!this.mappedState.active) {
            return Characteristic.CurrentAirPurifierState.INACTIVE;
        }
        return Characteristic.CurrentAirPurifierState.PURIFYING_AIR;
    }
    async handleSetActive(value) {
        const targetOn = Number(value) === this.api.hap.Characteristic.Active.ACTIVE;
        if (targetOn === this.mappedState.active && Object.keys(this.rawReported).length > 0) {
            return;
        }
        const command = buildPowerCommand(this.rawReported, targetOn);
        this.mappedState.active = targetOn;
        if (!targetOn) {
            this.mappedState.rotationSpeed = 0;
        }
        this.pushCharacteristicsToHomeKit(this.mappedState);
        await this.sendControlSafely(command, `Power=${targetOn ? 'EIN' : 'AUS'}`);
    }
    async handleSetTargetState(value) {
        const isAuto = Number(value) === this.api.hap.Characteristic.TargetAirPurifierState.AUTO;
        const command = buildTargetModeCommand(this.rawReported, isAuto, this.lastManualFanLevel, this.learnedAutoMode);
        this.mappedState.active = true;
        this.mappedState.isAuto = isAuto;
        this.pushCharacteristicsToHomeKit(this.mappedState);
        await this.sendControlSafely(command, `Modus=${isAuto ? 'Auto' : 'Manuell'}`);
    }
    async handleSetRotationSpeed(value) {
        const speed = Math.max(0, Math.min(100, Number(value) || 0));
        const command = buildFanSpeedCommand(this.rawReported, speed);
        if (speed <= 0) {
            this.mappedState.active = false;
            this.mappedState.rotationSpeed = 0;
        }
        else {
            const level = speed <= 25 ? 's' : speed <= 50 ? '1' : speed <= 75 ? '2' : 't';
            this.lastManualFanLevel = level;
            this.mappedState.active = true;
            this.mappedState.isAuto = false;
            this.mappedState.fanLevel = level;
            this.mappedState.rotationSpeed =
                level === 's' ? 25 : level === '1' ? 50 : level === '2' ? 75 : 100;
        }
        this.pushCharacteristicsToHomeKit(this.mappedState);
        await this.sendControlSafely(command, `Lüfterstufe=${speed}%`);
    }
    async handleSetBeep(value) {
        const on = Boolean(value);
        const plan = buildBeepCommand(this.rawReported, on, this.deviceConfig.beepKey);
        if (!plan.supportedInStatus) {
            this.log.debug(`[${this.deviceConfig.name}] Sende Tastenton-Befehl (${plan.resolvedKey}=${String(plan.payload[plan.resolvedKey])}), obwohl der Key in /sys/dev/status bisher nicht erschien.`);
        }
        this.mappedState.beepOn = on;
        this.pendingBeepVerification = { key: plan.resolvedKey, expected: on };
        try {
            await this.client.sendControl(plan.payload);
            this.scheduleVerificationPoll();
        }
        catch (error) {
            // Optionaler Switch darf Hauptsteuerung oder Apple Home niemals blockieren
            this.log.debug(`[${this.deviceConfig.name}] Tastenton-Befehl (${plan.resolvedKey}) fehlgeschlagen/ignoriert: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    async handleSetLight(value) {
        const on = Boolean(value);
        const plan = buildLightCommand(this.rawReported, on, this.deviceConfig.lightKey, this.deviceConfig.lightBrightness);
        if (!plan.supportedInStatus) {
            this.log.debug(`[${this.deviceConfig.name}] Sende Display-Licht-Befehl (${plan.resolvedKey}=${String(plan.payload[plan.resolvedKey])}), obwohl der Key in /sys/dev/status bisher nicht erschien.`);
        }
        this.mappedState.lightOn = on;
        this.pendingLightVerification = { key: plan.resolvedKey, expected: on };
        try {
            await this.client.sendControl(plan.payload);
            this.scheduleVerificationPoll();
        }
        catch (error) {
            this.log.debug(`[${this.deviceConfig.name}] Display-Licht-Befehl (${plan.resolvedKey}) fehlgeschlagen/ignoriert: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    async sendControlSafely(desired, label) {
        try {
            this.log.debug(`[${this.deviceConfig.name}] Sende Control (${label}): ${JSON.stringify(desired)}`);
            await this.client.sendControl(desired);
            this.consecutiveFailures = 0;
            this.scheduleVerificationPoll();
        }
        catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            this.log.warn(`[${this.deviceConfig.name}] Steuerung (${label}) fehlgeschlagen: ${msg}`);
        }
    }
    scheduleVerificationPoll() {
        if (this.disposed) {
            return;
        }
        if (this.verifyTimer) {
            clearTimeout(this.verifyTimer);
        }
        this.verifyTimer = setTimeout(() => {
            void this.pollOnce();
        }, 650);
    }
}
//# sourceMappingURL=platformAccessory.js.map