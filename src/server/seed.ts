import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { colleges, roles } from '../db/schema.ts';

let baselineSeeded = false;

const CANONICAL_ROLES: Array<{
  code: 'ADMIN' | 'DRIVER' | 'STUDENT' | 'PARENT';
  name: string;
  description: string;
}> = [
  {
    code: 'ADMIN',
    name: 'Transport Admin',
    description: 'College fleet, route, onboarding approval, and CSV import administrator',
  },
  {
    code: 'DRIVER',
    name: 'Bus Driver',
    description: 'Assigned bus driver operating live trips via phone GPS',
  },
  {
    code: 'STUDENT',
    name: 'Student',
    description: 'Enrolled student eligible for route pass and permanent QR boarding',
  },
  {
    code: 'PARENT',
    name: 'Parent / Guardian',
    description: 'Verified parent or guardian receiving trip and boarding alerts',
  },
];

/**
 * Lazily ensures canonical RBAC roles and a default Hyderabad college exist.
 * Never called at module load time; safe for concurrent requests.
 */
export async function ensureBaselineSeed(): Promise<void> {
  if (baselineSeeded) return;

  try {
    for (const role of CANONICAL_ROLES) {
      await db
        .insert(roles)
        .values(role)
        .onConflictDoNothing({ target: roles.code });
    }

    const existingCollege = await db
      .select({ id: colleges.id })
      .from(colleges)
      .where(eq(colleges.code, 'CBIT'))
      .limit(1);

    if (existingCollege.length === 0) {
      await db
        .insert(colleges)
        .values({
          code: 'CBIT',
          name: 'Chaitanya Bharathi Institute of Technology',
          localizedNames: {
            en: 'Chaitanya Bharathi Institute of Technology',
            te: 'చైతన్య భారతి ఇన్‌స్టిట్యూట్ ఆఫ్ టెక్నాలజీ',
            hi: 'चैतन्य भारती इंस्टीट्यूट ऑफ टेक्नोलॉजी',
          },
          timezone: 'Asia/Kolkata',
          campusLat: '17.391973',
          campusLng: '78.319364',
          defaultProximityRadiusM: 150,
          requireBoardingProximity: false,
        })
        .onConflictDoNothing({ target: colleges.code });
    }

    baselineSeeded = true;
  } catch (error) {
    console.error('Baseline seed check failed:', error);
    throw new Error('Failed to verify baseline transport configuration.', { cause: error });
  }
}
