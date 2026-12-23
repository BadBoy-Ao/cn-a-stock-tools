export const platformIconKeys = [
  "wallet-cards",
  "layout-dashboard",
  "plus-circle",
  "arrow-left-right",
  "file-spreadsheet",
  "panels-top-left",
  "image",
] as const;

export type PlatformIconKey = (typeof platformIconKeys)[number];

export interface PlatformRoute {
  id: string;
  label: string;
  route: string;
  iconKey: PlatformIconKey;
  end?: boolean;
}

export interface PlatformModule {
  id: string;
  label: string;
  apiPrefix: string;
  authRequired: boolean;
  routes: readonly PlatformRoute[];
}

export interface PlatformWorkspace {
  id: string;
  label: string;
  iconKey: PlatformIconKey;
  defaultRoute: string;
  modules: readonly PlatformModule[];
}

export const platformWorkspaces = [
  {
    id: "asset-management",
    label: "资产管理",
    iconKey: "wallet-cards",
    defaultRoute: "/",
    modules: [
      {
        id: "brokerage",
        label: "招商证券",
        apiPrefix: "/api/v1/brokerage",
        authRequired: true,
        routes: [
          { id: "brokerage-dashboard", label: "资产总览", route: "/", iconKey: "layout-dashboard", end: true },
          { id: "brokerage-snapshots", label: "资产快照", route: "/snapshots", iconKey: "plus-circle" },
          { id: "brokerage-ledger", label: "资金与交易", route: "/ledger", iconKey: "arrow-left-right" },
          { id: "brokerage-imports", label: "CSV 导入", route: "/imports", iconKey: "file-spreadsheet" },
        ],
      },
    ],
  },
  {
    id: "content-tools",
    label: "内容工具",
    iconKey: "panels-top-left",
    defaultRoute: "/tools/image-studio",
    modules: [
      {
        id: "image-studio",
        label: "图片生成",
        apiPrefix: "/api/v1/image-studio",
        authRequired: true,
        routes: [
          { id: "image-studio-main", label: "图片生成", route: "/tools/image-studio", iconKey: "image" },
        ],
      },
    ],
  },
] as const satisfies readonly PlatformWorkspace[];

export function getWorkspaceRoutes(workspace: PlatformWorkspace): PlatformRoute[] {
  return workspace.modules.flatMap((module) => [...module.routes]);
}

export function findWorkspaceForPath(pathname: string): PlatformWorkspace {
  return platformWorkspaces.find((workspace) => getWorkspaceRoutes(workspace).some((route) => routeMatches(route, pathname)))
    || platformWorkspaces[0];
}

export function getPlatformModules() {
  return platformWorkspaces.flatMap((workspace) => workspace.modules.map((module) => ({
    id: module.id,
    label: module.label,
    workspaceId: workspace.id,
    workspaceLabel: workspace.label,
    defaultRoute: module.routes[0]?.route || workspace.defaultRoute,
    apiPrefix: module.apiPrefix,
    authRequired: module.authRequired,
    routes: module.routes,
  })));
}

function routeMatches(route: PlatformRoute, pathname: string): boolean {
  if (route.route === "/") return pathname === "/";
  return pathname === route.route || pathname.startsWith(route.route + "/");
}
