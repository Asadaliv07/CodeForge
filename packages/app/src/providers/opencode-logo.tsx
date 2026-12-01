export function CodeForgeLogo(props: { class?: string }) {
  return (
    <svg
      data-component="codeforge-logo"
      aria-hidden="true"
      class={props.class}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g transform="translate(1.2 1.2) scale(0.85)">
        <path opacity="0.2" d="M12 12.8H4V6.4H12V12.8Z" fill="currentColor" />
        <path d="M12 3.2H4V12.8H12V16H1.6V0H12V3.2Z" fill="currentColor" />
      </g>
    </svg>
  )
}

export const OpenCodeLogo = CodeForgeLogo
