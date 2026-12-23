import { describe, expect, it } from "vitest";
import { findWorkspaceForPath, getPlatformModules, getWorkspaceRoutes, platformWorkspaces } from "./index.js";

describe("platform workspace registry", () => {
  it("maps deep links to the correct workspace", () => {
    expect(findWorkspaceForPath("/snapshots").id).toBe("asset-management");
    expect(findWorkspaceForPath("/tools/image-studio").id).toBe("content-tools");
    expect(findWorkspaceForPath("/unknown").id).toBe("asset-management");
  });

  it("exposes stable module metadata for the API", () => {
    expect(getWorkspaceRoutes(platformWorkspaces[0])).toHaveLength(4);
    expect(getPlatformModules()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "brokerage", workspaceId: "asset-management", defaultRoute: "/" }),
      expect.objectContaining({ id: "image-studio", workspaceId: "content-tools", defaultRoute: "/tools/image-studio" }),
    ]));
  });
});
