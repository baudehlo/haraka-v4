/** The usage texts name the command `haraka`; haraka-suite's `haraka-suite` bin takes the same arguments. */
export const usageFor = (io: { readonly command?: string }, text: string): string =>
  io.command ? text.replace(/\bharaka(?= )/g, io.command) : text
