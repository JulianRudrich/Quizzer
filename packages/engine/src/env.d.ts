// The engine runs in Node and in browsers and compiles without DOM or Node types; both
// platforms provide structuredClone.
declare function structuredClone<T>(value: T): T;
