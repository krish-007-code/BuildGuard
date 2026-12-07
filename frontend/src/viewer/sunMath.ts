import * as THREE from 'three';

export interface SunAngles {
  azimuthDeg: number;
  elevationDeg: number;
  direction: THREE.Vector3;
}

/**
 * Computes approximate solar azimuth and elevation from date, local time (minutes),
 * latitude, and longitude so sun shadows and sky respond realistically.
 */
export function computeSunPosition(
  dateStr: string,
  timeMinutes: number,
  latitudeDeg: number,
  longitudeDeg: number,
  distance = 80
): SunAngles {
  const date = dateStr ? new Date(`${dateStr}T12:00:00Z`) : new Date();
  const startOfYear = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const dayOfYear = Math.max(
    1,
    Math.floor((date.getTime() - startOfYear.getTime()) / 86400000) + 1
  );

  const declRad = ((23.44 * Math.PI) / 180) * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81));
  const latRad = (latitudeDeg * Math.PI) / 180;

  const localHours = timeMinutes / 60;
  const solarOffsetHours = (longitudeDeg % 15) / 15;
  const hourAngleRad = ((localHours + solarOffsetHours - 12) * 15 * Math.PI) / 180;

  const sinElev =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngleRad);
  const elevRad = Math.asin(Math.max(-1, Math.min(1, sinElev)));

  const cosAz =
    (Math.sin(declRad) - Math.sin(latRad) * Math.sin(elevRad)) /
    (Math.cos(latRad) * Math.cos(elevRad) + 1e-6);
  let azRad = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (hourAngleRad > 0) azRad = 2 * Math.PI - azRad;

  const clampedElev = Math.max(0.08, elevRad);
  const horizontal = Math.cos(clampedElev) * distance;
  const x = horizontal * Math.sin(azRad);
  const y = Math.sin(clampedElev) * distance;
  const z = -horizontal * Math.cos(azRad);

  return {
    azimuthDeg: Math.round((azRad * 180) / Math.PI),
    elevationDeg: Math.round((elevRad * 180) / Math.PI),
    direction: new THREE.Vector3(x, y, z),
  };
}
