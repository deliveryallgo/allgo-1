import { ALL_PLATFORM_ROLES } from '@org/constants';
import { eq, getDb, platformStaffProfiles, sql, user } from '@org/database';
import { normalizePhoneNumber } from '@org/utils';

export async function findAuthorizedPlatformAdminPhone(phone: string): Promise<string | null> {
  const normalizedPhone = normalizePhoneNumber(phone);
  if (!/^\d{10}$/.test(normalizedPhone)) {
    return null;
  }

  const db = getDb();
  const candidates = await db
    .select({
      phoneNumber: user.phoneNumber,
      role: user.role,
      banned: user.banned,
      staffStatus: platformStaffProfiles.status,
    })
    .from(user)
    .leftJoin(platformStaffProfiles, eq(platformStaffProfiles.userId, user.id))
    .where(
      sql`right(regexp_replace(${user.phoneNumber}, '[^0-9]', '', 'g'), 10) = ${normalizedPhone}`,
    )
    .limit(10);

  const authorized = candidates.filter(
    (candidate) =>
      !candidate.banned &&
      (candidate.staffStatus === 'active' ||
        Boolean(
          candidate.role && (ALL_PLATFORM_ROLES as readonly string[]).includes(candidate.role),
        )),
  );
  if (authorized.length !== 1) {
    return null;
  }

  return authorized[0].phoneNumber;
}
