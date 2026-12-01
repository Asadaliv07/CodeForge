import { Show, Switch, Match, type JSX } from "solid-js"
import "./illustration.css"

export type IllustrationKind =
  | "agent-workspace"
  | "local-model"
  | "cloud-providers"
  | "skills"
  | "mcp"
  | "browser"
  | "terminal"
  | "files"
  | "welcome"
  | "search"

/**
 * Cohesive geometric technical line-art illustrations for CodeForge empty states,
 * onboarding surfaces, and workstation headers.
 */
export function FeatureIllustration(props: { kind: IllustrationKind; class?: string }) {
  return (
    <div
      data-component="cf-illustration"
      data-kind={props.kind}
      aria-hidden="true"
      class={`cf-illustration ${props.class ?? ""}`}
    >
      <svg viewBox="0 0 120 84" fill="none" xmlns="http://www.w3.org/2000/svg">
        {/* Subtle technical framing grid behind every illustration */}
        <path
          d="M12 12H108M12 72H108M24 6V78M96 6V78"
          stroke="var(--v2-border-border-muted)"
          stroke-width="0.75"
          stroke-dasharray="2 3"
          opacity="0.6"
        />
        <Switch>
          <Match when={props.kind === "welcome" || props.kind === "agent-workspace"}>
            {/* Orchestrated central core routing into tool & execution nodes */}
            <circle
              cx="60"
              cy="42"
              r="24"
              stroke="var(--v2-border-border-base)"
              stroke-width="1"
              stroke-dasharray="3 3"
              class="cf-svg-orbit"
            />
            <path
              d="M32 28L49 38M88 28L71 38M32 56L49 46M88 56L71 46"
              stroke="var(--v2-border-border-strong)"
              stroke-width="1.25"
              stroke-linecap="round"
            />
            <rect
              x="47"
              y="30"
              width="26"
              height="24"
              rx="6"
              fill="var(--v2-background-bg-layer-01)"
              stroke="var(--v2-border-border-accent)"
              stroke-width="1.35"
            />
            {/* Geometric CodeForge inner mark */}
            <path d="M65 36H56V48H65V51H53V33H65V36Z" fill="var(--v2-text-text-base)" />
            <rect x="57" y="40" width="8" height="4" rx="0.75" fill="var(--v2-icon-icon-accent)" />
            {/* Peripheral connected nodes */}
            <rect
              x="21"
              y="22"
              width="12"
              height="12"
              rx="3"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.2"
            />
            <rect
              x="87"
              y="22"
              width="12"
              height="12"
              rx="3"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.2"
            />
            <rect
              x="21"
              y="50"
              width="12"
              height="12"
              rx="3"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.2"
            />
            <rect
              x="87"
              y="50"
              width="12"
              height="12"
              rx="3"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.2"
            />
            <circle cx="27" cy="28" r="2" fill="var(--v2-icon-icon-accent)" class="cf-svg-node" />
            <circle cx="93" cy="28" r="2" fill="var(--v2-icon-icon-muted)" class="cf-svg-node cf-svg-node-delay" />
            <circle cx="27" cy="56" r="2" fill="var(--v2-icon-icon-muted)" />
            <circle cx="93" cy="56" r="2" fill="var(--v2-icon-icon-accent)" class="cf-svg-node cf-svg-node-delay" />
          </Match>

          <Match when={props.kind === "local-model"}>
            {/* Stacked local silicon compute & quantized tensor layers */}
            <rect
              x="30"
              y="18"
              width="60"
              height="48"
              rx="8"
              fill="var(--v2-background-bg-layer-01)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.25"
            />
            {/* Chip pins */}
            <path
              d="M42 13V18M54 13V18M66 13V18M78 13V18M42 66V71M54 66V71M66 66V71M78 66V71M25 32H30M25 42H30M25 52H30M90 32H95M90 42H95M90 52H95"
              stroke="var(--v2-border-border-strong)"
              stroke-width="1.25"
              stroke-linecap="round"
            />
            <rect
              x="39"
              y="26"
              width="42"
              height="10"
              rx="2.5"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.1"
            />
            <rect
              x="39"
              y="40"
              width="42"
              height="10"
              rx="2.5"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-accent)"
              stroke-width="1.2"
            />
            <rect x="44" y="43.5" width="16" height="3" rx="1" fill="var(--v2-icon-icon-accent)" class="cf-svg-node" />
            <rect x="64" y="43.5" width="12" height="3" rx="1" fill="var(--v2-icon-icon-faint)" />
            <circle cx="45" cy="31" r="1.75" fill="var(--v2-icon-icon-accent)" />
            <line x1="51" y1="31" x2="75" y2="31" stroke="var(--v2-border-border-base)" stroke-width="1.5" />
            <path d="M40 57H80" stroke="var(--v2-border-border-muted)" stroke-width="1.25" stroke-dasharray="3 2" />
          </Match>

          <Match when={props.kind === "cloud-providers"}>
            {/* API endpoints routing into a central cloud inference router */}
            <path
              d="M36 48H84C88.4 48 92 44.4 92 40C92 35.9 88.9 32.5 84.9 32.1C83.5 24.6 77 19 69 19C63.6 19 58.8 21.6 55.9 25.6C54.3 24.9 52.5 24.5 50.5 24.5C43.6 24.5 38 30.1 38 37C38 37.5 38 38 38.1 38.4C33.5 39.2 30 43.2 30 48C30 48 32.6 48 36 48Z"
              fill="var(--v2-background-bg-layer-01)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.25"
              stroke-linejoin="round"
            />
            <path
              d="M60 48V58M42 48V62H53M78 48V62H67"
              stroke="var(--v2-border-border-strong)"
              stroke-width="1.25"
              stroke-linecap="round"
            />
            <rect
              x="54"
              y="57"
              width="12"
              height="10"
              rx="2.5"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-accent)"
              stroke-width="1.25"
            />
            <circle cx="60" cy="36" r="3" fill="var(--v2-icon-icon-accent)" class="cf-svg-node" />
            <circle cx="42" cy="62" r="2.25" fill="var(--v2-icon-icon-muted)" />
            <circle cx="78" cy="62" r="2.25" fill="var(--v2-icon-icon-accent)" class="cf-svg-node cf-svg-node-delay" />
          </Match>

          <Match when={props.kind === "skills"}>
            {/* Snap-fit modular capability tiles */}
            <rect
              x="28"
              y="22"
              width="28"
              height="20"
              rx="4"
              fill="var(--v2-background-bg-layer-01)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.25"
            />
            <rect
              x="64"
              y="22"
              width="28"
              height="20"
              rx="4"
              fill="var(--v2-background-bg-layer-01)"
              stroke="var(--v2-border-border-accent)"
              stroke-width="1.35"
            />
            <rect
              x="46"
              y="46"
              width="28"
              height="20"
              rx="4"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.25"
            />
            <path
              d="M56 32H64M42 42V56H46M78 42V56H74"
              stroke="var(--v2-icon-icon-accent)"
              stroke-width="1.25"
              stroke-dasharray="2.5 2.5"
            />
            <circle cx="35" cy="29" r="2" fill="var(--v2-icon-icon-muted)" />
            <circle cx="71" cy="29" r="2" fill="var(--v2-icon-icon-accent)" class="cf-svg-node" />
            <path d="M53 56H67" stroke="var(--v2-text-text-base)" stroke-width="1.4" stroke-linecap="round" />
          </Match>

          <Match when={props.kind === "mcp"}>
            {/* Interconnected protocol hub & bidirectional JSON-RPC sockets */}
            <path
              d="M34 26L60 42L86 26M34 58L60 42L86 58M60 16V42M60 42V68"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.25"
              stroke-linecap="round"
            />
            <circle
              cx="60"
              cy="42"
              r="9"
              fill="var(--v2-background-bg-layer-01)"
              stroke="var(--v2-border-border-accent)"
              stroke-width="1.4"
            />
            <circle cx="60" cy="42" r="3" fill="var(--v2-icon-icon-accent)" class="cf-svg-node" />
            <circle
              cx="34"
              cy="26"
              r="5"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-strong)"
              stroke-width="1.2"
            />
            <circle
              cx="86"
              cy="26"
              r="5"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-strong)"
              stroke-width="1.2"
            />
            <circle
              cx="34"
              cy="58"
              r="5"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-strong)"
              stroke-width="1.2"
            />
            <circle
              cx="86"
              cy="58"
              r="5"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-strong)"
              stroke-width="1.2"
            />
            <circle cx="60" cy="16" r="3.5" fill="var(--v2-background-bg-layer-01)" stroke="var(--v2-border-border-accent)" stroke-width="1.2" />
            <circle cx="60" cy="68" r="3.5" fill="var(--v2-background-bg-layer-01)" stroke="var(--v2-border-border-base)" stroke-width="1.2" />
          </Match>

          <Match when={props.kind === "browser"}>
            {/* Browser automation frame + inspector reticle */}
            <rect
              x="22"
              y="16"
              width="76"
              height="52"
              rx="6"
              fill="var(--v2-background-bg-layer-01)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.25"
            />
            <line x1="22" y1="27" x2="98" y2="27" stroke="var(--v2-border-border-muted)" stroke-width="1.1" />
            <circle cx="29" cy="21.5" r="1.5" fill="var(--v2-icon-icon-faint)" />
            <circle cx="35" cy="21.5" r="1.5" fill="var(--v2-icon-icon-faint)" />
            <rect x="42" y="19.5" width="44" height="4" rx="2" fill="var(--v2-background-bg-layer-02)" />
            {/* DOM layout wireframe & cursor */}
            <rect
              x="29"
              y="33"
              width="34"
              height="27"
              rx="3"
              fill="var(--v2-background-bg-layer-02)"
              stroke="var(--v2-border-border-accent)"
              stroke-width="1.15"
            />
            <rect x="68" y="33" width="22" height="11" rx="2" fill="var(--v2-background-bg-layer-02)" />
            <rect x="68" y="48" width="22" height="12" rx="2" fill="var(--v2-background-bg-layer-02)" />
            <circle cx="46" cy="46.5" r="4" stroke="var(--v2-icon-icon-accent)" stroke-width="1.2" />
            <circle cx="46" cy="46.5" r="1.5" fill="var(--v2-icon-icon-accent)" class="cf-svg-node" />
          </Match>

          <Match when={props.kind === "terminal"}>
            {/* Command-line console frame + active prompt caret */}
            <rect
              x="22"
              y="18"
              width="76"
              height="48"
              rx="6"
              fill="var(--v2-background-bg-layer-01)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.25"
            />
            <path
              d="M32 33L39 38.5L32 44"
              stroke="var(--v2-icon-icon-accent)"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <line x1="45" y1="43" x2="68" y2="43" stroke="var(--v2-text-text-base)" stroke-width="1.6" stroke-linecap="round" />
            <rect x="72" y="37" width="5" height="9" rx="1" fill="var(--v2-icon-icon-accent)" class="cf-svg-node" />
            <line x1="32" y1="53" x2="54" y2="53" stroke="var(--v2-border-border-base)" stroke-width="1.4" stroke-linecap="round" />
            <line x1="60" y1="53" x2="84" y2="53" stroke="var(--v2-border-border-muted)" stroke-width="1.4" stroke-linecap="round" />
          </Match>

          <Match when={props.kind === "files"}>
            {/* Workspace hierarchy tree + structured diff preview */}
            <rect
              x="26"
              y="16"
              width="68"
              height="52"
              rx="6"
              fill="var(--v2-background-bg-layer-01)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.25"
            />
            <line x1="48" y1="16" x2="48" y2="68" stroke="var(--v2-border-border-muted)" stroke-width="1" />
            <path
              d="M32 26H42M35 34H43M35 42H41M32 50H42"
              stroke="var(--v2-icon-icon-muted)"
              stroke-width="1.3"
              stroke-linecap="round"
            />
            <line x1="56" y1="26" x2="84" y2="26" stroke="var(--v2-text-text-base)" stroke-width="1.4" stroke-linecap="round" />
            <line x1="56" y1="34" x2="76" y2="34" stroke="var(--v2-icon-icon-accent)" stroke-width="1.4" stroke-linecap="round" />
            <line x1="56" y1="42" x2="82" y2="42" stroke="var(--v2-border-border-base)" stroke-width="1.4" stroke-linecap="round" />
            <line x1="56" y1="50" x2="72" y2="50" stroke="var(--v2-border-border-muted)" stroke-width="1.4" stroke-linecap="round" />
          </Match>

          <Match when={props.kind === "search"}>
            {/* Indexed vector scan reticle */}
            <circle
              cx="56"
              cy="40"
              r="18"
              fill="var(--v2-background-bg-layer-01)"
              stroke="var(--v2-border-border-base)"
              stroke-width="1.25"
            />
            <circle
              cx="56"
              cy="40"
              r="9"
              stroke="var(--v2-border-border-accent)"
              stroke-width="1.1"
              stroke-dasharray="3 2.5"
            />
            <circle cx="56" cy="40" r="2.5" fill="var(--v2-icon-icon-accent)" class="cf-svg-node" />
            <line
              x1="69"
              y1="53"
              x2="82"
              y2="66"
              stroke="var(--v2-text-text-base)"
              stroke-width="2"
              stroke-linecap="round"
            />
          </Match>
        </Switch>
      </svg>
    </div>
  )
}

/** Art-directed empty state template with custom technical illustration, clear visual hierarchy, and real action slot. */
export function EmptyState(props: {
  kind: IllustrationKind
  title: string
  description?: string
  actions?: JSX.Element
  compact?: boolean
  class?: string
}) {
  return (
    <div
      data-component="cf-empty-state"
      data-compact={props.compact ? "true" : undefined}
      class={`cf-empty-state ${props.class ?? ""}`}
    >
      <div class="cf-empty-spotlight" aria-hidden="true" />
      <FeatureIllustration kind={props.kind} class="cf-empty-illustration" />
      <div class="cf-empty-copy">
        <div class="cf-empty-title">{props.title}</div>
        <Show when={props.description}>{(desc) => <p class="cf-empty-description">{desc()}</p>}</Show>
      </div>
      <Show when={props.actions}>{(actions) => <div class="cf-empty-actions">{actions()}</div>}</Show>
    </div>
  )
}

/** Subtle peripheral architectural canvas backdrop + restrained technical corner doodles. */
export function TechnicalDoodles(props: { variant?: "welcome" | "panel"; class?: string }) {
  return (
    <div
      data-component="cf-technical-doodles"
      data-variant={props.variant ?? "welcome"}
      aria-hidden="true"
      class={`cf-technical-doodles ${props.class ?? ""}`}
    >
      {/* Top-left coordinate bracket + micro trace */}
      <svg class="cf-doodle cf-doodle-tl" viewBox="0 0 96 64" fill="none">
        <path d="M8 22V8H22" stroke="currentColor" stroke-width="1" stroke-linecap="square" />
        <path d="M28 14H56L62 20H78" stroke="currentColor" stroke-width="0.9" stroke-dasharray="2 3" />
        <circle cx="80" cy="20" r="2" fill="var(--v2-icon-icon-accent)" opacity="0.65" />
        <path d="M14 30V42M10 36H18" stroke="currentColor" stroke-width="0.9" />
      </svg>

      {/* Bottom-left modular circuit sketch */}
      <svg class="cf-doodle cf-doodle-bl" viewBox="0 0 112 72" fill="none">
        <rect x="10" y="42" width="14" height="14" rx="2" stroke="currentColor" stroke-width="0.9" />
        <path d="M24 49H44L52 41H72" stroke="currentColor" stroke-width="0.9" stroke-dasharray="2 3" />
        <circle cx="74" cy="41" r="2" stroke="var(--v2-icon-icon-accent)" stroke-width="1" opacity="0.7" />
        <path d="M10 24L18 16M14 16H18V20" stroke="currentColor" stroke-width="0.85" opacity="0.6" />
      </svg>

      {/* Bottom-right precision node & bracket sketch */}
      <svg class="cf-doodle cf-doodle-br" viewBox="0 0 112 72" fill="none">
        <path d="M104 50V64H90" stroke="currentColor" stroke-width="1" stroke-linecap="square" />
        <path d="M36 52H68L76 44H94" stroke="currentColor" stroke-width="0.9" stroke-dasharray="2 3" />
        <rect x="26" y="47" width="10" height="10" rx="2" stroke="currentColor" stroke-width="0.9" />
        <circle cx="96" cy="44" r="2" fill="var(--v2-icon-icon-accent)" opacity="0.65" />
      </svg>
    </div>
  )
}

