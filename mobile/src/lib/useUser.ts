import { useEffect, useState } from 'react';

import { supabase } from './supabase';

/** The signed-in user: id, and whether it is the install's quiet anonymous account. */
export function useUser() {
  const [user, setUser] = useState<{ id: string; anonymous: boolean; email: string | null } | null>(null);
  useEffect(() => {
    const set = (u: { id: string; is_anonymous?: boolean; email?: string | null } | null | undefined) =>
      setUser(u ? { id: u.id, anonymous: !!u.is_anonymous, email: u.email ?? null } : null);
    supabase.auth.getSession().then(({ data }) => set(data.session?.user));
    const { data } = supabase.auth.onAuthStateChange((_e, session) => set(session?.user));
    return () => data.subscription.unsubscribe();
  }, []);
  return user;
}
