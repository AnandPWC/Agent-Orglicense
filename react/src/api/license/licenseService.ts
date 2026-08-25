import { createDataSDK } from '@salesforce/platform-sdk';

/** Seat counts for one approved license type. */
export interface LicenseCapacity {
  readonly name: string;
  readonly total: number;
  readonly used: number;
  readonly remaining: number;
}

/**
 * Fetches seat counts for the approved license types.
 *
 * UserLicense is a setup object, and querying it needs View Setup and
 * Configuration — a permission no site user should hold. The Apex endpoint
 * reads it in system mode behind a custom-permission check and returns only an
 * allowlisted summary, so this goes through Apex rather than the Data SDK.
 *
 * @returns One row per approved active license type, ordered by name.
 */
export async function fetchOrgLicenses(): Promise<LicenseCapacity[]> {
  const sdk = await createDataSDK();
  const response = await sdk.fetch!('/services/apexrest/org/licenses', {
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as LicenseCapacity[];
}
