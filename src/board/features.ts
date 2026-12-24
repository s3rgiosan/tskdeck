import type { TskInfo } from "../api/types";

/** The first tsk version with each feature that the minimum version lacks. */
const SINCE = {
  /** `tsk edit --thread`. */
  editThread: [0, 14, 1],
  /** `tsk artifacts`. */
  artifacts: [0, 15, 0],
  /** One change to several tasks in one save. */
  sets: [0, 15, 0],
};

/** Whether the installed tsk has `feature`. */
export function hasFeature(tsk: TskInfo | null, feature: keyof typeof SINCE): boolean {
  if (tsk === null) return false;
  const have = tsk.version.split(".").map(Number);
  const differs = SINCE[feature].findIndex((n, i) => have[i] !== n);
  return differs === -1 || have[differs] > SINCE[feature][differs];
}
