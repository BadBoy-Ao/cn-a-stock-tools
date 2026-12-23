import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { findWorkspaceForPath, getWorkspaceRoutes, platformWorkspaces, type PlatformIconKey, type PlatformWorkspace } from "@ayf/platform";
import {
  ArrowLeftRight,
  Camera,
  ChevronDown,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  PanelsTopLeft,
  PlusCircle,
  ShieldCheck,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api, jsonBody } from "./api";

const DashboardPage = lazy(() => import("./pages/DashboardPage").then((module) => ({ default: module.DashboardPage })));
const ImageStudioPage = lazy(() => import("./pages/ImageStudioPage").then((module) => ({ default: module.ImageStudioPage })));
const ImportPage = lazy(() => import("./pages/ImportPage").then((module) => ({ default: module.ImportPage })));
const LedgerPage = lazy(() => import("./pages/LedgerPage").then((module) => ({ default: module.LedgerPage })));
const SnapshotPage = lazy(() => import("./pages/SnapshotPage").then((module) => ({ default: module.SnapshotPage })));

interface Session {
  authenticated: boolean;
  username: string | null;
}

const iconMap: Record<PlatformIconKey, LucideIcon> = {
  "wallet-cards": WalletCards,
  "layout-dashboard": LayoutDashboard,
  "plus-circle": PlusCircle,
  "arrow-left-right": ArrowLeftRight,
  "file-spreadsheet": FileSpreadsheet,
  "panels-top-left": PanelsTopLeft,
  image: Camera,
};

export function App() {
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const activeWorkspace = findWorkspaceForPath(location.pathname);
  const navigation = getWorkspaceRoutes(activeWorkspace);
  const session = useQuery({
    queryKey: ["session"],
    queryFn: () => api<Session>("/api/v1/auth/session"),
  });
  const logout = useMutation({
    mutationFn: () => api<Session>("/api/v1/auth/session", { method: "DELETE" }),
    onSuccess: () => queryClient.setQueryData(["session"], { authenticated: false, username: null }),
  });

  if (session.isLoading) return <AppLoading />;
  if (!session.data?.authenticated) return <LoginScreen />;

  return (
    <div className="app-layout">
      <aside className="sidebar">
        <div className="brand-lockup">
          <span className="brand-mark"><WalletCards size={20} /></span>
          <div>
            <strong>Web Tools</strong>
            <span>Everything</span>
          </div>
        </div>

        <WorkspaceSwitcher
          activeWorkspace={activeWorkspace}
          onSelect={(workspace) => navigate(workspace.defaultRoute)}
        />

        <nav className="primary-nav" aria-label="主要导航">
          {navigation.map(({ route, label, iconKey, end }) => {
            const Icon = iconMap[iconKey];
            return (
            <NavLink key={route} to={route} end={end} title={label}>
              <Icon size={18} />
              <span>{label}</span>
            </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="session-user">
            <ShieldCheck size={16} />
            <span>{session.data.username}</span>
          </div>
          <button className="icon-button" type="button" onClick={() => logout.mutate()} title="退出登录" aria-label="退出登录">
            <LogOut size={18} />
          </button>
        </div>
      </aside>

      <main className="main-content">
        <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/snapshots" element={<SnapshotPage />} />
            <Route path="/ledger" element={<LedgerPage />} />
            <Route path="/imports" element={<ImportPage />} />
            <Route path="/tools/image-studio" element={<ImageStudioPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

function WorkspaceSwitcher({
  activeWorkspace,
  onSelect,
}: {
  activeWorkspace: PlatformWorkspace;
  onSelect: (workspace: PlatformWorkspace) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const ActiveIcon = iconMap[activeWorkspace.iconKey];

  useEffect(() => {
    if (!open) return;
    function closeOnOutsideClick(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div className="workspace-switcher" ref={rootRef}>
      <button
        className="workspace-trigger"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <ActiveIcon size={17} />
        <span>{activeWorkspace.label}</span>
        <ChevronDown className={open ? "rotated" : ""} size={16} />
      </button>
      {open && (
        <div className="workspace-menu" role="menu" aria-label="切换工作区">
          {platformWorkspaces.map((workspace) => {
            const Icon = iconMap[workspace.iconKey];
            const active = workspace.id === activeWorkspace.id;
            return (
              <button
                className={active ? "workspace-option active" : "workspace-option"}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                key={workspace.id}
                onClick={() => {
                  setOpen(false);
                  onSelect(workspace);
                }}
              >
                <Icon size={17} />
                <span>{workspace.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function LoginScreen() {
  const queryClient = useQueryClient();
  const [username, setUsername] = useState("ayf");
  const [password, setPassword] = useState("");
  const login = useMutation({
    mutationFn: () => api<Session>("/api/v1/auth/session", {
      method: "POST",
      ...jsonBody({ username, password }),
    }),
    onSuccess: (value) => queryClient.setQueryData(["session"], value),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    login.mutate();
  }

  return (
    <div className="login-shell">
      <section className="login-identity">
        <span className="brand-mark large"><WalletCards size={28} /></span>
        <div>
          <p>Web Tools Everything</p>
          <h1>个人资产工作台</h1>
        </div>
        <span className="login-status"><ShieldCheck size={16} /> 私有数据空间</span>
      </section>
      <form className="login-form" onSubmit={submit}>
        <div className="page-heading compact">
          <h2>登录</h2>
          <p>招商证券账本与个人工具</p>
        </div>
        <label className="field">
          <span>用户名</span>
          <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
        </label>
        <label className="field">
          <span>密码</span>
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required autoFocus />
        </label>
        {login.error && <p className="form-error">{login.error.message}</p>}
        <button className="primary-button full-width" disabled={login.isPending}>
          <ShieldCheck size={18} />
          {login.isPending ? "验证中" : "进入工作台"}
        </button>
      </form>
    </div>
  );
}

function AppLoading() {
  return (
    <div className="loading-screen" role="status">
      <span className="loading-bar" />
      <span>正在加载工作台</span>
    </div>
  );
}

function PageLoading() {
  return (
    <div className="page-loading" role="status">
      <span className="loading-bar" />
      <span>正在加载页面</span>
    </div>
  );
}
