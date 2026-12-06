// Compiles without DOM or Node types; both platforms provide structuredClone.
declare function structuredClone<T>(value: T): T;
