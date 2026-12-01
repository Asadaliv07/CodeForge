import { type ComponentProps } from "solid-js"
import "./logo.css"

export type BrandVariant = "auto" | "monochrome" | "light" | "dark" | "accent"

function brandFills(variant: BrandVariant = "auto") {
  switch (variant) {
    case "monochrome":
      return {
        primary: "currentColor",
        secondary: "currentColor",
        shadow: "color-mix(in srgb, currentColor 32%, transparent)",
      }
    case "light":
      return {
        primary: "#0E1118",
        secondary: "#3F4756",
        shadow: "#CBD2DF",
      }
    case "dark":
      return {
        primary: "#F0F2F6",
        secondary: "#A7B0C0",
        shadow: "#363E4E",
      }
    case "accent":
      return {
        primary: "var(--v2-icon-icon-accent)",
        secondary: "var(--v2-text-text-base)",
        shadow: "var(--v2-background-bg-accent-subtle)",
      }
    default:
      return {
        primary: "var(--icon-strong-base)",
        secondary: "var(--icon-base)",
        shadow: "var(--icon-weak-base)",
      }
  }
}

export const Mark = (props: { class?: string; variant?: BrandVariant }) => {
  const fills = () => brandFills(props.variant)

  return (
    <svg
      data-component="logo-mark"
      data-variant={props.variant ?? "auto"}
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 16 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path data-slot="logo-logo-mark-shadow" d="M16 16H4V8H16V16Z" fill={fills().shadow} />
      <path data-slot="logo-logo-mark-c" d="M16 4H4V16H16V20H0V0H16V4Z" fill={fills().primary} />
    </svg>
  )
}

export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class"> & { variant?: BrandVariant }) => {
  const fills = () => brandFills(props.variant)

  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 80 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M80 80H20V40H80V80Z" fill={fills().secondary} />
      <path d="M80 20H20V80H80V20ZM80 100H0V0H80V20H20V80H80V100Z" fill={fills().primary} />
    </svg>
  )
}

export const Logo = (props: { class?: string; variant?: BrandVariant }) => {
  const fills = () => brandFills(props.variant)

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 264 42"
      fill="none"
      data-component="logo-wordmark"
      data-variant={props.variant ?? "auto"}
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <g>
        {/* C */}
        <path d="M24 30H6V18H24V30Z" fill={fills().shadow} />
        <path d="M24 12H6V30H24V36H0V6H24V12Z" fill={fills().secondary} />
        {/* O */}
        <path d="M48 30H36V18H48V30Z" fill={fills().shadow} />
        <path d="M48 12H36V30H48V12ZM54 36H30V6H54V36Z" fill={fills().secondary} />
        {/* D */}
        <path d="M78 30H66V18H78V30Z" fill={fills().shadow} />
        <path d="M78 12H66V30H78V12ZM84 36H60V6H78V0H84V36Z" fill={fills().secondary} />
        {/* E */}
        <path d="M114 24V30H96V24H114Z" fill={fills().shadow} />
        <path d="M114 24H96V30H114V36H90V6H114V24ZM96 18H108V12H96V18Z" fill={fills().secondary} />
        {/* F */}
        <path d="M144 24H132V12H144V24Z" fill={fills().shadow} />
        <path d="M144 0V12H132V36H126V12H120V6H126V0H144Z" fill={fills().primary} />
        {/* O */}
        <path d="M168 30H156V18H168V30Z" fill={fills().shadow} />
        <path d="M168 12H156V30H168V12ZM174 36H150V6H174V36Z" fill={fills().primary} />
        {/* R */}
        <path d="M204 30H186V18H204V30Z" fill={fills().shadow} />
        <path d="M204 18H198V12H186V36H180V6H204V18Z" fill={fills().primary} />
        {/* G */}
        <path d="M228 24H216V18H228V24ZM228 36H210V30H228V36Z" fill={fills().shadow} />
        <path d="M228 12H216V24H228V12ZM234 6V42H210V36H228V30H210V6H234Z" fill={fills().primary} />
        {/* E */}
        <path d="M264 24V30H246V24H264Z" fill={fills().shadow} />
        <path d="M264 24H246V30H264V36H240V6H264V24ZM246 18H258V12H246V18Z" fill={fills().primary} />
      </g>
    </svg>
  )
}

/** Framed CodeForge workstation emblem suitable for sidebar headers, onboarding, and connection dialogs. */
export const BrandEmblem = (props: { class?: string; size?: "small" | "normal" | "large" }) => {
  return (
    <div
      data-component="brand-emblem"
      data-size={props.size ?? "normal"}
      aria-hidden="true"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <Mark class="brand-emblem-mark" />
      <span class="brand-emblem-dot" />
    </div>
  )
}

/** Branded geometric loading indicator built from assembling CodeForge blocks. */
export const BrandLoader = (props: { class?: string; size?: "small" | "normal" | "large"; label?: string }) => {
  return (
    <span
      data-component="brand-loader"
      data-size={props.size ?? "normal"}
      role={props.label ? "status" : undefined}
      aria-label={props.label}
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="4" y="4" width="16" height="4" rx="1" class="cf-brand-block cf-brand-block-top" />
        <rect x="4" y="8" width="4" height="8" rx="0.5" class="cf-brand-block cf-brand-block-spine" />
        <rect x="4" y="16" width="16" height="4" rx="1" class="cf-brand-block cf-brand-block-bottom" />
        <rect x="10" y="10" width="10" height="4" rx="1" class="cf-brand-block cf-brand-block-core" />
      </svg>
    </span>
  )
}
