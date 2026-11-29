// TypeScript 6 type-checks side-effect imports (e.g. `import '@/global.css'`).
// Metro + NativeWind handle .css files at build time, so declare them for the type checker.
declare module '*.css';
