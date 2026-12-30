import { describe, expect, it } from 'vitest';
import { getEnvConfig, readJamendoClientId } from '../src/utils/env';

describe('env configuration', () => {
  it('treats empty and placeholder Jamendo client IDs as unconfigured', () => {
    expect(readJamendoClientId('')).toBeUndefined();
    expect(readJamendoClientId('   ')).toBeUndefined();
    expect(readJamendoClientId('YOUR_JAMENDO_CLIENT_ID')).toBeUndefined();
    expect(readJamendoClientId('your_jamendo_client_id')).toBeUndefined();
    expect(readJamendoClientId('REPLACE_ME')).toBeUndefined();
  });

  it('returns trimmed client ID when configured', () => {
    expect(readJamendoClientId('  abc12345  ')).toBe('abc12345');
  });

  it('builds AppEnvConfig safely from overrides', () => {
    expect(getEnvConfig({ jamendoClientId: '' })).toEqual({
      jamendoClientId: undefined,
      isJamendoConfigured: false,
    });
    expect(getEnvConfig({ jamendoClientId: 'demo-client-id' })).toEqual({
      jamendoClientId: 'demo-client-id',
      isJamendoConfigured: true,
    });
  });
});
