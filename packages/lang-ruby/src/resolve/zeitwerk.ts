import type { RubyProjectInfo } from "../prepare/index.ts";
import type { RubyClassInfo, RubyModel } from "./model.ts";

/** Converts a snake_case Ruby file segment (`users_controller`) to CamelCase (`UsersController`). */
export function camelizeSegment(seg: string): string {
  return seg
    .split("_")
    .filter((p) => p !== "")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("");
}

/** Converts a constant path (`Admin::UsersController`) to Zeitwerk relative path (`admin/users_controller.rb`). */
export function constPathToRelPath(constPath: string): string {
  const segs = constPath
    .replace(/^::/, "")
    .split("::")
    .filter((s) => s !== "")
    .map((s) =>
      s
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
        .replace(/([a-z\d])([A-Z])/g, "$1_$2")
        .toLowerCase(),
    );
  return `${segs.join("/")}.rb`;
}

/**
 * Rails/Zeitwerk heuristic (active when `config/application.rb` exists):
 * maps `Admin::UsersController` <-> `app/<subdir>/admin/users_controller.rb`
 * (or `app/models/user.rb`, `app/services/auth_service.rb`, `lib/foo.rb`).
 */
export function zeitwerkResolve(
  model: RubyModel,
  info: RubyProjectInfo,
  constPath: string,
): RubyClassInfo[] | undefined {
  if (!info.isRails) return undefined;
  const rel = constPathToRelPath(constPath);
  const searchDirs = [...info.appDirs, "lib"];
  for (const dir of searchDirs) {
    const candidate = `${dir}/${rel}`;
    if (model.existingFiles.has(candidate)) {
      const hits = model.classes.filter(
        (c) =>
          c.file === candidate &&
          (c.constPath === constPath ||
            c.name === constPath.slice(constPath.lastIndexOf("::") + 2)),
      );
      if (hits.length > 0) return hits;
    }
  }
  return undefined;
}
