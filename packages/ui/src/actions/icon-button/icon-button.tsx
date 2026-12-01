import type { Root } from "@kobalte/core/button"
import { type ComponentProps, splitProps } from "solid-js"
import { JSX } from "solid-js"
import "./icon-button.css"

export interface IconButtonProps
  extends ComponentProps<typeof Root>,
    Pick<ComponentProps<"button">, "class" | "classList"> {
  icon?: JSX.Element
  size?: "small" | "normal" | "large"
  variant?: "neutral" | "contrast" | "submit" | "ghost" | "ghost-muted"
  state?: "rest" | "hover" | "pressed"
  /**
   * Accessible name for assistive technologies.
   * Required for accessibility unless `aria-labelledby` or a descriptive `title` is supplied.
   */
  "aria-label"?: string
  "aria-labelledby"?: string
}

// A native button with the attributes Kobalte's Button sets on one, without its per-instance computations.
export function IconButton(props: ComponentProps<"button"> & IconButtonProps) {
  const [local, rest] = splitProps(props, [
    "variant",
    "size",
    "icon",
    "class",
    "classList",
    "state",
    "type",
    "disabled",
    "aria-label",
    "title",
  ])

  // Provide fallback accessible name from title if aria-label is omitted
  const accessibleLabel = () => local["aria-label"] ?? (typeof local.title === "string" ? local.title : undefined)

  return (
    <button
      type={local.type ?? "button"}
      disabled={local.disabled}
      data-disabled={local.disabled ? "" : undefined}
      aria-label={accessibleLabel()}
      title={local.title}
      {...rest}
      data-component="icon-button-v2"
      data-size={local.size || "normal"}
      data-variant={local.variant || "neutral"}
      data-state={local.state}
      classList={{
        ...local.classList,
        [local.class ?? ""]: !!local.class,
      }}
    >
      {local.icon}
    </button>
  )
}
