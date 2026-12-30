const PLACEHOLDER_JAMENDO_VALUES = new Set([
  '',
  'YOUR_JAMENDO_CLIENT_ID',
  'your_jamendo_client_id',
  'REPLACE_ME',
]);

export interface AppEnvConfig {
  /** Public browser configuration (NOT a secret). Undefined when unset or placeholder. */
  jamendoClientId?: string;
  isJamendoConfigured: boolean;
}

export function readJamendoClientId(rawValue?: string): string | undefined {
  const candidate = (rawValue ?? import.meta.env.VITE_JAMENDO_CLIENT_ID ?? '').trim();
  if (!candidate || PLACEHOLDER_JAMENDO_VALUES.has(candidate)) {
    return undefined;
  }
  return candidate;
}

export function getEnvConfig(overrides?: { jamendoClientId?: string }): AppEnvConfig {
  const jamendoClientId =
    overrides && 'jamendoClientId' in overrides
      ? readJamendoClientId(overrides.jamendoClientId)
      : readJamendoClientId();

  return {
    jamendoClientId,
    isJamendoConfigured: Boolean(jamendoClientId),
  };
}
