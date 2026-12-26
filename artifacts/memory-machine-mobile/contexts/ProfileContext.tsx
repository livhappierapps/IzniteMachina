import { useAuth } from "@clerk/expo";
import AsyncStorage from "@react-native-async-storage/async-storage";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

import type { Profile } from "@workspace/api-client-react";

interface ProfileContextValue {
  activeProfile: Profile | null;
  setActiveProfile: (profile: Profile | null) => void;
  activeProfileId: number | undefined;
  storedProfileId: number | null;
  /** False until the last-used profile has been read from storage. */
  storedProfileLoaded: boolean;
}

const ProfileContext = createContext<ProfileContextValue>({
  activeProfile: null,
  setActiveProfile: () => {},
  activeProfileId: undefined,
  storedProfileId: null,
  storedProfileLoaded: false,
});

const STORAGE_KEY = "mm_active_profile_id";

export function ProfileProvider({ children }: { children: React.ReactNode }) {
  const { userId } = useAuth();
  // Tagged with its owner so one account's profile is never used by the next.
  const [active, setActive] = useState<{ owner: string; profile: Profile } | null>(null);
  const [storedId, setStoredId] = useState<number | null>(null);
  const [storedLoaded, setStoredLoaded] = useState(false);

  const activeProfile = active && active.owner === userId ? active.profile : null;

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((val) => {
        if (val) setStoredId(Number(val));
      })
      .catch(() => {})
      .finally(() => setStoredLoaded(true));
  }, []);

  const setActiveProfile = useCallback((profile: Profile | null) => {
    if (profile && !userId) return;
    setActive(profile && userId ? { owner: userId, profile } : null);
    if (profile) {
      AsyncStorage.setItem(STORAGE_KEY, String(profile.id)).catch(() => {});
      setStoredId(profile.id);
    } else {
      AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
      setStoredId(null);
    }
  }, [userId]);

  return (
    <ProfileContext.Provider
      value={{
        activeProfile,
        setActiveProfile,
        activeProfileId: activeProfile?.id,
        storedProfileId: storedId,
        storedProfileLoaded: storedLoaded,
      }}
    >
      {children}
    </ProfileContext.Provider>
  );
}

export function useProfile() {
  return useContext(ProfileContext);
}
