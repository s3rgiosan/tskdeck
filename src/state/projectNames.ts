import { useMemo } from "react";
import type { TaskRow } from "../api/types";
import type { ProjectNames } from "../board/sidebar";
import { projectNamesOf } from "../board/sidebar";

/** The project names to show for `rows`: the titles tsk keeps. */
export function useProjectNames(rows: TaskRow[]): ProjectNames {
  return useMemo(() => projectNamesOf(rows), [rows]);
}
