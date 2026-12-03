import type { PluginProjectInfo, ProjectContext } from "@repoatlas/plugin-api";
import { toPosixPath } from "@repoatlas/schema";

export type RubyProjectInfo = {
  isRails: boolean;
  appDirs: string[];
};

export async function rubyPrepare(ctx: ProjectContext): Promise<RubyProjectInfo> {
  let isRails = false;
  const appDirs = new Set<string>();
  try {
    for (const file of ctx.allFiles) {
      const p = toPosixPath(file.path);
      if (p === "config/application.rb" || p.endsWith("/config/application.rb")) {
        isRails = true;
      }
      if (p.startsWith("app/")) {
        const parts = p.split("/");
        if (parts[1] !== undefined) appDirs.add(`app/${parts[1]}`);
      }
    }
  } catch {
    // Broken RepoView must not fail analysis.
  }
  return { isRails, appDirs: [...appDirs].sort() };
}

export function readRubyProjectInfo(info: PluginProjectInfo | undefined): RubyProjectInfo {
  const isRails = info?.isRails === true;
  const appDirs = Array.isArray(info?.appDirs)
    ? info.appDirs.filter((d): d is string => typeof d === "string")
    : [];
  return { isRails, appDirs };
}
