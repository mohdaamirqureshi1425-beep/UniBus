export const DEFAULT_BOARDING_GRACE_MINUTES = 7;

export interface StopBoardingWindow {
  expectedStopAt: Date;
  windowEndAt: Date;
  graceMinutes: number;
}

export function resolveBoardingGraceMinutes(
  routeOverride: number | null | undefined,
  collegeDefault: number | null | undefined
): number {
  const candidate = routeOverride ?? collegeDefault ?? DEFAULT_BOARDING_GRACE_MINUTES;
  if (!Number.isFinite(candidate)) return DEFAULT_BOARDING_GRACE_MINUTES;
  return Math.max(1, Math.min(60, Math.round(candidate)));
}

/**
 * Computes the expected scheduled arrival/departure instant at a stop and the
 * closing time of the boarding window (expectedStopAt + graceMinutes).
 * Always calculated in UTC epoch milliseconds anchored from scheduledStartAt (Asia/Kolkata).
 */
export function computeStopBoardingWindow(input: {
  scheduledStartAt: Date | string;
  stopOffsetMinutes: number | null | undefined;
  graceMinutes: number;
}): StopBoardingWindow {
  const startMs =
    typeof input.scheduledStartAt === 'string'
      ? Date.parse(input.scheduledStartAt)
      : input.scheduledStartAt.getTime();
  const safeOffsetMin = Math.max(0, Math.round(input.stopOffsetMinutes ?? 0));
  const safeGraceMin = Math.max(1, Math.min(60, Math.round(input.graceMinutes)));

  const expectedStopAt = new Date(startMs + safeOffsetMin * 60_000);
  const windowEndAt = new Date(expectedStopAt.getTime() + safeGraceMin * 60_000);

  return {
    expectedStopAt,
    windowEndAt,
    graceMinutes: safeGraceMin,
  };
}

export interface NotBoardedEligibilityInput {
  tripStatus: string;
  direction: string;
  currentStopOrder: number | null | undefined;
  studentStopOrder: number | null | undefined;
  isPickupAllowed?: boolean | null;
  expectedWindowEndAt: Date;
  now?: Date;
}

/**
 * Strict guard ensuring "not-boarded" alerts NEVER fire at trip start or before
 * the bus has actually left the child's stop + grace window.
 */
export function shouldFireNotBoardedAlert(input: NotBoardedEligibilityInput): boolean {
  if (input.tripStatus !== 'ACTIVE' && input.tripStatus !== 'COMPLETED') {
    return false;
  }

  // Only fire for pickup-relevant direction/stop:
  // Morning trips (`TO_CAMPUS`) always monitor pickup stops; return trips (`FROM_CAMPUS`)
  // only monitor stops explicitly marked as pickup-allowed when relevant.
  if (input.direction !== 'TO_CAMPUS' && input.isPickupAllowed !== true) {
    return false;
  }

  if (input.isPickupAllowed === false) {
    return false;
  }

  if (!input.studentStopOrder || input.studentStopOrder < 1) {
    return false;
  }

  const nowMs = (input.now ?? new Date()).getTime();
  if (nowMs <= input.expectedWindowEndAt.getTime()) {
    return false;
  }

  // Never fire at trip start when bus has not passed the student's stop yet
  if (input.tripStatus === 'ACTIVE') {
    const currentStop = input.currentStopOrder ?? 0;
    if (currentStop <= input.studentStopOrder) {
      return false;
    }
  }

  return true;
}
