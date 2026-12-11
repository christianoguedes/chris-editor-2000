/** @echogarden/fvad-wasm ships no types: the Emscripten factory (src/core/speech.ts uses it). */
declare module "@echogarden/fvad-wasm" {
  const factory: (options?: Record<string, unknown>) => Promise<unknown>;
  export default factory;
}
