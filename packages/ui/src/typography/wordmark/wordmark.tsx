import { createUniqueId, type ComponentProps } from "solid-js"

export function Wordmark(
  props: Pick<ComponentProps<"svg">, "class"> & { fade?: boolean; muted?: boolean; outline?: boolean },
) {
  const mask = createUniqueId()
  const maskGradient = createUniqueId()

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 264 42"
      fill="none"
      classList={{
        [props.class ?? ""]: !!props.class,
        "overflow-visible [&_path]:[vector-effect:non-scaling-stroke]": props.outline,
      }}
    >
      <g opacity={props.muted === false ? 1 : 0.6} class="[[data-color-scheme=dark]_&]:opacity-100">
        <g mask={props.fade === false ? undefined : `url(#${mask})`}>
          <g
            opacity={props.muted === false ? 1 : 0.16 * 0.7}
            fill={props.outline ? "none" : "currentColor"}
            stroke={props.outline ? "currentColor" : undefined}
            stroke-width={props.outline ? 1 : undefined}
          >
            {/* C */}
            <path pathLength={props.outline ? 1 : undefined} d="M24 12H6V30H24V36H0V6H24V12Z" />
            {/* O */}
            <path pathLength={props.outline ? 1 : undefined} d="M48 12H36V30H48V12ZM54 36H30V6H54V36Z" />
            {/* D */}
            <path pathLength={props.outline ? 1 : undefined} d="M78 12H66V30H78V12ZM84 36H60V6H78V0H84V36Z" />
            {/* E */}
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M114 24H96V30H114V36H90V6H114V24ZM96 18H108V12H96V18Z"
            />
            {/* F */}
            <path pathLength={props.outline ? 1 : undefined} d="M144 0V12H132V36H126V12H120V6H126V0H144Z" />
            {/* O */}
            <path pathLength={props.outline ? 1 : undefined} d="M168 12H156V30H168V12ZM174 36H150V6H174V36Z" />
            {/* R */}
            <path pathLength={props.outline ? 1 : undefined} d="M204 18H198V12H186V36H180V6H204V18Z" />
            {/* G */}
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M228 12H216V24H228V12ZM234 6V42H210V36H228V30H210V6H234Z"
            />
            {/* E */}
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M264 24H246V30H264V36H240V6H264V24ZM246 18H258V12H246V18Z"
            />
          </g>
        </g>
      </g>
      <defs>
        <mask id={mask} style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="264" height="42">
          <rect width="264" height="42" fill={`url(#${maskGradient})`} />
        </mask>
        <linearGradient id={maskGradient} x1="132" y1="22" x2="132" y2="42" gradientUnits="userSpaceOnUse">
          <stop stop-color="white" stop-opacity="0.7" />
          <stop offset="1" stop-color="white" stop-opacity="0" />
        </linearGradient>
      </defs>
    </svg>
  )
}
