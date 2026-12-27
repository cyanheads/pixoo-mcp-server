/**
 * @fileoverview Numeric Mode values and guidance for failed Pixoo channel reads.
 * @module services/pixoo/device-settings
 */

/** Index in each ordered list is the value on the wire. */
export const HOUR_FORMATS = ['12h', '24h'] as const;
/** TemperatureMode values. */
export const TEMPERATURE_UNITS = ['celsius', 'fahrenheit'] as const;
/** GyrateAngle values, in degrees. */
export const ROTATIONS = [0, 90, 180, 270] as const;

/** Public guidance for a status failure. Never include raw network or device messages. */
export const DEVICE_FAILURE_MESSAGES = {
  no_device_configured:
    'Run pixoo_discover_devices, set PIXOO_IP to the panel address and restart the server.',
  device_unreachable:
    'Check power and network access. Run pixoo_discover_devices and match PIXOO_IP and PIXOO_HARDWARE to the panel.',
  device_http_error:
    'The panel endpoint returned an HTTP error. Check PIXOO_IP and PIXOO_HARDWARE against pixoo_discover_devices.',
  device_rejected:
    'The panel rejected the channel read. Check the panel is ready and supports Channel/GetIndex.',
  device_invalid_response:
    'The reply was not a valid Pixoo response. Run pixoo_discover_devices and check PIXOO_IP and PIXOO_HARDWARE.',
};
