import type { API } from 'homebridge';
import { PhilipsAC0850Platform } from './platform.js';
import { PLATFORM_NAME } from './settings.js';

export default (api: API): void => {
  api.registerPlatform(PLATFORM_NAME, PhilipsAC0850Platform);
};
