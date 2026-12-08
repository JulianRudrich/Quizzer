// Compiles without DOM or Node types; both platforms provide structuredClone.
declare function structuredClone<T>(value: T): T;

// The WHATWG URL API as far as the shared code uses it; browsers and Node provide it.
declare class URL {
  constructor(url: string, base?: string);
  readonly protocol: string;
  readonly hostname: string;
  readonly pathname: string;
  readonly hash: string;
  readonly searchParams: URLSearchParams;
}

declare class URLSearchParams {
  constructor(init?: string);
  get(name: string): string | null;
}
