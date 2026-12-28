import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  auth,
  googleProvider,
  syncUserProfileToFirestore,
} from '../lib/firebase.ts';
import { fetchJsonSafe } from '../lib/api.ts';
import type { HfAuthStatus, ZeroGpuSpaceInfo } from '../types.ts';

interface AuthContextValue {
  authReady: boolean;
  user: User | null;
  signingIn: boolean;
  authError: string | null;
  hfAuth: HfAuthStatus;
  zeroGpuSpaces: ZeroGpuSpaceInfo[];
  loadingHfStatus: boolean;
  hfConnecting: boolean;
  hfError: string | null;
  signInWithGoogle: () => Promise<User | null>;
  signOutUser: () => Promise<void>;
  getFreshToken: () => Promise<string | null>;
  refreshHfStatus: () => Promise<void>;
  connectHuggingFace: () => Promise<void>;
  disconnectHuggingFace: () => Promise<void>;
  clearAuthError: () => void;
  clearHfError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [hfAuth, setHfAuth] = useState<HfAuthStatus>({
    oauthConfigured: false,
    connected: false,
  });
  const [zeroGpuSpaces, setZeroGpuSpaces] = useState<ZeroGpuSpaceInfo[]>([]);
  const [loadingHfStatus, setLoadingHfStatus] = useState(false);
  const [hfConnecting, setHfConnecting] = useState(false);
  const [hfError, setHfError] = useState<string | null>(null);

  const popupPollRef = useRef<number | null>(null);
  const popupRef = useRef<Window | null>(null);

  const getFreshToken = useCallback(async (): Promise<string | null> => {
    const current = auth.currentUser;
    if (!current) return null;
    try {
      return await current.getIdToken();
    } catch {
      return null;
    }
  }, []);

  const refreshHfStatus = useCallback(async () => {
    setLoadingHfStatus(true);
    try {
      const status = await fetchJsonSafe<HfAuthStatus>('/api/hf/auth/status');
      setHfAuth(status);
    } catch {
      // Keep previous status if transient error
    } finally {
      setLoadingHfStatus(false);
    }
  }, []);

  useEffect(() => {
    void refreshHfStatus();
    void fetchJsonSafe<{
      oauthConfigured?: boolean;
      spaces?: ZeroGpuSpaceInfo[];
    }>('/api/hf/spaces')
      .then((res) => {
        if (Array.isArray(res.spaces)) {
          setZeroGpuSpaces(res.spaces);
        }
      })
      .catch(() => undefined);
  }, [refreshHfStatus]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);

      if (firebaseUser) {
        void syncUserProfileToFirestore(firebaseUser).catch((err) => {
          console.error('Profile sync failed:', err);
        });
      }
    });
    return unsubscribe;
  }, []);

  // Listen for OAuth completion messages from same-origin callback popup
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; error?: string } | null;
      if (!data || typeof data.type !== 'string') return;

      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        if (popupPollRef.current) {
          window.clearInterval(popupPollRef.current);
          popupPollRef.current = null;
        }
        popupRef.current = null;
        setHfConnecting(false);
        setHfError(null);
        void refreshHfStatus();
      } else if (data.type === 'OAUTH_AUTH_ERROR') {
        if (popupPollRef.current) {
          window.clearInterval(popupPollRef.current);
          popupPollRef.current = null;
        }
        popupRef.current = null;
        setHfConnecting(false);
        setHfError(data.error || 'Hugging Face sign-in was not completed.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      if (popupPollRef.current) {
        window.clearInterval(popupPollRef.current);
        popupPollRef.current = null;
      }
    };
  }, [refreshHfStatus]);

  const connectHuggingFace = useCallback(async () => {
    setHfError(null);
    setHfConnecting(true);
    try {
      const { url } = await fetchJsonSafe<{ url: string }>('/api/hf/auth/url');
      const popup = window.open(
        url,
        'hf_oauth_popup',
        'width=600,height=720,scrollbars=yes,resizable=yes'
      );

      if (!popup || popup.closed) {
        setHfConnecting(false);
        setHfError(
          'Pop-up window was blocked by your browser. Please allow pop-ups for this site and click Connect Hugging Face again.'
        );
        return;
      }

      popupRef.current = popup;
      if (popupPollRef.current) {
        window.clearInterval(popupPollRef.current);
      }
      popupPollRef.current = window.setInterval(() => {
        if (!popupRef.current || popupRef.current.closed) {
          if (popupPollRef.current) {
            window.clearInterval(popupPollRef.current);
            popupPollRef.current = null;
          }
          popupRef.current = null;
          setHfConnecting(false);
          void refreshHfStatus();
        }
      }, 500);
    } catch (err) {
      setHfConnecting(false);
      setHfError(
        err instanceof Error ? err.message : 'Unable to start Hugging Face sign-in.'
      );
    }
  }, [refreshHfStatus]);

  const disconnectHuggingFace = useCallback(async () => {
    setHfError(null);
    try {
      await fetchJsonSafe<{ ok: boolean }>('/api/hf/auth/logout', {
        method: 'POST',
      });
      await refreshHfStatus();
    } catch (err) {
      setHfError(
        err instanceof Error ? err.message : 'Unable to disconnect Hugging Face account.'
      );
    }
  }, [refreshHfStatus]);

  const signInWithGoogle = useCallback(async (): Promise<User | null> => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      if (result.user) {
        void syncUserProfileToFirestore(result.user).catch(() => undefined);
      }
      return result.user;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
      setAuthError(msg);
      return null;
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);
  const clearHfError = useCallback(() => setHfError(null), []);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        user,
        signingIn,
        authError,
        hfAuth,
        zeroGpuSpaces,
        loadingHfStatus,
        hfConnecting,
        hfError,
        signInWithGoogle,
        signOutUser,
        getFreshToken,
        refreshHfStatus,
        connectHuggingFace,
        disconnectHuggingFace,
        clearAuthError,
        clearHfError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
