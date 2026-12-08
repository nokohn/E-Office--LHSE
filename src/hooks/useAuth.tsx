import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, setAuthToken } from '../services/api.ts';
import type {
  Department,
  ModuleKey,
  NotificationItem,
  Office,
  PermissionAction,
  PermissionMatrix,
  SecurityPolicy,
  User,
} from '../types/index.ts';
import { useI18n } from '../i18n/index.tsx';

interface AuthContextValue {
  user: User | null;
  permissions: PermissionMatrix[User['role']] | null;
  permissionMatrix: PermissionMatrix | null;
  securityPolicy: SecurityPolicy | null;
  offices: Office[];
  departments: Department[];
  directoryUsers: User[];
  notifications: NotificationItem[];
  unreadCount: number;
  aiEnabled: boolean;
  setAiEnabled: (v: boolean) => void;
  liveVersion: number;
  idleWarningSeconds: number | null;
  staySignedIn: () => void;
  hasPerm: (module: ModuleKey, action: PermissionAction) => boolean;
  completeLogin: (token: string, user: User) => Promise<void>;
  refreshOrgAndNotifs: () => Promise<void>;
  signOut: () => Promise<void>;
  setUser: React.Dispatch<React.SetStateAction<User | null>>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { setLang } = useI18n();
  const [user, setUser] = useState<User | null>(null);
  const [permissions, setPermissions] = useState<PermissionMatrix[User['role']] | null>(null);
  const [permissionMatrix, setPermissionMatrix] = useState<PermissionMatrix | null>(null);
  const [securityPolicy, setSecurityPolicy] = useState<SecurityPolicy | null>(null);
  const [offices, setOffices] = useState<Office[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [directoryUsers, setDirectoryUsers] = useState<User[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [liveVersion, setLiveVersion] = useState(0);
  const [idleWarningSeconds, setIdleWarningSeconds] = useState<number | null>(null);
  const [aiEnabled, setAiEnabledState] = useState<boolean>(() => {
    return typeof window !== 'undefined'
      ? window.localStorage.getItem('llhse_ai_enabled') !== 'false'
      : true;
  });

  const lastActivityRef = useRef<number>(Date.now());

  const setAiEnabled = (v: boolean) => {
    setAiEnabledState(v);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('llhse_ai_enabled', String(v));
    }
  };

  const refreshOrgAndNotifs = useCallback(async () => {
    try {
      const [meData, orgData, notifData] = await Promise.all([
        api.me(),
        api.getOrg(),
        api.getNotifications(),
      ]);
      setUser(meData.user);
      setPermissions(meData.permissions);
      setSecurityPolicy(meData.securityPolicy);
      setOffices(orgData.offices);
      setDepartments(orgData.departments);
      setDirectoryUsers(orgData.users);
      setPermissionMatrix(orgData.permissionMatrix);
      setNotifications(notifData.items);
      setUnreadCount(notifData.unreadCount);
    } catch {
      // ignore if signed out
    }
  }, []);

  const completeLogin = useCallback(
    async (token: string, loggedUser: User) => {
      setAuthToken(token);
      setUser(loggedUser);
      setLang(loggedUser.preferredLanguage || 'en');
      lastActivityRef.current = Date.now();
      setIdleWarningSeconds(null);
      await refreshOrgAndNotifs();
    },
    [refreshOrgAndNotifs, setLang]
  );

  const signOut = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setPermissions(null);
    setNotifications([]);
    setUnreadCount(0);
    setIdleWarningSeconds(null);
  }, []);

  const staySignedIn = useCallback(() => {
    lastActivityRef.current = Date.now();
    setIdleWarningSeconds(null);
    api.heartbeat().catch(() => {});
  }, []);

  // Real-time SSE listener
  useEffect(() => {
    if (!user) return;
    let es: EventSource | null = null;
    let cancelled = false;

    api
      .getSseTicket()
      .then(({ ticket }) => {
        if (cancelled) return;
        es = new EventSource(`/api/events?ticket=${encodeURIComponent(ticket)}`);
        es.addEventListener('notification', () => {
          api.getNotifications().then((d) => {
            setNotifications(d.items);
            setUnreadCount(d.unreadCount);
          }).catch(() => {});
          setLiveVersion((v) => v + 1);
        });
        es.addEventListener('documents_changed', () => {
          setLiveVersion((v) => v + 1);
        });
        es.addEventListener('login_event', () => {
          setLiveVersion((v) => v + 1);
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      es?.close();
    };
  }, [user?.id]);

  // 15-minute Idle Timeout with 60-second warning modal
  useEffect(() => {
    if (!user) return;
    const timeoutMs = (securityPolicy?.idleTimeoutMinutes || 15) * 60_000;
    const warnBeforeMs = 60_000;

    const bump = () => {
      if (idleWarningSeconds === null) {
        lastActivityRef.current = Date.now();
      }
    };
    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, bump, { passive: true }));

    const interval = setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const remaining = timeoutMs - elapsed;
      if (remaining <= 0) {
        signOut();
      } else if (remaining <= warnBeforeMs) {
        setIdleWarningSeconds(Math.ceil(remaining / 1000));
      } else if (idleWarningSeconds !== null) {
        setIdleWarningSeconds(null);
      }
    }, 1000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bump));
      clearInterval(interval);
    };
  }, [user, securityPolicy?.idleTimeoutMinutes, idleWarningSeconds, signOut]);

  const hasPerm = useCallback(
    (module: ModuleKey, action: PermissionAction) => {
      if (!permissions) return false;
      return permissions[module]?.includes(action) ?? false;
    },
    [permissions]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        permissions,
        permissionMatrix,
        securityPolicy,
        offices,
        departments,
        directoryUsers,
        notifications,
        unreadCount,
        aiEnabled,
        setAiEnabled,
        liveVersion,
        idleWarningSeconds,
        staySignedIn,
        hasPerm,
        completeLogin,
        refreshOrgAndNotifs,
        signOut,
        setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
