// biome-ignore-all lint/suspicious/noExplicitAny: v3 compat objects and plugin APIs are untyped; plugins add expando properties
declare module 'haraka-constants' {
  const constants: {
    cont: number
    stop: number
    deny: number
    denysoft: number
    denydisconnect: number
    disconnect: number
    ok: number
    next_hook: number
    delay: number
    denysoftdisconnect: number
    write_excl: number
    import(target: object): void
    translate(value: number): string
    connection: {
      state: {
        PAUSE: number
        CMD: number
        LOOP: number
        DATA: number
        PAUSE_DATA: number
        DISCONNECTING: number
        DISCONNECTED: number
        [k: string]: number
      }
    }
    [k: string]: unknown
  }
  export default constants
}

declare module 'haraka-net-utils' {
  /** v3's MX value (lib/HarakaMx.js): parses an object, `host[:port]`, `[ip]:port` or an smtp/lmtp URL. */
  export class HarakaMx {
    constructor(mx?: unknown, domain?: string)
    [k: string]: any
  }
}

declare module 'haraka-notes' {
  class Notes {
    constructor(notes?: object)
    [k: string]: unknown
  }
  export default Notes
}

declare module 'haraka-results' {
  class ResultStore {
    constructor(conn: object)
    add(plugin: object, obj: object): unknown
    get(plugin: object | string): Record<string, unknown> | undefined
    [k: string]: unknown
  }
  export default ResultStore
}

declare module 'haraka-config' {
  const config: {
    get(...args: unknown[]): any
    module_config(defaultDir: string, overridesDir?: string): any
    [k: string]: any
  }
  export default config
}

declare module 'haraka-utils' {
  const utils: { uuid(): string; getVersion(dir: string): string; [k: string]: any }
  export default utils
}

declare module 'haraka-email-message' {
  const message: { Header: any; Body: any; stream: any; [k: string]: any }
  export default message
}
