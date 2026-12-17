import { createContext, useContext, useMemo, type ReactNode } from "react";
import { computeUnreadBadges, EMPTY_UNREAD_BADGES, type UnreadBadges } from "./badges";
import { useNotificationsQuery } from "./queries";

/**
 * I pallini delle non lette, disponibili ovunque senza passare props attraverso mezza
 * cornice: il rail (`RailStrip`), la colonna (`AppSidebar`) e il launcher leggono lo stesso
 * contesto.
 *
 * Il default è **vuoto**: i test che montano `AppSidebar`/`RailStrip` da soli non hanno un
 * `QueryClient` e non devono accorgersi di niente (nessun pallino quando non ci sono
 * notifiche è anche il comportamento giusto).
 */
export const UnreadBadgesContext = createContext<UnreadBadges>(EMPTY_UNREAD_BADGES);

export function useUnreadBadges(): UnreadBadges {
  return useContext(UnreadBadgesContext);
}

export function UnreadBadgesProvider({ children }: { children: ReactNode }) {
  const { data } = useNotificationsQuery();
  const value = useMemo(
    () => computeUnreadBadges(data?.notifications ?? []),
    [data],
  );
  return (
    <UnreadBadgesContext.Provider value={value}>
      {children}
    </UnreadBadgesContext.Provider>
  );
}
