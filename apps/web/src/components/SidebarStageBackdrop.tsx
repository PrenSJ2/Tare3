import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentIdentificationMode } from "@t3tools/contracts/settings";
import { useId } from "react";

import { APP_STAGE_LABEL } from "../branding";
import { resolveServerBackedAppStageLabel } from "../branding.logic";
import { primaryServerConfigAtom } from "../state/server";

export type SidebarStageBackdropVariant = "nightly" | "dev";
export type EnvironmentIdentificationPillLabel = "Dev" | "Nightly";

const STAGE_BACKDROP_VIEW_BOX = "0 0 8192 96";

export function resolveSidebarStageBackdropVariant(
  stageLabel: string,
  mode: EnvironmentIdentificationMode = "artwork",
): SidebarStageBackdropVariant | null {
  if (mode === "nightly-artwork") return "nightly";
  if (mode === "dev-artwork") return "dev";
  if (mode !== "artwork") return null;
  const normalized = stageLabel.trim().toLowerCase();
  if (normalized === "nightly") return "nightly";
  if (normalized === "dev") return "dev";
  return null;
}

export function resolveEnvironmentIdentificationPillLabel(
  stageLabel: string,
): EnvironmentIdentificationPillLabel | null {
  const normalized = stageLabel.trim().toLowerCase();
  // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel names
  if (normalized === "dev") return "Dev";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel names
  if (normalized === "nightly") return "Nightly";
  return null;
}

export function useEnvironmentStageLabel(): string {
  const primaryServerVersion = useAtomValue(
    primaryServerConfigAtom,
    (config) => config?.environment.serverVersion ?? null,
  );

  return resolveServerBackedAppStageLabel({
    primaryServerVersion,
    fallbackStageLabel: APP_STAGE_LABEL,
  });
}

export function useSidebarStageBackdropVariant(
  mode: EnvironmentIdentificationMode,
): SidebarStageBackdropVariant | null {
  return resolveSidebarStageBackdropVariant(useEnvironmentStageLabel(), mode);
}

export function SidebarStageBackdrop({ variant }: { variant: SidebarStageBackdropVariant }) {
  return (
    <div
      aria-hidden
      className="sidebar-stage-backdrop pointer-events-none absolute inset-x-0 top-0 z-0 h-20 select-none overflow-hidden"
    >
      <StageBackdropArt variant={variant} />
    </div>
  );
}

function StageBackdropArt({ variant }: { variant: SidebarStageBackdropVariant }) {
  return <Tare3StageArt variant={variant} />;
}

export function StageBackdropButtonArt({ variant }: { variant: SidebarStageBackdropVariant }) {
  return <Tare3StageArt variant={variant} compact />;
}

// The fan of three branches and dots from the t³ mark (assets/tare3/mark.svg), in mark units,
// drawn from the end of the crossbar.
const MARK_FAN_ORIGIN = { x: 548, y: 414 } as const;
const MARK_FAN_BRANCHES = "M540 408L595 291M548 414L684 367M548 420L687 491";
const MARK_FAN_DOTS: ReadonlyArray<{ cx: number; cy: number }> = [
  { cx: 620, cy: 236 },
  { cx: 740, cy: 346 },
  { cx: 740, cy: 520 },
];

/** Where the fan motif sits in each tile: x, y (art units), scale, opacity. */
const DEV_FANS: ReadonlyArray<{ x: number; y: number; scale: number; opacity: number }> = [
  { x: 204, y: 40, scale: 0.07, opacity: 0.45 },
  { x: 420, y: 58, scale: 0.06, opacity: 0.35 },
];
const NIGHTLY_FANS: ReadonlyArray<{ x: number; y: number; scale: number; opacity: number }> = [
  { x: 196, y: 32, scale: 0.065, opacity: 0.5 },
  { x: 252, y: 16, scale: 0.04, opacity: 0.3 },
  { x: 384, y: 34, scale: 0.055, opacity: 0.4 },
  { x: 464, y: 14, scale: 0.045, opacity: 0.3 },
];

function MarkFan({
  x,
  y,
  scale,
  opacity,
}: {
  x: number;
  y: number;
  scale: number;
  opacity: number;
}) {
  return (
    <g
      opacity={opacity}
      transform={`translate(${x} ${y}) scale(${scale}) translate(${-MARK_FAN_ORIGIN.x} ${-MARK_FAN_ORIGIN.y})`}
    >
      <path
        d={MARK_FAN_BRANCHES}
        style={{ stroke: "var(--stage-tare-line)" }}
        strokeWidth={0.8}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      {MARK_FAN_DOTS.map((dot) => (
        <circle
          key={`${dot.cx}-${dot.cy}`}
          cx={dot.cx}
          cy={dot.cy}
          r={44}
          style={{ fill: "var(--stage-tare-dot)" }}
        />
      ))}
    </g>
  );
}

/**
 * Tare3's stage art: a navy field with a soft teal glow and the t³ mark's three-dot fan.
 * Dev adds a faint teal dot grid; Nightly is deeper and scatters the fan instead. The glow
 * breathes slowly unless the reader prefers reduced motion (see `stage-tare-glow` in index.css).
 */
function Tare3StageArt({
  variant,
  compact = false,
}: {
  variant: SidebarStageBackdropVariant;
  compact?: boolean;
}) {
  const idPrefix = useId().replaceAll(":", "");
  const fieldId = `${idPrefix}-stage-tare-field`;
  const glowId = `${idPrefix}-stage-tare-glow`;
  const glowsId = `${idPrefix}-stage-tare-glows`;
  const gridId = `${idPrefix}-stage-tare-grid`;
  const fansId = `${idPrefix}-stage-tare-fans`;
  const nightly = variant === "nightly";
  const fans = nightly ? NIGHTLY_FANS : DEV_FANS;

  return (
    <svg
      data-stage-art={variant}
      className="h-full w-full"
      fill="none"
      preserveAspectRatio="xMinYMin slice"
      viewBox={compact ? "96 0 8192 96" : STAGE_BACKDROP_VIEW_BOX}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={fieldId} x1="0" y1="0" x2="160" y2="96" gradientUnits="userSpaceOnUse">
          <stop
            style={{ stopColor: nightly ? "var(--stage-tare-night-top)" : "var(--stage-tare-top)" }}
          />
          <stop
            offset="1"
            style={{
              stopColor: nightly ? "var(--stage-tare-night-bottom)" : "var(--stage-tare-bottom)",
            }}
          />
        </linearGradient>
        <radialGradient
          id={glowId}
          cx="0"
          cy="0"
          r="1"
          gradientTransform={
            compact
              ? "translate(144 12) rotate(150) scale(120 84)"
              : nightly
                ? "translate(132 0) rotate(165) scale(190 64)"
                : "translate(224 6) rotate(150) scale(140 76)"
          }
          gradientUnits="userSpaceOnUse"
        >
          <stop
            style={{ stopColor: "var(--stage-tare-glow)" }}
            stopOpacity={compact ? "0.6" : "0.34"}
          />
          <stop offset="0.55" style={{ stopColor: "var(--stage-tare-glow)" }} stopOpacity="0.1" />
          <stop offset="1" style={{ stopColor: "var(--stage-tare-glow)" }} stopOpacity="0" />
        </radialGradient>
        <pattern id={glowsId} width="512" height="96" patternUnits="userSpaceOnUse">
          <rect width="512" height="96" fill={`url(#${glowId})`} />
        </pattern>
        <pattern id={gridId} width="8" height="8" patternUnits="userSpaceOnUse">
          <circle cx="4" cy="4" r="0.45" style={{ fill: "var(--stage-tare-line)" }} />
        </pattern>
        <pattern id={fansId} width="512" height="96" patternUnits="userSpaceOnUse">
          {fans.map((fan) => (
            <MarkFan key={`${fan.x}-${fan.y}`} {...fan} />
          ))}
        </pattern>
      </defs>

      <rect width="100%" height="96" fill={`url(#${fieldId})`} />
      <rect className="stage-tare-glow" width="100%" height="96" fill={`url(#${glowsId})`} />
      {/* A button is too small for the motif: it gets the field and the glow only. */}
      {nightly || compact ? null : (
        <rect width="100%" height="96" fill={`url(#${gridId})`} opacity="0.22" />
      )}
      {compact ? null : <rect width="100%" height="96" fill={`url(#${fansId})`} />}
    </svg>
  );
}
