declare module "*.css";
declare module "*.webp" {
  const src: string;
  export default src;
}
// Plain JS assets with no type surface (the bundled map library). They
// are loaded for their side effects only, through dynamic import.
declare module "*.js" {
  const sideEffectOnly: Record<string, unknown>;
  export default sideEffectOnly;
}
