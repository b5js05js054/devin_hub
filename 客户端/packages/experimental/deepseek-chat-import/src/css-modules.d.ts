/** CSS Modules are emitted by the Client build. */
declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}
