// Keeps each signed-in account inside its own part of the app.
// The customer, rider and farmer parts share some page addresses (/home,
// /profile). Opening such an address directly, or refreshing the page in a
// browser, can land on another role's screen. Each part's layout calls this
// hook; when the saved role belongs to another part, it moves the user to
// the same page in their own part, or to their first screen.
import { useEffect } from 'react';
import { usePathname, useRouter } from 'expo-router';
import { getSession } from '@shared/api/client';
import type { AppRole } from '@shared/api/db';
import { startRouteFor } from '@shared/services/authService';

const GROUP: Record<AppRole, string> = { farmer: '/(tabs)', customer: '/(customer)', rider: '/(rider)' };
// settings pages that every role opens (they live in the customer part): never move anyone away from them
const SHARED = ['/profile/language', '/profile/security', '/profile/appearance'];
const SAME_PAGE: Record<AppRole, string[]> = {
  farmer: ['/home', '/profile'],
  customer: ['/home', '/profile', '/profile/verification'],
  rider: ['/home', '/profile', '/profile/verification'],
};

export function useRoleGuard(part: AppRole): void {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    let alive = true;
    (async () => {
      const s = await getSession().catch(() => null);
      const role = s?.role as AppRole | undefined;
      if (!alive || !role || role === part || !(role in GROUP) || SHARED.includes(pathname)) return;
      const start = await startRouteFor(role);
      if (!alive) return;
      const home = `${GROUP[role]}/home`;
      const target = start === home && SAME_PAGE[role].includes(pathname) ? `${GROUP[role]}${pathname}` : start;
      router.replace(target as never);
    })();
    return () => {
      alive = false;
    };
    // only when the part opens; moving between its own pages needs no check
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [part]);
}
