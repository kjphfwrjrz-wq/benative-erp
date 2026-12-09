import { trpc } from "@/lib/trpc";
import { goToLogin } from "@/const";
import { useCallback } from "react";

/**
 * One shared account: `user` is the same for everyone signed in with the team
 * password, so nothing here identifies a person.
 */
export function useAuth() {
  const utils = trpc.useUtils();
  const meQuery = trpc.auth.me.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const logoutMutation = trpc.auth.logout.useMutation();

  const logout = useCallback(async () => {
    try {
      await logoutMutation.mutateAsync();
    } catch {
      // Signing out is best effort; the login screen clears the cookie again.
    }
    utils.auth.me.setData(undefined, null);
    goToLogin();
  }, [logoutMutation, utils]);

  return {
    user: meQuery.data ?? null,
    loading: meQuery.isLoading,
    isAuthenticated: Boolean(meQuery.data),
    refresh: () => meQuery.refetch(),
    logout,
  };
}
